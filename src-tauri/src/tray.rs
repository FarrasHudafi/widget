use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Runtime,
};

use crate::commands::window::{
    position_notch_top_center, NotchControlState, NOTCH_WINDOW_HEIGHT, NOTCH_WINDOW_WIDTH,
};
use std::sync::atomic::Ordering;

fn toggle_notch<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("notch") {
        let is_visible = window.is_visible().unwrap_or(false);
        if is_visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
            let _ = position_notch_top_center(&window, NOTCH_WINDOW_WIDTH, NOTCH_WINDOW_HEIGHT);
        }
    }
}

fn show_and_recenter<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<NotchControlState>() {
        state.tucked.store(false, Ordering::Relaxed);
    }
    if let Some(window) = app.get_webview_window("notch") {
        let _ = window.show();
        let _ = position_notch_top_center(&window, NOTCH_WINDOW_WIDTH, NOTCH_WINDOW_HEIGHT);
        let _ = window.emit("notch-tucked", false);
    }
}

fn toggle_tuck<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<NotchControlState>() {
        let next = !state.tucked.load(Ordering::Relaxed);
        state.tucked.store(next, Ordering::Relaxed);
        if next {
            state.pinned.store(false, Ordering::Relaxed);
            state.expanded.store(false, Ordering::Relaxed);
        }
        if let Some(window) = app.get_webview_window("notch") {
            let _ = window.show();
            if next {
                let _ = window.emit("notch-state", false);
            }
            let _ = window.emit("notch-tucked", next);
        }
    }
}

fn toggle_popout<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("now-playing") {
        let mut visible = window.is_visible().unwrap_or(false);
        #[cfg(target_os = "windows")]
        if let Ok(raw) = window.hwnd() {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;
            visible = unsafe { IsWindowVisible(HWND(raw.0)).as_bool() };
        }

        if visible {
            let _ = window.hide();
            #[cfg(target_os = "windows")]
            if let Ok(raw) = window.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                unsafe {
                    let _ = ShowWindow(HWND(raw.0), SW_HIDE);
                }
            }
            let _ = app.emit("popout-visibility", false);
        } else {
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit("popout-visibility", true);
        }
    }
}

fn toggle_whatsapp<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("whatsapp") {
        let mut visible = window.is_visible().unwrap_or(false);
        #[cfg(target_os = "windows")]
        if let Ok(raw) = window.hwnd() {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;
            visible = unsafe { IsWindowVisible(HWND(raw.0)).as_bool() };
        }

        if visible {
            let _ = window.hide();
            #[cfg(target_os = "windows")]
            if let Ok(raw) = window.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
                unsafe {
                    let _ = ShowWindow(HWND(raw.0), SW_HIDE);
                }
            }
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

pub fn setup_tray<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let toggle_item =
        MenuItem::with_id(app, "toggle-notch", "Tampilkan / Sembunyikan Notch", true, None::<&str>)?;
    let tuck_item = MenuItem::with_id(
        app,
        "toggle-tuck",
        "Sembunyikan ke Atas / Turunkan",
        true,
        None::<&str>,
    )?;
    let popout_item =
        MenuItem::with_id(app, "toggle-popout", "Tampilkan / Sembunyikan Now Playing", true, None::<&str>)?;
    let whatsapp_item =
        MenuItem::with_id(app, "toggle-whatsapp", "Tampilkan / Sembunyikan WhatsApp", true, None::<&str>)?;
    let recenter_item =
        MenuItem::with_id(app, "recenter", "Reset Posisi Tengah Atas", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Keluar Sela Notch", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &tuck_item,
            &popout_item,
            &whatsapp_item,
            &recenter_item,
            &sep,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("sela-notch-tray")
        .tooltip("Sela Notch")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| match event.id.as_ref() {
            "toggle-notch" => toggle_notch(app_handle),
            "toggle-tuck" => toggle_tuck(app_handle),
            "toggle-popout" => toggle_popout(app_handle),
            "toggle-whatsapp" => toggle_whatsapp(app_handle),
            "recenter" => show_and_recenter(app_handle),
            "quit" => app_handle.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_notch(tray.app_handle());
            }
        });

    if let Ok(icon) = Image::from_bytes(include_bytes!("../icons/icon.png")) {
        builder = builder.icon(icon);
    } else if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
