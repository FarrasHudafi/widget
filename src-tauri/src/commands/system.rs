use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskStat {
    pub letter: String,
    pub used_gb: f64,
    pub total_gb: f64,
    pub free_gb: f64,
    pub percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStats {
    pub cpu_percent: f32,
    pub cpu_name: String,
    pub cpu_threads: u32,
    pub cpu_temp_c: Option<f32>,

    pub mem_percent: f32,
    pub mem_used_gb: f64,
    pub mem_total_gb: f64,

    pub disks: Vec<DiskStat>,

    pub gpu_name: String,
    pub gpu_percent: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub gpu_mem_used_mb: Option<u64>,
    pub gpu_mem_total_mb: Option<u64>,

    pub net_interface: String,
    pub net_connected: bool,
    pub net_down_bps: u64,
    pub net_up_bps: u64,

    pub uptime_sec: u64,
}

#[derive(Default)]
struct SamplerState {
    prev_cpu: Option<(u64, u64, u64)>, // (idle, kernel, user)
    prev_net: Option<(u64, u64, Instant)>, // (in_octets, out_octets, sampled_at)
    cpu_name: Option<String>,
    nvidia_smi_missing: bool,
    #[cfg(target_os = "windows")]
    pdh_init_attempted: bool,
    #[cfg(target_os = "windows")]
    pdh_query: isize,
    #[cfg(target_os = "windows")]
    pdh_thermal_counter: isize,
    #[cfg(target_os = "windows")]
    pdh_gpu_counter: isize,
}

#[derive(Clone, Default)]
pub struct SystemStore(Arc<Mutex<SamplerState>>);

#[cfg(target_os = "windows")]
mod win_impl {
    use super::{DiskStat, SamplerState, SystemStats};
    use std::ffi::c_void;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::Instant;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::{ERROR_SUCCESS, FILETIME};
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter3, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
        DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_QUERY_VIDEO_MEMORY_INFO,
    };
    use windows::Win32::NetworkManagement::IpHelper::{
        FreeMibTable, GetIfTable2, MIB_IF_TABLE2,
    };
    use windows::Win32::NetworkManagement::Ndis::{
        IfOperStatusUp, MediaConnectStateConnected,
    };
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW,
    };
    use windows::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
        PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ,
        REG_VALUE_TYPE,
    };
    use windows::Win32::System::SystemInformation::{
        GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX,
    };
    use windows::Win32::System::Threading::GetSystemTimes;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DRIVE_FIXED: u32 = 3;
    const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
    const IF_TYPE_TUNNEL: u32 = 131;

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn utf16_z_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len]).trim().to_string()
    }

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn read_cpu_name() -> String {
        unsafe {
            let subkey = wide_null(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            let val_name = wide_null("ProcessorNameString");
            let mut hkey = HKEY::default();
            if RegOpenKeyExW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            ) != ERROR_SUCCESS
            {
                return "CPU".into();
            }

            let mut buf = [0u8; 256];
            let mut buf_len = buf.len() as u32;
            let mut reg_type = REG_VALUE_TYPE::default();
            let res = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut reg_type),
                Some(buf.as_mut_ptr()),
                Some(&mut buf_len),
            );
            let _ = RegCloseKey(hkey);

            if res == ERROR_SUCCESS && reg_type == REG_SZ && buf_len >= 2 {
                let u16_count = (buf_len as usize) / 2;
                let wide: Vec<u16> = buf[..u16_count * 2]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .collect();
                let raw = utf16_z_to_string(&wide);
                return clean_cpu_name(&raw);
            }
        }
        "CPU".into()
    }

    fn clean_cpu_name(raw: &str) -> String {
        let mut s = raw
            .replace("(R)", "")
            .replace("(TM)", "")
            .replace("CPU ", "")
            .replace("Processor", "")
            .replace("with Radeon Graphics", "");
        if let Some(at_idx) = s.find('@') {
            s.truncate(at_idx);
        }
        s.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    fn sample_cpu_percent(state: &mut SamplerState) -> f32 {
        let mut idle = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
            return 0.0;
        }

        let cur = (
            filetime_to_u64(idle),
            filetime_to_u64(kernel),
            filetime_to_u64(user),
        );

        let pct = if let Some(prev) = state.prev_cpu {
            let d_idle = cur.0.saturating_sub(prev.0);
            let d_kernel = cur.1.saturating_sub(prev.1);
            let d_user = cur.2.saturating_sub(prev.2);
            let total = d_kernel.saturating_add(d_user);
            if total > 0 {
                let busy = total.saturating_sub(d_idle);
                ((busy as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
            } else {
                0.0
            }
        } else {
            0.0
        };

        state.prev_cpu = Some(cur);
        pct
    }

    fn sample_memory() -> (f32, f64, f64) {
        let mut mem = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if unsafe { GlobalMemoryStatusEx(&mut mem) }.is_err() {
            return (0.0, 0.0, 0.0);
        }
        let total_gb = mem.ullTotalPhys as f64 / (1024.0 * 1024.0 * 1024.0);
        let avail_gb = mem.ullAvailPhys as f64 / (1024.0 * 1024.0 * 1024.0);
        let used_gb = (total_gb - avail_gb).max(0.0);
        let pct = if total_gb > 0.0 {
            ((used_gb / total_gb) * 100.0).clamp(0.0, 100.0) as f32
        } else {
            mem.dwMemoryLoad as f32
        };
        (pct, used_gb, total_gb)
    }

    fn sample_disks() -> Vec<DiskStat> {
        let mut buf = [0u16; 256];
        let written = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
        if written == 0 || written > buf.len() {
            return Vec::new();
        }

        let mut disks = Vec::new();
        let mut start = 0usize;
        while start < written {
            let end = buf[start..written]
                .iter()
                .position(|&c| c == 0)
                .map(|p| start + p)
                .unwrap_or(written);
            if end == start {
                break;
            }
            let slice = &buf[start..=end];
            let drive_type = unsafe { GetDriveTypeW(PCWSTR(slice.as_ptr())) };
            if drive_type == DRIVE_FIXED {
                let mut free_avail = 0u64;
                let mut total = 0u64;
                let mut total_free = 0u64;
                if unsafe {
                    GetDiskFreeSpaceExW(
                        PCWSTR(slice.as_ptr()),
                        Some(&mut free_avail),
                        Some(&mut total),
                        Some(&mut total_free),
                    )
                }
                .is_ok()
                    && total > 0
                {
                    let total_gb = total as f64 / (1024.0 * 1024.0 * 1024.0);
                    let free_gb = total_free as f64 / (1024.0 * 1024.0 * 1024.0);
                    let used_gb = (total_gb - free_gb).max(0.0);
                    let percent = ((used_gb / total_gb) * 100.0).clamp(0.0, 100.0) as f32;
                    let letter = String::from_utf16_lossy(&buf[start..end])
                        .trim_end_matches('\\')
                        .to_string();
                    disks.push(DiskStat {
                        letter,
                        used_gb,
                        total_gb,
                        free_gb,
                        percent,
                    });
                }
            }
            start = end + 1;
        }
        disks
    }

    fn sample_network(state: &mut SamplerState) -> (String, bool, u64, u64) {
        let mut table_ptr: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        let err = unsafe { GetIfTable2(&mut table_ptr) };
        if err != ERROR_SUCCESS || table_ptr.is_null() {
            return ("Offline".into(), false, 0, 0);
        }

        let mut total_in: u64 = 0;
        let mut total_out: u64 = 0;
        let mut best_alias = String::new();
        let mut best_traffic: u64 = 0;
        let mut connected = false;

        unsafe {
            let count = (*table_ptr).NumEntries as usize;
            let rows = std::slice::from_raw_parts((*table_ptr).Table.as_ptr(), count);

            for row in rows {
                if row.Type == IF_TYPE_SOFTWARE_LOOPBACK || row.Type == IF_TYPE_TUNNEL {
                    continue;
                }
                let bf = row.InterfaceAndOperStatusFlags._bitfield;
                let is_hw = (bf & 0x01) != 0;
                let is_filter = (bf & 0x02) != 0;
                if !is_hw || is_filter {
                    continue;
                }
                if row.OperStatus != IfOperStatusUp
                    || row.MediaConnectState != MediaConnectStateConnected
                {
                    continue;
                }

                connected = true;
                total_in = total_in.saturating_add(row.InOctets);
                total_out = total_out.saturating_add(row.OutOctets);

                let traffic = row.InOctets.saturating_add(row.OutOctets);
                if best_alias.is_empty() || traffic > best_traffic {
                    best_traffic = traffic;
                    best_alias = utf16_z_to_string(&row.Alias);
                }
            }

            FreeMibTable(table_ptr as *const c_void);
        }

        let now = Instant::now();
        let (down_bps, up_bps) = if let Some((prev_in, prev_out, prev_at)) = state.prev_net {
            let dt = now.duration_since(prev_at).as_secs_f64();
            if dt >= 0.15 {
                let d_in = total_in.saturating_sub(prev_in) as f64 / dt;
                let d_out = total_out.saturating_sub(prev_out) as f64 / dt;
                (d_in.round() as u64, d_out.round() as u64)
            } else {
                (0, 0)
            }
        } else {
            (0, 0)
        };

        state.prev_net = Some((total_in, total_out, now));
        let iface = if connected {
            if best_alias.is_empty() {
                "Terhubung".into()
            } else {
                best_alias
            }
        } else {
            "Offline".into()
        };

        (iface, connected, down_bps, up_bps)
    }

    fn ensure_pdh(state: &mut SamplerState) {
        if state.pdh_init_attempted {
            return;
        }
        state.pdh_init_attempted = true;

        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return;
            }
            state.pdh_query = query.0 as isize;

            let tz_path = wide_null(r"\Thermal Zone Information(*)\Temperature");
            let mut tz_counter = PDH_HCOUNTER::default();
            if PdhAddEnglishCounterW(query, PCWSTR(tz_path.as_ptr()), 0, &mut tz_counter) == 0 {
                state.pdh_thermal_counter = tz_counter.0 as isize;
            }

            let gpu_path = wide_null(r"\GPU Engine(*engtype_3D)\Utilization Percentage");
            let mut gpu_counter = PDH_HCOUNTER::default();
            if PdhAddEnglishCounterW(query, PCWSTR(gpu_path.as_ptr()), 0, &mut gpu_counter) == 0 {
                state.pdh_gpu_counter = gpu_counter.0 as isize;
            }

            let _ = PdhCollectQueryData(query);
        }
    }

    fn read_pdh_doubles(counter_raw: isize) -> Vec<f64> {
        if counter_raw == 0 {
            return Vec::new();
        }
        let counter = PDH_HCOUNTER(counter_raw as *mut c_void);
        let mut buf_size: u32 = 0;
        let mut item_count: u32 = 0;

        unsafe {
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                None,
            );
            if status != PDH_MORE_DATA as u32 || buf_size == 0 || item_count == 0 {
                return Vec::new();
            }

            let mut bytes = vec![0u8; buf_size as usize];
            let items_ptr = bytes.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            let status2 = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                Some(items_ptr),
            );
            if status2 != 0 {
                return Vec::new();
            }

            let slice = std::slice::from_raw_parts(items_ptr, item_count as usize);
            let mut values = Vec::with_capacity(slice.len());
            for item in slice {
                if item.FmtValue.CStatus == 0 {
                    let val = item.FmtValue.Anonymous.doubleValue;
                    if val.is_finite() {
                        values.push(val);
                    }
                }
            }
            values
        }
    }

    fn sample_pdh_thermal_and_gpu(state: &mut SamplerState) -> (Option<f32>, Option<f32>) {
        ensure_pdh(state);
        if state.pdh_query == 0 {
            return (None, None);
        }

        let query = PDH_HQUERY(state.pdh_query as *mut c_void);
        if unsafe { PdhCollectQueryData(query) } != 0 {
            return (None, None);
        }

        // ACPI Thermal Zones report Kelvin -> convert to °C and take hottest sane sensor
        let thermal_vals = read_pdh_doubles(state.pdh_thermal_counter);
        let cpu_temp_c = thermal_vals
            .into_iter()
            .filter_map(|k| {
                let c = if k > 200.0 { k - 273.15 } else { k };
                if (15.0..=115.0).contains(&c) {
                    Some(c as f32)
                } else {
                    None
                }
            })
            .reduce(f32::max);

        // Universal GPU 3D engine utilization across Intel/AMD/NVIDIA
        let gpu_vals = read_pdh_doubles(state.pdh_gpu_counter);
        let gpu_pct = if gpu_vals.is_empty() {
            None
        } else {
            let sum: f64 = gpu_vals.into_iter().filter(|v| *v >= 0.0).sum();
            Some(sum.clamp(0.0, 100.0) as f32)
        };

        (cpu_temp_c, gpu_pct)
    }

    struct GpuReading {
        name: String,
        percent: Option<f32>,
        temp_c: Option<f32>,
        mem_used_mb: Option<u64>,
        mem_total_mb: Option<u64>,
    }

    fn clean_gpu_name(raw: &str) -> String {
        raw.replace("NVIDIA GeForce ", "")
            .replace("AMD Radeon ", "Radeon ")
            .replace("Intel(R) ", "Intel ")
            .replace(" Laptop GPU", " Laptop")
            .trim()
            .to_string()
    }

    fn query_nvidia_smi() -> Option<GpuReading> {
        let out = Command::new("nvidia-smi")
            .args([
                "--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;

        if !out.status.success() {
            return None;
        }

        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().find(|l| !l.trim().is_empty())?;
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() < 5 {
            return None;
        }

        let name = clean_gpu_name(parts[0]);
        let percent = parts[1].parse::<f32>().ok().map(|v| v.clamp(0.0, 100.0));
        let temp_c = parts[2]
            .parse::<f32>()
            .ok()
            .filter(|v| (10.0..=120.0).contains(v));
        let mem_used_mb = parts[3].parse::<u64>().ok();
        let mem_total_mb = parts[4].parse::<u64>().ok();

        Some(GpuReading {
            name,
            percent,
            temp_c,
            mem_used_mb,
            mem_total_mb,
        })
    }

    fn query_dxgi_gpu(pdh_gpu_pct: Option<f32>) -> GpuReading {
        unsafe {
            if let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() {
                let mut best: Option<(u64, String, Option<u64>, u64)> = None;
                let mut idx = 0u32;
                while let Ok(adapter) = factory.EnumAdapters1(idx) {
                    idx += 1;
                    if let Ok(desc) = adapter.GetDesc1() {
                        if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                            continue;
                        }
                        let vram_bytes = desc.DedicatedVideoMemory as u64;
                        let name = clean_gpu_name(&utf16_z_to_string(&desc.Description));
                        let used_mb = adapter.cast::<IDXGIAdapter3>().ok().and_then(|a3| {
                            let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
                            a3.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info)
                                .ok()
                                .map(|_| info.CurrentUsage / (1024 * 1024))
                        });
                        let total_mb = vram_bytes / (1024 * 1024);
                        if best.as_ref().map(|b| vram_bytes > b.0).unwrap_or(true) {
                            best = Some((vram_bytes, name, used_mb, total_mb));
                        }
                    }
                }
                if let Some((_, name, used_mb, total_mb)) = best {
                    return GpuReading {
                        name,
                        percent: pdh_gpu_pct,
                        temp_c: None,
                        mem_used_mb: used_mb,
                        mem_total_mb: if total_mb > 0 { Some(total_mb) } else { None },
                    };
                }
            }
        }

        GpuReading {
            name: "GPU".into(),
            percent: pdh_gpu_pct,
            temp_c: None,
            mem_used_mb: None,
            mem_total_mb: None,
        }
    }

    pub fn collect_snapshot(store: &super::SystemStore) -> SystemStats {
        let nvidia_missing = {
            let guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.nvidia_smi_missing
        };

        // Run nvidia-smi outside the mutex lock so we never stall state readers
        let nv_reading = if !nvidia_missing {
            query_nvidia_smi()
        } else {
            None
        };

        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if !nvidia_missing && nv_reading.is_none() {
            guard.nvidia_smi_missing = true;
        }

        let cpu_name = guard
            .cpu_name
            .get_or_insert_with(read_cpu_name)
            .clone();
        let cpu_threads = std::thread::available_parallelism()
            .map(|n| n.get() as u32)
            .unwrap_or(4);
        let cpu_percent = sample_cpu_percent(&mut guard);
        let (cpu_temp_c, pdh_gpu_pct) = sample_pdh_thermal_and_gpu(&mut guard);
        let (net_interface, net_connected, net_down_bps, net_up_bps) = sample_network(&mut guard);
        drop(guard);

        let (mem_percent, mem_used_gb, mem_total_gb) = sample_memory();
        let disks = sample_disks();
        let uptime_sec = unsafe { GetTickCount64() / 1000 };

        let gpu = nv_reading.unwrap_or_else(|| query_dxgi_gpu(pdh_gpu_pct));

        SystemStats {
            cpu_percent,
            cpu_name,
            cpu_threads,
            cpu_temp_c,
            mem_percent,
            mem_used_gb,
            mem_total_gb,
            disks,
            gpu_name: gpu.name,
            gpu_percent: gpu.percent.or(pdh_gpu_pct),
            gpu_temp_c: gpu.temp_c,
            gpu_mem_used_mb: gpu.mem_used_mb,
            gpu_mem_total_mb: gpu.mem_total_mb,
            net_interface,
            net_connected,
            net_down_bps,
            net_up_bps,
            uptime_sec,
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_impl {
    use super::{DiskStat, SystemStats};

    pub fn collect_snapshot(_store: &super::SystemStore) -> SystemStats {
        SystemStats {
            cpu_percent: 0.0,
            cpu_name: "CPU".into(),
            cpu_threads: 4,
            cpu_temp_c: None,
            mem_percent: 0.0,
            mem_used_gb: 0.0,
            mem_total_gb: 0.0,
            disks: vec![DiskStat {
                letter: "/".into(),
                used_gb: 0.0,
                total_gb: 0.0,
                free_gb: 0.0,
                percent: 0.0,
            }],
            gpu_name: "GPU".into(),
            gpu_percent: None,
            gpu_temp_c: None,
            gpu_mem_used_mb: None,
            gpu_mem_total_mb: None,
            net_interface: "Offline".into(),
            net_connected: false,
            net_down_bps: 0,
            net_up_bps: 0,
            uptime_sec: 0,
        }
    }
}

#[tauri::command]
pub async fn get_system_stats(store: State<'_, SystemStore>) -> Result<SystemStats, String> {
    let cloned = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || win_impl::collect_snapshot(&cloned))
        .await
        .map_err(|e| format!("failed to collect system stats: {e}"))
}
