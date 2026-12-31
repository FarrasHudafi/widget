use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetItem {
    pub id: String,
    pub title: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoItem {
    pub id: String,
    pub text: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceData {
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub tasks: Vec<TaskItem>,
    #[serde(default)]
    pub clipboard: Vec<String>,
    #[serde(default)]
    pub snippets: Vec<SnippetItem>,
    #[serde(default)]
    pub memos: Vec<MemoItem>,
}

fn is_untouched_legacy_seed(data: &WorkspaceData) -> bool {
    const LEGACY_TASKS: &[&str] = &[
        "Pick up the film",
        "Water the plants",
        "Send the trail map",
        "Book the picnic table",
        "Ambil roll film",
        "Siram tanaman di balkon",
        "Kirim peta jalur",
        "Booking meja piknik",
    ];
    const LEGACY_CLIP: &[&str] = &[
        "npm run tauri dev",
        "ms-settings:bluetooth",
        "https://v2.tauri.app/start/",
    ];

    let tasks_legacy = !data.tasks.is_empty()
        && data.tasks.iter().all(|t| {
            matches!(t.id.as_str(), "t-1" | "t-2" | "t-3" | "t-4")
                && LEGACY_TASKS.contains(&t.text.as_str())
        });
    let clip_legacy = !data.clipboard.is_empty()
        && data
            .clipboard
            .iter()
            .all(|c| LEGACY_CLIP.contains(&c.as_str()));
    let notes_legacy = data.notes.trim().starts_with("Quick scratchpad for today:")
        || data.notes.trim().starts_with("Catatan cepat hari ini:");

    tasks_legacy && (clip_legacy || notes_legacy)
}

fn workspace_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create app data dir: {e}"))?;
    Ok(dir.join("workspace.json"))
}

#[tauri::command]
pub fn load_workspace_data(app: AppHandle) -> Result<WorkspaceData, String> {
    let path = workspace_file_path(&app)?;
    if !path.exists() {
        return Ok(WorkspaceData::default());
    }

    let raw = fs::read_to_string(&path).map_err(|e| format!("failed to read workspace: {e}"))?;
    let mut data = serde_json::from_str::<WorkspaceData>(&raw).unwrap_or_default();
    if is_untouched_legacy_seed(&data) {
        data = WorkspaceData::default();
    }
    Ok(data)
}

#[tauri::command]
pub fn save_workspace_data(app: AppHandle, data: WorkspaceData) -> Result<(), String> {
    let path = workspace_file_path(&app)?;
    let serialized =
        serde_json::to_string_pretty(&data).map_err(|e| format!("failed to serialize: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("failed to save workspace: {e}"))
}
