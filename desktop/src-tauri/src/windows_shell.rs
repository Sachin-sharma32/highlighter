use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DeepLinkAction {
    Navigate { path: String },
    Spotlight,
    ScreenSnip,
    MicroReview { deck_id: Option<String> },
    FocusHud,
    Bunny,
    QuickCapture { text: String, title: Option<String> },
}

/// Parses a `marginalia://` URI into a safe internal desktop action.
pub fn parse_marginalia_deep_link(raw: &str) -> Option<DeepLinkAction> {
    let trimmed = raw.trim().trim_matches('"');
    if !trimmed.to_ascii_lowercase().starts_with("marginalia://") {
        return None;
    }
    let parsed = tauri::Url::parse(trimmed).ok()?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let path_clean = parsed.path().trim_matches('/');

    match host.as_str() {
        "spotlight" | "search" => Some(DeepLinkAction::Spotlight),
        "snip" | "ocr" => Some(DeepLinkAction::ScreenSnip),
        "micro-review" | "flashcards" => {
            let deck_id = parsed
                .query_pairs()
                .find(|(k, _)| k == "deckId" || k == "deck")
                .map(|(_, v)| v.trim().to_string())
                .filter(|s| !s.is_empty());
            Some(DeepLinkAction::MicroReview { deck_id })
        }
        "hud" | "pomodoro" | "focus" => Some(DeepLinkAction::FocusHud),
        "bunny" => Some(DeepLinkAction::Bunny),
        "capture" => {
            let text = parsed
                .query_pairs()
                .find(|(k, _)| k == "text" || k == "q")
                .map(|(_, v)| v.to_string())
                .unwrap_or_default();
            let title = parsed
                .query_pairs()
                .find(|(k, _)| k == "title")
                .map(|(_, v)| v.trim().to_string())
                .filter(|s| !s.is_empty());
            Some(DeepLinkAction::QuickCapture { text, title })
        }
        "open" => {
            let route = if path_clean.is_empty() {
                "/notes".to_string()
            } else {
                format!("/{path_clean}")
            };
            if route.starts_with('/') && !route.starts_with("//") {
                Some(DeepLinkAction::Navigate { path: route })
            } else {
                None
            }
        }
        "notes" | "books" | "tasks" | "review" | "inbox" | "highlights" | "settings" => {
            let route = if path_clean.is_empty() {
                format!("/{host}")
            } else {
                format!("/{host}/{path_clean}")
            };
            Some(DeepLinkAction::Navigate { path: route })
        }
        _ => None,
    }
}

/// Extracts the first valid `marginalia://` deep-link action from CLI / single-instance args.
pub fn extract_deep_link_from_args(args: &[String]) -> Option<DeepLinkAction> {
    for raw in args.iter().skip(1) {
        if let Some(action) = parse_marginalia_deep_link(raw) {
            return Some(action);
        }
    }
    None
}

/// Registers the `marginalia://` URL protocol in `HKCU\Software\Classes\marginalia`
/// (per-user registry, requires no administrator privileges).
#[cfg(target_os = "windows")]
pub fn register_marginalia_url_protocol() -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_SZ,
    };

    let exe = std::env::current_exe()
        .map_err(|err| format!("Could not determine executable path: {err}"))?;
    let exe_str = exe.to_string_lossy();
    let command = format!("\"{exe_str}\" \"%1\"");

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    unsafe fn set_reg_sz(subkey: &str, name: Option<&str>, value: &str) -> Result<(), String> {
        let sub_w = to_wide(subkey);
        let mut hkey = HKEY::default();
        let status = RegCreateKeyW(
            HKEY_CURRENT_USER,
            PCWSTR(sub_w.as_ptr()),
            &mut hkey,
        );
        if status.is_err() {
            return Err(format!("RegCreateKeyW failed for {subkey}"));
        }

        let name_w = name.map(to_wide);
        let name_ptr = match &name_w {
            Some(w) => PCWSTR(w.as_ptr()),
            None => PCWSTR::null(),
        };
        let val_w = to_wide(value);
        let val_bytes =
            std::slice::from_raw_parts(val_w.as_ptr() as *const u8, val_w.len() * 2);

        let set_res = RegSetValueExW(hkey, name_ptr, Some(0), REG_SZ, Some(val_bytes));
        let _ = RegCloseKey(hkey);
        if set_res.is_err() {
            return Err(format!("RegSetValueExW failed for {subkey}"));
        }
        Ok(())
    }

    unsafe {
        set_reg_sz("Software\\Classes\\marginalia", None, "URL:Marginalia Protocol")?;
        set_reg_sz("Software\\Classes\\marginalia", Some("URL Protocol"), "")?;
        set_reg_sz(
            "Software\\Classes\\marginalia\\DefaultIcon",
            None,
            &format!("\"{exe_str}\",0"),
        )?;
        set_reg_sz(
            "Software\\Classes\\marginalia\\shell\\open\\command",
            None,
            &command,
        )?;
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn register_marginalia_url_protocol() -> Result<(), String> {
    Ok(())
}

/// Registers Windows Taskbar Jump List tasks (right-click Marginalia on the taskbar).
#[cfg(target_os = "windows")]
pub fn register_windows_jump_list() -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW,
        ShellLink,
    };

    // PKEY_Title = {F29F85E0-4FF9-1068-AB91-08002B27B3D9}, pid 2
    const PKEY_TITLE: PROPERTYKEY = PROPERTYKEY {
        fmtid: windows::core::GUID::from_u128(0xF29F85E0_4FF9_1068_AB91_08002B27B3D9),
        pid: 2,
    };

    let exe = std::env::current_exe()
        .map_err(|err| format!("Could not resolve current_exe for Jump List: {err}"))?;
    let exe_str = exe.to_string_lossy().to_string();

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let tasks = [
        ("Quick Search & Capture", "marginalia://spotlight"),
        ("Screen Snip + Windows OCR", "marginalia://snip"),
        ("Micro-Review Flashcards", "marginalia://micro-review"),
        ("Floating Focus & To-Do HUD", "marginalia://hud"),
        ("Open Notes", "marginalia://open/notes"),
        ("Open Tasks", "marginalia://open/tasks"),
    ];

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init_hr.is_ok();

        let outcome = (|| -> Result<(), String> {
            let dest_list: ICustomDestinationList =
                CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)
                    .map_err(|err| format!("DestinationList init failed: {err}"))?;

            let mut max_slots: u32 = 0;
            let _removed: IObjectArray = dest_list
                .BeginList(&mut max_slots)
                .map_err(|err| format!("BeginList failed: {err}"))?;

            let collection: IObjectCollection =
                CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)
                    .map_err(|err| format!("ObjectCollection init failed: {err}"))?;

            let exe_w = to_wide(&exe_str);
            for (title, arg) in tasks {
                let link: IShellLinkW =
                    CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
                        .map_err(|err| format!("ShellLink init failed: {err}"))?;
                let arg_w = to_wide(arg);
                let desc_w = to_wide(title);
                link.SetPath(PCWSTR(exe_w.as_ptr()))
                    .map_err(|e| format!("SetPath failed: {e}"))?;
                link.SetArguments(PCWSTR(arg_w.as_ptr()))
                    .map_err(|e| format!("SetArguments failed: {e}"))?;
                link.SetDescription(PCWSTR(desc_w.as_ptr()))
                    .map_err(|e| format!("SetDescription failed: {e}"))?;
                let _ = link.SetIconLocation(PCWSTR(exe_w.as_ptr()), 0);

                let store: IPropertyStore = link
                    .cast()
                    .map_err(|e| format!("IPropertyStore cast failed: {e}"))?;
                let pv = PROPVARIANT::from(title);
                store
                    .SetValue(&PKEY_TITLE, &pv)
                    .map_err(|e| format!("SetValue PKEY_TITLE failed: {e}"))?;
                store
                    .Commit()
                    .map_err(|e| format!("PropertyStore Commit failed: {e}"))?;

                collection
                    .AddObject(&link)
                    .map_err(|e| format!("AddObject failed: {e}"))?;
            }

            let tasks_array: IObjectArray = collection
                .cast()
                .map_err(|e| format!("IObjectArray cast failed: {e}"))?;
            dest_list
                .AddUserTasks(&tasks_array)
                .map_err(|e| format!("AddUserTasks failed: {e}"))?;
            dest_list
                .CommitList()
                .map_err(|e| format!("CommitList failed: {e}"))?;
            Ok(())
        })();

        if should_uninit {
            CoUninitialize();
        }
        outcome
    }
}

#[cfg(not(target_os = "windows"))]
pub fn register_windows_jump_list() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_marginalia_deep_link_routes_and_actions() {
        assert_eq!(
            parse_marginalia_deep_link("marginalia://spotlight"),
            Some(DeepLinkAction::Spotlight)
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://snip"),
            Some(DeepLinkAction::ScreenSnip)
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://hud"),
            Some(DeepLinkAction::FocusHud)
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://bunny"),
            Some(DeepLinkAction::Bunny)
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://micro-review?deckId=d123"),
            Some(DeepLinkAction::MicroReview {
                deck_id: Some("d123".to_string())
            })
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://open/notes/abc"),
            Some(DeepLinkAction::Navigate {
                path: "/notes/abc".to_string()
            })
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://tasks"),
            Some(DeepLinkAction::Navigate {
                path: "/tasks".to_string()
            })
        );
        assert_eq!(
            parse_marginalia_deep_link("marginalia://capture?text=Hello%20world&title=Clip"),
            Some(DeepLinkAction::QuickCapture {
                text: "Hello world".to_string(),
                title: Some("Clip".to_string())
            })
        );
        assert_eq!(parse_marginalia_deep_link("https://example.com"), None);
    }

    #[test]
    fn extracts_deep_link_from_cli_args() {
        let args = vec![
            "marginalia-desktop.exe".to_string(),
            "--foo".to_string(),
            "marginalia://micro-review".to_string(),
        ];
        assert_eq!(
            extract_deep_link_from_args(&args),
            Some(DeepLinkAction::MicroReview { deck_id: None })
        );
    }
}
