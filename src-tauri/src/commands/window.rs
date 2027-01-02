use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Runtime, Size, State,
    WebviewWindow,
};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Fixed WebView2 canvas dimensions (generous transparent margin so tall tabs + shadows + floating alerts never clip!).
pub const NOTCH_WINDOW_WIDTH: f64 = 560.0;
pub const NOTCH_WINDOW_HEIGHT: f64 = 700.0;

/// Logical interactive hit-test rectangles centered inside the fixed floating window.
const FLOAT_TOP_MARGIN: f64 = 10.0;
const PILL_HIT_WIDTH: f64 = 356.0;
const PILL_HIT_HEIGHT: f64 = 46.0;
const TUCK_HIT_WIDTH: f64 = 160.0;
const TUCK_ENTER_HEIGHT: f64 = 12.0;
const TUCK_STAY_HEIGHT: f64 = 26.0;
const TUCK_DWELL_MS: u64 = 190;
const ALERT_HIT_WIDTH: f64 = 376.0;
const PANEL_HIT_WIDTH: f64 = 474.0;
const PANEL_HIT_HEIGHT: f64 = 316.0;
const CLOSE_GRACE_MS: u64 = 230;

#[derive(Clone, Default)]
pub struct NotchControlState {
    pub pinned: Arc<AtomicBool>,
    pub input_locked: Arc<AtomicBool>,
    pub hover_auto_open: Arc<AtomicBool>,
    pub expanded: Arc<AtomicBool>,
    pub tucked: Arc<AtomicBool>,
    pub auto_hide_top: Arc<AtomicBool>,
    pub panel_height: Arc<AtomicU32>,
    pub alert_height: Arc<AtomicU32>,
}

impl NotchControlState {
    pub fn new() -> Self {
        Self {
            pinned: Arc::new(AtomicBool::new(false)),
            input_locked: Arc::new(AtomicBool::new(false)),
            hover_auto_open: Arc::new(AtomicBool::new(true)),
            expanded: Arc::new(AtomicBool::new(false)),
            tucked: Arc::new(AtomicBool::new(false)),
            auto_hide_top: Arc::new(AtomicBool::new(false)),
            panel_height: Arc::new(AtomicU32::new(PANEL_HIT_HEIGHT as u32)),
            alert_height: Arc::new(AtomicU32::new(0)),
        }
    }
}

pub fn position_notch_top_center<R: Runtime>(
    window: &WebviewWindow<R>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    let (target_x, target_y) = if let Some(mon) = monitor {
        let scale = mon.scale_factor();
        let screen_w = mon.size().width as f64 / scale;
        let mon_x = mon.position().x as f64 / scale;
        let mon_y = mon.position().y as f64 / scale;
        (mon_x + ((screen_w - width) / 2.0).max(0.0), mon_y)
    } else {
        (0.0, 0.0)
    };

    window
        .set_size(Size::Logical(LogicalSize::new(width, height)))
        .map_err(|e| format!("failed to size notch: {e}"))?;
    window
        .set_position(Position::Logical(LogicalPosition::new(target_x, target_y)))
        .map_err(|e| format!("failed to position notch: {e}"))?;

    Ok(())
}

/// Lock-free Win32 cursor hit-test watcher: reads HWND geometry via GetWindowRect + IsWindowVisible
/// directly without blocking Tauri's main UI thread on every tick.
#[cfg(target_os = "windows")]
pub fn start_notch_hover_watcher(
    app: AppHandle,
    state: NotchControlState,
    hwnd_raw: isize,
    initial_scale: f64,
) {
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect, IsWindowVisible};

    let _ = std::thread::Builder::new()
        .name("win-notch-hover".into())
        .spawn(move || {
            let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
            let scale = if initial_scale > 0.0 { initial_scale } else { 1.0 };
            let mut last_ignore: Option<bool> = None;
            let mut leave_started: Option<Instant> = None;
            let mut tuck_hovered = false;
            let mut tuck_dwell_started: Option<Instant> = None;
            let mut prev_tucked_collapsed = false;
            let mut tuck_wait_leave = false;

            loop {
                std::thread::sleep(Duration::from_millis(25));

                if hwnd_raw == 0 {
                    continue;
                }

                let visible = unsafe { IsWindowVisible(hwnd).as_bool() };
                if !visible {
                    continue;
                }

                let mut rect = RECT::default();
                if unsafe { GetWindowRect(hwnd, &mut rect).is_err() } {
                    continue;
                }

                let mut pt = POINT::default();
                if unsafe { GetCursorPos(&mut pt).is_err() } {
                    continue;
                }

                let Some(window) = app.get_webview_window("notch") else {
                    continue;
                };

                let win_w = (rect.right - rect.left) as f64;
                let center_x = rect.left as f64 + (win_w / 2.0);
                let top_y = rect.top as f64;
                let float_top = top_y + (FLOAT_TOP_MARGIN * scale);
                let cx = pt.x as f64;
                let cy = pt.y as f64;

                let left_button_down =
                    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 };
                let pinned = state.pinned.load(Ordering::Relaxed);
                let input_locked = state.input_locked.load(Ordering::Relaxed);
                let auto_open = state.hover_auto_open.load(Ordering::Relaxed);
                let is_expanded = state.expanded.load(Ordering::Relaxed);
                let auto_hide_top = state.auto_hide_top.load(Ordering::Relaxed);
                let is_tucked = !is_expanded && (state.tucked.load(Ordering::Relaxed) || auto_hide_top);

                if is_tucked && !prev_tucked_collapsed {
                    tuck_hovered = false;
                    tuck_dwell_started = None;
                    tuck_wait_leave = true;
                }
                prev_tucked_collapsed = is_tucked;

                let pill_half_w = (PILL_HIT_WIDTH * scale) / 2.0;
                let pill_h = PILL_HIT_HEIGHT * scale;
                let in_pill = cx >= center_x - pill_half_w
                    && cx <= center_x + pill_half_w
                    && cy >= float_top
                    && cy <= float_top + pill_h;

                let tuck_half_w = (TUCK_HIT_WIDTH * scale) / 2.0;
                let in_tuck_enter = cx >= center_x - tuck_half_w
                    && cx <= center_x + tuck_half_w
                    && cy >= top_y
                    && cy <= top_y + (TUCK_ENTER_HEIGHT * scale);
                let in_tuck_stay = cx >= center_x - tuck_half_w
                    && cx <= center_x + tuck_half_w
                    && cy >= top_y
                    && cy <= top_y + (TUCK_STAY_HEIGHT * scale);

                let alert_h_logical = state.alert_height.load(Ordering::Relaxed) as f64;
                let alert_half_w = (ALERT_HIT_WIDTH * scale) / 2.0;
                let collapsed_alert_top = if is_tucked {
                    top_y + (8.0 * scale)
                } else {
                    float_top + pill_h
                };
                let in_collapsed_alert = alert_h_logical > 0.0
                    && cx >= center_x - alert_half_w
                    && cx <= center_x + alert_half_w
                    && cy > collapsed_alert_top
                    && cy <= collapsed_alert_top + ((alert_h_logical + 16.0) * scale);

                let panel_half_w = (PANEL_HIT_WIDTH * scale) / 2.0;
                let active_panel_h = state.panel_height.load(Ordering::Relaxed).max(240) as f64;
                let extra_alert_h = if alert_h_logical > 0.0 {
                    alert_h_logical + 16.0
                } else {
                    0.0
                };
                let panel_h = (active_panel_h + extra_alert_h) * scale;
                let in_panel = cx >= center_x - panel_half_w
                    && cx <= center_x + panel_half_w
                    && cy >= float_top
                    && cy <= float_top + panel_h;

                if !is_expanded {
                    if is_tucked {
                        if !in_tuck_stay {
                            tuck_wait_leave = false;
                        }
                        if tuck_hovered {
                            if !in_tuck_stay && !left_button_down {
                                tuck_hovered = false;
                                tuck_dwell_started = None;
                            }
                        } else if in_tuck_enter {
                            tuck_hovered = true;
                        }

                        let should_ignore = !(tuck_hovered || in_collapsed_alert);
                        if last_ignore != Some(should_ignore) {
                            let _ = window.set_ignore_cursor_events(should_ignore);
                            last_ignore = Some(should_ignore);
                        }

                        // Auto-hide mode: brief dwell on the slim top handle glides the notch open
                        if tuck_hovered && auto_hide_top && auto_open && !tuck_wait_leave {
                            match tuck_dwell_started {
                                None => tuck_dwell_started = Some(Instant::now()),
                                Some(since)
                                    if since.elapsed() >= Duration::from_millis(TUCK_DWELL_MS) =>
                                {
                                    state.expanded.store(true, Ordering::Relaxed);
                                    tuck_dwell_started = None;
                                    tuck_hovered = false;
                                    leave_started = None;
                                    if last_ignore != Some(false) {
                                        let _ = window.set_ignore_cursor_events(false);
                                        last_ignore = Some(false);
                                    }
                                    let _ = window.emit("notch-state", true);
                                }
                                _ => {}
                            }
                        } else {
                            tuck_dwell_started = None;
                        }
                    } else {
                        tuck_hovered = false;
                        tuck_dwell_started = None;
                        let should_ignore = !(in_pill || in_collapsed_alert);
                        if last_ignore != Some(should_ignore) {
                            let _ = window.set_ignore_cursor_events(should_ignore);
                            last_ignore = Some(should_ignore);
                        }

                        if in_pill && auto_open {
                            state.expanded.store(true, Ordering::Relaxed);
                            leave_started = None;
                            if last_ignore != Some(false) {
                                let _ = window.set_ignore_cursor_events(false);
                                last_ignore = Some(false);
                            }
                            let _ = window.emit("notch-state", true);
                        }
                    }
                } else {
                    tuck_hovered = false;
                    tuck_dwell_started = None;
                    let keep_interactive = in_panel || left_button_down;
                    let should_ignore = !keep_interactive;
                    if last_ignore != Some(should_ignore) {
                        let _ = window.set_ignore_cursor_events(should_ignore);
                        last_ignore = Some(should_ignore);
                    }

                    if in_panel || pinned || input_locked || left_button_down {
                        leave_started = None;
                    } else {
                        match leave_started {
                            None => leave_started = Some(Instant::now()),
                            Some(since)
                                if since.elapsed() >= Duration::from_millis(CLOSE_GRACE_MS) =>
                            {
                                state.expanded.store(false, Ordering::Relaxed);
                                leave_started = None;
                                let _ = window.emit("notch-state", false);
                                let next_ignore = if auto_hide_top {
                                    !in_collapsed_alert
                                } else {
                                    !(in_pill || in_collapsed_alert)
                                };
                                let _ = window.set_ignore_cursor_events(next_ignore);
                                last_ignore = Some(next_ignore);
                            }
                            _ => {}
                        }
                    }
                }
            }
        });
}

#[cfg(not(target_os = "windows"))]
pub fn start_notch_hover_watcher(
    _app: AppHandle,
    _state: NotchControlState,
    _hwnd_raw: isize,
    _initial_scale: f64,
) {
}

#[tauri::command]
pub fn set_notch_expanded(
    window: WebviewWindow,
    state: State<'_, NotchControlState>,
    expanded: bool,
) -> Result<(), String> {
    state.expanded.store(expanded, Ordering::Relaxed);
    if expanded {
        state.tucked.store(false, Ordering::Relaxed);
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.emit("notch-tucked", false);
    }
    let _ = window.emit("notch-state", expanded);
    Ok(())
}

#[tauri::command]
pub fn set_notch_tucked(
    window: WebviewWindow,
    state: State<'_, NotchControlState>,
    tucked: bool,
) -> Result<(), String> {
    state.tucked.store(tucked, Ordering::Relaxed);
    if tucked {
        state.pinned.store(false, Ordering::Relaxed);
        state.expanded.store(false, Ordering::Relaxed);
        let _ = window.emit("notch-state", false);
    }
    let _ = window.emit("notch-tucked", tucked);
    Ok(())
}

#[tauri::command]
pub fn set_notch_auto_hide_top(
    window: WebviewWindow,
    state: State<'_, NotchControlState>,
    enabled: bool,
) -> Result<(), String> {
    state.auto_hide_top.store(enabled, Ordering::Relaxed);
    if !enabled {
        state.tucked.store(false, Ordering::Relaxed);
        let _ = window.emit("notch-tucked", false);
    }
    Ok(())
}

#[tauri::command]
pub fn set_notch_pinned(
    state: State<'_, NotchControlState>,
    pinned: bool,
) -> Result<(), String> {
    state.pinned.store(pinned, Ordering::Relaxed);
    if pinned {
        state.expanded.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub fn set_notch_input_lock(
    state: State<'_, NotchControlState>,
    locked: bool,
) -> Result<(), String> {
    state.input_locked.store(locked, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn set_notch_hover_auto_open(
    state: State<'_, NotchControlState>,
    enabled: bool,
) -> Result<(), String> {
    state.hover_auto_open.store(enabled, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn set_notch_panel_height(
    state: State<'_, NotchControlState>,
    height: u32,
) -> Result<(), String> {
    let clamped = height.clamp(240, 580);
    state.panel_height.store(clamped, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn set_notch_alert_height(
    state: State<'_, NotchControlState>,
    height: u32,
) -> Result<(), String> {
    let clamped = height.min(180);
    state.alert_height.store(clamped, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn recenter_notch(window: WebviewWindow) -> Result<(), String> {
    position_notch_top_center(&window, NOTCH_WINDOW_WIDTH, NOTCH_WINDOW_HEIGHT)
}

#[tauri::command]
pub fn set_widget_always_on_top(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    window
        .set_always_on_top(enabled)
        .map_err(|e| format!("failed to update always-on-top: {e}"))
}

#[tauri::command]
pub fn set_widget_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    window
        .set_size(Size::Logical(LogicalSize::new(width, height)))
        .map_err(|e| format!("failed to resize widget: {e}"))
}

fn is_window_actually_visible(window: &WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;
        if let Ok(raw) = window.hwnd() {
            return unsafe { IsWindowVisible(HWND(raw.0)).as_bool() };
        }
    }
    window.is_visible().unwrap_or(false)
}

fn force_hide_window(window: &WebviewWindow) {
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

#[tauri::command]
pub fn hide_widget(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let is_popout = window.label() == "now-playing";
    force_hide_window(&window);
    if is_popout {
        let _ = app.emit("popout-visibility", false);
    }
    Ok(())
}

#[tauri::command]
pub fn is_popout_visible(app: AppHandle) -> bool {
    app.get_webview_window("now-playing")
        .map(|w| is_window_actually_visible(&w))
        .unwrap_or(false)
}

#[tauri::command]
pub fn open_now_playing_popout(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("now-playing")
        .ok_or_else(|| "now-playing window not found".to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    let _ = app.emit("popout-visibility", true);
    Ok(())
}

#[tauri::command]
pub fn open_whatsapp_popout(app: AppHandle, jid: Option<String>) -> Result<(), String> {
    let window = app
        .get_webview_window("whatsapp")
        .ok_or_else(|| "whatsapp window not found".to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    if let Some(target_jid) = jid {
        let _ = app.emit("wa-popout-select", target_jid);
    }
    Ok(())
}

#[tauri::command]
pub fn toggle_now_playing_popout(app: AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("now-playing")
        .ok_or_else(|| "now-playing window not found".to_string())?;
    if is_window_actually_visible(&window) {
        force_hide_window(&window);
        let _ = app.emit("popout-visibility", false);
        Ok(false)
    } else {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        let _ = app.emit("popout-visibility", true);
        Ok(true)
    }
}

#[tauri::command]
pub fn open_windows_settings(page: String) -> Result<(), String> {
    let uri = match page.as_str() {
        "bluetooth" => "ms-settings:bluetooth",
        "connecteddevices" => "ms-settings:connecteddevices",
        "sound" => "ms-settings:sound",
        _ => return Err(format!("unsupported Windows settings page: {page}")),
    };

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", uri])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("failed to open {uri}: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = uri;
        Err("Windows Settings deep links are only available on Windows".to_string())
    }
}
