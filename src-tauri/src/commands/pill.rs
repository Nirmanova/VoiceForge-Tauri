use tauri::{AppHandle, Manager, Emitter, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_store::StoreExt;
use std::sync::atomic::{AtomicBool, Ordering};

const PILL_WIDTH: f64 = 240.0;
const PILL_HEIGHT: f64 = 52.0;
const EDGE_OFFSET: f64 = 24.0;
const STORE_NAME: &str = "voiceforge-app.json";
const PILL_POS_KEY: &str = "pillPosition";
static PILL_VISIBLE: AtomicBool = AtomicBool::new(false);
static PILL_SHOW_COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static PILL_HIDE_COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn log_pill_lifecycle(tag: &str, extra: &str) {
    let visible = PILL_VISIBLE.load(Ordering::Relaxed);
    let show_count = PILL_SHOW_COUNT.load(Ordering::Relaxed);
    let hide_count = PILL_HIDE_COUNT.load(Ordering::Relaxed);
    log::info!(
        "[pill-lifecycle] {} | visible={} show_count={} hide_count={} {}",
        tag,
        visible,
        show_count,
        hide_count,
        extra
    );
}

/// Ensure the pill window exists, creating it dynamically if needed.
/// Returns the pill WebviewWindow handle.
fn ensure_pill_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    // Return existing window if it's still alive
    if let Some(pill) = app.get_webview_window("pill") {
        return Ok(pill);
    }

    // Create the pill window dynamically — this gives us full control
    // over transparency and avoids window-state plugin interference.
    let pill = WebviewWindowBuilder::new(app, "pill", WebviewUrl::App("pill.html".into()))
        .title("VoiceForge Pill")
        .inner_size(PILL_WIDTH, PILL_HEIGHT)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .build()
        .map_err(|e| format!("Failed to create pill window: {}", e))?;

    // WORKAROUND: On Windows, WebView2 doesn't activate transparency until
    // the window is resized. We do a tiny resize then restore to force it.
    // See: https://github.com/tauri-apps/tauri/issues/8308
    #[cfg(windows)]
    {
        let _ = pill.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
            PILL_WIDTH + 1.0,
            PILL_HEIGHT + 1.0,
        )));
        let _ = pill.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
            PILL_WIDTH,
            PILL_HEIGHT,
        )));
    }

    Ok(pill)
}

/// Position the pill window. Restores the last saved position from the store,
/// falling back to bottom-right of the primary monitor.
fn position_pill(pill: &tauri::WebviewWindow, app: &AppHandle) -> Result<(), String> {
    // Try to restore saved logical position
    if let Ok(store) = app.store(STORE_NAME) {
        if let Some(pos) = store.get(PILL_POS_KEY) {
            if let (Some(x), Some(y)) = (
                pos.get("x").and_then(|v| v.as_f64()),
                pos.get("y").and_then(|v| v.as_f64()),
            ) {
                let _ = pill.set_position(tauri::Position::Logical(
                    tauri::LogicalPosition::new(x, y),
                ));
                return Ok(());
            }
        }
    }

    // Fallback: bottom-right of primary monitor
    if let Some(monitor) = pill.primary_monitor().map_err(|e| e.to_string())? {
        let size = monitor.size();
        let position = monitor.position();
        let scale = monitor.scale_factor();

        let x = position.x as f64 + (size.width as f64 / scale) - PILL_WIDTH - EDGE_OFFSET;
        let y = position.y as f64 + (size.height as f64 / scale) - PILL_HEIGHT - EDGE_OFFSET;

        let _ = pill.set_position(tauri::Position::Logical(
            tauri::LogicalPosition::new(x, y),
        ));
    }
    Ok(())
}

/// Save the pill's logical position to persistent store.
/// Called from pill-entry.ts after the user drags the pill.
#[tauri::command]
pub fn save_pill_position(app: AppHandle, x: f64, y: f64) -> Result<(), String> {
    let store = app.store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    store.set(PILL_POS_KEY, serde_json::json!({ "x": x, "y": y }));
    store.save().map_err(|e| format!("Save error: {}", e))?;
    Ok(())
}

/// Show the pill window without stealing focus from the external app.
#[tauri::command]
pub fn show_pill(app: AppHandle) -> Result<(), String> {
    if PILL_VISIBLE.load(Ordering::Relaxed) {
        // Regression guard: repeated shows without hide are suspicious and can
        // leave stale UI state in long-running sessions.
        log::warn!("[pill-lifecycle] show requested while already visible");
    }

    let pill = ensure_pill_window(&app)?;

    // Position at last saved position (or bottom-right fallback)
    position_pill(&pill, &app)?;

    // Show without stealing focus (Windows-specific)
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
        use windows::Win32::Foundation::HWND;

        if let Ok(hwnd) = pill.hwnd() {
            unsafe {
                let _ = ShowWindow(HWND(hwnd.0 as *mut _), SW_SHOWNOACTIVATE);
            }
        }
    }

    #[cfg(not(windows))]
    {
        let _ = pill.show();
    }

    PILL_VISIBLE.store(true, Ordering::Relaxed);
    PILL_SHOW_COUNT.fetch_add(1, Ordering::Relaxed);
    log_pill_lifecycle("show", "");

    // Emit show event so the pill JS resets its state
    let _ = pill.emit("pill:show", ());

    Ok(())
}

#[tauri::command]
pub fn update_pill_state(app: AppHandle, state: serde_json::Value) -> Result<(), String> {
    // Only try to interact with pill if it already exists
    // (don't create it just for state updates — show_pill creates it)
    if let Some(pill) = app.get_webview_window("pill") {
        // Auto-show if recording starts and pill is currently hidden
        if let Some(s) = state.get("state").and_then(|v| v.as_str()) {
            if s == "recording" && !PILL_VISIBLE.load(Ordering::Relaxed) {
                log_pill_lifecycle("auto-show-from-recording", "");
                show_pill(app.clone())?;
            }
        }
        let _ = pill.emit("pill:state", &state);
    }
    Ok(())
}

#[tauri::command]
pub fn hide_pill(app: AppHandle) -> Result<(), String> {
    if !PILL_VISIBLE.load(Ordering::Relaxed) {
        // Regression guard: if this happens repeatedly, hide timers are likely
        // firing out of order or visibility state has drifted.
        log::warn!("[pill-lifecycle] hide requested while already hidden");
    }

    if let Some(pill) = app.get_webview_window("pill") {
        #[cfg(windows)]
        {
            use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            use windows::Win32::Foundation::HWND;

            // Mirror show_pill's native ShowWindow call so visibility stays reliable
            // across repeated show/hide cycles on WebView2.
            if let Ok(hwnd) = pill.hwnd() {
                unsafe {
                    let _ = ShowWindow(HWND(hwnd.0 as *mut _), SW_HIDE);
                }
            } else {
                let _ = pill.hide();
            }
        }

        #[cfg(not(windows))]
        {
            // Hide immediately. A delayed hide left an invisible WebView2 window on screen that
            // still received clicks and showed the system window menu (minimize / maximize / close).
            let _ = pill.hide();
        }
    }
    PILL_VISIBLE.store(false, Ordering::Relaxed);
    PILL_HIDE_COUNT.fetch_add(1, Ordering::Relaxed);
    let show_count = PILL_SHOW_COUNT.load(Ordering::Relaxed);
    let hide_count = PILL_HIDE_COUNT.load(Ordering::Relaxed);
    if hide_count > show_count {
        log::warn!(
            "[pill-lifecycle] hide_count exceeded show_count ({} > {})",
            hide_count,
            show_count
        );
    }
    log_pill_lifecycle("hide", "");
    Ok(())
}
