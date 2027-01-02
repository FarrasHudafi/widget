use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappChat {
    pub jid: String,
    pub name: String,
    pub is_group: bool,
    pub unread_count: u32,
    pub last_message: String,
    pub last_timestamp: u64,
    pub last_from_me: bool,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappMedia {
    pub kind: String, // "image" | "video" | "sticker" | "audio"
    pub url: String,
    #[serde(default)]
    pub preview_url: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub duration_sec: Option<u32>,
    #[serde(default)]
    pub is_gif: bool,
    #[serde(default)]
    pub is_ptt: bool,
    #[serde(default)]
    pub waveform: Option<Vec<u8>>,
    #[serde(default)]
    pub caption: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappMessage {
    pub id: String,
    pub jid: String,
    pub from_me: bool,
    pub sender_name: String,
    pub text: String,
    pub timestamp: u64,
    pub status: String,
    #[serde(default)]
    pub media: Option<WhatsappMedia>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappState {
    pub status: String, // disconnected | connecting | qr | connected
    pub account_name: String,
    pub phone_number: String,
    pub qr_data_url: Option<String>,
    pub chats: Vec<WhatsappChat>,
    pub unread_total: u32,
    pub error: Option<String>,
}

impl Default for WhatsappState {
    fn default() -> Self {
        Self {
            status: "disconnected".into(),
            account_name: String::new(),
            phone_number: String::new(),
            qr_data_url: None,
            chats: Vec::new(),
            unread_total: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappIncomingMessage {
    pub id: String,
    pub jid: String,
    pub sender_name: String,
    pub chat_name: String,
    pub is_group: bool,
    pub avatar_url: Option<String>,
    pub text: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsappIncomingCall {
    pub call_id: String,
    pub jid: String,
    pub raw_from: String,
    pub caller_name: String,
    pub avatar_url: Option<String>,
    pub is_video: bool,
    pub is_group: bool,
    pub status: String,
    pub timestamp: u64,
}

struct BridgeRuntime {
    child: Child,
    stdin: ChildStdin,
}

#[derive(Default)]
struct WhatsappInner {
    state: WhatsappState,
    messages: HashMap<String, Vec<WhatsappMessage>>,
    runtime: Option<BridgeRuntime>,
    app: Option<AppHandle>,
}

#[derive(Clone, Default)]
pub struct WhatsappStore(Arc<Mutex<WhatsappInner>>);

fn whatsapp_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?
        .join("whatsapp-data");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("failed to create whatsapp data dir: {e}"))?;
    Ok(dir)
}

fn resolve_bridge_script(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    // 1. Development workspace path relative to CARGO_MANIFEST_DIR (src-tauri -> parent -> wa-bridge)
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(root) = manifest_dir.parent() {
        candidates.push(root.join("wa-bridge").join("server.mjs"));
    }

    // 2. Current working directory / parent
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("wa-bridge").join("server.mjs"));
        if let Some(p) = cwd.parent() {
            candidates.push(p.join("wa-bridge").join("server.mjs"));
        }
    }

    // 3. Bundled Tauri resource directory or executable sibling
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("wa-bridge").join("server.mjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("wa-bridge").join("server.mjs"));
        }
    }

    candidates.into_iter().find(|p| p.exists())
}

impl WhatsappStore {
    pub fn init(&self, app: AppHandle) {
        if let Ok(mut guard) = self.0.lock() {
            guard.app = Some(app.clone());
        }

        // Auto-reconnect silently on boot ONLY if user already linked WhatsApp previously
        if let Ok(data_dir) = whatsapp_data_dir(&app) {
            if data_dir.join("auth").join("creds.json").exists() {
                let store = self.clone();
                std::thread::spawn(move || {
                    let _ = store.send_command(&app, json!({ "cmd": "connect" }));
                });
            }
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut rt) = guard.runtime.take() {
                drop(rt.stdin);
                let _ = rt.child.kill();
                let _ = rt.child.wait();
            }
        }
    }

    fn ensure_started(&self, app: &AppHandle) -> Result<(), String> {
        {
            let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(rt) = guard.runtime.as_mut() {
                match rt.child.try_wait() {
                    Ok(None) => return Ok(()),
                    _ => {
                        guard.runtime = None;
                    }
                }
            }
        }

        let script = resolve_bridge_script(app)
            .ok_or_else(|| "wa-bridge/server.mjs tidak ditemukan".to_string())?;
        let bridge_dir = script
            .parent()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        let data_dir = whatsapp_data_dir(app)?;

        let mut cmd = Command::new("node");
        cmd.arg(&script)
            .arg(&data_dir)
            .current_dir(&bridge_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Gagal menjalankan Node.js untuk WhatsApp bridge: {e}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Gagal membuka stdin wa-bridge".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Gagal membuka stdout wa-bridge".to_string())?;

        {
            let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.app = Some(app.clone());
            guard.runtime = Some(BridgeRuntime { child, stdin });
        }

        let store_arc = self.0.clone();
        let app_handle = app.clone();

        let _ = std::thread::Builder::new()
            .name("wa-bridge-reader".into())
            .spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(frame) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };
                    let kind = frame.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    match kind {
                        "state" => {
                            if let Some(data) = frame.get("data") {
                                if let Ok(st) = serde_json::from_value::<WhatsappState>(data.clone())
                                {
                                    if let Ok(mut g) = store_arc.lock() {
                                        g.state = st.clone();
                                    }
                                    let _ = app_handle.emit("wa-state", &st);
                                }
                            }
                        }
                        "messages" => {
                            let jid = frame
                                .get("jid")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            if !jid.is_empty() {
                                if let Some(arr) = frame.get("messages") {
                                    if let Ok(msgs) =
                                        serde_json::from_value::<Vec<WhatsappMessage>>(arr.clone())
                                    {
                                        if let Ok(mut g) = store_arc.lock() {
                                            g.messages.insert(jid.clone(), msgs.clone());
                                        }
                                        let _ = app_handle.emit(
                                            "wa-messages",
                                            &json!({ "jid": jid, "messages": msgs }),
                                        );
                                    }
                                }
                            }
                        }
                        "incoming_message" => {
                            if let Some(data) = frame.get("data") {
                                if let Ok(evt) =
                                    serde_json::from_value::<WhatsappIncomingMessage>(data.clone())
                                {
                                    let _ = app_handle.emit("wa-incoming-message", &evt);
                                }
                            }
                        }
                        "incoming_call" => {
                            if let Some(data) = frame.get("data") {
                                if let Ok(evt) =
                                    serde_json::from_value::<WhatsappIncomingCall>(data.clone())
                                {
                                    let _ = app_handle.emit("wa-incoming-call", &evt);
                                }
                            }
                        }
                        "command_error" => {
                            if let Some(msg) = frame.get("error").and_then(|v| v.as_str()) {
                                let _ = app_handle.emit("wa-error", msg);
                            }
                        }
                        _ => {}
                    }
                }

                // Bridge exited cleanly or unexpectedly -> mark disconnected
                let next_state = {
                    let mut g = store_arc.lock().unwrap_or_else(|e| e.into_inner());
                    g.runtime = None;
                    if g.state.status != "disconnected" {
                        g.state.status = "disconnected".into();
                        g.state.qr_data_url = None;
                    }
                    g.state.clone()
                };
                let _ = app_handle.emit("wa-state", &next_state);
            });

        Ok(())
    }

    fn send_command(&self, app: &AppHandle, payload: Value) -> Result<(), String> {
        self.ensure_started(app)?;
        let line = format!("{}\n", payload);
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let Some(rt) = guard.runtime.as_mut() else {
            return Err("WhatsApp bridge belum aktif".into());
        };
        rt.stdin
            .write_all(line.as_bytes())
            .and_then(|_| rt.stdin.flush())
            .map_err(|e| format!("Gagal mengirim perintah ke wa-bridge: {e}"))
    }

    fn snapshot(&self) -> WhatsappState {
        self.0
            .lock()
            .map(|g| g.state.clone())
            .unwrap_or_default()
    }
}

#[tauri::command]
pub fn wa_get_state(store: State<'_, WhatsappStore>) -> Result<WhatsappState, String> {
    Ok(store.snapshot())
}

#[tauri::command]
pub fn wa_connect(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
) -> Result<WhatsappState, String> {
    {
        let mut g = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if g.state.status == "disconnected" {
            g.state.status = "connecting".into();
            g.state.error = None;
        }
    }
    store.send_command(&app, json!({ "cmd": "connect" }))?;
    Ok(store.snapshot())
}

#[tauri::command]
pub fn wa_disconnect(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    logout: bool,
) -> Result<WhatsappState, String> {
    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);

    if has_runtime {
        let _ = store.send_command(&app, json!({ "cmd": "disconnect", "logout": logout }));
    } else if logout {
        if let Ok(dir) = whatsapp_data_dir(&app) {
            let _ = std::fs::remove_dir_all(dir.join("auth"));
            let _ = std::fs::remove_file(dir.join("store.json"));
        }
    }

    let mut g = store.0.lock().unwrap_or_else(|e| e.into_inner());
    g.state.status = "disconnected".into();
    g.state.qr_data_url = None;
    g.state.error = None;
    if logout {
        g.state.chats.clear();
        g.state.unread_total = 0;
        g.state.account_name.clear();
        g.state.phone_number.clear();
        g.messages.clear();
    }
    let snap = g.state.clone();
    drop(g);
    let _ = app.emit("wa-state", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn wa_get_messages(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    jid: String,
) -> Result<Vec<WhatsappMessage>, String> {
    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);
    if has_runtime {
        let _ = store.send_command(&app, json!({ "cmd": "get_messages", "jid": jid }));
    }
    let cached = store
        .0
        .lock()
        .ok()
        .and_then(|g| g.messages.get(&jid).cloned())
        .unwrap_or_default();
    Ok(cached)
}

#[tauri::command]
pub fn wa_send_message(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    jid: String,
    text: String,
) -> Result<(), String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    store.send_command(
        &app,
        json!({
            "cmd": "send_message",
            "jid": jid,
            "text": trimmed,
        }),
    )
}

#[tauri::command]
pub fn wa_mark_read(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    jid: String,
) -> Result<(), String> {
    if let Ok(mut g) = store.0.lock() {
        for c in &mut g.state.chats {
            if c.jid == jid {
                c.unread_count = 0;
            }
        }
        g.state.unread_total = g
            .state
            .chats
            .iter()
            .filter(|c| !c.muted && !c.archived)
            .map(|c| c.unread_count)
            .sum();
    }
    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);
    if has_runtime {
        let _ = store.send_command(&app, json!({ "cmd": "mark_read", "jid": jid }));
    }
    Ok(())
}

#[tauri::command]
pub fn wa_reject_call(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    call_id: String,
    from: String,
) -> Result<(), String> {
    store.send_command(
        &app,
        json!({
            "cmd": "reject_call",
            "callId": call_id,
            "from": from,
        }),
    )
}

#[tauri::command]
pub fn wa_set_mute(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    jid: String,
    muted: bool,
) -> Result<(), String> {
    let snap = {
        let mut g = store.0.lock().unwrap_or_else(|e| e.into_inner());
        for c in &mut g.state.chats {
            if c.jid == jid {
                c.muted = muted;
            }
        }
        g.state.unread_total = g
            .state
            .chats
            .iter()
            .filter(|c| !c.muted && !c.archived)
            .map(|c| c.unread_count)
            .sum();
        g.state.clone()
    };
    let _ = app.emit("wa-state", &snap);

    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);
    if has_runtime {
        store.send_command(&app, json!({ "cmd": "set_mute", "jid": jid, "muted": muted }))?;
    }
    Ok(())
}

#[tauri::command]
pub fn wa_sync_mutes(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
) -> Result<(), String> {
    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);
    if has_runtime {
        store.send_command(&app, json!({ "cmd": "sync_mutes" }))?;
    }
    Ok(())
}

/// Re-syncs profile picture and on-demand media history for a single WhatsApp chat.
#[tauri::command]
pub fn wa_resync_chat(
    app: AppHandle,
    store: State<'_, WhatsappStore>,
    jid: String,
) -> Result<(), String> {
    let has_runtime = store
        .0
        .lock()
        .map(|g| g.runtime.is_some())
        .unwrap_or(false);
    if has_runtime {
        store.send_command(&app, json!({ "cmd": "resync_chat", "jid": jid }))?;
    }
    Ok(())
}

#[tauri::command]
pub fn wa_open_desktop() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", "whatsapp://"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Gagal membuka WhatsApp Desktop: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(())
    }
}
