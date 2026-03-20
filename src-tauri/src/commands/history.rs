use std::sync::Mutex;
use tauri::{AppHandle, State};

use crate::db::{Database, HistoryEntry};

#[tauri::command]
pub fn history_add(
    db: State<'_, Mutex<Database>>,
    entry: HistoryEntry,
) -> Result<i64, String> {
    let db = db.lock().map_err(|e| e.to_string())?;
    db.add_entry(&entry)
}

#[tauri::command]
pub fn history_get(
    db: State<'_, Mutex<Database>>,
    limit: Option<i64>,
) -> Result<Vec<HistoryEntry>, String> {
    let db = db.lock().map_err(|e| e.to_string())?;
    db.get_history(limit.unwrap_or(100))
}

#[tauri::command]
pub fn history_clear(
    db: State<'_, Mutex<Database>>,
) -> Result<(), String> {
    let db = db.lock().map_err(|e| e.to_string())?;
    db.clear_all()
}

#[tauri::command]
pub fn history_delete(
    db: State<'_, Mutex<Database>>,
    id: i64,
) -> Result<(), String> {
    let db = db.lock().map_err(|e| e.to_string())?;
    db.delete_entry(id)
}
