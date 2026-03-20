use tauri::AppHandle;
use tauri_plugin_store::StoreExt;
use tauri_plugin_updater::UpdaterExt;

const STORE_NAME: &str = "voiceforge-app.json";

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<(), String> {
    let updater = app.updater()
        .map_err(|e| format!("Updater not available: {}", e))?;
    let _update = updater.check()
        .await
        .map_err(|e| format!("Update check failed: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn get_update_channel(app: AppHandle) -> Result<String, String> {
    let store = app.store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    let val = store.get("updateChannel");
    match val {
        Some(v) => Ok(v.as_str().unwrap_or("stable").to_string()),
        None => Ok("stable".to_string()),
    }
}

#[tauri::command]
pub fn set_update_channel(app: AppHandle, channel: String) -> Result<(), String> {
    let store = app.store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    store.set("updateChannel", serde_json::json!(channel));
    store.save().map_err(|e| format!("Save error: {}", e))?;
    Ok(())
}
