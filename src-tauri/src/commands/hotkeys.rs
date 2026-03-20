use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_store::StoreExt;

use crate::foreground_window;
use crate::state::AppState;

const STORE_NAME: &str = "voiceforge-app.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HotkeySettings {
    #[serde(rename = "toggleRecording")]
    pub toggle_recording: String,
    #[serde(rename = "cycleMode")]
    pub cycle_mode: String,
    pub reprocess: String,
    #[serde(rename = "toggleDualSTT")]
    pub toggle_dual_stt: String,
    pub cancel: String,
}

impl Default for HotkeySettings {
    fn default() -> Self {
        Self {
            toggle_recording: "CommandOrControl+Shift+9".to_string(),
            cycle_mode: "CommandOrControl+Shift+7".to_string(),
            reprocess: "CommandOrControl+Shift+8".to_string(),
            toggle_dual_stt: "CommandOrControl+Shift+6".to_string(),
            cancel: "Esc".to_string(),
        }
    }
}

fn get_hotkey_settings(app: &AppHandle) -> HotkeySettings {
    if let Ok(store) = app.store(STORE_NAME) {
        if let Some(val) = store.get("hotkeys") {
            if let Ok(settings) = serde_json::from_value::<HotkeySettings>(val.clone()) {
                return settings;
            }
        }
    }
    HotkeySettings::default()
}

fn save_hotkey_settings(app: &AppHandle, settings: &HotkeySettings) {
    if let Ok(store) = app.store(STORE_NAME) {
        if let Ok(val) = serde_json::to_value(settings) {
            store.set("hotkeys", val);
            let _ = store.save();
        }
    }
}

/// Register hotkeys on app startup.
pub fn register_default_hotkeys(app: &AppHandle) {
    let settings = get_hotkey_settings(app);
    if let Err(e) = register_hotkeys_inner(app, &settings) {
        log::warn!("Failed to register hotkeys: {}", e);
    }
}

fn register_hotkeys_inner(app: &AppHandle, settings: &HotkeySettings) -> Result<(), String> {
    let shortcuts = app.global_shortcut();

    // Unregister all existing shortcuts first
    let _ = shortcuts.unregister_all();

    // Cancel (only if not Esc — Esc is handled in-app)
    let cancel = settings.cancel.trim().to_lowercase();
    let has_cancel = !cancel.is_empty() && cancel != "escape" && cancel != "esc";

    // Register each shortcut with its handler
    let app_handle = app.clone();
    shortcuts.on_shortcut(settings.toggle_recording.as_str(), move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            handle_toggle_recording(&app_handle);
        }
    }).map_err(|e| format!("Failed to register toggleRecording: {}", e))?;

    let app_handle = app.clone();
    shortcuts.on_shortcut(settings.cycle_mode.as_str(), move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = app_handle.emit("mode:cycle", ());
        }
    }).map_err(|e| format!("Failed to register cycleMode: {}", e))?;

    let app_handle = app.clone();
    shortcuts.on_shortcut(settings.reprocess.as_str(), move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = app_handle.emit("reprocess", ());
        }
    }).map_err(|e| format!("Failed to register reprocess: {}", e))?;

    let app_handle = app.clone();
    shortcuts.on_shortcut(settings.toggle_dual_stt.as_str(), move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = app_handle.emit("dualSTT:toggle", ());
        }
    }).map_err(|e| format!("Failed to register toggleDualSTT: {}", e))?;

    if has_cancel {
        let app_handle = app.clone();
        shortcuts.on_shortcut(settings.cancel.as_str(), move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app_handle.emit("recording:cancel", ());
            }
        }).map_err(|e| format!("Failed to register cancel: {}", e))?;
    }

    Ok(())
}

fn handle_toggle_recording(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    let is_recording = state.lock().map(|s| s.is_recording).unwrap_or(false);

    if is_recording {
        // ── Stop recording ──
        if let Ok(mut s) = state.lock() {
            s.is_recording = false;
        }
        let _ = app.emit("recording:stop", ());

        // Clear focused-field cache on backend so next recording gets fresh context
        let backend_port = state.lock().map(|s| s.backend_port).unwrap_or(8000);
        tauri::async_runtime::spawn(async move {
            let _ = reqwest::Client::new()
                .post(format!("http://127.0.0.1:{}/api/context/clear-focused-cache", backend_port))
                .send()
                .await;
        });
    } else {
        // ── Start recording ──
        if let Ok(mut s) = state.lock() {
            s.is_recording = true;
        }

        // Get foreground HWND BEFORE Windows shifts focus to us
        let fg_hwnd = foreground_window::get_active_window_handle();

        // Compare against our own main window HWND to detect external app
        let our_hwnd = get_main_window_hwnd(app);
        let is_external = match (fg_hwnd, our_hwnd) {
            (Some(fg), Some(ours)) => fg != ours,
            (Some(_), None) => true,  // Can't get our HWND, assume external
            (None, _) => false,       // No foreground window
        };

        if is_external {
            if let Ok(mut s) = state.lock() {
                s.last_external_hwnd = fg_hwnd;
            }

            // Capture context: window title + app name
            if let Some(hwnd) = fg_hwnd {
                let title = foreground_window::get_window_title(hwnd);
                if !title.is_empty() {
                    let app_name = derive_app_name(&title);
                    let is_browser = is_browser_title(&title);

                    if let Ok(mut s) = state.lock() {
                        s.stored_context = Some(crate::state::CapturedContext {
                            app: Some(crate::state::AppContext {
                                app_name,
                                window_title: title,
                                is_browser,
                            }),
                            screen: None,
                            focused_field: None,
                            captured_at: chrono::Utc::now().timestamp_millis(),
                        });
                    }
                }
            }
        } else {
            if let Ok(mut s) = state.lock() {
                s.last_external_hwnd = None;
                s.stored_context = None;
            }
        }

        // Emit recording:start with wasFocused flag
        // wasFocused = true means user was in our app, false means external app
        let _ = app.emit("recording:start", !is_external);

        // Show the pill overlay when recording from an external app.
        // Spawned async so the hotkey callback thread returns immediately
        // and doesn't freeze while Tauri creates the Win32 window.
        if is_external {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = crate::commands::pill::show_pill(app_clone);
            });
        }
    }
}

/// Get the HWND of our main Tauri window
fn get_main_window_hwnd(app: &AppHandle) -> Option<isize> {
    let win = app.get_webview_window("main")?;
    #[cfg(windows)]
    {
        let hwnd = win.hwnd().ok()?;
        Some(hwnd.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = win;
        None
    }
}

/// Derive app name from window title (e.g., "Document - Word" → "Word")
fn derive_app_name(title: &str) -> String {
    let parts: Vec<&str> = title.split(" - ").collect();
    if parts.len() > 1 {
        parts.last().unwrap_or(&"Unknown").trim().to_string()
    } else {
        title.to_string()
    }
}

/// Check if the window title belongs to a browser
fn is_browser_title(title: &str) -> bool {
    let lower = title.to_lowercase();
    const BROWSERS: &[&str] = &[
        "chrome", "firefox", "edge", "brave", "opera",
        "vivaldi", "safari", "arc", "chromium",
    ];
    BROWSERS.iter().any(|b| lower.contains(b))
}

#[tauri::command]
pub fn update_hotkeys(app: AppHandle, new_hotkeys: serde_json::Value) -> Result<serde_json::Value, String> {
    let mut current = get_hotkey_settings(&app);

    if let Some(obj) = new_hotkeys.as_object() {
        if let Some(v) = obj.get("toggleRecording").and_then(|v| v.as_str()) {
            current.toggle_recording = v.to_string();
        }
        if let Some(v) = obj.get("cycleMode").and_then(|v| v.as_str()) {
            current.cycle_mode = v.to_string();
        }
        if let Some(v) = obj.get("reprocess").and_then(|v| v.as_str()) {
            current.reprocess = v.to_string();
        }
        if let Some(v) = obj.get("toggleDualSTT").and_then(|v| v.as_str()) {
            current.toggle_dual_stt = v.to_string();
        }
        if let Some(v) = obj.get("cancel").and_then(|v| v.as_str()) {
            current.cancel = v.to_string();
        }
    }

    save_hotkey_settings(&app, &current);
    register_hotkeys_inner(&app, &current)?;
    Ok(serde_json::json!({ "ok": true }))
}

#[tauri::command]
pub fn validate_hotkey(app: AppHandle, accelerator: String) -> bool {
    if accelerator.trim().is_empty() {
        return false;
    }
    let shortcuts = app.global_shortcut();
    let result = shortcuts.register(accelerator.as_str());
    if result.is_ok() {
        let _ = shortcuts.unregister(accelerator.as_str());
        true
    } else {
        false
    }
}
