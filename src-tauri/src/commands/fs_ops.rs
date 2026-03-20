use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn save_audio_file(app: AppHandle, buffer: Vec<u8>, filename: String) -> Result<String, String> {
    let data_dir = app.path().app_data_dir()
        .map_err(|e| format!("Failed to get data dir: {}", e))?;
    let recordings_dir = data_dir.join("recordings");
    std::fs::create_dir_all(&recordings_dir)
        .map_err(|e| format!("Failed to create dir: {}", e))?;

    let file_path = recordings_dir.join(&filename);
    std::fs::write(&file_path, &buffer)
        .map_err(|e| format!("Failed to write: {}", e))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn read_audio_file(_app: AppHandle, file_path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&file_path)
        .map_err(|e| format!("Failed to read: {}", e))
}
