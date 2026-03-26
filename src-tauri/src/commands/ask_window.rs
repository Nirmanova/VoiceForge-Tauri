use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_store::StoreExt;

const ASK_WIDTH: f64 = 480.0;
const ASK_HEIGHT: f64 = 520.0;
const EDGE_OFFSET: f64 = 24.0;
const STORE_NAME: &str = "voiceforge-app.json";
const ASK_POS_KEY: &str = "askWindowPosition";

fn ensure_ask_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("ask") {
        return Ok(w);
    }

    let ask = WebviewWindowBuilder::new(app, "ask", WebviewUrl::App("ask.html".into()))
        .title("VoiceForge Ask")
        .inner_size(ASK_WIDTH, ASK_HEIGHT)
        .min_inner_size(360.0, 320.0)
        .decorations(false)
        .transparent(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .visible(false)
        .focused(false)
        .build()
        .map_err(|e| format!("Failed to create ask window: {}", e))?;

    Ok(ask)
}

fn position_ask(win: &tauri::WebviewWindow, app: &AppHandle) -> Result<(), String> {
    if let Ok(store) = app.store(STORE_NAME) {
        if let Some(pos) = store.get(ASK_POS_KEY) {
            if let (Some(x), Some(y)) = (
                pos.get("x").and_then(|v| v.as_f64()),
                pos.get("y").and_then(|v| v.as_f64()),
            ) {
                let _ = win.set_position(tauri::Position::Logical(
                    tauri::LogicalPosition::new(x, y),
                ));
                return Ok(());
            }
        }
    }

    if let Some(monitor) = win.primary_monitor().map_err(|e| e.to_string())? {
        let size = monitor.size();
        let position = monitor.position();
        let scale = monitor.scale_factor();
        let x = position.x as f64 + (size.width as f64 / scale) - ASK_WIDTH - EDGE_OFFSET;
        let y = position.y as f64 + (size.height as f64 / scale) - ASK_HEIGHT - EDGE_OFFSET;
        let _ = win.set_position(tauri::Position::Logical(
            tauri::LogicalPosition::new(x, y),
        ));
    }
    Ok(())
}

#[tauri::command]
pub fn save_ask_position(app: AppHandle, x: f64, y: f64) -> Result<(), String> {
    let store = app
        .store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    store.set(ASK_POS_KEY, serde_json::json!({ "x": x, "y": y }));
    store.save().map_err(|e| format!("Save error: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn show_ask(app: AppHandle) -> Result<(), String> {
    let win = ensure_ask_window(&app)?;
    position_ask(&win, &app)?;

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                let _ = ShowWindow(HWND(hwnd.0 as *mut _), SW_SHOWNOACTIVATE);
            }
        }
    }

    #[cfg(not(windows))]
    {
        let _ = win.show();
    }

    let _ = win.emit("ask:show", ());
    Ok(())
}

#[tauri::command]
pub fn hide_ask(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("ask") {
        #[cfg(windows)]
        {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            if let Ok(hwnd) = win.hwnd() {
                unsafe {
                    let _ = ShowWindow(HWND(hwnd.0 as *mut _), SW_HIDE);
                }
            } else {
                let _ = win.hide();
            }
        }
        #[cfg(not(windows))]
        {
            let _ = win.hide();
        }
    }
    Ok(())
}

/// Hide ask overlay and notify main renderer to clear conversation state.
#[tauri::command]
pub fn ask_window_close(app: AppHandle) -> Result<(), String> {
    hide_ask(app.clone())?;
    let _ = app.emit("ask:closed", ());
    Ok(())
}

#[tauri::command]
pub fn ask_window_minimize(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("ask") {
        let _ = win.minimize();
    }
    Ok(())
}

#[tauri::command]
pub fn update_ask_view(app: AppHandle, payload: serde_json::Value) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("ask") {
        let _ = win.emit("ask:update", &payload);
    }
    Ok(())
}

#[tauri::command]
pub fn open_url_external(url: String) -> Result<(), String> {
    let url = url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Invalid URL".to_string());
    }
    open::that(url).map_err(|e| e.to_string())
}
