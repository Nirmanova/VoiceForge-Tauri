use std::sync::Mutex;
use tauri::{AppHandle, Manager};

use crate::state::AppState;

#[tauri::command]
pub fn get_backend_port(app: AppHandle) -> u16 {
    let state = app.state::<Mutex<AppState>>();
    state.lock().map(|s| s.backend_port).unwrap_or(8000)
}
