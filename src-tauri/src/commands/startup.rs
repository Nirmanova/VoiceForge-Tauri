use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

#[tauri::command]
pub fn get_startup_enabled(app: AppHandle) -> Result<bool, String> {
    let manager = app.autolaunch();
    manager.is_enabled().map_err(|e| format!("Autostart error: {}", e))
}

#[tauri::command]
pub fn set_startup_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| format!("Autostart enable error: {}", e))
    } else {
        manager.disable().map_err(|e| format!("Autostart disable error: {}", e))
    }
}
