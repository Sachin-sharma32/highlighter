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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromeProfileInfo {
    pub directory: String,
    pub name: String,
    pub email: Option<String>,
    pub is_last_used: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromeProfilesResponse {
    pub installed: bool,
    pub executable_path: Option<String>,
    pub active_profile: Option<String>,
    pub profiles: Vec<ChromeProfileInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromeLaunchResult {
    pub profile_directory: String,
    pub profile_name: String,
}

/// Validates a Chrome `--profile-directory` name (single safe segment, no traversal).
pub fn is_safe_chrome_profile_dir(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return false;
    }
    if trimmed == "." || trimmed == ".." {
        return false;
    }
    !trimmed.contains('/') && !trimmed.contains('\\') && !trimmed.contains('\0')
}

/// Parses Chrome's `User Data/Local State` JSON to determine the user's active
/// (last-used) profile directory and list all non-guest Chrome profiles.
pub fn parse_chrome_local_state(raw_json: &str) -> (String, Vec<ChromeProfileInfo>) {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return (
            "Default".to_string(),
            vec![ChromeProfileInfo {
                directory: "Default".to_string(),
                name: "Default".to_string(),
                email: None,
                is_last_used: true,
            }],
        );
    };

    let profile_obj = root.get("profile");
    let last_used = profile_obj
        .and_then(|p| p.get("last_used"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| is_safe_chrome_profile_dir(s))
        .map(ToString::to_string)
        .or_else(|| {
            profile_obj
                .and_then(|p| p.get("last_active_profiles"))
                .and_then(|v| v.as_array())
                .and_then(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str())
                        .map(str::trim)
                        .find(|s| is_safe_chrome_profile_dir(s))
                })
                .map(ToString::to_string)
        })
        .unwrap_or_else(|| "Default".to_string());

    let mut profiles: Vec<ChromeProfileInfo> = Vec::new();
    if let Some(cache) = profile_obj
        .and_then(|p| p.get("info_cache"))
        .and_then(|v| v.as_object())
    {
        for (dir, meta) in cache {
            if !is_safe_chrome_profile_dir(dir) {
                continue;
            }
            let lower = dir.to_ascii_lowercase();
            if lower == "guest profile" || lower == "system profile" {
                continue;
            }
            let name = meta
                .get("name")
                .and_then(|v| v.as_str())
                .or_else(|| meta.get("gaia_name").and_then(|v| v.as_str()))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(dir)
                .to_string();
            let email = meta
                .get("user_name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            profiles.push(ChromeProfileInfo {
                directory: dir.clone(),
                name,
                email,
                is_last_used: dir == &last_used,
            });
        }
    }

    if profiles.is_empty() {
        profiles.push(ChromeProfileInfo {
            directory: last_used.clone(),
            name: last_used.clone(),
            email: None,
            is_last_used: true,
        });
    } else {
        profiles.sort_by(|a, b| {
            b.is_last_used
                .cmp(&a.is_last_used)
                .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
        });
    }

    (last_used, profiles)
}

#[cfg(target_os = "windows")]
fn find_chrome_executable() -> Option<std::path::PathBuf> {
    use std::path::PathBuf;

    let mut candidates: Vec<PathBuf> = Vec::new();
    for env_key in ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"] {
        if let Ok(base) = std::env::var(env_key) {
            if !base.trim().is_empty() {
                candidates.push(
                    PathBuf::from(base)
                        .join("Google")
                        .join("Chrome")
                        .join("Application")
                        .join("chrome.exe"),
                );
            }
        }
    }
    candidates.push(PathBuf::from(
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ));
    candidates.push(PathBuf::from(
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ));

    for path in candidates {
        if path.is_file() {
            return Some(path);
        }
    }

    // Fallback: inspect Windows App Paths registry for custom Chrome installs.
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
    };

    let subkey: Vec<u16> = std::ffi::OsStr::new(
        r"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
    )
    .encode_wide()
    .chain(std::iter::once(0))
    .collect();

    for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let mut buf: Vec<u16> = vec![0; 1024];
        let mut size_bytes = (buf.len() * 2) as u32;
        let status = unsafe {
            RegGetValueW(
                root,
                PCWSTR(subkey.as_ptr()),
                PCWSTR::null(),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr() as *mut core::ffi::c_void),
                Some(&mut size_bytes),
            )
        };
        if status.is_ok() && size_bytes >= 2 {
            let len = (size_bytes as usize / 2).saturating_sub(1);
            let s = String::from_utf16_lossy(&buf[..len])
                .trim()
                .trim_matches('"')
                .to_string();
            let p = PathBuf::from(s);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    None
}

#[cfg(target_os = "windows")]
fn read_chrome_local_state_file() -> Option<String> {
    let local_app_data = std::env::var("LocalAppData").ok()?;
    let path = std::path::PathBuf::from(local_app_data)
        .join("Google")
        .join("Chrome")
        .join("User Data")
        .join("Local State");
    std::fs::read_to_string(path).ok()
}

#[cfg(target_os = "windows")]
pub fn get_chrome_profiles_info() -> ChromeProfilesResponse {
    let exe = find_chrome_executable();
    let (active, profiles) = match read_chrome_local_state_file() {
        Some(raw) => parse_chrome_local_state(&raw),
        None => (
            "Default".to_string(),
            vec![ChromeProfileInfo {
                directory: "Default".to_string(),
                name: "Default".to_string(),
                email: None,
                is_last_used: true,
            }],
        ),
    };

    ChromeProfilesResponse {
        installed: exe.is_some(),
        executable_path: exe.map(|p| p.to_string_lossy().to_string()),
        active_profile: Some(active),
        profiles,
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_chrome_profiles_info() -> ChromeProfilesResponse {
    ChromeProfilesResponse {
        installed: false,
        executable_path: None,
        active_profile: None,
        profiles: Vec::new(),
    }
}

#[cfg(target_os = "windows")]
pub fn launch_chrome_with_profile(
    profile_directory: Option<String>,
    url: Option<String>,
) -> Result<ChromeLaunchResult, String> {
    let exe = find_chrome_executable().ok_or_else(|| {
        "Google Chrome was not found on this PC. Install Chrome or open links in your default browser.".to_string()
    })?;

    let (default_active, profiles) = match read_chrome_local_state_file() {
        Some(raw) => parse_chrome_local_state(&raw),
        None => ("Default".to_string(), Vec::new()),
    };

    let chosen_dir = match profile_directory {
        Some(ref dir) if !dir.trim().is_empty() => {
            let trimmed = dir.trim();
            if !is_safe_chrome_profile_dir(trimmed) {
                return Err("Invalid Chrome profile directory.".to_string());
            }
            trimmed.to_string()
        }
        _ => default_active,
    };

    let chosen_name = profiles
        .iter()
        .find(|p| p.directory == chosen_dir)
        .map(|p| p.name.clone())
        .unwrap_or_else(|| chosen_dir.clone());

    let mut cmd = std::process::Command::new(&exe);
    cmd.arg(format!("--profile-directory={chosen_dir}"));
    cmd.arg("--new-window");

    if let Some(raw_url) = url {
        let trimmed = raw_url.trim();
        if !trimmed.is_empty() {
            let lower = trimmed.to_ascii_lowercase();
            if !(lower.starts_with("https://") || lower.starts_with("http://")) {
                return Err("Only http:// and https:// URLs can be opened in Chrome.".to_string());
            }
            cmd.arg(trimmed);
        }
    }

    cmd.spawn()
        .map_err(|err| format!("Could not launch Google Chrome: {err}"))?;

    Ok(ChromeLaunchResult {
        profile_directory: chosen_dir,
        profile_name: chosen_name,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn launch_chrome_with_profile(
    _profile_directory: Option<String>,
    _url: Option<String>,
) -> Result<ChromeLaunchResult, String> {
    Err("Chrome profile launcher is only available in the Windows desktop app.".to_string())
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

    #[test]
    fn parses_chrome_local_state_profiles_and_active_selection() {
        let sample = r#"{
            "profile": {
                "last_used": "Profile 2",
                "info_cache": {
                    "Default": { "name": "Personal", "user_name": "me@example.com" },
                    "Profile 2": { "name": "Work", "user_name": "work@example.com" },
                    "Guest Profile": { "name": "Guest" }
                }
            }
        }"#;
        let (active, profiles) = parse_chrome_local_state(sample);
        assert_eq!(active, "Profile 2");
        assert_eq!(profiles.len(), 2);
        assert_eq!(profiles[0].directory, "Profile 2");
        assert_eq!(profiles[0].name, "Work");
        assert!(profiles[0].is_last_used);
        assert_eq!(profiles[1].directory, "Default");
        assert!(!profiles[1].is_last_used);
    }

    #[test]
    fn rejects_unsafe_chrome_profile_directory_names() {
        assert!(is_safe_chrome_profile_dir("Default"));
        assert!(is_safe_chrome_profile_dir("Profile 1"));
        assert!(!is_safe_chrome_profile_dir(""));
        assert!(!is_safe_chrome_profile_dir(".."));
        assert!(!is_safe_chrome_profile_dir("../evil"));
        assert!(!is_safe_chrome_profile_dir("foo\\bar"));
    }
}
