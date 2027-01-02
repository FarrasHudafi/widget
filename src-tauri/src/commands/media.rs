use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingState {
    pub has_session: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub source_app: String,
    pub output_device: String,
    pub output_device_full: String,
    pub thumbnail: Option<String>,
    pub is_playing: bool,
    pub shuffle: bool,
    pub repeat_mode: String,
    pub position_sec: u32,
    pub position_ms: u64,
    pub captured_at_ms: u64,
    pub playback_rate_x100: u16,
    pub duration_sec: u32,
    pub volume: u8,
    pub muted: bool,
    pub session_count: usize,
    pub session_index: usize,
}

impl Default for NowPlayingState {
    fn default() -> Self {
        Self {
            has_session: false,
            title: "Tidak ada media".into(),
            artist: "Putar Spotify, YouTube, atau VLC".into(),
            album: String::new(),
            source_app: "Musik".into(),
            output_device: "Audio".into(),
            output_device_full: "Audio Windows".into(),
            thumbnail: None,
            is_playing: false,
            shuffle: false,
            repeat_mode: "none".into(),
            position_sec: 0,
            position_ms: 0,
            captured_at_ms: 0,
            playback_rate_x100: 100,
            duration_sec: 0,
            volume: 50,
            muted: false,
            session_count: 0,
            session_index: 0,
        }
    }
}

#[derive(Debug)]
enum MediaAction {
    PlayPause,
    Next,
    Prev,
    Seek(u32),
    SetVolume(u8),
    SetMute(bool),
    SetShuffle(bool),
    SetRepeat(String),
    CycleSession,
    Refresh,
}

#[derive(Default)]
struct ThumbnailCache {
    last_key: String,
    data_url: Option<String>,
}

pub struct MediaStore {
    state: Arc<Mutex<NowPlayingState>>,
    tx: Mutex<Option<Sender<MediaAction>>>,
    auto_show_popout: Arc<AtomicBool>,
    dismissed_key: Arc<Mutex<String>>,
}

impl Default for MediaStore {
    fn default() -> Self {
        Self {
            state: Arc::new(Mutex::new(NowPlayingState::default())),
            tx: Mutex::new(None),
            auto_show_popout: Arc::new(AtomicBool::new(false)),
            dismissed_key: Arc::new(Mutex::new(String::new())),
        }
    }
}

fn show_popout_no_activate(app: &AppHandle) {
    let Some(window) = app.get_webview_window("now-playing") else {
        return;
    };

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            IsWindowVisible, ShowWindow, SW_SHOWNOACTIVATE,
        };
        if let Ok(raw) = window.hwnd() {
            unsafe {
                let hwnd = HWND(raw.0);
                if IsWindowVisible(hwnd).as_bool() {
                    return;
                }
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
            let _ = app.emit("popout-visibility", true);
            return;
        }
    }

    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
        let _ = app.emit("popout-visibility", true);
    }
}

fn hide_popout(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("now-playing") {
        let _ = window.hide();
        #[cfg(target_os = "windows")]
        {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            if let Ok(raw) = window.hwnd() {
                unsafe {
                    let _ = ShowWindow(HWND(raw.0), SW_HIDE);
                }
            }
        }
    }
    let _ = app.emit("popout-visibility", false);
}

fn media_track_key(s: &NowPlayingState) -> String {
    format!("{}|{}|{}", s.title, s.artist, s.source_app)
}

fn is_browser_source(source_app: &str) -> bool {
    matches!(
        source_app.trim().to_lowercase().as_str(),
        "brave" | "chrome" | "edge" | "firefox" | "opera"
    )
}

fn is_generic_artist_name(artist: &str) -> bool {
    matches!(
        artist.trim().to_lowercase().as_str(),
        "" | "brave" | "chrome" | "edge" | "firefox" | "opera" | "musik" | "vlc" | "media player"
    )
}

fn title_prefix_lower(title: &str) -> String {
    title.trim().to_lowercase().chars().take(14).collect()
}

/// Prevents YouTube inline sidebar/thumbnail hover previews from hijacking the active video.
fn filter_browser_hover_preview(
    prev: &NowPlayingState,
    fresh: &mut NowPlayingState,
    manual_switch: bool,
) {
    if manual_switch || !prev.has_session || !fresh.has_session {
        return;
    }
    if !is_browser_source(&fresh.source_app) {
        return;
    }
    if prev.source_app != fresh.source_app || prev.session_index != fresh.session_index {
        return;
    }
    if prev.title == fresh.title && prev.artist == fresh.artist {
        return;
    }

    // Check A: Hover preview hijacked metadata ONLY while the real main video kept playing
    // (exact same duration and continuous playback position, e.g. 8:44 -> 8:45 / 47:29).
    let same_duration_continuous = prev.duration_sec >= 20
        && fresh.duration_sec == prev.duration_sec
        && fresh.position_sec >= prev.position_sec.saturating_sub(2)
        && fresh.position_sec <= prev.position_sec + 6;

    if same_duration_continuous {
        fresh.title = prev.title.clone();
        fresh.artist = prev.artist.clone();
        fresh.album = prev.album.clone();
        fresh.thumbnail = prev.thumbnail.clone();
        return;
    }

    // Check B: Browser tab/window title STILL shows the previous video (and NOT the hovered one),
    // which catches hover previews even if they temporarily overwrite duration/position.
    let win_titles = win_media::browser_window_titles_lower(&fresh.source_app);
    if win_titles.is_empty() {
        return;
    }

    let prev_prefix = title_prefix_lower(&prev.title);
    let new_prefix = title_prefix_lower(&fresh.title);
    let prev_title_open =
        prev_prefix.len() >= 5 && win_titles.iter().any(|w| w.contains(&prev_prefix));
    let new_title_open =
        new_prefix.len() >= 5 && win_titles.iter().any(|w| w.contains(&new_prefix));

    let prev_artist_low = prev.artist.trim().to_lowercase();
    let new_artist_low = fresh.artist.trim().to_lowercase();
    let prev_artist_open = prev_artist_low.len() >= 4
        && !is_generic_artist_name(&prev_artist_low)
        && win_titles.iter().any(|w| w.contains(&prev_artist_low));
    let new_artist_open = new_artist_low.len() >= 4
        && !is_generic_artist_name(&new_artist_low)
        && win_titles.iter().any(|w| w.contains(&new_artist_low));

    let still_on_prev_tab = (prev_title_open && !new_title_open)
        || (!prev_title_open && !new_title_open && prev_artist_open && !new_artist_open);

    if still_on_prev_tab {
        fresh.title = prev.title.clone();
        fresh.artist = prev.artist.clone();
        fresh.album = prev.album.clone();
        fresh.thumbnail = prev.thumbnail.clone();
        fresh.duration_sec = prev.duration_sec;
        fresh.is_playing = prev.is_playing;
        if prev.is_playing && prev.captured_at_ms > 0 {
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(prev.captured_at_ms);
            let elapsed = now_ms.saturating_sub(prev.captured_at_ms).min(4000);
            let mut next_ms = prev.position_ms.saturating_add(elapsed);
            if prev.duration_sec > 0 {
                next_ms = next_ms.min((prev.duration_sec as u64) * 1000);
            }
            fresh.position_ms = next_ms;
            fresh.position_sec = (next_ms / 1000) as u32;
            fresh.captured_at_ms = now_ms;
        } else {
            fresh.position_ms = prev.position_ms;
            fresh.position_sec = prev.position_sec;
            fresh.captured_at_ms = prev.captured_at_ms;
        }
    }
}

impl MediaStore {
    pub fn start_worker(&self, app: AppHandle) {
        let (tx, rx) = mpsc::channel::<MediaAction>();
        if let Ok(mut guard) = self.tx.lock() {
            *guard = Some(tx);
        }

        let shared_state = self.state.clone();
        let auto_show = self.auto_show_popout.clone();
        let dismissed_key = self.dismissed_key.clone();

        let _ = std::thread::Builder::new()
            .name("win-media-mta".into())
            .spawn(move || {
                win_media::init_mta_thread();
                let mut thumb_cache = ThumbnailCache::default();
                let mut pinned_session_idx: Option<usize> = None;

                // Initial snapshot right on boot (runs purely off the UI thread!)
                let initial = win_media::read_media_state(&mut thumb_cache, pinned_session_idx);
                if let Ok(mut g) = shared_state.lock() {
                    *g = initial.clone();
                }
                let _ = app.emit("media-state", &initial);

                if auto_show.load(Ordering::Relaxed) && initial.has_session && initial.is_playing {
                    show_popout_no_activate(&app);
                }

                let mut last_emitted = initial.clone();
                let mut was_playing = initial.is_playing;
                let mut was_has_session = initial.has_session;
                let mut last_key = media_track_key(&initial);

                loop {
                    let first_action = match rx.recv_timeout(Duration::from_millis(400)) {
                        Ok(act) => Some(act),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => break,
                    };

                    let mut manual_track_switch = false;

                    if let Some(action) = first_action {
                        // Drain bursty slider updates so only the latest volume/seek executes
                        let mut pending_volume: Option<u8> = None;
                        let mut pending_seek: Option<u32> = None;
                        let mut discrete_actions = Vec::new();

                        let mut process = |a: MediaAction| match a {
                            MediaAction::SetVolume(v) => pending_volume = Some(v),
                            MediaAction::Seek(s) => pending_seek = Some(s),
                            other => discrete_actions.push(other),
                        };

                        process(action);
                        while let Ok(more) = rx.try_recv() {
                            process(more);
                        }

                        for act in discrete_actions {
                            match act {
                                MediaAction::PlayPause => {
                                    let _ = win_media::smtc_play_pause(pinned_session_idx);
                                    std::thread::sleep(Duration::from_millis(50));
                                }
                                MediaAction::Next => {
                                    manual_track_switch = true;
                                    let _ = win_media::smtc_next(pinned_session_idx);
                                    std::thread::sleep(Duration::from_millis(90));
                                }
                                MediaAction::Prev => {
                                    manual_track_switch = true;
                                    let _ = win_media::smtc_prev(pinned_session_idx);
                                    std::thread::sleep(Duration::from_millis(90));
                                }
                                MediaAction::SetMute(m) => {
                                    let _ = win_media::set_system_mute(m);
                                }
                                MediaAction::SetShuffle(enabled) => {
                                    let _ = win_media::smtc_set_shuffle(pinned_session_idx, enabled);
                                    std::thread::sleep(Duration::from_millis(50));
                                }
                                MediaAction::SetRepeat(mode) => {
                                    let _ = win_media::smtc_set_repeat(pinned_session_idx, &mode);
                                    std::thread::sleep(Duration::from_millis(50));
                                }
                                MediaAction::CycleSession => {
                                    manual_track_switch = true;
                                    let cur = shared_state.lock().map(|g| (g.session_count, g.session_index)).unwrap_or((0, 0));
                                    if cur.0 > 1 {
                                        pinned_session_idx = Some((cur.1 + 1) % cur.0);
                                    } else {
                                        pinned_session_idx = None;
                                    }
                                }
                                MediaAction::Refresh => {}
                                MediaAction::SetVolume(_) | MediaAction::Seek(_) => {}
                            }
                        }

                        if let Some(v) = pending_volume {
                            let _ = win_media::set_system_volume(v);
                        }
                        if let Some(s) = pending_seek {
                            let _ = win_media::smtc_seek(pinned_session_idx, s);
                            // Give browser/YouTube ~220ms to propagate seekto into SMTC TimelineProperties
                            std::thread::sleep(Duration::from_millis(220));
                        }
                    }

                    let mut fresh = win_media::read_media_state(&mut thumb_cache, pinned_session_idx);
                    filter_browser_hover_preview(&last_emitted, &mut fresh, manual_track_switch);
                    if let Some(idx) = pinned_session_idx {
                        if fresh.session_count == 0 || idx >= fresh.session_count {
                            pinned_session_idx = None;
                        }
                    }
                    if let Ok(mut g) = shared_state.lock() {
                        *g = fresh.clone();
                    }

                    // Auto-show pop-out Now Playing when media/YouTube starts playing (without stealing focus)
                    if auto_show.load(Ordering::Relaxed) {
                        let current_key = media_track_key(&fresh);
                        if current_key != last_key {
                            if let Ok(mut dk) = dismissed_key.lock() {
                                if *dk != current_key {
                                    dk.clear();
                                }
                            }
                        }

                        if fresh.has_session && fresh.is_playing {
                            let is_dismissed = dismissed_key
                                .lock()
                                .map(|dk| !dk.is_empty() && *dk == current_key)
                                .unwrap_or(false);

                            if !is_dismissed && (!was_playing || current_key != last_key) {
                                show_popout_no_activate(&app);
                            }
                        } else if was_has_session && !fresh.has_session {
                            hide_popout(&app);
                        }

                        last_key = current_key;
                    }
                    was_playing = fresh.is_playing;
                    was_has_session = fresh.has_session;

                    if fresh != last_emitted {
                        last_emitted = fresh.clone();
                        let _ = app.emit("media-state", &fresh);
                    }
                }
            });
    }

    fn send(&self, action: MediaAction) {
        if let Ok(guard) = self.tx.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.send(action);
            }
        }
    }

    pub fn request_refresh(&self) {
        self.send(MediaAction::Refresh);
    }

    fn snapshot(&self) -> NowPlayingState {
        self.state
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }
}

#[cfg(target_os = "windows")]
mod win_media {
    use super::{NowPlayingState, ThumbnailCache};
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Media::MediaPlaybackAutoRepeatMode;
    use windows::Storage::Streams::DataReader;
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED,
        STGM_READ,
    };
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    };

    fn is_self_session(app_id: &str) -> bool {
        let low = app_id.trim().to_lowercase();
        if low.is_empty() {
            return false;
        }
        if low.contains("sela-notch")
            || low.contains("sela_notch")
            || low.contains("sela notch")
            || low.contains("com.sela.notch")
            || low.contains("orbit-widgets")
            || low.contains("orbit_widgets")
            || low.contains("orbit notch")
            || low.contains("com.orbit.widgets")
            || low.contains("msedgewebview2")
        {
            return true;
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(stem) = exe.file_stem().and_then(|s| s.to_str()) {
                let stem_low = stem.to_lowercase();
                if stem_low.len() >= 4 && low.contains(&stem_low) {
                    return true;
                }
            }
        }
        false
    }

    fn process_exe_name_lower(pid: u32) -> String {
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

    fn exe_matches_browser(exe_lower: &str, source_app_lower: &str) -> bool {
        match source_app_lower {
            "brave" => exe_lower.contains("brave"),
            "chrome" => exe_lower.contains("chrome"),
            "edge" => exe_lower.contains("msedge"),
            "firefox" => exe_lower.contains("firefox"),
            "opera" => exe_lower.contains("opera"),
            _ => false,
        }
    }

    fn extract_youtube_watch_title(raw_window_title: &str) -> Option<String> {
        let mut s = raw_window_title.trim();
        for suffix in [
            " - Brave",
            " - Google Chrome",
            " - Microsoft\u{200b} Edge",
            " - Microsoft Edge",
            " — Mozilla Firefox",
            " - Mozilla Firefox",
            " - Opera",
        ] {
            if let Some(stripped) = s.strip_suffix(suffix) {
                s = stripped.trim();
                break;
            }
        }

        // Ignore YouTube Music (it has full album art & artist metadata in SMTC)
        let low = s.to_lowercase();
        if low.ends_with(" - youtube music") {
            return None;
        }
        if !low.ends_with(" - youtube") {
            return None;
        }

        let cut = s.len().saturating_sub(" - youtube".len());
        let mut title = s[..cut].trim();

        // Strip leading YouTube notification count like "(3) " or "(12) "
        if let Some(rest) = title.strip_prefix('(') {
            if let Some((digits, after)) = rest.split_once(')') {
                if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                    title = after.trim();
                }
            }
        }

        let t_low = title.to_lowercase();
        if title.chars().count() < 10
            || matches!(
                t_low.as_str(),
                "youtube"
                    | "home"
                    | "shorts"
                    | "subscriptions"
                    | "history"
                    | "watch later"
                    | "library"
                    | "liked videos"
                    | "playlists"
                    | "trending"
            )
        {
            return None;
        }

        Some(title.to_string())
    }

    struct BrowserYtCtx {
        browser_lower: String,
        fg_hwnd: isize,
        candidates: Vec<(i32, String)>,
    }

    unsafe extern "system" fn enum_browser_yt_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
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
        let raw_title = String::from_utf16_lossy(&buf[..copied as usize]);
        let Some(yt_title) = extract_youtube_watch_title(&raw_title) else {
            return BOOL(1);
        };

        let ctx = &mut *(lparam.0 as *mut BrowserYtCtx);
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        let exe = process_exe_name_lower(pid);
        if !exe_matches_browser(&exe, &ctx.browser_lower) {
            return BOOL(1);
        }

        let mut priority = 0;
        if hwnd.0 as isize == ctx.fg_hwnd {
            priority += 100;
        }
        if !IsIconic(hwnd).as_bool() {
            priority += 40;
        }
        ctx.candidates.push((priority, yt_title));
        BOOL(1)
    }

    fn browser_youtube_watch_titles(source_app: &str) -> Vec<String> {
        let browser_lower = source_app.trim().to_lowercase();
        if !matches!(
            browser_lower.as_str(),
            "brave" | "chrome" | "edge" | "firefox" | "opera"
        ) {
            return Vec::new();
        }
        let fg_hwnd = unsafe { GetForegroundWindow().0 as isize };
        let mut ctx = BrowserYtCtx {
            browser_lower,
            fg_hwnd,
            candidates: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_browser_yt_cb),
                LPARAM(&mut ctx as *mut BrowserYtCtx as isize),
            );
        }
        ctx.candidates.sort_by(|a, b| b.0.cmp(&a.0));
        ctx.candidates.into_iter().map(|(_, t)| t).collect()
    }

    fn smtc_matches_yt_tab(smtc_title: &str, smtc_artist: &str, tab_title: &str) -> bool {
        let t_low = smtc_title.trim().to_lowercase();
        let tab_low = tab_title.trim().to_lowercase();

        let smtc_prefix: String = t_low.chars().take(12).collect();
        if smtc_prefix.len() >= 5 && tab_low.contains(&smtc_prefix) {
            return true;
        }
        let tab_prefix: String = tab_low.chars().take(12).collect();
        if tab_prefix.len() >= 5 && t_low.contains(&tab_prefix) {
            return true;
        }

        let a_low = smtc_artist.trim().to_lowercase();
        if a_low.len() >= 4 && !super::is_generic_artist_name(&a_low) && tab_low.contains(&a_low) {
            return true;
        }

        let mut word_hits = 0usize;
        for w in t_low
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.len() >= 4)
            .take(8)
        {
            if tab_low.contains(w) {
                word_hits += 1;
                if word_hits >= 2 {
                    return true;
                }
            }
        }
        false
    }

    struct BrowserTitleCtx {
        browser_lower: String,
        titles: Vec<String>,
    }

    unsafe extern "system" fn enum_browser_titles_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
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
        let title_low = String::from_utf16_lossy(&buf[..copied as usize]).to_lowercase();
        if title_low.contains("sela notch")
            || title_low.contains("orbit notch")
            || title_low == "now playing"
        {
            return BOOL(1);
        }
        let ctx = &mut *(lparam.0 as *mut BrowserTitleCtx);
        if title_low.contains(&ctx.browser_lower) || title_low.contains("youtube") {
            ctx.titles.push(title_low);
        }
        BOOL(1)
    }

    pub fn browser_window_titles_lower(source_app: &str) -> Vec<String> {
        let mut ctx = BrowserTitleCtx {
            browser_lower: source_app.trim().to_lowercase(),
            titles: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_browser_titles_cb),
                LPARAM(&mut ctx as *mut BrowserTitleCtx as isize),
            );
        }
        ctx.titles
    }

    fn foreground_window_title_lower() -> String {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return String::new();
            }
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; (len + 1) as usize];
            let copied = GetWindowTextW(hwnd, &mut buf);
            if copied <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buf[..copied as usize]).to_lowercase()
        }
    }

    const WINDOWS_EPOCH_OFFSET_SECS: i64 = 11_644_473_600;

    pub fn init_mta_thread() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    fn encode_base64(bytes: &[u8]) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
            let n = (b0 << 16) | (b1 << 8) | b2;
            out.push(TABLE[((n >> 18) & 63) as usize] as char);
            out.push(TABLE[((n >> 12) & 63) as usize] as char);
            if chunk.len() > 1 {
                out.push(TABLE[((n >> 6) & 63) as usize] as char);
            } else {
                out.push('=');
            }
            if chunk.len() > 2 {
                out.push(TABLE[(n & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
        out
    }

    fn detect_mime(bytes: &[u8]) -> &'static str {
        if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
            "image/png"
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            "image/jpeg"
        } else if bytes.starts_with(b"RIFF") && bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
            "image/webp"
        } else {
            "image/png"
        }
    }

    fn friendly_app_name(raw: &str) -> String {
        let lower = raw.to_lowercase();
        if lower.contains("spotify") {
            "Spotify".into()
        } else if lower.contains("chrome") {
            "Chrome".into()
        } else if lower.contains("msedge") || lower.contains("edge") {
            "Edge".into()
        } else if lower.contains("brave") {
            "Brave".into()
        } else if lower.contains("firefox") {
            "Firefox".into()
        } else if lower.contains("opera") {
            "Opera".into()
        } else if lower.contains("vlc") {
            "VLC".into()
        } else if lower.contains("applemusic") {
            "Apple Music".into()
        } else if lower.contains("tidal") {
            "TIDAL".into()
        } else if lower.contains("foobar") {
            "foobar2000".into()
        } else if lower.contains("zune") || lower.contains("mediaplayer") {
            "Media Player".into()
        } else if raw.is_empty() {
            "Musik".into()
        } else {
            raw.rsplit('\\')
                .next()
                .unwrap_or(raw)
                .split('!')
                .next()
                .unwrap_or(raw)
                .trim_end_matches(".exe")
                .to_string()
        }
    }

    fn shorten_audio_device(full: &str) -> String {
        if full.is_empty() {
            return "Audio Windows".into();
        }
        if let Some((prefix, rest)) = full.split_once('(') {
            let p = prefix.trim();
            let inside = rest.trim_end_matches(')').trim();
            let p_lower = p.to_lowercase();
            if (p_lower == "headphones" || p_lower == "headset") && !inside.is_empty() {
                let short_inside = inside
                    .replace("Stereo", "")
                    .replace("Hands-Free AG Audio", "")
                    .replace("Audio", "")
                    .trim()
                    .to_string();
                if !short_inside.is_empty() && short_inside.len() <= 22 {
                    return short_inside;
                }
            }
            if !p.is_empty() {
                return p.to_string();
            }
        }
        full.chars().take(22).collect()
    }

    fn read_audio_endpoint() -> (u8, bool, String, String) {
        unsafe {
            let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return (50, false, "Audio".into(), "Audio Windows".into());
            };

            let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) else {
                return (50, false, "Audio".into(), "Audio Windows".into());
            };

            let full_name = device
                .OpenPropertyStore(STGM_READ)
                .ok()
                .and_then(|store| store.GetValue(&PKEY_Device_FriendlyName).ok())
                .and_then(|pv| {
                    PropVariantToStringAlloc(&pv).ok().map(|pwstr| {
                        let s = pwstr.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(pwstr.0 as *const _));
                        s
                    })
                })
                .unwrap_or_else(|| "Speaker Windows".into());

            let short_name = shorten_audio_device(&full_name);

            if let Ok(ep_vol) = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                let scalar = ep_vol.GetMasterVolumeLevelScalar().unwrap_or(0.5);
                let muted = ep_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                let vol_u8 = (scalar * 100.0).round().clamp(0.0, 100.0) as u8;
                return (vol_u8, muted, short_name, full_name);
            }

            (50, false, short_name, full_name)
        }
    }

    pub fn set_system_volume(volume: u8) -> Result<(), String> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator error: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("No default audio device: {e}"))?;
            let ep_vol: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Audio endpoint activation failed: {e}"))?;

            let clamped = (volume.min(100) as f32) / 100.0;
            ep_vol
                .SetMasterVolumeLevelScalar(clamped, std::ptr::null())
                .map_err(|e| format!("SetMasterVolumeLevelScalar failed: {e}"))?;
            if volume > 0 {
                let _ = ep_vol.SetMute(false, std::ptr::null());
            }
            Ok(())
        }
    }

    pub fn set_system_mute(muted: bool) -> Result<(), String> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("WASAPI enumerator error: {e}"))?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("No default audio device: {e}"))?;
            let ep_vol: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Audio endpoint activation failed: {e}"))?;

            ep_vol
                .SetMute(muted, std::ptr::null())
                .map_err(|e| format!("SetMute failed: {e}"))?;
            Ok(())
        }
    }

    fn get_active_smtc_session(
        pinned_idx: Option<usize>,
    ) -> Option<(GlobalSystemMediaTransportControlsSession, usize, usize)> {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .join()
            .ok()?;

        let sessions = manager.GetSessions().ok()?;
        let raw_count = sessions.Size().unwrap_or(0) as usize;
        if raw_count == 0 {
            if let Ok(s) = manager.GetCurrentSession() {
                let app_id = s
                    .SourceAppUserModelId()
                    .map(|h| h.to_string())
                    .unwrap_or_default();
                if !is_self_session(&app_id) {
                    return Some((s, 1, 0));
                }
            }
            return None;
        }

        let current_app_id = manager
            .GetCurrentSession()
            .ok()
            .and_then(|s| s.SourceAppUserModelId().ok())
            .map(|h| h.to_string())
            .unwrap_or_default();

        let fg_title = foreground_window_title_lower();

        let mut max_updated: i64 = 0;
        let mut items: Vec<(GlobalSystemMediaTransportControlsSession, usize, i64, bool, String)> =
            Vec::with_capacity(raw_count);

        // Filter out our own WebView2/Sela Notch process and Closed sessions
        for i in 0..raw_count {
            let Ok(s) = sessions.GetAt(i as u32) else {
                continue;
            };
            let app_id = s
                .SourceAppUserModelId()
                .map(|h| h.to_string())
                .unwrap_or_default();
            if is_self_session(&app_id) {
                continue;
            }
            let status = s.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()).ok();
            if status == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed) {
                continue;
            }
            let is_playing =
                status == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
            let last_upd = s
                .GetTimelineProperties()
                .ok()
                .and_then(|tl| tl.LastUpdatedTime().ok())
                .map(|dt| dt.UniversalTime)
                .unwrap_or(0);
            if last_upd > max_updated {
                max_updated = last_upd;
            }
            let visible_idx = items.len();
            items.push((s, visible_idx, last_upd, is_playing, app_id));
        }

        let count = items.len();
        if count == 0 {
            return None;
        }

        // Honor manual pin only if valid (and auto-fallback if pinned is paused while another plays)
        if let Some(idx) = pinned_idx {
            if idx < count {
                let pinned_playing = items[idx].3;
                let any_other_playing = items.iter().enumerate().any(|(j, it)| j != idx && it.3);
                if pinned_playing || !any_other_playing {
                    let s = items.swap_remove(idx).0;
                    return Some((s, count, idx));
                }
            }
        }

        let mut best: Option<(GlobalSystemMediaTransportControlsSession, usize, i64)> = None;

        for (s, i, last_upd, is_playing, app_id) in items {
            let mut score: i64 = 0;
            if is_playing {
                score += 120;
            }
            if max_updated > 0 && last_upd == max_updated {
                score += 55;
            }
            if !current_app_id.is_empty() && app_id == current_app_id {
                score += 15;
            }

            // Strong boost if foreground window matches this session's app or media title!
            if !fg_title.is_empty()
                && !fg_title.contains("sela notch")
                && !fg_title.contains("orbit notch")
                && fg_title != "now playing"
            {
                let friendly = friendly_app_name(&app_id).to_lowercase();
                if !friendly.is_empty() && fg_title.contains(&friendly) {
                    score += 45;
                }
                if let Ok(op) = s.TryGetMediaPropertiesAsync() {
                    if let Ok(props) = op.join() {
                        if let Ok(t) = props.Title() {
                            let t_low = t.to_string().to_lowercase();
                            let prefix: String = t_low.chars().take(18).collect();
                            if prefix.len() >= 5 && fg_title.contains(&prefix) {
                                score += 140;
                            }
                        }
                        if let Ok(a) = props.Artist() {
                            let a_low = a.to_string().trim().to_lowercase();
                            if a_low.len() >= 4 && fg_title.contains(&a_low) {
                                score += 110;
                            }
                        }
                    }
                }
            }

            if best.as_ref().map(|b| score > b.2).unwrap_or(true) {
                best = Some((s, i, score));
            }
        }

        best.map(|(s, idx, _)| (s, count, idx))
    }

    fn read_thumbnail_data_url(
        props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    ) -> Option<String> {
        let thumb_ref = props.Thumbnail().ok()?;
        let stream = thumb_ref.OpenReadAsync().ok()?.join().ok()?;
        let size = stream.Size().ok()?;
        if size == 0 || size > 4 * 1024 * 1024 {
            return None;
        }

        let reader = DataReader::CreateDataReader(&stream).ok()?;
        let loaded = reader.LoadAsync(size as u32).ok()?.join().ok()?;
        if loaded == 0 {
            return None;
        }

        let mut buf = vec![0u8; loaded as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let mime = detect_mime(&buf);
        Some(format!("data:{mime};base64,{}", encode_base64(&buf)))
    }

    fn now_unix_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn now_windows_100ns() -> i64 {
        let dur = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let secs = dur.as_secs() as i64;
        let subsec_100ns = (dur.subsec_nanos() / 100) as i64;
        (secs + WINDOWS_EPOCH_OFFSET_SECS) * 10_000_000 + subsec_100ns
    }

    pub fn read_media_state(
        cache: &mut ThumbnailCache,
        pinned_idx: Option<usize>,
    ) -> NowPlayingState {
        let (volume, muted, output_device, output_device_full) = read_audio_endpoint();

        let Some((session, session_count, session_index)) = get_active_smtc_session(pinned_idx)
        else {
            return NowPlayingState {
                has_session: false,
                title: "Tidak ada media".into(),
                artist: "Putar Spotify, YouTube, atau VLC".into(),
                album: String::new(),
                source_app: "Musik".into(),
                output_device,
                output_device_full,
                thumbnail: None,
                is_playing: false,
                shuffle: false,
                repeat_mode: "none".into(),
                position_sec: 0,
                position_ms: 0,
                captured_at_ms: 0,
                playback_rate_x100: 100,
                duration_sec: 0,
                volume,
                muted,
                session_count: 0,
                session_index: 0,
            };
        };

        let source_app = session
            .SourceAppUserModelId()
            .map(|s| friendly_app_name(&s.to_string()))
            .unwrap_or_else(|_| "Musik".into());

        let (is_playing, shuffle, repeat_mode, playback_rate_x100) =
            if let Ok(info) = session.GetPlaybackInfo() {
                let playing = info
                    .PlaybackStatus()
                    .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                    .unwrap_or(false);
                let shuf = info
                    .IsShuffleActive()
                    .ok()
                    .and_then(|r| r.Value().ok())
                    .unwrap_or(false);
                let rep = info
                    .AutoRepeatMode()
                    .ok()
                    .and_then(|r| r.Value().ok())
                    .map(|m| {
                        if m == MediaPlaybackAutoRepeatMode::List {
                            "list".to_string()
                        } else if m == MediaPlaybackAutoRepeatMode::Track {
                            "track".to_string()
                        } else {
                            "none".to_string()
                        }
                    })
                    .unwrap_or_else(|| "none".into());
                let rate_f = info
                    .PlaybackRate()
                    .ok()
                    .and_then(|r| r.Value().ok())
                    .filter(|&r| r.is_finite() && (0.2..=4.0).contains(&r))
                    .unwrap_or(1.0);
                let rate_x100 = (rate_f * 100.0).round().clamp(25.0, 400.0) as u16;
                (playing, shuf, rep, rate_x100)
            } else {
                (false, false, "none".into(), 100)
            };

        let (mut title, mut artist, mut album, mut thumbnail) =
            if let Ok(props_op) = session.TryGetMediaPropertiesAsync() {
                if let Ok(props) = props_op.join() {
                    let t = props
                        .Title()
                        .map(|s| s.to_string())
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    let a = props
                        .Artist()
                        .map(|s| s.to_string())
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    let alb = props
                        .AlbumTitle()
                        .map(|s| s.to_string())
                        .unwrap_or_default()
                        .trim()
                        .to_string();

                    let key = format!("{t}|{a}|{alb}|{source_app}");
                    let thumb = if cache.last_key == key {
                        cache.data_url.clone()
                    } else {
                        let fresh = read_thumbnail_data_url(&props);
                        cache.last_key = key;
                        cache.data_url = fresh.clone();
                        fresh
                    };

                    (
                        if t.is_empty() { source_app.clone() } else { t },
                        if a.is_empty() { source_app.clone() } else { a },
                        alb,
                        thumb,
                    )
                } else {
                    (source_app.clone(), String::new(), String::new(), None)
                }
            } else {
                (source_app.clone(), String::new(), String::new(), None)
            };

        // Heal YouTube's notorious stale-hover-preview SMTC bug:
        // If browser has an active YouTube watch tab whose real title does NOT match SMTC at all,
        // trust the real YouTube watch tab title so video & title always stay synced!
        if super::is_browser_source(&source_app) {
            let yt_tabs = browser_youtube_watch_titles(&source_app);
            if !yt_tabs.is_empty()
                && !yt_tabs
                    .iter()
                    .any(|tab| smtc_matches_yt_tab(&title, &artist, tab))
            {
                title = yt_tabs[0].clone();
                artist = "YouTube".into();
                album.clear();
                thumbnail = None;
            }
        }

        let captured_at_ms = if is_playing { now_unix_ms() } else { 0 };
        let (position_sec, position_ms, duration_sec) = if let Ok(tl) = session.GetTimelineProperties() {
            let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
            let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
            let pos = tl.Position().map(|t| t.Duration).unwrap_or(0);
            let last_upd = tl.LastUpdatedTime().map(|dt| dt.UniversalTime).unwrap_or(0);

            let dur_100ns = (end - start).max(0);
            let mut pos_100ns = (pos - start).max(0);

            if is_playing && last_upd > 0 {
                let elapsed = (now_windows_100ns() - last_upd).max(0);
                if elapsed < 6 * 3600 * 10_000_000 {
                    let rate = (playback_rate_x100 as f64) / 100.0;
                    let scaled_elapsed = ((elapsed as f64) * rate).round() as i64;
                    pos_100ns = (pos_100ns + scaled_elapsed).min(dur_100ns.max(pos_100ns));
                }
            }

            let pos_ms = (pos_100ns / 10_000) as u64;
            (
                (pos_ms / 1000) as u32,
                pos_ms,
                (dur_100ns / 10_000_000) as u32,
            )
        } else {
            (0, 0, 0)
        };

        NowPlayingState {
            has_session: true,
            title,
            artist,
            album,
            source_app,
            output_device,
            output_device_full,
            thumbnail,
            is_playing,
            shuffle,
            repeat_mode,
            position_sec,
            position_ms,
            captured_at_ms,
            playback_rate_x100,
            duration_sec,
            volume,
            muted,
            session_count,
            session_index,
        }
    }

    pub fn smtc_play_pause(pinned_idx: Option<usize>) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let _ = session
                .TryTogglePlayPauseAsync()
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }

    pub fn smtc_next(pinned_idx: Option<usize>) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let _ = session
                .TrySkipNextAsync()
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }

    pub fn smtc_prev(pinned_idx: Option<usize>) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let _ = session
                .TrySkipPreviousAsync()
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }

    pub fn smtc_seek(pinned_idx: Option<usize>, position_sec: u32) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let start = session
                .GetTimelineProperties()
                .ok()
                .and_then(|tl| tl.StartTime().ok())
                .map(|t| t.Duration)
                .unwrap_or(0);
            let target_100ns = start + (position_sec as i64) * 10_000_000;
            let _ = session
                .TryChangePlaybackPositionAsync(target_100ns)
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }

    pub fn smtc_set_shuffle(pinned_idx: Option<usize>, enabled: bool) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let _ = session
                .TryChangeShuffleActiveAsync(enabled)
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }

    pub fn smtc_set_repeat(pinned_idx: Option<usize>, mode: &str) -> Result<(), String> {
        if let Some((session, _, _)) = get_active_smtc_session(pinned_idx) {
            let target = match mode {
                "list" => MediaPlaybackAutoRepeatMode::List,
                "track" => MediaPlaybackAutoRepeatMode::Track,
                _ => MediaPlaybackAutoRepeatMode::None,
            };
            let _ = session
                .TryChangeAutoRepeatModeAsync(target)
                .map_err(|e| e.to_string())?
                .join();
        }
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod win_media {
    use super::{NowPlayingState, ThumbnailCache};
    pub fn init_mta_thread() {}
    pub fn browser_window_titles_lower(_source_app: &str) -> Vec<String> {
        Vec::new()
    }
    pub fn read_media_state(
        _cache: &mut ThumbnailCache,
        _pinned_idx: Option<usize>,
    ) -> NowPlayingState {
        NowPlayingState::default()
    }
    pub fn set_system_volume(_volume: u8) -> Result<(), String> { Ok(()) }
    pub fn set_system_mute(_muted: bool) -> Result<(), String> { Ok(()) }
    pub fn smtc_play_pause(_pinned_idx: Option<usize>) -> Result<(), String> { Ok(()) }
    pub fn smtc_next(_pinned_idx: Option<usize>) -> Result<(), String> { Ok(()) }
    pub fn smtc_prev(_pinned_idx: Option<usize>) -> Result<(), String> { Ok(()) }
    pub fn smtc_seek(_pinned_idx: Option<usize>, _position_sec: u32) -> Result<(), String> { Ok(()) }
    pub fn smtc_set_shuffle(_pinned_idx: Option<usize>, _enabled: bool) -> Result<(), String> { Ok(()) }
    pub fn smtc_set_repeat(_pinned_idx: Option<usize>, _mode: &str) -> Result<(), String> { Ok(()) }
}

// All commands return immediately (< 0.1ms) and NEVER touch WinRT/COM on Tauri's STA UI thread!

#[tauri::command]
pub fn get_media_state(store: State<'_, MediaStore>) -> Result<NowPlayingState, String> {
    store.send(MediaAction::Refresh);
    Ok(store.snapshot())
}

#[tauri::command]
pub fn media_play_pause(store: State<'_, MediaStore>) -> Result<NowPlayingState, String> {
    store.send(MediaAction::PlayPause);
    let mut snap = store.snapshot();
    if snap.has_session {
        snap.is_playing = !snap.is_playing;
    }
    Ok(snap)
}

#[tauri::command]
pub fn media_next_track(store: State<'_, MediaStore>) -> Result<NowPlayingState, String> {
    store.send(MediaAction::Next);
    Ok(store.snapshot())
}

#[tauri::command]
pub fn media_prev_track(store: State<'_, MediaStore>) -> Result<NowPlayingState, String> {
    store.send(MediaAction::Prev);
    Ok(store.snapshot())
}

#[tauri::command]
pub fn media_set_volume(
    store: State<'_, MediaStore>,
    volume: u8,
) -> Result<NowPlayingState, String> {
    let clamped = volume.min(100);
    store.send(MediaAction::SetVolume(clamped));
    let mut snap = store.snapshot();
    snap.volume = clamped;
    if clamped > 0 {
        snap.muted = false;
    }
    Ok(snap)
}

#[tauri::command]
pub fn media_set_mute(
    store: State<'_, MediaStore>,
    muted: bool,
) -> Result<NowPlayingState, String> {
    store.send(MediaAction::SetMute(muted));
    let mut snap = store.snapshot();
    snap.muted = muted;
    Ok(snap)
}

#[tauri::command]
pub fn media_seek(
    store: State<'_, MediaStore>,
    position_sec: u32,
) -> Result<NowPlayingState, String> {
    store.send(MediaAction::Seek(position_sec));
    let mut snap = store.snapshot();
    snap.position_sec = position_sec.min(snap.duration_sec);
    snap.position_ms = (snap.position_sec as u64) * 1000;
    snap.captured_at_ms = if snap.is_playing {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    } else {
        0
    };
    Ok(snap)
}

#[tauri::command]
pub fn media_set_shuffle(
    store: State<'_, MediaStore>,
    enabled: bool,
) -> Result<NowPlayingState, String> {
    store.send(MediaAction::SetShuffle(enabled));
    let mut snap = store.snapshot();
    snap.shuffle = enabled;
    Ok(snap)
}

#[tauri::command]
pub fn media_set_repeat(
    store: State<'_, MediaStore>,
    mode: String,
) -> Result<NowPlayingState, String> {
    let normalized = match mode.as_str() {
        "list" | "track" => mode,
        _ => "none".to_string(),
    };
    store.send(MediaAction::SetRepeat(normalized.clone()));
    let mut snap = store.snapshot();
    snap.repeat_mode = normalized;
    Ok(snap)
}

#[tauri::command]
pub fn set_auto_show_popout(store: State<'_, MediaStore>, enabled: bool) -> Result<(), String> {
    store.auto_show_popout.store(enabled, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn get_auto_show_popout(store: State<'_, MediaStore>) -> Result<bool, String> {
    Ok(store.auto_show_popout.load(Ordering::Relaxed))
}

#[tauri::command]
pub fn dismiss_now_playing_popout(
    app: AppHandle,
    store: State<'_, MediaStore>,
) -> Result<(), String> {
    let snap = store.snapshot();
    if let Ok(mut dk) = store.dismissed_key.lock() {
        *dk = media_track_key(&snap);
    }
    hide_popout(&app);
    Ok(())
}

#[tauri::command]
pub fn media_cycle_session(store: State<'_, MediaStore>) -> Result<NowPlayingState, String> {
    store.send(MediaAction::CycleSession);
    Ok(store.snapshot())
}
