mod commands;
mod tray;

use tauri::Manager;

use commands::{
    audio::{
        get_audio_state, set_app_session_mute, set_app_session_volume, set_audio_device_mute,
        set_audio_device_volume, set_default_audio_device,
    },
    bluetooth::{get_bluetooth_state, toggle_bluetooth_device, toggle_bluetooth_power, BluetoothStore},
    downloads::{get_download_state, open_downloads_folder, DownloadStore},
    media::{
        dismiss_now_playing_popout, get_auto_show_popout, get_media_state, media_cycle_session,
        media_next_track, media_play_pause, media_prev_track, media_seek, media_set_mute,
        media_set_repeat, media_set_shuffle, media_set_volume, set_auto_show_popout, MediaStore,
    },
    system::{get_system_stats, SystemStore},
    video_preview::{
        resolve_youtube_video_id, search_youtube_tracks, stop_video_preview, sync_video_preview,
        VideoPreviewStore,
    },
    whatsapp::{
        wa_connect, wa_disconnect, wa_get_messages, wa_get_state, wa_mark_read, wa_open_desktop,
        wa_reject_call, wa_resync_chat, wa_send_message, wa_set_mute, wa_sync_mutes, WhatsappStore,
    },
    window::{
        hide_widget, is_popout_visible, open_now_playing_popout, open_whatsapp_popout,
        open_windows_settings, position_notch_top_center, recenter_notch, set_notch_alert_height,
        set_notch_auto_hide_top, set_notch_expanded, set_notch_hover_auto_open,
        set_notch_input_lock, set_notch_panel_height, set_notch_pinned, set_notch_tucked,
        set_widget_always_on_top, set_widget_size, start_notch_hover_watcher,
        toggle_now_playing_popout, NotchControlState, NOTCH_WINDOW_HEIGHT, NOTCH_WINDOW_WIDTH,
    },
    workspace::{load_workspace_data, save_workspace_data},
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let notch_state = NotchControlState::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(notch_state.clone())
        .manage(BluetoothStore::default())
        .manage(DownloadStore::default())
        .manage(MediaStore::default())
        .manage(SystemStore::default())
        .manage(VideoPreviewStore::default())
        .manage(WhatsappStore::default())
        .setup(move |app| {
            let mut hwnd_raw: isize = 0;
            let mut scale: f64 = 1.0;

            if let Some(window) = app.get_webview_window("notch") {
                let _ = position_notch_top_center(
                    &window,
                    NOTCH_WINDOW_WIDTH,
                    NOTCH_WINDOW_HEIGHT,
                );
                let _ = window.set_ignore_cursor_events(true);
                scale = window.scale_factor().unwrap_or(1.0);
                #[cfg(target_os = "windows")]
                if let Ok(h) = window.hwnd() {
                    hwnd_raw = h.0 as isize;
                }
            }

            // Start lock-free Win32 cursor watcher + dedicated MTA Windows SMTC/WASAPI thread + Downloads watcher + WhatsApp auto-reconnect
            start_notch_hover_watcher(app.handle().clone(), notch_state.clone(), hwnd_raw, scale);
            app.state::<MediaStore>().start_worker(app.handle().clone());
            app.state::<DownloadStore>().start_worker(app.handle().clone());
            app.state::<WhatsappStore>().init(app.handle().clone());
            tray::setup_tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Smooth fixed-canvas Notch & Pop-out Window commands
            set_notch_expanded,
            set_notch_tucked,
            set_notch_auto_hide_top,
            set_notch_pinned,
            set_notch_input_lock,
            set_notch_hover_auto_open,
            set_notch_panel_height,
            set_notch_alert_height,
            recenter_notch,
            set_widget_always_on_top,
            set_widget_size,
            hide_widget,
            is_popout_visible,
            open_now_playing_popout,
            open_whatsapp_popout,
            toggle_now_playing_popout,
            open_windows_settings,
            // Workspace persistence
            load_workspace_data,
            save_workspace_data,
            // Real Windows WASAPI Audio Devices, Switcher, Mic & Per-App Mixer
            get_audio_state,
            set_default_audio_device,
            set_audio_device_volume,
            set_audio_device_mute,
            set_app_session_volume,
            set_app_session_mute,
            // Bluetooth commands
            get_bluetooth_state,
            toggle_bluetooth_power,
            toggle_bluetooth_device,
            // System telemetry (CPU, RAM, Disk, GPU, Temps, Network, Uptime)
            get_system_stats,
            // Active Windows downloads live activity
            get_download_state,
            open_downloads_folder,
            // Now Playing / Media commands (dedicated MTA background thread)
            get_media_state,
            media_play_pause,
            media_next_track,
            media_prev_track,
            media_set_volume,
            media_set_mute,
            media_seek,
            media_set_shuffle,
            media_set_repeat,
            media_cycle_session,
            set_auto_show_popout,
            get_auto_show_popout,
            dismiss_now_playing_popout,
            // DWM live video mirror & YouTube search/resolver
            sync_video_preview,
            stop_video_preview,
            resolve_youtube_video_id,
            search_youtube_tracks,
            // WhatsApp Linked Device (QR) bridge commands
            wa_get_state,
            wa_connect,
            wa_disconnect,
            wa_get_messages,
            wa_send_message,
            wa_mark_read,
            wa_reject_call,
            wa_set_mute,
            wa_sync_mutes,
            wa_resync_chat,
            wa_open_desktop,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Sela Notch")
        .run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                if let Some(wa) = app_handle.try_state::<WhatsappStore>() {
                    wa.shutdown();
                }
            }
        });
}
