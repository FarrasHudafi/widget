use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadState {
    pub active: bool,
    pub completed: bool,
    pub filename: String,
    pub file_path: String,
    pub received_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub speed_bps: u64,
    pub active_count: usize,
}

#[derive(Clone, Default)]
pub struct DownloadStore(Arc<Mutex<DownloadState>>);

impl DownloadStore {
    pub fn start_worker(&self, app: AppHandle) {
        let store = self.clone();
        let _ = std::thread::Builder::new()
            .name("win-download-watcher".into())
            .spawn(move || {
                watcher_loop(app, store);
            });
    }
}

const PARTIAL_EXTS: &[&str] = &[
    "crdownload",
    "part",
    "partial",
    "download",
    "opdownload",
];

fn is_partial_download(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let low = ext.to_ascii_lowercase();
            PARTIAL_EXTS.iter().any(|&p| p == low)
        })
        .unwrap_or(false)
}

fn clean_display_name(path: &Path) -> String {
    let raw = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Unduhan");
    let mut name = raw.to_string();
    for ext in PARTIAL_EXTS {
        let suffix = format!(".{ext}");
        if name.to_ascii_lowercase().ends_with(&suffix) && name.len() > suffix.len() {
            name.truncate(name.len() - suffix.len());
            break;
        }
    }
    if name.starts_with("Unconfirmed ") {
        return "Mengunduh file...".to_string();
    }
    name
}

#[cfg(target_os = "windows")]
fn resolve_downloads_dir() -> Option<PathBuf> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
    };

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe {
        let subkey = wide_null(
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        );
        let val_name = wide_null("{374DE290-123F-4565-9164-39C4925E467B}");
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            Some(0),
            KEY_READ,
            &mut hkey,
        ) == ERROR_SUCCESS
        {
            let mut buf = [0u8; 520];
            let mut len = buf.len() as u32;
            let mut rtype = REG_VALUE_TYPE::default();
            let res = RegQueryValueExW(
                hkey,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut rtype),
                Some(buf.as_mut_ptr()),
                Some(&mut len),
            );
            let _ = RegCloseKey(hkey);

            if res == ERROR_SUCCESS && (rtype == REG_SZ || rtype == REG_EXPAND_SZ) && len >= 2 {
                let u16s: Vec<u16> = buf[..((len as usize) / 2) * 2]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .collect();
                let z = u16s.iter().position(|&c| c == 0).unwrap_or(u16s.len());
                let mut raw = String::from_utf16_lossy(&u16s[..z]);
                if let Ok(profile) = std::env::var("USERPROFILE") {
                    raw = raw.replace("%USERPROFILE%", &profile);
                }
                let p = PathBuf::from(raw.trim());
                if p.is_dir() {
                    return Some(p);
                }
            }
        }
    }

    std::env::var("USERPROFILE")
        .ok()
        .map(|p| PathBuf::from(p).join("Downloads"))
        .filter(|p| p.is_dir())
}

#[cfg(not(target_os = "windows"))]
fn resolve_downloads_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .ok()
        .map(|p| PathBuf::from(p).join("Downloads"))
        .filter(|p| p.is_dir())
}

#[derive(Debug, Clone)]
struct BrowserMeta {
    target_path: String,
    target_name: String,
    total_bytes: Option<u64>,
    db_received_bytes: u64,
}

#[cfg(target_os = "windows")]
mod sqlite_probe {
    use super::BrowserMeta;
    use std::collections::HashMap;
    use std::ffi::{c_char, c_int, c_void, CStr, CString};
    use std::fs::OpenOptions;
    use std::io;
    use std::os::windows::fs::OpenOptionsExt;
    use std::path::{Path, PathBuf};
    use windows::core::{PCSTR, PCWSTR};
    use windows::Win32::Foundation::{FreeLibrary, HMODULE};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    const FILE_SHARE_ALL: u32 = 0x0000_0001 | 0x0000_0002 | 0x0000_0004;
    const SQLITE_OK: c_int = 0;
    const SQLITE_ROW: c_int = 100;
    const SQLITE_OPEN_READONLY: c_int = 0x0000_0001;

    type FnOpenV2 = unsafe extern "C" fn(*const c_char, *mut *mut c_void, c_int, *const c_char) -> c_int;
    type FnPrepareV2 = unsafe extern "C" fn(
        *mut c_void,
        *const c_char,
        c_int,
        *mut *mut c_void,
        *mut *const c_char,
    ) -> c_int;
    type FnStep = unsafe extern "C" fn(*mut c_void) -> c_int;
    type FnColumnText = unsafe extern "C" fn(*mut c_void, c_int) -> *const c_char;
    type FnColumnInt64 = unsafe extern "C" fn(*mut c_void, c_int) -> i64;
    type FnFinalize = unsafe extern "C" fn(*mut c_void) -> c_int;
    type FnClose = unsafe extern "C" fn(*mut c_void) -> c_int;

    fn copy_shared(src: &Path, dst: &Path) -> io::Result<()> {
        let mut reader = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_ALL)
            .open(src)?;
        let mut writer = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(dst)?;
        io::copy(&mut reader, &mut writer)?;
        Ok(())
    }

    fn candidate_history_dbs() -> Vec<PathBuf> {
        let mut paths = Vec::new();
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(&local);
            let roots = [
                base.join(r"BraveSoftware\Brave-Browser\User Data"),
                base.join(r"Google\Chrome\User Data"),
                base.join(r"Microsoft\Edge\User Data"),
                base.join(r"Vivaldi\User Data"),
            ];
            for root in roots {
                for profile in ["Default", "Profile 1", "Profile 2"] {
                    let h = root.join(profile).join("History");
                    if h.is_file() {
                        paths.push(h);
                    }
                }
            }
        }
        if let Ok(roaming) = std::env::var("APPDATA") {
            let base = PathBuf::from(&roaming);
            for rel in [
                r"Opera Software\Opera Stable\History",
                r"Opera Software\Opera GX Stable\History",
            ] {
                let h = base.join(rel);
                if h.is_file() {
                    paths.push(h);
                }
            }
        }
        // Check most recently modified browser DB first
        paths.sort_by(|a, b| {
            let ma = a.metadata().and_then(|m| m.modified()).ok();
            let mb = b.metadata().and_then(|m| m.modified()).ok();
            mb.cmp(&ma)
        });
        paths
    }

    /// Queries ONLY active in-progress Chromium download rows (`state = 0`) for target filename & total_bytes.
    pub fn probe_chromium_active_downloads() -> HashMap<String, BrowserMeta> {
        let mut result = HashMap::new();
        let dll_wide: Vec<u16> = "winsqlite3.dll"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        let hmod: HMODULE = match unsafe { LoadLibraryW(PCWSTR(dll_wide.as_ptr())) } {
            Ok(m) if !m.is_invalid() => m,
            _ => return result,
        };

        let load_fn = |name: &[u8]| -> Option<*const c_void> {
            unsafe { GetProcAddress(hmod, PCSTR(name.as_ptr())).map(|f| f as *const c_void) }
        };

        let Some(p_open) = load_fn(b"sqlite3_open_v2\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_prep) = load_fn(b"sqlite3_prepare_v2\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_step) = load_fn(b"sqlite3_step\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_text) = load_fn(b"sqlite3_column_text\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_i64) = load_fn(b"sqlite3_column_int64\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_fin) = load_fn(b"sqlite3_finalize\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };
        let Some(p_close) = load_fn(b"sqlite3_close\0") else {
            unsafe { let _ = FreeLibrary(hmod); }
            return result;
        };

        let open_v2: FnOpenV2 = unsafe { std::mem::transmute(p_open) };
        let prepare_v2: FnPrepareV2 = unsafe { std::mem::transmute(p_prep) };
        let step: FnStep = unsafe { std::mem::transmute(p_step) };
        let col_text: FnColumnText = unsafe { std::mem::transmute(p_text) };
        let col_i64: FnColumnInt64 = unsafe { std::mem::transmute(p_i64) };
        let finalize: FnFinalize = unsafe { std::mem::transmute(p_fin) };
        let close: FnClose = unsafe { std::mem::transmute(p_close) };

        let tmp_base = std::env::temp_dir().join("orbit_notch_dl_probe.db");
        let tmp_wal = std::env::temp_dir().join("orbit_notch_dl_probe.db-wal");
        let tmp_shm = std::env::temp_dir().join("orbit_notch_dl_probe.db-shm");

        let sql = CString::new(
            "SELECT current_path, target_path, received_bytes, total_bytes \
             FROM downloads WHERE state = 0 ORDER BY start_time DESC LIMIT 6",
        )
        .unwrap();

        for history_path in candidate_history_dbs().into_iter().take(4) {
            let _ = std::fs::remove_file(&tmp_base);
            let _ = std::fs::remove_file(&tmp_wal);
            let _ = std::fs::remove_file(&tmp_shm);

            if copy_shared(&history_path, &tmp_base).is_err() {
                continue;
            }
            let src_wal = PathBuf::from(format!("{}-wal", history_path.display()));
            if src_wal.is_file() {
                let _ = copy_shared(&src_wal, &tmp_wal);
            }

            let Ok(c_path) = CString::new(tmp_base.to_string_lossy().as_bytes()) else {
                continue;
            };

            unsafe {
                let mut db: *mut c_void = std::ptr::null_mut();
                if open_v2(c_path.as_ptr(), &mut db, SQLITE_OPEN_READONLY, std::ptr::null())
                    == SQLITE_OK
                    && !db.is_null()
                {
                    let mut stmt: *mut c_void = std::ptr::null_mut();
                    if prepare_v2(db, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut())
                        == SQLITE_OK
                        && !stmt.is_null()
                    {
                        while step(stmt) == SQLITE_ROW {
                            let cur_ptr = col_text(stmt, 0);
                            let tgt_ptr = col_text(stmt, 1);
                            let rec = col_i64(stmt, 2).max(0) as u64;
                            let tot = col_i64(stmt, 3);

                            if cur_ptr.is_null() {
                                continue;
                            }
                            let cur_str = CStr::from_ptr(cur_ptr).to_string_lossy().to_string();
                            let tgt_str = if !tgt_ptr.is_null() {
                                CStr::from_ptr(tgt_ptr).to_string_lossy().to_string()
                            } else {
                                cur_str.clone()
                            };
                            let target_name = Path::new(&tgt_str)
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("Unduhan")
                                .to_string();

                            result.insert(
                                cur_str.to_ascii_lowercase(),
                                BrowserMeta {
                                    target_path: tgt_str,
                                    target_name,
                                    total_bytes: if tot > 0 { Some(tot as u64) } else { None },
                                    db_received_bytes: rec,
                                },
                            );
                        }
                        finalize(stmt);
                    }
                    close(db);
                }
            }

            let _ = std::fs::remove_file(&tmp_base);
            let _ = std::fs::remove_file(&tmp_wal);
            let _ = std::fs::remove_file(&tmp_shm);

            if !result.is_empty() {
                break;
            }
        }

        unsafe {
            let _ = FreeLibrary(hmod);
        }
        result
    }
}

#[cfg(not(target_os = "windows"))]
mod sqlite_probe {
    use super::BrowserMeta;
    use std::collections::HashMap;

    pub fn probe_chromium_active_downloads() -> HashMap<String, BrowserMeta> {
        HashMap::new()
    }
}

struct TrackedFile {
    prev_bytes: u64,
    prev_at: Instant,
    meta: Option<BrowserMeta>,
    probe_attempts: u8,
    last_probe_at: Option<Instant>,
    last_speed_bps: u64,
}

fn watcher_loop(app: AppHandle, store: DownloadStore) {
    let mut tracked: HashMap<String, TrackedFile> = HashMap::new();
    let mut last_emitted = DownloadState::default();
    let mut completed_banner: Option<(DownloadState, Instant)> = None;
    let mut last_active_snapshot: Option<(String, String, u64)> = None; // (display_name, target_path, bytes)

    loop {
        let sleep_ms = if !tracked.is_empty() || completed_banner.is_some() {
            750
        } else {
            1500
        };
        std::thread::sleep(Duration::from_millis(sleep_ms));

        let Some(dl_dir) = resolve_downloads_dir() else {
            continue;
        };

        let mut partials: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&dl_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !is_partial_download(&path) {
                    continue;
                }
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        let mtime = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                        partials.push((path, meta.len(), mtime));
                    }
                }
            }
        }

        let now = Instant::now();

        if !partials.is_empty() {
            completed_banner = None;
            // Pick the most recently modified active partial file
            partials.sort_by(|a, b| b.2.cmp(&a.2));
            let active_count = partials.len();
            let (primary_path, disk_bytes, _) = &partials[0];
            let key = primary_path.to_string_lossy().to_ascii_lowercase();

            // Prune stale keys no longer present
            let active_keys: std::collections::HashSet<String> = partials
                .iter()
                .map(|(p, _, _)| p.to_string_lossy().to_ascii_lowercase())
                .collect();
            tracked.retain(|k, _| active_keys.contains(k));

            let entry = tracked.entry(key.clone()).or_insert_with(|| TrackedFile {
                prev_bytes: *disk_bytes,
                prev_at: now,
                meta: None,
                probe_attempts: 0,
                last_probe_at: None,
                last_speed_bps: 0,
            });

            // Probe Chromium History DB (only a few times until total_bytes is known)
            let need_probe = entry.meta.as_ref().and_then(|m| m.total_bytes).is_none()
                && entry.probe_attempts < 5
                && entry
                    .last_probe_at
                    .map(|t| now.duration_since(t) >= Duration::from_secs(2))
                    .unwrap_or(true);

            if need_probe {
                entry.probe_attempts += 1;
                entry.last_probe_at = Some(now);
                let probed = sqlite_probe::probe_chromium_active_downloads();
                if let Some(m) = probed.get(&key) {
                    entry.meta = Some(m.clone());
                } else if probed.len() == 1 {
                    // Single active Chromium download (covers Unconfirmed *.crdownload rename)
                    if let Some((_, m)) = probed.into_iter().next() {
                        entry.meta = Some(m);
                    }
                }
            }

            let dt = now.duration_since(entry.prev_at).as_secs_f64();
            if dt >= 0.4 {
                if *disk_bytes > entry.prev_bytes {
                    let instant_bps = ((*disk_bytes - entry.prev_bytes) as f64 / dt) as u64;
                    entry.last_speed_bps = if entry.last_speed_bps == 0 {
                        instant_bps
                    } else {
                        ((entry.last_speed_bps as f64 * 0.45) + (instant_bps as f64 * 0.55)) as u64
                    };
                } else if dt >= 2.2 {
                    entry.last_speed_bps = 0;
                }
                entry.prev_bytes = *disk_bytes;
                entry.prev_at = now;
            }

            let received = entry
                .meta
                .as_ref()
                .map(|m| (*disk_bytes).max(m.db_received_bytes))
                .unwrap_or(*disk_bytes);
            let total = entry.meta.as_ref().and_then(|m| m.total_bytes);
            let percent = total.and_then(|t| {
                if t > 0 {
                    Some(((received.saturating_mul(100) / t).min(99)) as u8)
                } else {
                    None
                }
            });
            let filename = entry
                .meta
                .as_ref()
                .map(|m| m.target_name.clone())
                .unwrap_or_else(|| clean_display_name(primary_path));
            let target_path = entry
                .meta
                .as_ref()
                .map(|m| m.target_path.clone())
                .unwrap_or_else(|| primary_path.to_string_lossy().to_string());

            last_active_snapshot = Some((filename.clone(), target_path.clone(), total.unwrap_or(received)));

            let next_state = DownloadState {
                active: true,
                completed: false,
                filename,
                file_path: target_path,
                received_bytes: received,
                total_bytes: total,
                percent,
                speed_bps: entry.last_speed_bps,
                active_count,
            };

            if next_state != last_emitted {
                if let Ok(mut g) = store.0.lock() {
                    *g = next_state.clone();
                }
                if let Some(win) = app.get_webview_window("notch") {
                    let _ = win.emit("download-state", &next_state);
                }
                last_emitted = next_state;
            }
        } else {
            // Active download just finished! Show brief 5s completion pill
            if !tracked.is_empty() {
                tracked.clear();
                if let Some((name, target_path, size)) = last_active_snapshot.take() {
                    let done_state = DownloadState {
                        active: false,
                        completed: true,
                        filename: name,
                        file_path: target_path,
                        received_bytes: size,
                        total_bytes: Some(size),
                        percent: Some(100),
                        speed_bps: 0,
                        active_count: 0,
                    };
                    completed_banner = Some((done_state, now + Duration::from_secs(5)));
                }
            }

            let next_state = if let Some((ref banner, until)) = completed_banner {
                if now < until {
                    banner.clone()
                } else {
                    completed_banner = None;
                    DownloadState::default()
                }
            } else {
                DownloadState::default()
            };

            if next_state != last_emitted {
                if let Ok(mut g) = store.0.lock() {
                    *g = next_state.clone();
                }
                if let Some(win) = app.get_webview_window("notch") {
                    let _ = win.emit("download-state", &next_state);
                }
                last_emitted = next_state;
            }
        }
    }
}

#[tauri::command]
pub fn get_download_state(store: State<'_, DownloadStore>) -> Result<DownloadState, String> {
    let guard = store
        .0
        .lock()
        .map_err(|_| "download state lock poisoned".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub fn open_downloads_folder(path: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        if let Some(p) = path.as_deref() {
            let candidate = Path::new(p);
            if candidate.is_file() {
                Command::new("explorer.exe")
                    .arg(format!("/select,{}", candidate.display()))
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("failed to open explorer: {e}"))?;
                return Ok(());
            }
        }

        let dir = resolve_downloads_dir()
            .ok_or_else(|| "Downloads folder not found".to_string())?;
        Command::new("explorer.exe")
            .arg(dir)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("failed to open Downloads: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Opening Downloads folder is only supported on Windows".to_string())
    }
}
