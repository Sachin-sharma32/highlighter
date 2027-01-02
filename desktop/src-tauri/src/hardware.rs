use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemHardware {
    pub cpu_name: String,
    pub cpu_cores: usize,
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub gpu_name: Option<String>,
    pub gpu_vendor: String,
    pub gpu_vram_gb: f64,
    pub free_disk_gb: f64,
    pub has_discrete_gpu: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCompatibility {
    /// "recommended" | "good" | "slower" | "insufficient"
    pub tier: &'static str,
    pub badge: String,
    pub reason: String,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

pub fn classify_gpu_vendor(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.contains("nvidia") || lower.contains("geforce") || lower.contains("rtx") || lower.contains("gtx") || lower.contains("quadro") {
        "nvidia"
    } else if lower.contains("amd") || lower.contains("radeon") {
        "amd"
    } else if lower.contains("intel") || lower.contains("arc") || lower.contains("iris") || lower.contains("uhd") {
        "intel"
    } else if lower.trim().is_empty() {
        "none"
    } else {
        "other"
    }
}

pub fn is_likely_discrete_gpu(vendor: &str, name: &str, vram_gb: f64) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.contains("microsoft basic") || lower.contains("warp") || lower.contains("software") {
        return false;
    }
    if vendor == "nvidia" && vram_gb >= 1.5 {
        return true;
    }
    if vendor == "amd" && vram_gb >= 2.0 && !lower.contains("radeon(tm) graphics") {
        return true;
    }
    if vendor == "intel" && lower.contains("arc") && vram_gb >= 3.0 {
        return true;
    }
    vram_gb >= 3.5
}

/// Evaluates how well a given local TTS model fits the detected Windows PC.
pub fn score_model_compatibility(
    model_id: &str,
    required_disk_gb: f64,
    hw: &SystemHardware,
) -> ModelCompatibility {
    if hw.free_disk_gb > 0.0 && hw.free_disk_gb < required_disk_gb {
        return ModelCompatibility {
            tier: "insufficient",
            badge: "Low disk space".to_string(),
            reason: format!(
                "Needs ~{:.1} GB free disk ({:.1} GB available).",
                required_disk_gb, hw.free_disk_gb
            ),
        };
    }

    match model_id {
        "kokoro-82m" => {
            if hw.gpu_vram_gb >= 5.0 && hw.has_discrete_gpu {
                ModelCompatibility {
                    tier: "good",
                    badge: "Fast & lightweight".to_string(),
                    reason: format!(
                        "Runs almost instantly on your {} or CPU (~92 MB quantized).",
                        hw.gpu_name.as_deref().unwrap_or("GPU")
                    ),
                }
            } else {
                ModelCompatibility {
                    tier: "recommended",
                    badge: "Recommended".to_string(),
                    reason: format!(
                        "Best zero-setup fit for {} cores / {:.0} GB RAM (~92 MB quantized).",
                        hw.cpu_cores, hw.total_ram_gb
                    ),
                }
            }
        }
        "orpheus-3b-q4" => {
            if hw.has_discrete_gpu && hw.gpu_vram_gb >= 4.5 && hw.total_ram_gb >= 8.0 {
                ModelCompatibility {
                    tier: "recommended",
                    badge: "Recommended".to_string(),
                    reason: format!(
                        "Great match for your {} ({:.1} GB VRAM) with full emotion tags.",
                        hw.gpu_name.as_deref().unwrap_or("GPU"),
                        hw.gpu_vram_gb
                    ),
                }
            } else if hw.has_discrete_gpu && hw.gpu_vram_gb >= 3.0 && hw.total_ram_gb >= 8.0 {
                ModelCompatibility {
                    tier: "good",
                    badge: "Good fit".to_string(),
                    reason: format!(
                        "Fits {:.1} GB VRAM with partial offload; short sentences stay responsive.",
                        hw.gpu_vram_gb
                    ),
                }
            } else if hw.total_ram_gb >= 8.0 {
                ModelCompatibility {
                    tier: "slower",
                    badge: "Slower on this PC".to_string(),
                    reason: format!(
                        "No ≥4 GB discrete GPU detected; CPU generation runs slower than real time ({:.0} GB RAM).",
                        hw.total_ram_gb
                    ),
                }
            } else {
                ModelCompatibility {
                    tier: "insufficient",
                    badge: "Low RAM".to_string(),
                    reason: format!(
                        "Needs ≥8 GB RAM (detected {:.1} GB RAM).",
                        hw.total_ram_gb
                    ),
                }
            }
        }
        "orpheus-3b-q8" => {
            if hw.has_discrete_gpu && hw.gpu_vram_gb >= 7.5 && hw.total_ram_gb >= 12.0 {
                ModelCompatibility {
                    tier: "recommended",
                    badge: "Recommended".to_string(),
                    reason: format!(
                        "Highest Orpheus fidelity fits comfortably in {:.1} GB VRAM.",
                        hw.gpu_vram_gb
                    ),
                }
            } else if hw.has_discrete_gpu && hw.gpu_vram_gb >= 5.5 && hw.total_ram_gb >= 12.0 {
                ModelCompatibility {
                    tier: "good",
                    badge: "Good fit".to_string(),
                    reason: format!(
                        "Runs well on {:.1} GB VRAM, though Q4 uses less memory.",
                        hw.gpu_vram_gb
                    ),
                }
            } else if hw.total_ram_gb >= 12.0 {
                ModelCompatibility {
                    tier: "slower",
                    badge: "Slower on this PC".to_string(),
                    reason: "Best with ≥8 GB VRAM; prefer Orpheus Q4 or Kokoro on this PC.".to_string(),
                }
            } else {
                ModelCompatibility {
                    tier: "insufficient",
                    badge: "Needs more VRAM/RAM".to_string(),
                    reason: format!(
                        "Needs ≥6 GB VRAM or ≥12 GB RAM (detected {:.1} GB VRAM, {:.1} GB RAM).",
                        hw.gpu_vram_gb, hw.total_ram_gb
                    ),
                }
            }
        }
        "f5-tts" => {
            if hw.has_discrete_gpu && hw.gpu_vendor == "nvidia" && hw.gpu_vram_gb >= 5.5 && hw.total_ram_gb >= 12.0 {
                ModelCompatibility {
                    tier: "recommended",
                    badge: "Recommended".to_string(),
                    reason: format!(
                        "CUDA-accelerated voice & emotion cloning runs fast on {}.",
                        hw.gpu_name.as_deref().unwrap_or("your NVIDIA GPU")
                    ),
                }
            } else if hw.has_discrete_gpu && hw.gpu_vram_gb >= 3.5 && hw.total_ram_gb >= 8.0 {
                ModelCompatibility {
                    tier: "good",
                    badge: "Good fit".to_string(),
                    reason: if hw.gpu_vendor == "nvidia" {
                        format!("Runs on {} ({:.1} GB VRAM); slightly slower on long paragraphs.", hw.gpu_name.as_deref().unwrap_or("GPU"), hw.gpu_vram_gb)
                    } else {
                        "Uses CPU PyTorch on non-NVIDIA GPUs; usable for short clips, slower on books.".to_string()
                    },
                }
            } else if hw.total_ram_gb >= 12.0 {
                ModelCompatibility {
                    tier: "slower",
                    badge: "Slower on this PC".to_string(),
                    reason: "Flow-matching diffusion without CUDA runs significantly slower on CPU.".to_string(),
                }
            } else {
                ModelCompatibility {
                    tier: "insufficient",
                    badge: "Needs more VRAM/RAM".to_string(),
                    reason: format!(
                        "Needs ≥12 GB RAM or CUDA GPU (detected {:.1} GB VRAM, {:.1} GB RAM).",
                        hw.gpu_vram_gb, hw.total_ram_gb
                    ),
                }
            }
        }
        _ => ModelCompatibility {
            tier: "good",
            badge: "Available".to_string(),
            reason: "Compatible with this device.".to_string(),
        },
    }
}

#[cfg(target_os = "windows")]
fn read_cpu_name() -> String {
    use windows::core::w;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ, REG_VALUE_TYPE,
    };

    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            w!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0"),
            Some(0),
            KEY_READ,
            &mut hkey,
        )
        .is_err()
        {
            return "Unknown CPU".to_string();
        }

        let mut buf = vec![0u16; 256];
        let mut byte_len = (buf.len() * 2) as u32;
        let mut value_type = REG_VALUE_TYPE::default();
        let status = RegQueryValueExW(
            hkey,
            w!("ProcessorNameString"),
            None,
            Some(&mut value_type),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut byte_len),
        );
        let _ = RegCloseKey(hkey);

        if status.is_ok() && byte_len >= 2 {
            let char_len = (byte_len as usize / 2).min(buf.len());
            let name = String::from_utf16_lossy(&buf[..char_len])
                .trim_end_matches('\0')
                .trim()
                .to_string();
            if !name.is_empty() {
                return name;
            }
        }
        "Unknown CPU".to_string()
    }
}

#[cfg(target_os = "windows")]
fn read_ram_gb() -> (f64, f64) {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    unsafe {
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut status).is_ok() {
            let total = status.ullTotalPhys as f64 / (1024.0 * 1024.0 * 1024.0);
            let avail = status.ullAvailPhys as f64 / (1024.0 * 1024.0 * 1024.0);
            (round1(total), round1(avail))
        } else {
            (0.0, 0.0)
        }
    }
}

#[cfg(target_os = "windows")]
fn read_best_gpu() -> (Option<String>, String, f64, bool) {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return (None, "none".to_string(), 0.0, false);
        };

        let mut best: Option<(String, String, f64, bool)> = None;
        let mut idx = 0u32;
        while let Ok(adapter) = factory.EnumAdapters1(idx) {
            idx += 1;
            let Ok(desc) = adapter.GetDesc1() else {
                continue;
            };
            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }
            let end = desc
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(desc.Description.len());
            let name = String::from_utf16_lossy(&desc.Description[..end])
                .trim()
                .to_string();
            if name.is_empty() {
                continue;
            }
            let vram_gb = round1(desc.DedicatedVideoMemory as f64 / (1024.0 * 1024.0 * 1024.0));
            let vendor = classify_gpu_vendor(&name).to_string();
            let discrete = is_likely_discrete_gpu(&vendor, &name, vram_gb);

            let replace = match &best {
                None => true,
                Some((_, _, best_vram, best_disc)) => {
                    (discrete && !best_disc) || (discrete == *best_disc && vram_gb > *best_vram)
                }
            };
            if replace {
                best = Some((name, vendor, vram_gb, discrete));
            }
        }

        match best {
            Some((name, vendor, vram, discrete)) => (Some(name), vendor, vram, discrete),
            None => (None, "none".to_string(), 0.0, false),
        }
    }
}

#[cfg(target_os = "windows")]
fn read_free_disk_gb(path: &Path) -> f64 {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let check_path = if path.exists() {
        path
    } else {
        path.parent().unwrap_or_else(|| Path::new("C:\\"))
    };
    let mut wide: Vec<u16> = check_path.as_os_str().encode_wide().collect();
    wide.push(0);

    unsafe {
        let mut free_avail: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free: u64 = 0;
        if GetDiskFreeSpaceExW(
            PCWSTR(wide.as_ptr()),
            Some(&mut free_avail),
            Some(&mut total_bytes),
            Some(&mut total_free),
        )
        .is_ok()
        {
            round1(free_avail as f64 / (1024.0 * 1024.0 * 1024.0))
        } else {
            0.0
        }
    }
}

#[cfg(target_os = "windows")]
pub fn detect_system_hardware(storage_dir: &Path) -> SystemHardware {
    let cpu_name = read_cpu_name();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let (total_ram_gb, available_ram_gb) = read_ram_gb();
    let (gpu_name, gpu_vendor, gpu_vram_gb, has_discrete_gpu) = read_best_gpu();
    let free_disk_gb = read_free_disk_gb(storage_dir);

    SystemHardware {
        cpu_name,
        cpu_cores,
        total_ram_gb,
        available_ram_gb,
        gpu_name,
        gpu_vendor,
        gpu_vram_gb,
        free_disk_gb,
        has_discrete_gpu,
    }
}

#[cfg(not(target_os = "windows"))]
pub fn detect_system_hardware(_storage_dir: &Path) -> SystemHardware {
    SystemHardware {
        cpu_name: "Unknown CPU".to_string(),
        cpu_cores: std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1),
        total_ram_gb: 0.0,
        available_ram_gb: 0.0,
        gpu_name: None,
        gpu_vendor: "none".to_string(),
        gpu_vram_gb: 0.0,
        free_disk_gb: 0.0,
        has_discrete_gpu: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_hw(gpu_name: Option<&str>, vram: f64, ram: f64, disk: f64) -> SystemHardware {
        let vendor = gpu_name.map(classify_gpu_vendor).unwrap_or("none");
        let discrete = gpu_name
            .map(|n| is_likely_discrete_gpu(vendor, n, vram))
            .unwrap_or(false);
        SystemHardware {
            cpu_name: "Test CPU".to_string(),
            cpu_cores: 8,
            total_ram_gb: ram,
            available_ram_gb: ram * 0.6,
            gpu_name: gpu_name.map(String::from),
            gpu_vendor: vendor.to_string(),
            gpu_vram_gb: vram,
            free_disk_gb: disk,
            has_discrete_gpu: discrete,
        }
    }

    #[test]
    fn recommends_kokoro_on_cpu_laptop_and_marks_heavy_models_slower() {
        let laptop = sample_hw(Some("Intel(R) Iris(R) Xe Graphics"), 0.5, 16.0, 50.0);
        assert_eq!(score_model_compatibility("kokoro-82m", 0.3, &laptop).tier, "recommended");
        assert_eq!(score_model_compatibility("orpheus-3b-q4", 2.8, &laptop).tier, "slower");
        assert_eq!(score_model_compatibility("orpheus-3b-q8", 4.3, &laptop).tier, "slower");
        assert_eq!(score_model_compatibility("f5-tts", 3.5, &laptop).tier, "slower");
    }

    #[test]
    fn recommends_all_expressive_models_on_rtx_gpu() {
        let rtx = sample_hw(Some("NVIDIA GeForce RTX 4070"), 12.0, 32.0, 120.0);
        assert_eq!(score_model_compatibility("kokoro-82m", 0.3, &rtx).tier, "good");
        assert_eq!(score_model_compatibility("orpheus-3b-q4", 2.8, &rtx).tier, "recommended");
        assert_eq!(score_model_compatibility("orpheus-3b-q8", 4.3, &rtx).tier, "recommended");
        assert_eq!(score_model_compatibility("f5-tts", 3.5, &rtx).tier, "recommended");
    }

    #[test]
    fn flags_low_disk_space_before_download() {
        let full_disk = sample_hw(Some("NVIDIA GeForce RTX 3060"), 12.0, 16.0, 1.5);
        let compat = score_model_compatibility("orpheus-3b-q8", 4.3, &full_disk);
        assert_eq!(compat.tier, "insufficient");
        assert_eq!(compat.badge, "Low disk space");
    }

    #[test]
    fn flags_insufficient_ram_for_heavy_models() {
        let tiny = sample_hw(None, 0.0, 4.0, 50.0);
        assert_eq!(score_model_compatibility("orpheus-3b-q4", 2.8, &tiny).tier, "insufficient");
        assert_eq!(score_model_compatibility("orpheus-3b-q8", 4.3, &tiny).tier, "insufficient");
        assert_eq!(score_model_compatibility("f5-tts", 3.5, &tiny).tier, "insufficient");
    }
}
