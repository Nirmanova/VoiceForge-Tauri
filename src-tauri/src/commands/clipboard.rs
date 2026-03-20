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
    app.clipboard().write_text(&text)
        .map_err(|e| format!("Clipboard write failed: {}", e))
}

#[tauri::command]
pub async fn paste_at_cursor(
    app: AppHandle,
    text: String,
    keep_in_clipboard: Option<bool>,
) -> Result<serde_json::Value, String> {
    if text.is_empty() {
        return Ok(serde_json::json!({ "success": false, "fallback": "clipboard" }));
    }

    let keep = keep_in_clipboard.unwrap_or(true);

    // When the user doesn't want the text left in clipboard, snapshot whatever is
    // there now so we can restore it after the paste completes.
    // read_text() returns Result<String, _>; .ok() gives Option<String>.
    let previous_clipboard: Option<String> = if !keep {
        app.clipboard().read_text().ok()
    } else {
        None
    };

    // Write transcription text to clipboard (required for Ctrl+V)
    app.clipboard().write_text(&text)
        .map_err(|e| format!("Clipboard write failed: {}", e))?;

    // Get stored external HWND
    let external_hwnd = {
        let state = app.state::<Mutex<AppState>>();
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.last_external_hwnd.take()
    };

    let paste_result = if let Some(hwnd) = external_hwnd {
        // Focus the external window
        foreground_window::focus_window(hwnd);
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;

        // Send Ctrl+V
        match foreground_window::send_ctrl_v() {
            Ok(true) => serde_json::json!({ "success": true }),
            Ok(false) | Err(_) => serde_json::json!({ "success": false, "fallback": "clipboard" }),
        }
    } else {
        serde_json::json!({ "success": false, "fallback": "clipboard" })
    };

    // If the user doesn't want the text kept in clipboard AND the paste succeeded,
    // restore whatever was there before (or clear it). If paste failed we intentionally
    // leave the transcription text in clipboard so the user can Ctrl+V manually.
    if !keep {
        let paste_succeeded = paste_result
            .get("success")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if paste_succeeded {
            // Give the target app a moment to consume the clipboard before we swap it back
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            match previous_clipboard.as_deref() {
                Some(prev) if !prev.is_empty() => {
                    let _ = app.clipboard().write_text(prev);
                }
                _ => {
                    // Nothing was there before — clear by writing empty string
                    let _ = app.clipboard().write_text("");
                }
            }
        }
    }

    Ok(paste_result)
}
