use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(windows)]
use std::process::Command;

use crate::state::AppState;
use crate::backend;

#[tauri::command]
pub fn get_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub fn app_quit(app: AppHandle) {
    if let Ok(mut state) = app.state::<Mutex<AppState>>().lock() {
        state.is_quitting = true;
    }
    app.exit(0);
}

#[tauri::command]
pub fn minimize_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
pub fn toggle_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

#[tauri::command]
pub fn open_logs_folder(app: AppHandle) -> Result<String, String> {
    let logs_dir = app.path().app_log_dir()
        .map_err(|e| format!("Failed to get logs dir: {}", e))?;
    std::fs::create_dir_all(&logs_dir).ok();
    open::that(&logs_dir).map_err(|e| format!("Failed to open: {}", e))?;
    Ok(logs_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_user_data_folder(app: AppHandle) -> Result<String, String> {
    let data_dir = app.path().app_data_dir()
        .map_err(|e| format!("Failed to get data dir: {}", e))?;
    std::fs::create_dir_all(&data_dir).ok();
    open::that(&data_dir).map_err(|e| format!("Failed to open: {}", e))?;
    Ok(data_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn restart_backend(app: AppHandle) -> Result<serde_json::Value, String> {
    // Kill existing backend process before restarting
    let old_port = app.state::<Mutex<AppState>>().lock()
        .map(|s| s.backend_port)
        .unwrap_or(0);
    if old_port > 0 {
        kill_backend_on_port(old_port);
    }

    // Wait for port to be freed
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;

    let port = backend::start_backend(&app).await?;
    if let Ok(mut state) = app.state::<Mutex<AppState>>().lock() {
        state.backend_port = port;
    }

    let ok = backend::wait_for_backend(port, 25_000).await;
    if ok {
        let _ = app.emit("backend-port", port);
    }
    Ok(serde_json::json!({ "ok": ok }))
}

/// Sync the recording state from the frontend into AppState.
/// Called by tauri-api.ts `setRecordingState()` on every recording start/stop.
#[tauri::command]
pub fn update_recording_state(
    state: State<'_, Mutex<AppState>>,
    value: bool,
) -> Result<(), String> {
    let mut s = state.lock().map_err(|e| e.to_string())?;
    s.is_recording = value;
    Ok(())
}

/// Kill any process listening on the given port (used to clean up old backend).
#[cfg(windows)]
fn kill_backend_on_port(port: u16) {
    // Use netstat to find PID, then taskkill
    let output = Command::new("cmd")
        .args(["/C", &format!("netstat -ano | findstr \":{}.*LISTENING\"", port)])
        .output();
    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if let Some(pid_str) = line.split_whitespace().last() {
                if let Ok(pid) = pid_str.parse::<u32>() {
                    if pid > 0 {
                        let _ = Command::new("taskkill")
                            .args(["/PID", &pid.to_string(), "/F"])
                            .output();
                        log::info!("Killed old backend process PID {} on port {}", pid, port);
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn kill_backend_on_port(_port: u16) {
    // No-op on non-Windows platforms
}
