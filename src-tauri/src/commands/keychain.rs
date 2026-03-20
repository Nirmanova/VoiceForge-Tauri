use tauri::AppHandle;

const KEYCHAIN_SERVICE: &str = "VoiceForge";
const API_KEYS: &[&str] = &[
    "sarvam", "openai", "anthropic", "groq", "gemini",
    "elevenlabs", "assemblyai", "local_whisper", "indic_whisper",
];

fn get_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, key)
        .map_err(|e| format!("Keyring error: {}", e))
}

#[tauri::command]
pub fn keychain_get(_app: AppHandle, key: String) -> Result<Option<String>, String> {
    let entry = get_entry(&key)?;
    match entry.get_password() {
        Ok(pw) => Ok(Some(pw)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(keyring::Error::NoStorageAccess(_)) => Ok(None),
        Err(e) => Err(format!("Keychain get failed: {}", e)),
    }
}

#[tauri::command]
pub fn keychain_set(_app: AppHandle, key: String, value: String) -> Result<(), String> {
    let entry = get_entry(&key)?;
    entry.set_password(&value)
        .map_err(|e| format!("Keychain set failed: {}", e))
}

#[tauri::command]
pub fn keychain_delete(_app: AppHandle, key: String) -> Result<(), String> {
    let entry = get_entry(&key)?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Keychain delete failed: {}", e)),
    }
}

#[tauri::command]
pub fn keychain_get_all(_app: AppHandle) -> Result<std::collections::HashMap<String, String>, String> {
    let mut result = std::collections::HashMap::new();
    for &key in API_KEYS {
        let entry = get_entry(key)?;
        if let Ok(pw) = entry.get_password() {
            result.insert(key.to_string(), pw);
        }
    }
    Ok(result)
}
