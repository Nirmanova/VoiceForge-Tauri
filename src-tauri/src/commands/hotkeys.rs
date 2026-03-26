use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_store::StoreExt;

use crate::foreground_window;
use crate::state::AppState;

const STORE_NAME: &str = "voiceforge-app.json";

/// While true, global shortcut callbacks no-op (belt-and-suspenders if unregister is racy).
static HOTKEYS_SUSPENDED: AtomicBool = AtomicBool::new(false);

/// While true, the capture polling thread is active.
static CAPTURE_ACTIVE: AtomicBool = AtomicBool::new(false);

#[inline]
fn hotkeys_callbacks_suspended() -> bool {
    HOTKEYS_SUSPENDED.load(Ordering::SeqCst)
}

fn default_recording_trigger_mode() -> String {
    "toggle".to_string()
}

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
    #[serde(
        rename = "recordingTriggerMode",
        default = "default_recording_trigger_mode"
    )]
    pub recording_trigger_mode: String,
    #[serde(rename = "quickCorrect", default)]
    pub quick_correct: String,
    #[serde(rename = "commandMode", default)]
    pub command_mode: String,
    #[serde(rename = "askHotkey", default)]
    pub ask_hotkey: String,
}

impl Default for HotkeySettings {
    fn default() -> Self {
        Self {
            toggle_recording: "CommandOrControl+Shift+9".to_string(),
            cycle_mode: "CommandOrControl+Shift+7".to_string(),
            reprocess: "CommandOrControl+Shift+8".to_string(),
            toggle_dual_stt: "CommandOrControl+Shift+6".to_string(),
            cancel: "Esc".to_string(),
            recording_trigger_mode: "toggle".to_string(),
            quick_correct: String::new(),
            command_mode: String::new(),
            ask_hotkey: String::new(),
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

/// Payload for `recording:start` (renderer reads wasFocused + optional quick-correction or command-mode text).
pub(crate) fn emit_recording_start(
    app: &AppHandle,
    was_focused: bool,
    correction_original: Option<String>,
) {
    let mut v = serde_json::json!({ "wasFocused": was_focused });
    if let Some(s) = correction_original {
        let t = s.trim();
        if !t.is_empty() {
            v["correctionOriginal"] = serde_json::Value::String(t.to_string());
        }
    }
    let _ = app.emit("recording:start", v);
}

/// Emit recording:start specifically for command mode — includes commandMode flag and target text.
pub(crate) fn emit_command_mode_start(
    app: &AppHandle,
    was_focused: bool,
    target_text: String,
) {
    let v = serde_json::json!({
        "wasFocused": was_focused,
        "commandMode": true,
        "targetText": target_text,
    });
    let _ = app.emit("recording:start", v);
}

fn stop_recording_from_hotkey(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    let is_recording = state.lock().map(|s| s.is_recording).unwrap_or(false);
    if !is_recording {
        return;
    }
    if let Ok(mut s) = state.lock() {
        s.is_recording = false;
        s.ask_capture_active = false;
    }
    let _ = app.emit("recording:stop", ());

    let backend_port = state.lock().map(|s| s.backend_port).unwrap_or(8000);
    tauri::async_runtime::spawn(async move {
        let _ = reqwest::Client::new()
            .post(format!(
                "http://127.0.0.1:{}/api/context/clear-focused-cache",
                backend_port
            ))
            .send()
            .await;
    });
}

pub(crate) fn begin_recording_from_hotkey(app: &AppHandle, correction_original: Option<String>) {
    let state = app.state::<Mutex<AppState>>();
    if state.lock().map(|s| s.is_recording).unwrap_or(false) {
        return;
    }
    if let Ok(mut s) = state.lock() {
        s.is_recording = true;
        s.ask_capture_active = false;
    }

    let fg_hwnd = foreground_window::get_active_window_handle();
    let our_hwnd = get_main_window_hwnd(app);
    let is_external = match (fg_hwnd, our_hwnd) {
        (Some(fg), Some(ours)) => fg != ours,
        (Some(_), None) => true,
        (None, _) => false,
    };

    // Track context info needed for async screenshot capture
    let mut include_screen = false;
    let mut captured_at: i64 = 0;
    let mut title_for_match = String::new();

    if is_external {
        if let Ok(mut s) = state.lock() {
            s.last_external_hwnd = fg_hwnd;
        }

        if let Some(hwnd) = fg_hwnd {
            let window_title = foreground_window::get_window_title(hwnd);
            if !window_title.is_empty() {
                let (context_enabled, context_level) = state
                    .lock()
                    .map(|s| (s.context_enabled, s.context_level.clone()))
                    .unwrap_or((true, "app-only".to_string()));

                if !context_enabled {
                    if let Ok(mut s) = state.lock() {
                        s.stored_context = None;
                    }
                } else {
                    let app_name = derive_app_name(&window_title);
                    let is_browser = is_browser_title(&window_title);
                    captured_at = chrono::Utc::now().timestamp_millis();
                    title_for_match = window_title.clone();

                    if let Ok(mut s) = state.lock() {
                        s.stored_context = Some(crate::state::CapturedContext {
                            app: Some(crate::state::AppContext {
                                app_name,
                                window_title,
                                is_browser,
                            }),
                            screen: None,
                            focused_field: None,
                            captured_at,
                        });
                    }

                    include_screen = context_level != "app-only";
                }
            }
        }
    } else if let Ok(mut s) = state.lock() {
        s.last_external_hwnd = None;
        s.stored_context = None;
    }

    // Emit recording:start and show pill IMMEDIATELY — before any slow work
    emit_recording_start(app, !is_external, correction_original);

    if is_external {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = crate::commands::pill::show_pill(app_clone);
        });
    }

    // Capture screenshot asynchronously AFTER pill is shown — recording
    // already started so the user sees instant feedback.
    if include_screen {
        let app_screen = app.clone();
        tauri::async_runtime::spawn(async move {
            let state_clone = app_screen.state::<Mutex<AppState>>();
            let screen_opt = tokio::task::spawn_blocking(|| {
                crate::screenshot::capture_screen().map(|(b64, w, h)| {
                    crate::state::ScreenContext {
                        image_base64: b64,
                        width: w,
                        height: h,
                    }
                })
            })
            .await
            .ok()
            .flatten();
            if let Some(screen_ctx) = screen_opt {
                if let Ok(mut s) = state_clone.lock() {
                    if let Some(ref mut ctx) = s.stored_context {
                        if ctx.captured_at == captured_at
                            && ctx
                                .app
                                .as_ref()
                                .map(|a| a.window_title == title_for_match)
                                .unwrap_or(false)
                        {
                            ctx.screen = Some(screen_ctx);
                        }
                    }
                }
            }
        });
    }
}

/// Begin command mode: capture selected text via Ctrl+C then start recording with commandMode flag.
pub(crate) fn begin_command_mode_recording(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    if state.lock().map(|s| s.is_recording).unwrap_or(false) {
        return;
    }

    // Save current clipboard, send Ctrl+C to copy selection, read new clipboard, restore original
    let saved_clipboard = app.clipboard().read_text().unwrap_or_default();

    // Clear clipboard so we can detect new content
    let _ = app.clipboard().write_text("");

    let fg_hwnd = foreground_window::get_active_window_handle();

    // Focus external window and send Ctrl+C
    if let Some(hwnd) = fg_hwnd {
        foreground_window::focus_window(hwnd);
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let _ = foreground_window::send_ctrl_c();
    std::thread::sleep(std::time::Duration::from_millis(150));

    let new_clipboard = app.clipboard().read_text().unwrap_or_default();

    // Restore original clipboard
    let _ = app.clipboard().write_text(&saved_clipboard);

    let target_text = if !new_clipboard.trim().is_empty() {
        new_clipboard.trim().to_string()
    } else {
        String::new()  // Frontend will use lastDictationOutput as fallback
    };

    // Now start recording (reuses same external window detection logic)
    if let Ok(mut s) = state.lock() {
        s.is_recording = true;
        s.ask_capture_active = false;
    }

    let our_hwnd = get_main_window_hwnd(app);
    let is_external = match (fg_hwnd, our_hwnd) {
        (Some(fg), Some(ours)) => fg != ours,
        (Some(_), None) => true,
        (None, _) => false,
    };

    if is_external {
        if let Ok(mut s) = state.lock() {
            s.last_external_hwnd = fg_hwnd;
        }
        // Store app context
        if let Some(hwnd) = fg_hwnd {
            let window_title = foreground_window::get_window_title(hwnd);
            if !window_title.is_empty() {
                let app_name = derive_app_name(&window_title);
                let is_browser = is_browser_title(&window_title);
                let captured_at = chrono::Utc::now().timestamp_millis();
                if let Ok(mut s) = state.lock() {
                    s.stored_context = Some(crate::state::CapturedContext {
                        app: Some(crate::state::AppContext { app_name, window_title, is_browser }),
                        screen: None,
                        focused_field: None,
                        captured_at,
                    });
                }
            }
        }
    } else if let Ok(mut s) = state.lock() {
        s.last_external_hwnd = None;
        s.stored_context = None;
    }

    emit_command_mode_start(app, !is_external, target_text);

    if is_external {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = crate::commands::pill::show_pill(app_clone);
        });
    }
}

pub(crate) fn emit_ask_mode_start(app: &AppHandle, was_focused: bool) {
    let v = serde_json::json!({
        "wasFocused": was_focused,
        "askMode": true,
    });
    let _ = app.emit("recording:start", v);
}

/// Ask mode: hold hotkey — show ask overlay and record (no pill).
pub(crate) fn begin_ask_mode_recording(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    if state.lock().map(|s| s.is_recording).unwrap_or(false) {
        return;
    }
    if let Ok(mut s) = state.lock() {
        s.is_recording = true;
        s.ask_capture_active = true;
    }

    let fg_hwnd = foreground_window::get_active_window_handle();
    let our_hwnd = get_main_window_hwnd(app);
    let is_external = match (fg_hwnd, our_hwnd) {
        (Some(fg), Some(ours)) => fg != ours,
        (Some(_), None) => true,
        (None, _) => false,
    };

    if is_external {
        if let Ok(mut s) = state.lock() {
            s.last_external_hwnd = fg_hwnd;
        }
    } else if let Ok(mut s) = state.lock() {
        s.last_external_hwnd = None;
        s.stored_context = None;
    }

    emit_ask_mode_start(app, !is_external);

    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = crate::commands::ask_window::show_ask(app_clone);
    });
}

pub(crate) fn stop_ask_hotkey_released(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    let (ask_active, recording) = state
        .lock()
        .map(|s| (s.ask_capture_active, s.is_recording))
        .unwrap_or((false, false));
    if !ask_active || !recording {
        return;
    }
    stop_recording_from_hotkey(app);
}

pub fn handle_toggle_recording(app: &AppHandle) {
    let state = app.state::<Mutex<AppState>>();
    let is_recording = state.lock().map(|s| s.is_recording).unwrap_or(false);
    if is_recording {
        stop_recording_from_hotkey(app);
    } else {
        begin_recording_from_hotkey(app, None);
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
    // Re-enable callbacks before registering (pause leaves this true until we rebuild shortcuts).
    HOTKEYS_SUSPENDED.store(false, Ordering::SeqCst);
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();

    let cancel = settings.cancel.trim().to_lowercase();
    let has_cancel = !cancel.is_empty() && cancel != "escape" && cancel != "esc";

    let app_handle = app.clone();
    shortcuts
        .on_shortcut(settings.toggle_recording.as_str(), move |_app, _shortcut, event| {
            if hotkeys_callbacks_suspended() {
                return;
            }
            let hk = get_hotkey_settings(&app_handle);
            let hold = hk.recording_trigger_mode.to_lowercase() == "hold";
            if hold {
                match event.state {
                    ShortcutState::Pressed => begin_recording_from_hotkey(&app_handle, None),
                    ShortcutState::Released => stop_recording_from_hotkey(&app_handle),
                }
            } else if event.state == ShortcutState::Pressed {
                handle_toggle_recording(&app_handle);
            }
        })
        .map_err(|e| format!("Failed to register toggleRecording: {}", e))?;

    let app_handle = app.clone();
    shortcuts
        .on_shortcut(settings.cycle_mode.as_str(), move |_app, _shortcut, event| {
            if hotkeys_callbacks_suspended() {
                return;
            }
            if event.state == ShortcutState::Pressed {
                let _ = app_handle.emit("mode:cycle", ());
            }
        })
        .map_err(|e| format!("Failed to register cycleMode: {}", e))?;

    let app_handle = app.clone();
    shortcuts
        .on_shortcut(settings.reprocess.as_str(), move |_app, _shortcut, event| {
            if hotkeys_callbacks_suspended() {
                return;
            }
            if event.state == ShortcutState::Pressed {
                let _ = app_handle.emit("reprocess", ());
            }
        })
        .map_err(|e| format!("Failed to register reprocess: {}", e))?;

    let app_handle = app.clone();
    shortcuts
        .on_shortcut(settings.toggle_dual_stt.as_str(), move |_app, _shortcut, event| {
            if hotkeys_callbacks_suspended() {
                return;
            }
            if event.state == ShortcutState::Pressed {
                let _ = app_handle.emit("dualSTT:toggle", ());
            }
        })
        .map_err(|e| format!("Failed to register toggleDualSTT: {}", e))?;

    if has_cancel {
        let app_handle = app.clone();
        shortcuts
            .on_shortcut(settings.cancel.as_str(), move |_app, _shortcut, event| {
                if hotkeys_callbacks_suspended() {
                    return;
                }
                if event.state == ShortcutState::Pressed {
                    let _ = app_handle.emit("recording:cancel", ());
                }
            })
            .map_err(|e| format!("Failed to register cancel: {}", e))?;
    }

    let qc = settings.quick_correct.trim();
    if !qc.is_empty() {
        let app_q = app.clone();
        let accel = qc.to_string();
        shortcuts
            .on_shortcut(accel.as_str(), move |_app, _shortcut, event| {
                if hotkeys_callbacks_suspended() {
                    return;
                }
                if event.state != ShortcutState::Pressed {
                    return;
                }
                let st = app_q.state::<Mutex<AppState>>();
                if st.lock().map(|s| s.is_recording).unwrap_or(false) {
                    return;
                }
                let clip = app_q.clipboard().read_text().unwrap_or_default();
                begin_recording_from_hotkey(&app_q, Some(clip));
            })
            .map_err(|e| format!("Failed to register quickCorrect: {}", e))?;
    }

    // Command Mode hotkey — captures selected text via Ctrl+C, then starts recording
    let cm = settings.command_mode.trim();
    if !cm.is_empty() {
        let app_cm = app.clone();
        let accel_cm = cm.to_string();
        shortcuts
            .on_shortcut(accel_cm.as_str(), move |_app, _shortcut, event| {
                if hotkeys_callbacks_suspended() {
                    return;
                }
                // Command mode is toggle-style (press to start, press again to stop).
                // Must check event.state BEFORE is_recording — otherwise the
                // Released event from the first press immediately stops recording.
                if event.state != ShortcutState::Pressed {
                    return;
                }
                let st = app_cm.state::<Mutex<AppState>>();
                let is_recording = st.lock().map(|s| s.is_recording).unwrap_or(false);
                if is_recording {
                    stop_recording_from_hotkey(&app_cm);
                    return;
                }
                begin_command_mode_recording(&app_cm);
            })
            .map_err(|e| format!("Failed to register commandMode: {}", e))?;
    }

    let ask = settings.ask_hotkey.trim();
    if !ask.is_empty() {
        let app_ask = app.clone();
        let accel_ask = ask.to_string();
        shortcuts
            .on_shortcut(accel_ask.as_str(), move |_app, _shortcut, event| {
                if hotkeys_callbacks_suspended() {
                    return;
                }
                match event.state {
                    ShortcutState::Pressed => begin_ask_mode_recording(&app_ask),
                    ShortcutState::Released => stop_ask_hotkey_released(&app_ask),
                }
            })
            .map_err(|e| format!("Failed to register askHotkey: {}", e))?;
    }

    Ok(())
}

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

fn derive_app_name(title: &str) -> String {
    let parts: Vec<&str> = title.split(" - ").collect();
    if parts.len() > 1 {
        parts.last().unwrap_or(&"Unknown").trim().to_string()
    } else {
        title.to_string()
    }
}

fn is_browser_title(title: &str) -> bool {
    let lower = title.to_lowercase();
    const BROWSERS: &[&str] = &[
        "chrome", "firefox", "edge", "brave", "opera", "vivaldi", "safari", "arc", "chromium",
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
        if let Some(v) = obj.get("recordingTriggerMode").and_then(|v| v.as_str()) {
            current.recording_trigger_mode = v.to_string();
        }
        if let Some(v) = obj.get("quickCorrect").and_then(|v| v.as_str()) {
            current.quick_correct = v.to_string();
        }
        if let Some(v) = obj.get("commandMode").and_then(|v| v.as_str()) {
            current.command_mode = v.to_string();
        }
        if let Some(v) = obj.get("askHotkey").and_then(|v| v.as_str()) {
            current.ask_hotkey = v.to_string();
        }
    }

    save_hotkey_settings(&app, &current);
    register_hotkeys_inner(&app, &current)?;
    Ok(serde_json::json!({ "ok": true }))
}

/// Windows WebView2 often fails to deliver `Ctrl+Shift+Letter` to JS `keydown` even after
/// `unregister_all`; use `start_hotkey_capture` + `GetAsyncKeyState` instead.
#[tauri::command]
pub fn hotkey_capture_uses_native_polling() -> bool {
    std::env::consts::OS == "windows"
}

/// Unregister all global shortcuts so the main WebView can capture a new combo
/// (otherwise registered shortcuts are consumed before keydown reaches the UI).
/// The async delay gives the OS keyboard hook thread time to fully drain before
/// the renderer attaches its keydown listener.
#[tauri::command]
pub async fn pause_global_hotkeys(app: AppHandle) -> Result<(), String> {
    HOTKEYS_SUSPENDED.store(true, Ordering::SeqCst);
    match app
        .global_shortcut()
        .unregister_all()
        .map_err(|e| format!("Failed to pause global hotkeys: {}", e))
    {
        Ok(()) => {
            // Give the OS hook thread time to fully tear down before returning.
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            // Force focus back to the main webview so keydown events are delivered.
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
            Ok(())
        }
        Err(e) => {
            HOTKEYS_SUSPENDED.store(false, Ordering::SeqCst);
            Err(e)
        }
    }
}

/// Re-register shortcuts from persisted settings after hotkey capture finishes.
#[tauri::command]
pub fn resume_global_hotkeys(app: AppHandle) -> Result<(), String> {
    let settings = get_hotkey_settings(&app);
    register_hotkeys_inner(&app, &settings)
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

/// Start capturing the next key combo from the Rust side using GetAsyncKeyState.
/// Emits `hotkey:captured` with the combo string (e.g. "Ctrl+Shift+5") or
/// `hotkey:capture-cancelled` if Escape is pressed without modifiers.
#[tauri::command]
pub async fn start_hotkey_capture(app: AppHandle) -> Result<(), String> {
    log::info!("[VoiceForge] start_hotkey_capture called");

    // Stop any existing capture
    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;

    // Suspend and unregister global hotkeys
    HOTKEYS_SUSPENDED.store(true, Ordering::SeqCst);
    if let Err(e) = app.global_shortcut().unregister_all() {
        log::warn!("[VoiceForge] unregister_all failed in capture: {}", e);
    }
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;

    CAPTURE_ACTIVE.store(true, Ordering::SeqCst);

    let app_clone = app.clone();
    // Use spawn_blocking so the blocking polling runs on the Tokio thread pool,
    // ensuring AppHandle::emit works correctly (it may need the Tokio runtime).
    tokio::task::spawn_blocking(move || {
        capture_key_combo_polling(&app_clone);
    });

    log::info!("[VoiceForge] start_hotkey_capture: polling thread spawned");
    Ok(())
}

/// Stop the capture polling thread and re-register global hotkeys.
#[tauri::command]
pub fn stop_hotkey_capture(app: AppHandle) -> Result<(), String> {
    log::info!("[VoiceForge] stop_hotkey_capture called");
    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
    let settings = get_hotkey_settings(&app);
    register_hotkeys_inner(&app, &settings)
}

#[cfg(windows)]
fn capture_key_combo_polling(app: &AppHandle) {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    // Virtual key code → display name
    fn vk_name(vk: i32) -> Option<&'static str> {
        match vk {
            // Letters A-Z
            0x41 => Some("A"), 0x42 => Some("B"), 0x43 => Some("C"), 0x44 => Some("D"),
            0x45 => Some("E"), 0x46 => Some("F"), 0x47 => Some("G"), 0x48 => Some("H"),
            0x49 => Some("I"), 0x4A => Some("J"), 0x4B => Some("K"), 0x4C => Some("L"),
            0x4D => Some("M"), 0x4E => Some("N"), 0x4F => Some("O"), 0x50 => Some("P"),
            0x51 => Some("Q"), 0x52 => Some("R"), 0x53 => Some("S"), 0x54 => Some("T"),
            0x55 => Some("U"), 0x56 => Some("V"), 0x57 => Some("W"), 0x58 => Some("X"),
            0x59 => Some("Y"), 0x5A => Some("Z"),
            // Digits 0-9 (main row) and numpad — same labels as JS capture for consistency
            0x30 => Some("0"), 0x31 => Some("1"), 0x32 => Some("2"), 0x33 => Some("3"),
            0x34 => Some("4"), 0x35 => Some("5"), 0x36 => Some("6"), 0x37 => Some("7"),
            0x38 => Some("8"), 0x39 => Some("9"),
            0x60 => Some("0"), 0x61 => Some("1"), 0x62 => Some("2"), 0x63 => Some("3"),
            0x64 => Some("4"), 0x65 => Some("5"), 0x66 => Some("6"), 0x67 => Some("7"),
            0x68 => Some("8"), 0x69 => Some("9"),
            // Function keys
            0x70 => Some("F1"),  0x71 => Some("F2"),  0x72 => Some("F3"),  0x73 => Some("F4"),
            0x74 => Some("F5"),  0x75 => Some("F6"),  0x76 => Some("F7"),  0x77 => Some("F8"),
            0x78 => Some("F9"),  0x79 => Some("F10"), 0x7A => Some("F11"), 0x7B => Some("F12"),
            // Special keys
            0x20 => Some("Space"),
            0xBE => Some("Period"),     0xBC => Some("Comma"),
            0xBF => Some("Slash"),      0xDC => Some("Backslash"),
            0xBA => Some("Semicolon"),  0xDE => Some("Quote"),
            0xDB => Some("BracketLeft"), 0xDD => Some("BracketRight"),
            0xBD => Some("Minus"),      0xBB => Some("Equal"),
            0xC0 => Some("Backquote"),
            0x1B => Some("Esc"),
            _ => None,
        }
    }

    fn is_pressed(vk: i32) -> bool {
        unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 }
    }

    log::info!("[VoiceForge] capture_key_combo_polling: started, waiting 300ms for key release");

    // Wait briefly for any keys from the "Change" button click to be released
    std::thread::sleep(std::time::Duration::from_millis(300));

    log::info!("[VoiceForge] capture_key_combo_polling: entering polling loop");

    let mut loop_count = 0u64;
    while CAPTURE_ACTIVE.load(Ordering::SeqCst) {
        std::thread::sleep(std::time::Duration::from_millis(16)); // ~60 Hz polling
        loop_count += 1;

        // Log occasionally to prove the loop is running
        if loop_count % 300 == 0 {
            log::info!("[VoiceForge] capture polling alive (iteration {})", loop_count);
        }

        let ctrl  = is_pressed(0x11); // VK_CONTROL
        let shift = is_pressed(0x10); // VK_SHIFT
        let alt   = is_pressed(0x12); // VK_MENU
        let meta  = is_pressed(0x5B) || is_pressed(0x5C); // VK_LWIN / VK_RWIN

        // Scan non-modifier keys
        let non_modifier_ranges: &[std::ops::RangeInclusive<i32>] = &[
            0x30..=0x39, // 0-9
            0x60..=0x69, // Numpad 0-9
            0x41..=0x5A, // A-Z
            0x70..=0x7B, // F1-F12
            0x20..=0x20, // Space
            0x1B..=0x1B, // Escape
            0xBA..=0xC0, // OEM keys
            0xDB..=0xDF, // OEM keys
        ];

        for range in non_modifier_ranges {
            for vk in range.clone() {
                if !is_pressed(vk) {
                    continue;
                }
                let has_modifier = ctrl || shift || alt || meta;

                // Bare Escape = cancel
                if vk == 0x1B && !has_modifier {
                    log::info!("[VoiceForge] capture: bare Escape detected, cancelling");
                    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.emit("hotkey:capture-cancelled", ());
                    }
                    let _ = app.emit("hotkey:capture-cancelled", ());
                    return;
                }

                // Require at least one modifier for a valid hotkey
                if !has_modifier {
                    continue;
                }

                if let Some(key_name) = vk_name(vk) {
                    let mut parts = Vec::new();
                    if ctrl  { parts.push("Ctrl"); }
                    if shift { parts.push("Shift"); }
                    if alt   { parts.push("Alt"); }
                    if meta  { parts.push("Meta"); }
                    parts.push(key_name);
                    let combo = parts.join("+");

                    log::info!("[VoiceForge] capture: detected combo '{}', emitting event", combo);
                    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);

                    // Emit to the specific window for reliability
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.emit("hotkey:captured", combo.clone());
                        log::info!("[VoiceForge] capture: emitted to main window");
                    }
                    // Also broadcast globally as fallback
                    let _ = app.emit("hotkey:captured", combo);
                    return;
                }
            }
        }
    }
    log::info!("[VoiceForge] capture_key_combo_polling: exited loop (CAPTURE_ACTIVE=false)");
}

#[cfg(not(windows))]
fn capture_key_combo_polling(_app: &AppHandle) {
    // Non-Windows: not implemented, fall back to JS keydown capture
}
