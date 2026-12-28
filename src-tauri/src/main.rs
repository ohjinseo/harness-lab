#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod report;
mod trace;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
async fn import_log(app: tauri::AppHandle) -> Result<Option<trace::Run>, String> {
    pick(
        app,
        "Codex JSONL",
        &["jsonl", "ndjson", "json"],
        trace::parse,
    )
    .await
}

#[tauri::command]
async fn import_report(app: tauri::AppHandle) -> Result<Option<report::Report>, String> {
    pick(app, "JUnit XML", &["xml"], report::parse).await
}

async fn pick<T: Send + 'static>(
    app: tauri::AppHandle,
    label: &'static str,
    extensions: &'static [&'static str],
    parse: fn(std::fs::File, String) -> Result<T, String>,
) -> Result<Option<T>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app
            .dialog()
            .file()
            .add_filter(label, extensions)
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
        parse(file, name).map(Some)
    })
    .await
    .map_err(|_| "파일 처리 작업이 중단됐습니다.".to_owned())?
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![import_log, import_report])
        .run(tauri::generate_context!())
        .expect("Failed to start Harness Lab");
}
