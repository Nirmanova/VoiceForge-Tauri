use serde::{Deserialize, Serialize};

/// Shared application state managed by Tauri.
#[derive(Debug)]
pub struct AppState {
    pub backend_port: u16,
    pub is_quitting: bool,
    pub is_recording: bool,
    /// True while Ask hotkey is held (Tauri) — ignore Ask keyup if not in an Ask capture.
    pub ask_capture_active: bool,
    pub last_external_focus_time: i64,
    pub last_external_hwnd: Option<isize>,
    /// After optimistic paste — same HWND for Ctrl+Z + polished paste.
    pub pending_paste_hwnd: Option<isize>,
    pub context_enabled: bool,
    pub context_level: String,
    pub stored_context: Option<CapturedContext>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppContext {
    #[serde(rename = "appName")]
    pub app_name: String,
    #[serde(rename = "windowTitle")]
    pub window_title: String,
    #[serde(rename = "isBrowser")]
    pub is_browser: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenContext {
    #[serde(rename = "imageBase64")]
    pub image_base64: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusedFieldContext {
    pub app: String,
    pub field: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapturedContext {
    pub app: Option<AppContext>,
    pub screen: Option<ScreenContext>,
    #[serde(rename = "focusedField")]
    pub focused_field: Option<FocusedFieldContext>,
    #[serde(rename = "capturedAt")]
    pub captured_at: i64,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            backend_port: 8000,
            is_quitting: false,
            is_recording: false,
            ask_capture_active: false,
            last_external_focus_time: 0,
            last_external_hwnd: None,
            pending_paste_hwnd: None,
            context_enabled: true,
            context_level: "app-only".to_string(),
            stored_context: None,
        }
    }
}
