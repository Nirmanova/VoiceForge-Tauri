use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::foreground_window;
use crate::state::AppState;

#[tauri::command]
pub fn write_to_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    if text.is_empty() {
        return Ok(());
    }
    app.clipboard()
        .write_text(&text)
        .map_err(|e| format!("Clipboard write failed: {}", e))
}

async fn restore_clipboard_if_needed(
    app: &AppHandle,
    keep: bool,
    previous_clipboard: Option<String>,
    paste_success: bool,
) {
    if !keep {
        tokio::time::sleep(std::time::Duration::from_millis(if paste_success {
            40
        } else {
            10
        }))
        .await;
        if let Some(prev) = previous_clipboard.as_deref() {
            if !prev.is_empty() {
                let _ = app.clipboard().write_text(prev);
            }
        }
    }
}

#[tauri::command]
pub async fn paste_at_cursor(
    app: AppHandle,
    text: String,
    keep_in_clipboard: Option<bool>,
    paste_mode: Option<String>,
) -> Result<serde_json::Value, String> {
    let mode = paste_mode.as_deref().unwrap_or("normal");
    let keep = keep_in_clipboard.unwrap_or(true);

    if mode == "upgrade" {
        let hwnd = {
            let state = app.state::<Mutex<AppState>>();
            let mut s = state.lock().map_err(|e| e.to_string())?;
            s.pending_paste_hwnd.take()
        };
        let Some(hwnd) = hwnd else {
            return Ok(serde_json::json!({ "success": false, "fallback": "clipboard" }));
        };
        if text.is_empty() {
            return Ok(serde_json::json!({ "success": false, "fallback": "clipboard" }));
        }

        let previous_clipboard: Option<String> = if !keep {
            app.clipboard().read_text().ok()
        } else {
            None
        };

        app.clipboard()
            .write_text(&text)
            .map_err(|e| format!("Clipboard write failed: {}", e))?;

        foreground_window::focus_window(hwnd);
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        let _ = foreground_window::send_ctrl_z();
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;

        let paste_ok = foreground_window::send_ctrl_v().unwrap_or(false);
        let paste_result = if paste_ok {
            serde_json::json!({ "success": true })
        } else {
            serde_json::json!({ "success": false, "fallback": "clipboard" })
        };

        restore_clipboard_if_needed(&app, keep, previous_clipboard, paste_ok).await;
        return Ok(paste_result);
    }

    {
        let state = app.state::<Mutex<AppState>>();
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.pending_paste_hwnd = None;
    }

    if text.is_empty() {
        return Ok(serde_json::json!({ "success": false, "fallback": "clipboard" }));
    }

    let previous_clipboard: Option<String> = if !keep {
        app.clipboard().read_text().ok()
    } else {
        None
    };

    app.clipboard()
        .write_text(&text)
        .map_err(|e| format!("Clipboard write failed: {}", e))?;

    let external_hwnd = {
        let state = app.state::<Mutex<AppState>>();
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.last_external_hwnd.take()
    };

    let paste_ok = if let Some(hwnd) = external_hwnd {
        foreground_window::focus_window(hwnd);
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;

        let ok = match foreground_window::send_ctrl_v() {
            Ok(true) => true,
            Ok(false) | Err(_) => false,
        };
        if mode == "optimistic" && ok {
            let state = app.state::<Mutex<AppState>>();
            let mut s = state.lock().map_err(|e| e.to_string())?;
            s.pending_paste_hwnd = Some(hwnd);
        }
        ok
    } else {
        false
    };

    let paste_result = if paste_ok {
        serde_json::json!({ "success": true })
    } else {
        serde_json::json!({ "success": false, "fallback": "clipboard" })
    };

    restore_clipboard_if_needed(&app, keep, previous_clipboard, paste_ok).await;

    Ok(paste_result)
}
