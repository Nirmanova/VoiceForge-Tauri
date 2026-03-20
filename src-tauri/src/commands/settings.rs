use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const STORE_NAME: &str = "voiceforge-app.json";

#[tauri::command]
pub fn settings_get(app: AppHandle, key: Option<String>) -> Result<serde_json::Value, String> {
    let store = app.store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;

    match key {
        Some(k) => {
            let val = store.get(&k);
            match val {
                Some(v) => Ok(v.clone()),
                None => {
                    // Default for desktop:autoPaste
                    if k == "desktop:autoPaste" {
                        Ok(serde_json::json!("cursor"))
                    } else {
                        Ok(serde_json::Value::Null)
                    }
                }
            }
        }
        None => {
            // Return all settings
            let entries = store.entries();
            let mut map = serde_json::Map::new();
            for (k, v) in entries {
                map.insert(k.to_string(), v.clone());
            }
            Ok(serde_json::Value::Object(map))
        }
    }
}

#[tauri::command]
pub fn settings_set(app: AppHandle, key: String, val: serde_json::Value) -> Result<(), String> {
    let store = app.store(STORE_NAME)
        .map_err(|e| format!("Store error: {}", e))?;
    store.set(&key, val);
    store.save().map_err(|e| format!("Save error: {}", e))?;
    Ok(())
}
