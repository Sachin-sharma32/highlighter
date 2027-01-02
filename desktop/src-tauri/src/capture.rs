use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForegroundAppInfo {
    pub window_title: String,
    pub process_name: String,
    pub app_name: String,
    pub executable_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturePayload {
    pub mode: String, // "highlight" | "ocr"
    pub text: String,
    pub source: ForegroundAppInfo,
    pub captured_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnipPreview {
    pub image_data_url: String,
    pub screen_x: i32,
    pub screen_y: i32,
    pub width: u32,
    pub height: u32,
    pub source: ForegroundAppInfo,
}

#[derive(Debug, Clone)]
pub struct CachedScreenshot {
    pub bgra: Vec<u8>,
    pub screen_x: i32,
    pub screen_y: i32,
    pub width: u32,
    pub height: u32,
    pub source: ForegroundAppInfo,
}

impl Default for ForegroundAppInfo {
    fn default() -> Self {
        Self {
            window_title: "Desktop Capture".to_string(),
            process_name: "desktop".to_string(),
            app_name: "Desktop".to_string(),
            executable_path: None,
        }
    }
}

/// Maps common Windows executable names into friendly human-readable app labels.
pub fn friendly_app_name(process_name: &str) -> String {
    let stem = process_name
        .trim()
        .strip_suffix(".exe")
        .or_else(|| process_name.trim().strip_suffix(".EXE"))
        .unwrap_or(process_name.trim());
    if stem.is_empty() {
        return "Desktop".to_string();
    }

    match stem.to_ascii_lowercase().as_str() {
        "code" | "code - insiders" => "VS Code".to_string(),
        "cursor" => "Cursor".to_string(),
        "antigravity" => "Antigravity".to_string(),
        "winword" => "Microsoft Word".to_string(),
        "excel" => "Microsoft Excel".to_string(),
        "powerpnt" => "Microsoft PowerPoint".to_string(),
        "onenote" => "Microsoft OneNote".to_string(),
        "acrobat" | "acrord32" => "Adobe Acrobat".to_string(),
        "sumatrapdf" => "SumatraPDF".to_string(),
        "foxitpdfreader" | "foxitreader" => "Foxit PDF".to_string(),
        "kindle" => "Kindle".to_string(),
        "calibre" | "ebook-viewer" => "Calibre".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "chrome" => "Google Chrome".to_string(),
        "firefox" => "Firefox".to_string(),
        "brave" => "Brave".to_string(),
        "slack" => "Slack".to_string(),
        "discord" => "Discord".to_string(),
        "notion" => "Notion".to_string(),
        "obsidian" => "Obsidian".to_string(),
        "notepad" => "Notepad".to_string(),
        "notepad++" => "Notepad++".to_string(),
        "windowsterminal" | "wt" => "Windows Terminal".to_string(),
        "powershell" | "pwsh" => "PowerShell".to_string(),
        "vlc" => "VLC Media Player".to_string(),
        "marginalia-desktop" => "Marginalia".to_string(),
        _ => {
            let mut chars = stem.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => "Desktop".to_string(),
            }
        }
    }
}

/// Crops a rectangular region from an uncompressed 4-byte-per-pixel BGRA buffer.
pub fn crop_bgra(
    src: &[u8],
    src_w: u32,
    src_h: u32,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, String> {
    if w == 0 || h == 0 {
        return Err("Selection area is empty".to_string());
    }
    let expected_len = (src_w as usize)
        .checked_mul(src_h as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Screenshot dimensions overflow".to_string())?;
    if src.len() < expected_len {
        return Err("Screenshot buffer is smaller than expected".to_string());
    }
    if x >= src_w || y >= src_h {
        return Err("Selection starts outside screen bounds".to_string());
    }

    let clamped_w = w.min(src_w - x);
    let clamped_h = h.min(src_h - y);
    if clamped_w == 0 || clamped_h == 0 {
        return Err("Selection area is outside screen bounds".to_string());
    }

    let mut out = vec![0u8; (clamped_w as usize) * (clamped_h as usize) * 4];
    let src_stride = (src_w as usize) * 4;
    let dst_stride = (clamped_w as usize) * 4;

    for row in 0..(clamped_h as usize) {
        let src_start = ((y as usize) + row) * src_stride + (x as usize) * 4;
        let dst_start = row * dst_stride;
        out[dst_start..dst_start + dst_stride]
            .copy_from_slice(&src[src_start..src_start + dst_stride]);
    }

    Ok(out)
}

/// Encodes a BGRA buffer as a PNG `data:image/png;base64,...` data URL.
pub fn encode_bgra_to_png_data_url(bgra: &[u8], width: u32, height: u32) -> Result<String, String> {
    let pixel_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| "Image dimensions overflow".to_string())?;
    if bgra.len() < pixel_count * 4 {
        return Err("Invalid BGRA buffer length".to_string());
    }

    // Convert BGRA -> RGB (opaque desktop capture, smaller PNG & faster encoding)
    let mut rgb = Vec::with_capacity(pixel_count * 3);
    for px in bgra[..pixel_count * 4].chunks_exact(4) {
        rgb.push(px[2]); // R
        rgb.push(px[1]); // G
        rgb.push(px[0]); // B
    }

    let mut png_bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|err| format!("PNG header error: {err}"))?;
        writer
            .write_image_data(&rgb)
            .map_err(|err| format!("PNG write error: {err}"))?;
    }

    Ok(format!(
        "data:image/png;base64,{}",
        BASE64_STANDARD.encode(&png_bytes)
    ))
}

pub fn now_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::Path;
    use std::time::{Duration, Instant};
    use windows::core::PWSTR;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HGLOBAL, HWND};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
        OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_C, VK_CONTROL, VK_LSHIFT, VK_MENU, VK_RSHIFT, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetSystemMetrics, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    const CF_UNICODETEXT_FMT: u32 = 13;

    pub fn capture_foreground_app() -> ForegroundAppInfo {
        unsafe {
            let hwnd: HWND = GetForegroundWindow();
            if hwnd.0.is_null() {
                return ForegroundAppInfo::default();
            }

            let title_len = GetWindowTextLengthW(hwnd);
            let window_title = if title_len > 0 {
                let mut buf = vec![0u16; (title_len + 1) as usize];
                let copied = GetWindowTextW(hwnd, &mut buf);
                OsString::from_wide(&buf[..copied as usize])
                    .to_string_lossy()
                    .trim()
                    .to_string()
            } else {
                String::new()
            };

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));

            let executable_path = if pid != 0 {
                OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
                    .ok()
                    .and_then(|handle| {
                        let mut buf = vec![0u16; 1024];
                        let mut size = buf.len() as u32;
                        let ok = QueryFullProcessImageNameW(
                            handle,
                            PROCESS_NAME_WIN32,
                            PWSTR(buf.as_mut_ptr()),
                            &mut size,
                        )
                        .is_ok();
                        let _ = CloseHandle(handle);
                        if ok && size > 0 {
                            Some(
                                OsString::from_wide(&buf[..size as usize])
                                    .to_string_lossy()
                                    .to_string(),
                            )
                        } else {
                            None
                        }
                    })
            } else {
                None
            };

            let process_name = executable_path
                .as_deref()
                .and_then(|p| Path::new(p).file_name())
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "desktop".to_string());

            let app_name = friendly_app_name(&process_name);
            let final_title = if window_title.is_empty() {
                app_name.clone()
            } else {
                window_title
            };

            ForegroundAppInfo {
                window_title: final_title,
                process_name,
                app_name,
                executable_path,
            }
        }
    }

    fn read_clipboard_text() -> Option<String> {
        unsafe {
            for _ in 0..6 {
                if OpenClipboard(None).is_ok() {
                    let result = GetClipboardData(CF_UNICODETEXT_FMT).ok().and_then(|handle| {
                        if handle.0.is_null() {
                            return None;
                        }
                        let ptr = GlobalLock(HGLOBAL(handle.0)) as *const u16;
                        if ptr.is_null() {
                            return None;
                        }
                        let mut len = 0usize;
                        while *ptr.add(len) != 0 {
                            len += 1;
                        }
                        let slice = std::slice::from_raw_parts(ptr, len);
                        let text = String::from_utf16_lossy(slice);
                        let _ = GlobalUnlock(HGLOBAL(handle.0));
                        Some(text)
                    });
                    let _ = CloseClipboard();
                    return result;
                }
                std::thread::sleep(Duration::from_millis(12));
            }
            None
        }
    }

    fn write_clipboard_text(text: &str) {
        unsafe {
            let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
            let byte_len = wide.len() * std::mem::size_of::<u16>();

            for _ in 0..6 {
                if OpenClipboard(None).is_ok() {
                    let _ = EmptyClipboard();
                    if let Ok(hmem) = GlobalAlloc(GMEM_MOVEABLE, byte_len) {
                        let ptr = GlobalLock(hmem) as *mut u16;
                        if !ptr.is_null() {
                            std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                            let _ = GlobalUnlock(hmem);
                            let _ = SetClipboardData(CF_UNICODETEXT_FMT, Some(HANDLE(hmem.0)));
                        }
                    }
                    let _ = CloseClipboard();
                    return;
                }
                std::thread::sleep(Duration::from_millis(12));
            }
        }
    }

    fn key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if key_up {
                        KEYEVENTF_KEYUP
                    } else {
                        Default::default()
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn send_ctrl_c() {
        unsafe {
            // Release hotkey modifiers (Shift/Alt) before sending Ctrl+C so target apps
            // interpret a clean Copy rather than Ctrl+Shift+C.
            let release_modifiers = [
                key_input(VK_SHIFT, true),
                key_input(VK_LSHIFT, true),
                key_input(VK_RSHIFT, true),
                key_input(VK_MENU, true),
            ];
            SendInput(
                &release_modifiers,
                std::mem::size_of::<INPUT>() as i32,
            );
            std::thread::sleep(Duration::from_millis(25));

            let copy_chord = [
                key_input(VK_CONTROL, false),
                key_input(VK_C, false),
                key_input(VK_C, true),
                key_input(VK_CONTROL, true),
            ];
            SendInput(&copy_chord, std::mem::size_of::<INPUT>() as i32);
        }
    }

    pub fn capture_selected_text() -> String {
        let previous_text = read_clipboard_text();
        let before_seq = unsafe { GetClipboardSequenceNumber() };

        send_ctrl_c();

        let deadline = Instant::now() + Duration::from_millis(260);
        let mut changed = false;
        while Instant::now() < deadline {
            let current_seq = unsafe { GetClipboardSequenceNumber() };
            if current_seq != before_seq {
                changed = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(16));
        }

        if changed {
            let captured = read_clipboard_text().unwrap_or_default();
            if let Some(prev) = previous_text {
                if prev != captured {
                    write_clipboard_text(&prev);
                }
            }
            captured.trim().to_string()
        } else {
            // If the active app ignored Ctrl+C (or user already copied text manually),
            // gracefully fall back to the existing clipboard text so Quick Capture stays helpful.
            previous_text.unwrap_or_default().trim().to_string()
        }
    }

    pub fn capture_virtual_screen(source: ForegroundAppInfo) -> Result<CachedScreenshot, String> {
        unsafe {
            let screen_x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let screen_y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);

            if width <= 0 || height <= 0 {
                return Err("Could not read virtual screen dimensions".to_string());
            }

            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return Err("Failed to acquire desktop device context".to_string());
            }

            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                ReleaseDC(None, screen_dc);
                return Err("Failed to create memory device context".to_string());
            }

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // Top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };

            let mut bits_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
            let hbitmap = CreateDIBSection(
                Some(mem_dc),
                &bmi,
                DIB_RGB_COLORS,
                &mut bits_ptr,
                None,
                0,
            )
            .map_err(|err| {
                let _ = DeleteDC(mem_dc);
                ReleaseDC(None, screen_dc);
                format!("Failed to allocate DIB section: {err}")
            })?;

            if bits_ptr.is_null() {
                let _ = DeleteObject(hbitmap.into());
                let _ = DeleteDC(mem_dc);
                ReleaseDC(None, screen_dc);
                return Err("DIB section pixel buffer was null".to_string());
            }

            let prev_obj = SelectObject(mem_dc, hbitmap.into());
            let blt_result = BitBlt(
                mem_dc,
                0,
                0,
                width,
                height,
                Some(screen_dc),
                screen_x,
                screen_y,
                SRCCOPY,
            );

            let byte_len = (width as usize) * (height as usize) * 4;
            let bgra = if blt_result.is_ok() {
                std::slice::from_raw_parts(bits_ptr as *const u8, byte_len).to_vec()
            } else {
                Vec::new()
            };

            SelectObject(mem_dc, prev_obj);
            let _ = DeleteObject(hbitmap.into());
            let _ = DeleteDC(mem_dc);
            ReleaseDC(None, screen_dc);

            if blt_result.is_err() || bgra.is_empty() {
                return Err("Failed to capture screen pixels".to_string());
            }

            Ok(CachedScreenshot {
                bgra,
                screen_x,
                screen_y,
                width: width as u32,
                height: height as u32,
                source,
            })
        }
    }

    pub fn run_windows_ocr(bgra: &[u8], width: u32, height: u32) -> Result<String, String> {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|err| {
            format!("Windows OCR engine unavailable (check Windows language pack): {err}")
        })?;

        let writer = DataWriter::new().map_err(|err| format!("OCR DataWriter failed: {err}"))?;
        writer
            .WriteBytes(bgra)
            .map_err(|err| format!("OCR buffer write failed: {err}"))?;
        let ibuffer = writer
            .DetachBuffer()
            .map_err(|err| format!("OCR buffer detach failed: {err}"))?;

        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
            &ibuffer,
            BitmapPixelFormat::Bgra8,
            width as i32,
            height as i32,
        )
        .map_err(|err| format!("OCR bitmap creation failed: {err}"))?;

        let ocr_result = engine
            .RecognizeAsync(&bitmap)
            .map_err(|err| format!("OCR start failed: {err}"))?
            .join()
            .map_err(|err| format!("OCR recognition failed: {err}"))?;

        let lines = ocr_result
            .Lines()
            .map_err(|err| format!("OCR lines error: {err}"))?;

        let mut extracted_lines = Vec::new();
        for i in 0..lines.Size().unwrap_or(0) {
            if let Ok(line) = lines.GetAt(i) {
                if let Ok(text) = line.Text() {
                    let s = text.to_string();
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        extracted_lines.push(trimmed.to_string());
                    }
                }
            }
        }

        if extracted_lines.is_empty() {
            let fallback = ocr_result
                .Text()
                .map(|t| t.to_string().trim().to_string())
                .unwrap_or_default();
            return Ok(fallback);
        }

        Ok(extracted_lines.join("\n"))
    }
}

#[cfg(not(target_os = "windows"))]
mod win_impl {
    use super::*;

    pub fn capture_foreground_app() -> ForegroundAppInfo {
        ForegroundAppInfo::default()
    }

    pub fn capture_selected_text() -> String {
        String::new()
    }

    pub fn capture_virtual_screen(_source: ForegroundAppInfo) -> Result<CachedScreenshot, String> {
        Err("Screen snip OCR is only supported on Windows".to_string())
    }

    pub fn run_windows_ocr(_bgra: &[u8], _width: u32, _height: u32) -> Result<String, String> {
        Err("Windows.Media.Ocr is only supported on Windows".to_string())
    }
}

pub use win_impl::{
    capture_foreground_app, capture_selected_text, capture_virtual_screen, run_windows_ocr,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_common_windows_apps_to_friendly_names() {
        assert_eq!(friendly_app_name("Code.exe"), "VS Code");
        assert_eq!(friendly_app_name("WINWORD.EXE"), "Microsoft Word");
        assert_eq!(friendly_app_name("Acrobat.exe"), "Adobe Acrobat");
        assert_eq!(friendly_app_name("SumatraPDF.exe"), "SumatraPDF");
        assert_eq!(friendly_app_name("Kindle.exe"), "Kindle");
        assert_eq!(friendly_app_name("slack.exe"), "Slack");
        assert_eq!(friendly_app_name("customapp.exe"), "Customapp");
        assert_eq!(friendly_app_name(""), "Desktop");
    }

    #[test]
    fn crops_bgra_region_accurately() {
        // 3x2 image where pixel (x, y) has bytes [x, y, 0, 255]
        let mut src = Vec::new();
        for y in 0..2u8 {
            for x in 0..3u8 {
                src.extend_from_slice(&[x, y, 0, 255]);
            }
        }
        let cropped = crop_bgra(&src, 3, 2, 1, 0, 2, 2).expect("valid crop");
        assert_eq!(cropped.len(), 2 * 2 * 4);
        // Row 0: (1,0), (2,0)
        assert_eq!(&cropped[0..4], &[1, 0, 0, 255]);
        assert_eq!(&cropped[4..8], &[2, 0, 0, 255]);
        // Row 1: (1,1), (2,1)
        assert_eq!(&cropped[8..12], &[1, 1, 0, 255]);
        assert_eq!(&cropped[12..16], &[2, 1, 0, 255]);
    }

    #[test]
    fn rejects_empty_or_out_of_bounds_crop() {
        let src = vec![0u8; 4 * 4 * 4];
        assert!(crop_bgra(&src, 4, 4, 0, 0, 0, 2).is_err());
        assert!(crop_bgra(&src, 4, 4, 4, 0, 1, 1).is_err());
    }

    #[test]
    fn encodes_bgra_to_valid_png_data_url() {
        let bgra = vec![255u8, 128, 64, 255, 10, 20, 30, 255];
        let url = encode_bgra_to_png_data_url(&bgra, 2, 1).expect("png encoding");
        assert!(url.starts_with("data:image/png;base64,"));
        assert!(url.len() > 40);
    }
}
