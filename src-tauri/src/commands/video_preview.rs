use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{State, WebviewWindow};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPreviewStatus {
    pub active: bool,
    pub minimized: bool,
    pub source_title: String,
    pub message: Option<String>,
}

#[derive(Default)]
struct DwmThumbInner {
    thumb_handle: isize,
    src_hwnd: isize,
    dest_hwnd: isize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YoutubeTrack {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub duration_text: String,
    pub duration_sec: u32,
    pub thumbnail: String,
}

#[derive(Default)]
pub struct VideoPreviewStore {
    dwm: Mutex<DwmThumbInner>,
    yt_cache: Arc<Mutex<HashMap<String, Option<String>>>>,
    yt_search_cache: Arc<Mutex<HashMap<String, Vec<YoutubeTrack>>>>,
}

#[cfg(target_os = "windows")]
mod win_dwm {
    use super::{DwmThumbInner, VideoPreviewStatus};
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT, SIZE};
    use windows::Win32::Graphics::Dwm::{
        DwmQueryThumbnailSourceSize, DwmRegisterThumbnail, DwmUnregisterThumbnail,
        DwmUpdateThumbnailProperties, DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY,
        DWM_TNP_RECTDESTINATION, DWM_TNP_RECTSOURCE, DWM_TNP_SOURCECLIENTAREAONLY,
        DWM_TNP_VISIBLE,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    };

    struct SearchCtx {
        ignore_hwnd: isize,
        source_app_lower: String,
        title_tokens: Vec<String>,
        best_hwnd: isize,
        best_score: i32,
        best_title: String,
        best_minimized: bool,
    }

    fn process_exe_name(pid: u32) -> String {
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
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
                return String::new();
            }
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            full.rsplit('\\')
                .next()
                .unwrap_or(&full)
                .to_lowercase()
        }
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut SearchCtx);
        let raw = hwnd.0 as isize;
        if raw == ctx.ignore_hwnd {
            return BOOL(1);
        }

        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }

        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return BOOL(1);
        }

        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        if copied <= 0 {
            return BOOL(1);
        }

        let win_title = String::from_utf16_lossy(&buf[..copied as usize]);
        let title_lower = win_title.to_lowercase();

        // Skip our own app windows
        if title_lower.contains("sela notch")
            || title_lower.contains("orbit notch")
            || title_lower == "now playing"
        {
            return BOOL(1);
        }

        let mut rect = RECT::default();
        let minimized = IsIconic(hwnd).as_bool();
        if !minimized {
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return BOOL(1);
            }
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w < 240 || h < 160 {
                return BOOL(1);
            }
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let exe = if pid != 0 {
            process_exe_name(pid)
        } else {
            String::new()
        };

        let mut score: i32 = 0;

        // Match process executable to SMTC source app
        let exe_match = match ctx.source_app_lower.as_str() {
            "brave" => exe.contains("brave"),
            "chrome" => exe.contains("chrome"),
            "edge" => exe.contains("msedge"),
            "firefox" => exe.contains("firefox"),
            "opera" => exe.contains("opera"),
            "vlc" => exe.contains("vlc"),
            "media player" => exe.contains("microsoft.media.player") || exe.contains("wmplayer"),
            other if !other.is_empty() => exe.contains(other),
            _ => false,
        };

        if exe_match {
            score += 60;
        }

        // Strong boost if window title contains media title words (e.g. exact YouTube tab!)
        let mut matched_tokens = 0;
        for tok in &ctx.title_tokens {
            if title_lower.contains(tok) {
                matched_tokens += 1;
            }
        }
        if matched_tokens > 0 {
            score += 90 + (matched_tokens * 20);
        }

        if title_lower.contains("picture in picture") || title_lower.contains("picture-in-picture") {
            score += 320;
        }

        if title_lower.contains("youtube") || title_lower.contains("twitch") {
            score += 45;
        }

        if score <= 0 {
            return BOOL(1);
        }

        if !minimized {
            score += 25;
        }

        if score > ctx.best_score {
            ctx.best_score = score;
            ctx.best_hwnd = raw;
            ctx.best_title = win_title;
            ctx.best_minimized = minimized;
        }

        BOOL(1)
    }

    pub fn unregister_inner(inner: &mut DwmThumbInner) {
        if inner.thumb_handle != 0 {
            unsafe {
                let _ = DwmUnregisterThumbnail(inner.thumb_handle);
            }
            inner.thumb_handle = 0;
            inner.src_hwnd = 0;
            inner.dest_hwnd = 0;
        }
    }

    fn compute_crop_rect(src_size: SIZE, crop_mode: &str) -> RECT {
        let w = src_size.cx.max(1);
        let h = src_size.cy.max(1);

        match crop_mode {
            // Standard YouTube desktop watch page (skips browser top chrome & right sidebar)
            "youtube" => RECT {
                left: (w as f64 * 0.035) as i32,
                top: (h as f64 * 0.135) as i32,
                right: (w as f64 * 0.695) as i32,
                bottom: (h as f64 * 0.765) as i32,
            },
            // YouTube Theater Mode (wide top video below browser chrome)
            "theater" => RECT {
                left: 0,
                top: (h as f64 * 0.13) as i32,
                right: w,
                bottom: (h as f64 * 0.80) as i32,
            },
            // Full window (VLC, fullscreen video, or browser PiP)
            _ => RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            },
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_thumbnail(
        inner: &mut DwmThumbInner,
        dest_hwnd_raw: isize,
        scale: f64,
        source_app: &str,
        media_title: &str,
        left: f64,
        top: f64,
        right: f64,
        bottom: f64,
        crop_mode: &str,
    ) -> VideoPreviewStatus {
        let tokens: Vec<String> = media_title
            .split(|c: char| !c.is_alphanumeric())
            .map(|s| s.to_lowercase())
            .filter(|s| s.len() >= 4)
            .take(5)
            .collect();

        let mut ctx = SearchCtx {
            ignore_hwnd: dest_hwnd_raw,
            source_app_lower: source_app.to_lowercase(),
            title_tokens: tokens,
            best_hwnd: 0,
            best_score: 0,
            best_title: String::new(),
            best_minimized: false,
        };

        unsafe {
            let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut SearchCtx as isize));
        }

        if ctx.best_hwnd == 0 {
            unregister_inner(inner);
            return VideoPreviewStatus {
                active: false,
                minimized: false,
                source_title: String::new(),
                message: Some(format!("Jendela {source_app} tidak ditemukan")),
            };
        }

        let dest_hwnd = HWND(dest_hwnd_raw as *mut std::ffi::c_void);
        let src_hwnd = HWND(ctx.best_hwnd as *mut std::ffi::c_void);

        if inner.thumb_handle == 0 || inner.src_hwnd != ctx.best_hwnd || inner.dest_hwnd != dest_hwnd_raw
        {
            unregister_inner(inner);
            match unsafe { DwmRegisterThumbnail(dest_hwnd, src_hwnd) } {
                Ok(handle) => {
                    inner.thumb_handle = handle;
                    inner.src_hwnd = ctx.best_hwnd;
                    inner.dest_hwnd = dest_hwnd_raw;
                }
                Err(e) => {
                    return VideoPreviewStatus {
                        active: false,
                        minimized: ctx.best_minimized,
                        source_title: ctx.best_title,
                        message: Some(format!("Gagal mirror DWM: {e}")),
                    };
                }
            }
        }

        let src_size = unsafe { DwmQueryThumbnailSourceSize(inner.thumb_handle) }
            .unwrap_or(SIZE { cx: 1280, cy: 720 });
        let rc_source = compute_crop_rect(src_size, crop_mode);

        let dest_rect = RECT {
            left: (left * scale).round() as i32,
            top: (top * scale).round() as i32,
            right: (right * scale).round() as i32,
            bottom: (bottom * scale).round() as i32,
        };

        let props = DWM_THUMBNAIL_PROPERTIES {
            dwFlags: DWM_TNP_RECTDESTINATION
                | DWM_TNP_RECTSOURCE
                | DWM_TNP_VISIBLE
                | DWM_TNP_OPACITY
                | DWM_TNP_SOURCECLIENTAREAONLY,
            rcDestination: dest_rect,
            rcSource: rc_source,
            opacity: 255,
            fVisible: BOOL(1),
            fSourceClientAreaOnly: BOOL(1),
        };

        if let Err(e) = unsafe { DwmUpdateThumbnailProperties(inner.thumb_handle, &props) } {
            unregister_inner(inner);
            return VideoPreviewStatus {
                active: false,
                minimized: ctx.best_minimized,
                source_title: ctx.best_title,
                message: Some(format!("DWM update error: {e}")),
            };
        }

        VideoPreviewStatus {
            active: true,
            minimized: ctx.best_minimized,
            source_title: ctx.best_title,
            message: if ctx.best_minimized {
                Some("Jendela di-minimize — restore di belakang agar video bergerak live".into())
            } else {
                None
            },
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_dwm {
    use super::{DwmThumbInner, VideoPreviewStatus};
    pub fn unregister_inner(_inner: &mut DwmThumbInner) {}
    #[allow(clippy::too_many_arguments)]
    pub fn update_thumbnail(
        _inner: &mut DwmThumbInner,
        _dest_hwnd_raw: isize,
        _scale: f64,
        _source_app: &str,
        _media_title: &str,
        _left: f64,
        _top: f64,
        _right: f64,
        _bottom: f64,
        _crop_mode: &str,
    ) -> VideoPreviewStatus {
        VideoPreviewStatus {
            active: false,
            minimized: false,
            source_title: String::new(),
            message: Some("DWM video preview hanya tersedia di Windows".into()),
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn sync_video_preview(
    window: WebviewWindow,
    store: State<'_, VideoPreviewStore>,
    enabled: bool,
    source_app: String,
    media_title: String,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    crop_mode: String,
) -> Result<VideoPreviewStatus, String> {
    let mut inner = store
        .dwm
        .lock()
        .map_err(|_| "video preview lock poisoned".to_string())?;

    if !enabled || right <= left || bottom <= top {
        win_dwm::unregister_inner(&mut inner);
        return Ok(VideoPreviewStatus {
            active: false,
            minimized: false,
            source_title: String::new(),
            message: None,
        });
    }

    let scale = window.scale_factor().unwrap_or(1.0);
    #[cfg(target_os = "windows")]
    let dest_hwnd = window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| format!("failed to get hwnd: {e}"))?;
    #[cfg(not(target_os = "windows"))]
    let dest_hwnd: isize = 0;

    Ok(win_dwm::update_thumbnail(
        &mut inner,
        dest_hwnd,
        scale,
        &source_app,
        &media_title,
        left,
        top,
        right,
        bottom,
        &crop_mode,
    ))
}

#[tauri::command]
pub fn stop_video_preview(store: State<'_, VideoPreviewStore>) -> Result<(), String> {
    if let Ok(mut inner) = store.dwm.lock() {
        win_dwm::unregister_inner(&mut inner);
    }
    Ok(())
}

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn extract_video_id_with_needle(haystack: &[u8], needle: &[u8]) -> Option<String> {
    if haystack.len() < needle.len() + 12 {
        return None;
    }

    let mut i = 0usize;
    let limit = haystack.len() - needle.len() - 12;
    while i <= limit {
        if &haystack[i..i + needle.len()] == needle {
            let start = i + needle.len();
            let cand = &haystack[start..start + 11];
            if haystack[start + 11] == b'"'
                && cand
                    .iter()
                    .all(|&c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            {
                return std::str::from_utf8(cand).ok().map(|s| s.to_string());
            }
            i = start;
        } else {
            i += 1;
        }
    }
    None
}

fn extract_first_youtube_video_id_bytes(haystack: &[u8]) -> Option<String> {
    // Prefer organic YouTube videoRenderer results (skips ads/Shorts/playlists)
    extract_video_id_with_needle(haystack, b"\"videoRenderer\":{\"videoId\":\"")
        .or_else(|| extract_video_id_with_needle(haystack, b"\"videoId\":\""))
}

#[cfg(target_os = "windows")]
fn winhttp_fetch_youtube_video_id(query: &str) -> Result<Option<String>, String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
    };

    let path = format!("/results?search_query={}", percent_encode_query(query));
    let agent = HSTRING::from("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
    let host = HSTRING::from("www.youtube.com");
    let verb = HSTRING::from("GET");
    let path_h = HSTRING::from(path);

    unsafe {
        let h_session = WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if h_session.is_null() {
            return Err("WinHttpOpen failed".into());
        }

        let h_connect = WinHttpConnect(h_session, PCWSTR(host.as_ptr()), 443, 0);
        if h_connect.is_null() {
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpConnect failed".into());
        }

        let h_request = WinHttpOpenRequest(
            h_connect,
            PCWSTR(verb.as_ptr()),
            PCWSTR(path_h.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            WINHTTP_FLAG_SECURE,
        );
        if h_request.is_null() {
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpOpenRequest failed".into());
        }

        let sent = WinHttpSendRequest(h_request, None, None, 0, 0, 0).is_ok()
            && WinHttpReceiveResponse(h_request, std::ptr::null_mut()).is_ok();

        let mut body = Vec::with_capacity(1024 * 1024);
        let mut found_id: Option<String> = None;

        if sent {
            // Read up to 3 MB (YouTube search ytInitialData typically puts first videoId around ~850KB)
            while body.len() < 3 * 1024 * 1024 {
                let mut avail: u32 = 0;
                if WinHttpQueryDataAvailable(h_request, &mut avail).is_err() || avail == 0 {
                    break;
                }
                let to_read = (avail as usize).min(32768);
                let prev_len = body.len();
                body.resize(prev_len + to_read, 0);
                let mut read: u32 = 0;
                if WinHttpReadData(
                    h_request,
                    body[prev_len..].as_mut_ptr() as *mut _,
                    to_read as u32,
                    &mut read,
                )
                .is_err()
                    || read == 0
                {
                    body.truncate(prev_len);
                    break;
                }
                body.truncate(prev_len + read as usize);

                // Scan only newly received slice for organic videoRenderer (64-byte overlap for boundary safety)
                let scan_from = prev_len.saturating_sub(64);
                if let Some(id) = extract_video_id_with_needle(
                    &body[scan_from..],
                    b"\"videoRenderer\":{\"videoId\":\"",
                ) {
                    found_id = Some(id);
                    break;
                }
            }

            if found_id.is_none() {
                found_id = extract_first_youtube_video_id_bytes(&body);
            }
        }

        let _ = WinHttpCloseHandle(h_request);
        let _ = WinHttpCloseHandle(h_connect);
        let _ = WinHttpCloseHandle(h_session);

        if !sent {
            return Err("WinHttp request failed".into());
        }

        Ok(found_id)
    }
}

#[cfg(not(target_os = "windows"))]
fn winhttp_fetch_youtube_video_id(_query: &str) -> Result<Option<String>, String> {
    Err("WinHTTP lookup is only available on Windows".into())
}

#[tauri::command]
pub async fn resolve_youtube_video_id(
    store: State<'_, VideoPreviewStore>,
    title: String,
    artist: String,
) -> Result<Option<String>, String> {
    let clean_title = title.trim().to_string();
    let clean_artist = artist.trim().to_string();
    if clean_title.is_empty() {
        return Ok(None);
    }

    let cache_key = format!("{}|{}", clean_title.to_lowercase(), clean_artist.to_lowercase());
    if let Ok(cache) = store.yt_cache.lock() {
        if let Some(found) = cache.get(&cache_key) {
            return Ok(found.clone());
        }
    }

    let artist_lower = clean_artist.to_lowercase();
    let is_generic_artist = matches!(
        artist_lower.as_str(),
        "" | "brave"
            | "chrome"
            | "edge"
            | "firefox"
            | "opera"
            | "musik"
            | "vlc"
            | "media player"
            | "youtube"
    );

    let query = if !is_generic_artist && !clean_title.to_lowercase().contains(&artist_lower) {
        format!("{clean_title} {clean_artist}")
    } else {
        clean_title
    };

    let cache_ref = store.yt_cache.clone();
    let resolved = tauri::async_runtime::spawn_blocking(move || {
        winhttp_fetch_youtube_video_id(&query).ok().flatten()
    })
    .await
    .map_err(|e| e.to_string())?;

    if resolved.is_some() {
        if let Ok(mut cache) = cache_ref.lock() {
            cache.insert(cache_key, resolved.clone());
        }
    }

    Ok(resolved)
}

fn parse_duration_text(text: &str) -> u32 {
    let parts: Vec<u32> = text
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => m.saturating_mul(60).saturating_add(*s),
        [h, m, s] => h
            .saturating_mul(3600)
            .saturating_add(m.saturating_mul(60))
            .saturating_add(*s),
        _ => 0,
    }
}

fn extract_yt_initial_data_json(html: &str) -> Option<&str> {
    let markers = ["var ytInitialData = ", "window[\"ytInitialData\"] = "];
    for marker in markers {
        if let Some(pos) = html.find(marker) {
            let after = &html[pos + marker.len()..];
            if let Some(end) = after.find(";</script>") {
                return Some(after[..end].trim());
            }
            // Brace-depth scan fallback
            let bytes = after.as_bytes();
            if bytes.first() == Some(&b'{') {
                let mut depth = 0i32;
                let mut in_str = false;
                let mut escaped = false;
                for (i, &b) in bytes.iter().enumerate() {
                    if in_str {
                        if escaped {
                            escaped = false;
                        } else if b == b'\\' {
                            escaped = true;
                        } else if b == b'"' {
                            in_str = false;
                        }
                    } else if b == b'"' {
                        in_str = true;
                    } else if b == b'{' {
                        depth += 1;
                    } else if b == b'}' {
                        depth -= 1;
                        if depth == 0 {
                            return Some(&after[..=i]);
                        }
                    }
                }
            }
        }
    }
    None
}

fn collect_video_renderers(
    val: &serde_json::Value,
    out: &mut Vec<YoutubeTrack>,
    seen: &mut std::collections::HashSet<String>,
    limit: usize,
) {
    if out.len() >= limit {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer").and_then(|v| v.as_object()) {
                if let Some(vid) = vr.get("videoId").and_then(|v| v.as_str()) {
                    if vid.len() == 11 && seen.insert(vid.to_string()) {
                        let title = vr
                            .get("title")
                            .and_then(|t| {
                                t.get("runs")
                                    .and_then(|r| r.as_array())
                                    .and_then(|a| a.first())
                                    .and_then(|x| x.get("text"))
                                    .and_then(|s| s.as_str())
                                    .or_else(|| t.get("simpleText").and_then(|s| s.as_str()))
                            })
                            .unwrap_or("YouTube")
                            .trim()
                            .to_string();

                        let raw_artist = vr
                            .get("ownerText")
                            .or_else(|| vr.get("longBylineText"))
                            .or_else(|| vr.get("shortBylineText"))
                            .and_then(|t| {
                                t.get("runs")
                                    .and_then(|r| r.as_array())
                                    .and_then(|a| a.first())
                                    .and_then(|x| x.get("text"))
                                    .and_then(|s| s.as_str())
                                    .or_else(|| t.get("simpleText").and_then(|s| s.as_str()))
                            })
                            .unwrap_or("YouTube")
                            .trim()
                            .to_string();
                        let artist = raw_artist
                            .strip_suffix(" - Topic")
                            .unwrap_or(&raw_artist)
                            .trim()
                            .to_string();

                        let raw_dur = vr
                            .get("lengthText")
                            .and_then(|t| t.get("simpleText"))
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .trim();
                        let duration_sec = parse_duration_text(raw_dur);
                        let duration_text = if !raw_dur.is_empty() {
                            raw_dur.to_string()
                        } else {
                            "LIVE".to_string()
                        };

                        out.push(YoutubeTrack {
                            video_id: vid.to_string(),
                            title,
                            artist,
                            duration_text,
                            duration_sec,
                            thumbnail: format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg"),
                        });
                        if out.len() >= limit {
                            return;
                        }
                    }
                }
            }
            for child in map.values() {
                collect_video_renderers(child, out, seen, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_video_renderers(item, out, seen, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}

#[cfg(target_os = "windows")]
fn winhttp_search_youtube_tracks(query: &str, limit: usize) -> Result<Vec<YoutubeTrack>, String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
    };

    let path = format!("/results?search_query={}", percent_encode_query(query));
    let agent = HSTRING::from("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
    let host = HSTRING::from("www.youtube.com");
    let verb = HSTRING::from("GET");
    let path_h = HSTRING::from(path);

    unsafe {
        let h_session = WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if h_session.is_null() {
            return Err("WinHttpOpen failed".into());
        }

        let h_connect = WinHttpConnect(h_session, PCWSTR(host.as_ptr()), 443, 0);
        if h_connect.is_null() {
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpConnect failed".into());
        }

        let h_request = WinHttpOpenRequest(
            h_connect,
            PCWSTR(verb.as_ptr()),
            PCWSTR(path_h.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            WINHTTP_FLAG_SECURE,
        );
        if h_request.is_null() {
            let _ = WinHttpCloseHandle(h_connect);
            let _ = WinHttpCloseHandle(h_session);
            return Err("WinHttpOpenRequest failed".into());
        }

        let sent = WinHttpSendRequest(h_request, None, None, 0, 0, 0).is_ok()
            && WinHttpReceiveResponse(h_request, std::ptr::null_mut()).is_ok();

        let mut body = Vec::with_capacity(1024 * 1024);
        if sent {
            while body.len() < 3 * 1024 * 1024 {
                let mut avail: u32 = 0;
                if WinHttpQueryDataAvailable(h_request, &mut avail).is_err() || avail == 0 {
                    break;
                }
                let to_read = (avail as usize).min(32768);
                let prev_len = body.len();
                body.resize(prev_len + to_read, 0);
                let mut read: u32 = 0;
                if WinHttpReadData(
                    h_request,
                    body[prev_len..].as_mut_ptr() as *mut _,
                    to_read as u32,
                    &mut read,
                )
                .is_err()
                    || read == 0
                {
                    body.truncate(prev_len);
                    break;
                }
                body.truncate(prev_len + read as usize);

                // Stop reading early once ytInitialData script block is completely received
                if body.len() > 250_000 {
                    let tail_start = prev_len.saturating_sub(32);
                    if let Ok(tail) = std::str::from_utf8(&body[tail_start..]) {
                        if tail.contains(";</script>")
                            && String::from_utf8_lossy(&body).contains("var ytInitialData = ")
                        {
                            if let Ok(full) = std::str::from_utf8(&body) {
                                if extract_yt_initial_data_json(full).is_some() {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }

        let _ = WinHttpCloseHandle(h_request);
        let _ = WinHttpCloseHandle(h_connect);
        let _ = WinHttpCloseHandle(h_session);

        if !sent {
            return Err("WinHttp request failed".into());
        }

        let html = String::from_utf8_lossy(&body);
        let mut tracks = Vec::new();
        let mut seen = std::collections::HashSet::new();

        if let Some(json_str) = extract_yt_initial_data_json(&html) {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(json_str) {
                collect_video_renderers(&parsed, &mut tracks, &mut seen, limit);
            }
        }

        Ok(tracks)
    }
}

#[cfg(not(target_os = "windows"))]
fn winhttp_search_youtube_tracks(_query: &str, _limit: usize) -> Result<Vec<YoutubeTrack>, String> {
    Err("YouTube search is only available on Windows".into())
}

#[tauri::command]
pub async fn search_youtube_tracks(
    store: State<'_, VideoPreviewStore>,
    query: String,
) -> Result<Vec<YoutubeTrack>, String> {
    let trimmed = query.trim().to_string();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let cache_key = trimmed.to_lowercase();
    if let Ok(cache) = store.yt_search_cache.lock() {
        if let Some(found) = cache.get(&cache_key) {
            return Ok(found.clone());
        }
    }

    let cache_ref = store.yt_search_cache.clone();
    let results = tauri::async_runtime::spawn_blocking(move || {
        winhttp_search_youtube_tracks(&trimmed, 8)
    })
    .await
    .map_err(|e| e.to_string())??;

    if !results.is_empty() {
        if let Ok(mut cache) = cache_ref.lock() {
            if cache.len() > 40 {
                cache.clear();
            }
            cache.insert(cache_key, results.clone());
        }
    }

    Ok(results)
}
