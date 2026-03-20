use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_store::StoreExt;

const STORE_NAME: &str = "voiceforge-app.json";

/// Auto-updater plugin is disabled until signing + update endpoint are configured.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<(), String> {
    app.notification()
        .builder()
        .title("VoiceForge")
        .body("Automatic updates are not enabled yet. Install new builds from GitHub when you publish releases.")
        .show()
        .map_err(|e| format!("Notification error: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn get_update_channel(app: AppHandle) -> Result<String, String> {
    let store = app
        .store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    let val = store.get("updateChannel");
    match val {
        Some(v) => Ok(v.as_str().unwrap_or("stable").to_string()),
        None => Ok("stable".to_string()),
    }
}

#[tauri::command]
pub fn set_update_channel(app: AppHandle, channel: String) -> Result<(), String> {
    let store = app
        .store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    store.set("updateChannel", serde_json::json!(channel));
    store.save().map_err(|e| format!("Save error: {}", e))?;
    Ok(())
}
