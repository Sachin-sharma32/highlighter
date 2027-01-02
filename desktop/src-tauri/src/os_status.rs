/// Computes elapsed idle seconds from raw Win32 tick counters using wrapping arithmetic
/// so 49.7-day `GetTickCount` rollovers stay accurate.
pub fn elapsed_idle_seconds(now_tick_ms: u32, last_input_tick_ms: u32) -> u64 {
    let elapsed_ms = now_tick_ms.wrapping_sub(last_input_tick_ms);
    (elapsed_ms / 1000) as u64
}

/// Rectangular bounds in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PhysicalRectPx {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Computes the exact bottom-right window origin inside a monitor's work area,
/// clamping to the work area origin so the window stays on-screen at every DPI scale.
pub fn compute_bottom_right_origin(
    area: PhysicalRectPx,
    win_width: i32,
    win_height: i32,
    margin_right_px: i32,
    margin_bottom_px: i32,
) -> (i32, i32) {
    let raw_x = area.x + area.width - win_width - margin_right_px;
    let raw_y = area.y + area.height - win_height - margin_bottom_px;
    (raw_x.max(area.x), raw_y.max(area.y))
}

/// Computes resized Focus HUD position anchored to the right edge (and bottom edge
/// when the HUD sits in the lower half of the work area, or top edge otherwise)
/// so expanding from pill -> controls -> tasks never overflows off-screen.
pub fn compute_anchored_hud_origin(
    area: PhysicalRectPx,
    current: PhysicalRectPx,
    new_width: i32,
    new_height: i32,
) -> (i32, i32) {
    let current_right = current.x + current.width;
    let raw_x = current_right - new_width;

    let current_center_y = current.y + current.height / 2;
    let area_center_y = area.y + area.height / 2;
    let raw_y = if current_center_y >= area_center_y {
        // Lower half: keep bottom edge stationary so the HUD expands upward.
        (current.y + current.height) - new_height
    } else {
        // Upper half: keep top edge stationary so the HUD expands downward.
        current.y
    };

    let max_x = (area.x + area.width - new_width).max(area.x);
    let max_y = (area.y + area.height - new_height).max(area.y);
    (raw_x.clamp(area.x, max_x), raw_y.clamp(area.y, max_y))
}

/// Maps a Focus HUD display mode to its logical `(width, height)` dimensions.
pub fn focus_hud_dimensions(mode: &str) -> (f64, f64) {
    match mode {
        "controls" => (276.0, 42.0),
        "tasks" => (320.0, 400.0),
        _ => (96.0, 36.0),
    }
}

#[cfg(target_os = "windows")]
pub fn get_system_idle_seconds() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    unsafe {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut info).as_bool() {
            let now = GetTickCount();
            elapsed_idle_seconds(now, info.dwTime)
        } else {
            0
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_system_idle_seconds() -> u64 {
    0
}

/// Shows a window without stealing keyboard focus from the user's active app.
#[cfg(target_os = "windows")]
pub fn show_window_no_activate(window: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(raw_hwnd.0), SW_SHOWNOACTIVATE);
        }
    } else {
        let _ = window.show();
    }
}

#[cfg(not(target_os = "windows"))]
pub fn show_window_no_activate(window: &tauri::WebviewWindow) {
    let _ = window.show();
}

#[cfg(test)]
mod tests {
    use super::{
        compute_anchored_hud_origin, compute_bottom_right_origin, elapsed_idle_seconds,
        focus_hud_dimensions, PhysicalRectPx,
    };

    #[test]
    fn computes_idle_seconds_accurately() {
        assert_eq!(elapsed_idle_seconds(10_000, 10_000), 0);
        assert_eq!(elapsed_idle_seconds(310_000, 10_000), 300);
    }

    #[test]
    fn handles_u32_tick_count_wraparound() {
        // 5 seconds past u32::MAX rollover
        assert_eq!(elapsed_idle_seconds(3_000, u32::MAX - 1_999), 5);
    }

    #[test]
    fn places_bunny_flush_against_right_edge_of_work_area() {
        let area = PhysicalRectPx {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let (x, y) = compute_bottom_right_origin(area, 450, 238, 0, 0);
        assert_eq!(x + 450, 1920);
        assert_eq!(y + 238, 1032);
    }

    #[test]
    fn expands_focus_hud_leftward_and_upward_in_bottom_right_corner() {
        let area = PhysicalRectPx {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let pill = PhysicalRectPx {
            x: 1808,
            y: 984,
            width: 96,
            height: 36,
        };

        // Expand pill -> controls: right & bottom stay locked
        let (cx, cy) = compute_anchored_hud_origin(area, pill, 276, 42);
        assert_eq!(cx + 276, 1904);
        assert_eq!(cy + 42, 1020);

        // Expand controls -> tasks: expands upward & leftward cleanly inside work area
        let controls = PhysicalRectPx {
            x: cx,
            y: cy,
            width: 276,
            height: 42,
        };
        let (tx, ty) = compute_anchored_hud_origin(area, controls, 320, 400);
        assert_eq!(tx + 320, 1904);
        assert_eq!(ty + 400, 1020);
    }

    #[test]
    fn expands_focus_hud_downward_when_parked_near_top() {
        let area = PhysicalRectPx {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let top_controls = PhysicalRectPx {
            x: 1620,
            y: 20,
            width: 276,
            height: 42,
        };
        let (tx, ty) = compute_anchored_hud_origin(area, top_controls, 320, 400);
        assert_eq!(tx + 320, 1896);
        assert_eq!(ty, 20);
    }

    #[test]
    fn clamps_hud_inside_work_area_when_near_left_edge() {
        let area = PhysicalRectPx {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let left_pill = PhysicalRectPx {
            x: 12,
            y: 980,
            width: 96,
            height: 36,
        };
        let (cx, cy) = compute_anchored_hud_origin(area, left_pill, 276, 42);
        assert_eq!(cx, 0);
        assert_eq!(cy + 42, 1016);
    }

    #[test]
    fn maps_focus_hud_modes_to_expected_sizes() {
        assert_eq!(focus_hud_dimensions("pill"), (96.0, 36.0));
        assert_eq!(focus_hud_dimensions("controls"), (276.0, 42.0));
        assert_eq!(focus_hud_dimensions("tasks"), (320.0, 400.0));
        assert_eq!(focus_hud_dimensions("unknown"), (96.0, 36.0));
    }
}
