/// Computes elapsed idle seconds from raw Win32 tick counters using wrapping arithmetic
/// so 49.7-day `GetTickCount` rollovers stay accurate.
pub fn elapsed_idle_seconds(now_tick_ms: u32, last_input_tick_ms: u32) -> u64 {
    let elapsed_ms = now_tick_ms.wrapping_sub(last_input_tick_ms);
    (elapsed_ms / 1000) as u64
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

#[cfg(test)]
mod tests {
    use super::elapsed_idle_seconds;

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
}
