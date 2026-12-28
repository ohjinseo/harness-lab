#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod trace;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
async fn import_log(app: tauri::AppHandle) -> Result<Option<trace::Run>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app
            .dialog()
            .file()
            .add_filter("Codex JSONL", &["jsonl", "ndjson", "json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| "로컬 파일을 선택하세요.")?;
        if !path.is_file() {
            return Err("일반 파일을 선택하세요.".into());
        }
        let file = std::fs::File::open(&path).map_err(|_| "파일을 읽을 수 없습니다.")?;
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        trace::parse(file, name).map(Some)
    })
    .await
    .map_err(|_| "파일 처리 작업이 중단됐습니다.".to_owned())?
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![import_log])
        .run(tauri::generate_context!())
        .expect("Failed to start Harness Lab");
}
