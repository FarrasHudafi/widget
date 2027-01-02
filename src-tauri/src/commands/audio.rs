use serde::{Deserialize, Serialize};
use tauri::State;

use super::media::MediaStore;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub detail: String,
    pub full_name: String,
    pub kind: String,
    pub is_default: bool,
    pub is_default_comm: bool,
    pub volume: u8,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioAppSession {
    pub id: String,
    pub name: String,
    pub exe_name: String,
    pub pid: u32,
    pub is_system_sounds: bool,
    pub volume: u8,
    pub muted: bool,
    pub active: bool,
    pub peak: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioState {
    pub outputs: Vec<AudioDevice>,
    pub inputs: Vec<AudioDevice>,
    pub sessions: Vec<AudioAppSession>,
    pub master_volume: u8,
    pub master_muted: bool,
    pub master_peak: f32,
    pub mic_volume: u8,
    pub mic_muted: bool,
    pub mic_peak: f32,
    pub has_mic: bool,
}

impl Default for AudioState {
    fn default() -> Self {
        Self {
            outputs: Vec::new(),
            inputs: Vec::new(),
            sessions: Vec::new(),
            master_volume: 50,
            master_muted: false,
            master_peak: 0.0,
            mic_volume: 80,
            mic_muted: false,
            mic_peak: 0.0,
            has_mic: false,
        }
    }
}

#[cfg(target_os = "windows")]
mod win_audio {
    use super::{AudioAppSession, AudioDevice, AudioState};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use windows::core::{GUID, HRESULT, Interface, PCWSTR, PWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Foundation::{CloseHandle, PROPERTYKEY, S_OK};
    use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
    use windows::Win32::Media::Audio::{
        AudioSessionStateActive, AudioSessionStateExpired, DEVICE_STATE_ACTIVE, EDataFlow, ERole,
        IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator,
        ISimpleAudioVolume, MMDeviceEnumerator, eCapture, eCommunications, eConsole, eMultimedia,
        eRender,
    };
    use windows::Win32::System::Com::StructuredStorage::{
        PropVariantToStringAlloc, PropVariantToUInt32,
    };
    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
        CoUninitialize, STGM_READ,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };

    // PKEY_AudioEndpoint_FormFactor = {1da5d803-d492-4edd-8c23-e0c0ffee7f0e}, 0
    const PKEY_AUDIO_ENDPOINT_FORM_FACTOR: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x1da5d803_d492_4edd_8c23_e0c0ffee7f0e),
        pid: 0,
    };

    // Undocumented Windows Core Audio COM PolicyConfigClient (Windows 7 / 8 / 10 / 11)
    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_IPOLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[repr(C)]
    struct IPolicyConfigVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        _get_mix_format: *const c_void,
        _get_device_format: *const c_void,
        _reset_device_format: *const c_void,
        _set_device_format: *const c_void,
        _get_processing_period: *const c_void,
        _set_processing_period: *const c_void,
        _get_share_mode: *const c_void,
        _set_share_mode: *const c_void,
        _get_property_value: *const c_void,
        _set_property_value: *const c_void,
        set_default_endpoint: unsafe extern "system" fn(*mut c_void, PCWSTR, ERole) -> HRESULT,
        _set_endpoint_visibility: *const c_void,
    }

    struct ComGuard(bool);

    impl ComGuard {
        fn init() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            Self(hr.is_ok())
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn pwstr_to_string_and_free(pwstr: PWSTR) -> Option<String> {
        if pwstr.is_null() {
            return None;
        }
        unsafe {
            let s = pwstr.to_string().ok();
            CoTaskMemFree(Some(pwstr.0 as *const c_void));
            s
        }
    }

    fn read_device_id(device: &IMMDevice) -> Option<String> {
        unsafe { device.GetId().ok().and_then(pwstr_to_string_and_free) }
    }

    fn read_device_friendly_and_form_factor(device: &IMMDevice) -> (String, u32) {
        unsafe {
            let Ok(store) = device.OpenPropertyStore(STGM_READ) else {
                return ("Perangkat Audio".into(), 0);
            };

            let full_name = store
                .GetValue(&PKEY_Device_FriendlyName)
                .ok()
                .and_then(|pv| PropVariantToStringAlloc(&pv).ok())
                .and_then(pwstr_to_string_and_free)
                .unwrap_or_else(|| "Perangkat Audio".into());

            let form_factor = store
                .GetValue(&PKEY_AUDIO_ENDPOINT_FORM_FACTOR)
                .ok()
                .and_then(|pv| PropVariantToUInt32(&pv).ok())
                .unwrap_or(0);

            (full_name, form_factor)
        }
    }

    fn strip_port_prefix(s: &str) -> &str {
        let trimmed = s.trim();
        let bytes = trimmed.as_bytes();
        let mut i = 0;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i > 0 && i + 1 < bytes.len() && bytes[i] == b'-' && bytes[i + 1] == b' ' {
            return trimmed[i + 2..].trim();
        }
        trimmed
    }

    fn clean_driver_text(s: &str) -> String {
        strip_port_prefix(s)
            .replace("(R)", "")
            .replace("(TM)", "")
            .replace("High Definition Audio", "HD Audio")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn is_generic_driver_name(lower: &str) -> bool {
        lower.contains("realtek")
            || lower.contains("high definition audio")
            || lower.contains("hd audio")
            || lower.contains("intel")
            || lower.contains("amd")
            || lower.contains("nvidia")
            || lower.contains("conexant")
            || lower.contains("senary")
            || lower.contains("usb audio device")
            || lower.contains("audio device")
            || lower.contains("smart sound")
            || lower.contains("sound core")
            || lower.contains("microphone array")
    }

    fn is_generic_prefix(lower: &str) -> bool {
        matches!(
            lower,
            "speakers"
                | "speaker"
                | "headphones"
                | "headphone"
                | "headset"
                | "headset earphone"
                | "headset microphone"
                | "microphone"
                | "microphone array"
                | "digital audio (hdmi)"
                | "digital output"
                | "line in"
                | "line out"
        )
    }

    fn split_device_display(full: &str, is_capture: bool) -> (String, String) {
        let trimmed = full.trim();
        if let Some(open_idx) = trimmed.find('(') {
            if trimmed.ends_with(')') && open_idx > 0 {
                let prefix = trimmed[..open_idx].trim();
                let inside_raw = trimmed[open_idx + 1..trimmed.len() - 1].trim();
                let inside = clean_driver_text(inside_raw);
                let prefix_low = prefix.to_lowercase();
                let inside_low = inside.to_lowercase();

                if !inside.is_empty() {
                    if is_generic_prefix(&prefix_low) && !is_generic_driver_name(&inside_low) {
                        let nice_name = inside
                            .replace(" Stereo", "")
                            .replace(" Hands-Free AG Audio", "")
                            .replace(" Hands-Free", "")
                            .trim()
                            .to_string();
                        let label = if prefix_low.contains("headset") {
                            "Headset"
                        } else if prefix_low.contains("headphone") {
                            "Headphones"
                        } else if prefix_low.contains("microphone") {
                            "Mikrofon"
                        } else if prefix_low.contains("speaker") {
                            "Speaker"
                        } else {
                            prefix
                        };
                        if !nice_name.is_empty() {
                            return (nice_name, label.to_string());
                        }
                    }

                    let friendly_prefix = match prefix_low.as_str() {
                        "speakers" => "Speaker".to_string(),
                        "microphone" => "Mikrofon".to_string(),
                        "microphone array" => "Mikrofon Internal".to_string(),
                        _ => prefix.to_string(),
                    };
                    return (friendly_prefix, inside);
                }
            }
        }

        let fallback_detail = if is_capture {
            "Perangkat Input Windows".to_string()
        } else {
            "Perangkat Output Windows".to_string()
        };
        (clean_driver_text(trimmed), fallback_detail)
    }

    fn detect_device_kind(full_name: &str, form_factor: u32, is_capture: bool) -> String {
        let low = full_name.to_lowercase();
        if low.contains("bluetooth")
            || low.contains("airpods")
            || low.contains("buds")
            || low.contains("hands-free")
            || low.contains("bth")
        {
            if is_capture {
                return "microphone".into();
            }
            return "bluetooth".into();
        }
        if low.contains("headset") {
            return "headset".into();
        }
        if low.contains("headphone") || low.contains("earphone") {
            return "headphones".into();
        }
        if low.contains("hdmi")
            || low.contains("displayport")
            || low.contains("nvidia")
            || low.contains("monitor")
            || low.contains("tv")
        {
            return "hdmi".into();
        }
        if low.contains("spdif") || low.contains("optical") || low.contains("digital output") {
            return "digital".into();
        }
        if is_capture || low.contains("microphone") || low.contains("mic ") || low.ends_with(" mic")
        {
            return "microphone".into();
        }

        // EndpointFormFactor values:
        // 1=Speakers, 2=LineLevel, 3=Headphones, 4=Microphone, 5=Headset, 8=SPDIF, 9=DigitalAudioDisplayDevice
        match form_factor {
            3 => "headphones".into(),
            5 => "headset".into(),
            4 => "microphone".into(),
            8 => "digital".into(),
            9 => "hdmi".into(),
            1 => "speakers".into(),
            _ => {
                if low.contains("usb") {
                    "usb".into()
                } else if is_capture {
                    "microphone".into()
                } else {
                    "speakers".into()
                }
            }
        }
    }

    fn read_endpoint_volume_and_peak(device: &IMMDevice) -> (u8, bool, f32) {
        unsafe {
            let (vol, muted) = device
                .Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
                .ok()
                .map(|ep| {
                    let scalar = ep.GetMasterVolumeLevelScalar().unwrap_or(0.5);
                    let m = ep.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                    ((scalar * 100.0).round().clamp(0.0, 100.0) as u8, m)
                })
                .unwrap_or((50, false));

            let peak = device
                .Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
                .ok()
                .and_then(|m| m.GetPeakValue().ok())
                .filter(|v| v.is_finite())
                .map(|v| v.clamp(0.0, 1.0))
                .unwrap_or(0.0);

            (vol, muted, peak)
        }
    }

    fn enumerate_devices(
        enumerator: &IMMDeviceEnumerator,
        flow: EDataFlow,
    ) -> (Vec<AudioDevice>, Option<(u8, bool, f32)>) {
        let is_capture = flow == eCapture;

        let default_console_id = unsafe {
            enumerator
                .GetDefaultAudioEndpoint(flow, eConsole)
                .ok()
                .and_then(|d| read_device_id(&d))
        };
        let default_comm_id = unsafe {
            enumerator
                .GetDefaultAudioEndpoint(flow, eCommunications)
                .ok()
                .and_then(|d| read_device_id(&d))
        };

        let mut default_metrics: Option<(u8, bool, f32)> = None;
        let mut devices = Vec::new();

        unsafe {
            let Ok(collection) = enumerator.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) else {
                return (devices, default_metrics);
            };
            let count = collection.GetCount().unwrap_or(0);
            for i in 0..count {
                let Ok(device) = collection.Item(i) else {
                    continue;
                };
                let Some(id) = read_device_id(&device) else {
                    continue;
                };
                let (full_name, form_factor) = read_device_friendly_and_form_factor(&device);
                let (name, detail) = split_device_display(&full_name, is_capture);
                let kind = detect_device_kind(&full_name, form_factor, is_capture);
                let (volume, muted, peak) = read_endpoint_volume_and_peak(&device);

                let is_default = default_console_id.as_deref() == Some(id.as_str());
                let is_default_comm = default_comm_id.as_deref() == Some(id.as_str());

                if is_default {
                    default_metrics = Some((volume, muted, peak));
                }

                devices.push(AudioDevice {
                    id,
                    name,
                    detail,
                    full_name,
                    kind,
                    is_default,
                    is_default_comm,
                    volume,
                    muted,
                });
            }
        }

        // Keep default device at the top, followed by alphabetical order
        devices.sort_by(|a, b| {
            b.is_default
                .cmp(&a.is_default)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });

        (devices, default_metrics)
    }

    fn process_exe_name(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 260];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok || size == 0 {
                return None;
            }
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            full.rsplit('\\').next().map(|s| s.to_string())
        }
    }

    fn friendly_exe_name(exe_name: &str, display_name: &str) -> String {
        let low = exe_name.to_lowercase();
        let mapped = match low.as_str() {
            "brave.exe" => Some("Brave"),
            "chrome.exe" => Some("Chrome"),
            "msedge.exe" => Some("Microsoft Edge"),
            "firefox.exe" => Some("Firefox"),
            "opera.exe" => Some("Opera"),
            "spotify.exe" => Some("Spotify"),
            "discord.exe" => Some("Discord"),
            "vlc.exe" => Some("VLC"),
            "obs64.exe" | "obs32.exe" => Some("OBS Studio"),
            "code.exe" => Some("VS Code"),
            "whatsapp.exe" => Some("WhatsApp"),
            "telegram.exe" => Some("Telegram"),
            "zoom.exe" => Some("Zoom"),
            "ms-teams.exe" | "teams.exe" => Some("Teams"),
            "steam.exe" | "steamwebhelper.exe" => Some("Steam"),
            "sela-notch.exe" | "orbit-widgets.exe" => Some("Sela Notch"),
            "msedgewebview2.exe" => Some("WebView Audio"),
            "wmplayer.exe" | "microsoft.media.player.exe" => Some("Media Player"),
            _ => None,
        };
        if let Some(m) = mapped {
            return m.to_string();
        }

        let clean_disp = display_name.trim();
        if !clean_disp.is_empty() && !clean_disp.starts_with('@') && !clean_disp.contains('%') {
            return clean_disp.to_string();
        }

        let stem = exe_name
            .strip_suffix(".exe")
            .or_else(|| exe_name.strip_suffix(".EXE"))
            .unwrap_or(exe_name)
            .replace(['_', '-'], " ");
        let mut chars = stem.chars();
        match chars.next() {
            Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
            None => "Aplikasi".into(),
        }
    }

    fn session_group_id(is_system: bool, exe_lower: &str, pid: u32) -> String {
        if is_system {
            "system".to_string()
        } else if !exe_lower.is_empty() {
            format!("exe:{exe_lower}")
        } else {
            format!("pid:{pid}")
        }
    }

    fn enumerate_app_sessions(enumerator: &IMMDeviceEnumerator) -> Vec<AudioAppSession> {
        let mut grouped: HashMap<String, AudioAppSession> = HashMap::new();

        unsafe {
            let Ok(default_render) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) else {
                return Vec::new();
            };
            let Ok(mgr) = default_render.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                return Vec::new();
            };
            let Ok(session_enum) = mgr.GetSessionEnumerator() else {
                return Vec::new();
            };
            let count = session_enum.GetCount().unwrap_or(0);

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let state = ctrl.GetState().unwrap_or(AudioSessionStateExpired);
                if state == AudioSessionStateExpired {
                    continue;
                }

                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let is_system = ctrl2.IsSystemSoundsSession() == S_OK;
                let pid = ctrl2.GetProcessId().unwrap_or(0);
                if !is_system && pid == 0 {
                    continue;
                }

                let exe_raw = if is_system {
                    String::new()
                } else {
                    process_exe_name(pid).unwrap_or_default()
                };
                let exe_lower = exe_raw.to_lowercase();

                // Skip idle background WebView2 helper sessions that aren't playing sound
                let peak = ctrl
                    .cast::<IAudioMeterInformation>()
                    .ok()
                    .and_then(|m| m.GetPeakValue().ok())
                    .filter(|v| v.is_finite())
                    .map(|v| v.clamp(0.0, 1.0))
                    .unwrap_or(0.0);
                let is_active = state == AudioSessionStateActive || peak > 0.002;

                if exe_lower == "msedgewebview2.exe" && !is_active {
                    continue;
                }

                let display_name = ctrl
                    .GetDisplayName()
                    .ok()
                    .and_then(pwstr_to_string_and_free)
                    .unwrap_or_default();

                let Ok(simple_vol) = ctrl.cast::<ISimpleAudioVolume>() else {
                    continue;
                };
                let vol_scalar = simple_vol.GetMasterVolume().unwrap_or(1.0);
                let vol_u8 = (vol_scalar * 100.0).round().clamp(0.0, 100.0) as u8;
                let muted = simple_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);

                let id = session_group_id(is_system, &exe_lower, pid);
                let name = if is_system {
                    "Suara Sistem".to_string()
                } else if !exe_raw.is_empty() {
                    friendly_exe_name(&exe_raw, &display_name)
                } else if !display_name.is_empty() && !display_name.starts_with('@') {
                    display_name
                } else {
                    format!("Aplikasi #{pid}")
                };

                grouped
                    .entry(id.clone())
                    .and_modify(|existing| {
                        existing.active |= is_active;
                        if peak > existing.peak {
                            existing.peak = peak;
                        }
                        if is_active {
                            existing.volume = vol_u8;
                            existing.muted = muted;
                        }
                    })
                    .or_insert(AudioAppSession {
                        id,
                        name,
                        exe_name: exe_lower,
                        pid,
                        is_system_sounds: is_system,
                        volume: vol_u8,
                        muted,
                        active: is_active,
                        peak,
                    });
            }
        }

        let mut list: Vec<AudioAppSession> = grouped.into_values().collect();
        list.sort_by(|a, b| {
            a.is_system_sounds
                .cmp(&b.is_system_sounds)
                .then_with(|| b.active.cmp(&a.active))
                .then_with(|| {
                    b.peak
                        .partial_cmp(&a.peak)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        list
    }

    pub fn read_audio_state() -> Result<AudioState, String> {
        let _com = ComGuard::init();
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator gagal: {e}"))?;

            let (outputs, master_metrics) = enumerate_devices(&enumerator, eRender);
            let (inputs, mic_metrics) = enumerate_devices(&enumerator, eCapture);
            let sessions = enumerate_app_sessions(&enumerator);

            let (master_volume, master_muted, master_peak) =
                master_metrics.unwrap_or((50, false, 0.0));
            let has_mic = !inputs.is_empty();
            let (mic_volume, mic_muted, mic_peak) = mic_metrics.unwrap_or((80, false, 0.0));

            Ok(AudioState {
                outputs,
                inputs,
                sessions,
                master_volume,
                master_muted,
                master_peak,
                mic_volume,
                mic_muted,
                mic_peak,
                has_mic,
            })
        }
    }

    pub fn set_default_endpoint(device_id: &str) -> Result<(), String> {
        let _com = ComGuard::init();
        let wide_id = wide_null(device_id);

        unsafe {
            let unknown: windows::core::IUnknown =
                CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL)
                    .map_err(|e| format!("PolicyConfig tidak tersedia: {e}"))?;

            let mut policy_ptr: *mut c_void = std::ptr::null_mut();
            let qi_hr = (unknown.vtable().QueryInterface)(
                unknown.as_raw(),
                &IID_IPOLICY_CONFIG,
                &mut policy_ptr,
            );
            if qi_hr.is_err() || policy_ptr.is_null() {
                return Err(format!("IPolicyConfig QueryInterface gagal: {qi_hr:?}"));
            }

            let vtbl = *(policy_ptr as *const *const IPolicyConfigVtbl);
            let pcwstr = PCWSTR(wide_id.as_ptr());

            let hr_console = ((*vtbl).set_default_endpoint)(policy_ptr, pcwstr, eConsole);
            let hr_multimedia = ((*vtbl).set_default_endpoint)(policy_ptr, pcwstr, eMultimedia);
            let hr_comm = ((*vtbl).set_default_endpoint)(policy_ptr, pcwstr, eCommunications);

            ((*vtbl).release)(policy_ptr);

            if hr_console.is_err() && hr_multimedia.is_err() && hr_comm.is_err() {
                return Err(format!("Gagal mengubah perangkat default: {hr_console:?}"));
            }
            Ok(())
        }
    }

    pub fn set_device_volume(device_id: &str, volume: u8) -> Result<(), String> {
        let _com = ComGuard::init();
        let wide_id = wide_null(device_id);
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator gagal: {e}"))?;
            let device = enumerator
                .GetDevice(PCWSTR(wide_id.as_ptr()))
                .map_err(|e| format!("Perangkat audio tidak ditemukan: {e}"))?;
            let ep_vol: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Gagal mengakses volume perangkat: {e}"))?;

            let clamped = (volume.min(100) as f32) / 100.0;
            ep_vol
                .SetMasterVolumeLevelScalar(clamped, std::ptr::null())
                .map_err(|e| format!("Gagal mengatur volume: {e}"))?;
            if volume > 0 {
                let _ = ep_vol.SetMute(false, std::ptr::null());
            }
            Ok(())
        }
    }

    pub fn set_device_mute(device_id: &str, muted: bool) -> Result<(), String> {
        let _com = ComGuard::init();
        let wide_id = wide_null(device_id);
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator gagal: {e}"))?;
            let device = enumerator
                .GetDevice(PCWSTR(wide_id.as_ptr()))
                .map_err(|e| format!("Perangkat audio tidak ditemukan: {e}"))?;
            let ep_vol: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Gagal mengakses mute perangkat: {e}"))?;

            ep_vol
                .SetMute(muted, std::ptr::null())
                .map_err(|e| format!("Gagal mengatur mute: {e}"))?;
            Ok(())
        }
    }

    pub fn set_session_volume(session_id: &str, volume: u8) -> Result<(), String> {
        let _com = ComGuard::init();
        let clamped = (volume.min(100) as f32) / 100.0;
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator gagal: {e}"))?;
            let default_render = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("Tidak ada output default: {e}"))?;
            let mgr: IAudioSessionManager2 = default_render
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Audio session manager gagal: {e}"))?;
            let session_enum = mgr
                .GetSessionEnumerator()
                .map_err(|e| format!("Session enumerator gagal: {e}"))?;
            let count = session_enum.GetCount().unwrap_or(0);

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let is_system = ctrl2.IsSystemSoundsSession() == S_OK;
                let pid = ctrl2.GetProcessId().unwrap_or(0);
                let exe_lower = if is_system {
                    String::new()
                } else {
                    process_exe_name(pid).unwrap_or_default().to_lowercase()
                };
                let key = session_group_id(is_system, &exe_lower, pid);
                if key == session_id {
                    if let Ok(sv) = ctrl.cast::<ISimpleAudioVolume>() {
                        let _ = sv.SetMasterVolume(clamped, std::ptr::null());
                        if volume > 0 {
                            let _ = sv.SetMute(false, std::ptr::null());
                        }
                    }
                }
            }
            Ok(())
        }
    }

    pub fn set_session_mute(session_id: &str, muted: bool) -> Result<(), String> {
        let _com = ComGuard::init();
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator gagal: {e}"))?;
            let default_render = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("Tidak ada output default: {e}"))?;
            let mgr: IAudioSessionManager2 = default_render
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Audio session manager gagal: {e}"))?;
            let session_enum = mgr
                .GetSessionEnumerator()
                .map_err(|e| format!("Session enumerator gagal: {e}"))?;
            let count = session_enum.GetCount().unwrap_or(0);

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let is_system = ctrl2.IsSystemSoundsSession() == S_OK;
                let pid = ctrl2.GetProcessId().unwrap_or(0);
                let exe_lower = if is_system {
                    String::new()
                } else {
                    process_exe_name(pid).unwrap_or_default().to_lowercase()
                };
                let key = session_group_id(is_system, &exe_lower, pid);
                if key == session_id {
                    if let Ok(sv) = ctrl.cast::<ISimpleAudioVolume>() {
                        let _ = sv.SetMute(muted, std::ptr::null());
                    }
                }
            }
            Ok(())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn verify_windows_audio_enumeration_and_policy_config() {
            let state = read_audio_state().expect("should enumerate Windows audio devices");
            println!(
                "Outputs: {}, Inputs: {}, Sessions: {}, Master: {}% (muted={})",
                state.outputs.len(),
                state.inputs.len(),
                state.sessions.len(),
                state.master_volume,
                state.master_muted
            );
            for d in &state.outputs {
                println!(
                    "  OUT [{}] {} ({}) kind={} default={} vol={}%",
                    d.id, d.name, d.detail, d.kind, d.is_default, d.volume
                );
            }
            // Non-destructive verification of IPolicyConfig COM vtable by re-applying the current default device
            if let Some(def) = state.outputs.iter().find(|d| d.is_default) {
                set_default_endpoint(&def.id)
                    .expect("IPolicyConfig::SetDefaultEndpoint should succeed on current default");
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_audio {
    use super::AudioState;

    pub fn read_audio_state() -> Result<AudioState, String> {
        Ok(AudioState::default())
    }
    pub fn set_default_endpoint(_device_id: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn set_device_volume(_device_id: &str, _volume: u8) -> Result<(), String> {
        Ok(())
    }
    pub fn set_device_mute(_device_id: &str, _muted: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn set_session_volume(_session_id: &str, _volume: u8) -> Result<(), String> {
        Ok(())
    }
    pub fn set_session_mute(_session_id: &str, _muted: bool) -> Result<(), String> {
        Ok(())
    }
}

#[tauri::command]
pub async fn get_audio_state() -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(win_audio::read_audio_state)
        .await
        .map_err(|e| format!("failed to query audio state: {e}"))?
}

#[tauri::command]
pub async fn set_default_audio_device(
    media_store: State<'_, MediaStore>,
    device_id: String,
) -> Result<AudioState, String> {
    let state = tauri::async_runtime::spawn_blocking(move || {
        win_audio::set_default_endpoint(&device_id)?;
        std::thread::sleep(std::time::Duration::from_millis(35));
        win_audio::read_audio_state()
    })
    .await
    .map_err(|e| format!("failed to switch default audio device: {e}"))??;

    media_store.request_refresh();
    Ok(state)
}

#[tauri::command]
pub async fn set_audio_device_volume(
    media_store: State<'_, MediaStore>,
    device_id: String,
    volume: u8,
) -> Result<AudioState, String> {
    let clamped = volume.min(100);
    let state = tauri::async_runtime::spawn_blocking(move || {
        win_audio::set_device_volume(&device_id, clamped)?;
        win_audio::read_audio_state()
    })
    .await
    .map_err(|e| format!("failed to set device volume: {e}"))??;

    media_store.request_refresh();
    Ok(state)
}

#[tauri::command]
pub async fn set_audio_device_mute(
    media_store: State<'_, MediaStore>,
    device_id: String,
    muted: bool,
) -> Result<AudioState, String> {
    let state = tauri::async_runtime::spawn_blocking(move || {
        win_audio::set_device_mute(&device_id, muted)?;
        win_audio::read_audio_state()
    })
    .await
    .map_err(|e| format!("failed to set device mute: {e}"))??;

    media_store.request_refresh();
    Ok(state)
}

#[tauri::command]
pub async fn set_app_session_volume(
    session_id: String,
    volume: u8,
) -> Result<AudioState, String> {
    let clamped = volume.min(100);
    tauri::async_runtime::spawn_blocking(move || {
        win_audio::set_session_volume(&session_id, clamped)?;
        win_audio::read_audio_state()
    })
    .await
    .map_err(|e| format!("failed to set app session volume: {e}"))?
}

#[tauri::command]
pub async fn set_app_session_mute(
    session_id: String,
    muted: bool,
) -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        win_audio::set_session_mute(&session_id, muted)?;
        win_audio::read_audio_state()
    })
    .await
    .map_err(|e| format!("failed to set app session mute: {e}"))?
}
