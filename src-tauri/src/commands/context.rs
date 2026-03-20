use std::sync::Mutex;
use tauri::{AppHandle, Manager};

use crate::state::{AppState, CapturedContext};

const CONTEXT_TTL_MS: i64 = 90_000;

#[tauri::command]
pub fn get_last_context(app: AppHandle) -> Result<Option<CapturedContext>, String> {
    let state = app.state::<Mutex<AppState>>();
    let s = state.lock().map_err(|e| e.to_string())?;

    match &s.stored_context {
        Some(ctx) => {
            let now = chrono::Utc::now().timestamp_millis();
            if now - ctx.captured_at > CONTEXT_TTL_MS {
                // Expired
                Ok(None)
            } else {
                Ok(Some(ctx.clone()))
            }
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn clear_context(app: AppHandle) -> Result<(), String> {
    let state = app.state::<Mutex<AppState>>();
    let mut s = state.lock().map_err(|e| e.to_string())?;
    s.stored_context = None;
    Ok(())
}

#[tauri::command]
pub fn update_context_settings(app: AppHandle, settings: serde_json::Value) -> Result<(), String> {
    let state = app.state::<Mutex<AppState>>();
    let mut s = state.lock().map_err(|e| e.to_string())?;

    if let Some(enabled) = settings.get("enabled").and_then(|v| v.as_bool()) {
        s.context_enabled = enabled;
    }
    if let Some(level) = settings.get("level").and_then(|v| v.as_str()) {
        s.context_level = level.to_string();
    }
    Ok(())
}
