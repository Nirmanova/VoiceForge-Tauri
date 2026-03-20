/// Migrate settings, API keys, history, and recordings from the Electron app.
/// Runs once on first Tauri launch, then writes a sentinel file to skip on subsequent launches.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;

const STORE_NAME: &str = "voiceforge-app.json";
const SENTINEL: &str = ".migrated-from-electron";

/// Keys to migrate from Electron's keychain fallback store
const KEYCHAIN_KEYS: &[&str] = &[
    "keychain:sarvam",
    "keychain:openai",
    "keychain:anthropic",
    "keychain:groq",
    "keychain:gemini",
    "keychain:elevenlabs",
    "keychain:assemblyai",
    "keychain:deepgram",
    "keychain:local_whisper",
    "keychain:indic_whisper",
];

/// Settings keys to migrate (non-keychain, non-transient)
const SETTINGS_KEYS: &[&str] = &[
    "hotkeys",
    "pillPosition",
    "desktop:pillPosition",
    "desktop:notificationOnComplete",
    "desktop:autoPaste",
    "desktop:vadEnabled",
];

/// Get the Electron app data directory (Windows: %APPDATA%/voiceforge-desktop)
fn get_electron_data_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    let dir = PathBuf::from(appdata).join("voiceforge-desktop");
    if dir.exists() {
        Some(dir)
    } else {
        None
    }
}

/// Run the migration on app startup.
pub fn migrate_from_electron(app: &AppHandle) {
    let tauri_data_dir = match app.path().app_data_dir() {
        Ok(dir) => dir,
        Err(_) => return,
    };

    // Check sentinel — skip if already migrated
    let sentinel_path = tauri_data_dir.join(SENTINEL);
    if sentinel_path.exists() {
        log::info!("Electron migration already done, skipping.");
        return;
    }

    let electron_dir = match get_electron_data_dir() {
        Some(dir) => dir,
        None => {
            log::info!("No Electron data directory found, skipping migration.");
            // Write sentinel so we don't check again
            let _ = std::fs::create_dir_all(&tauri_data_dir);
            let _ = std::fs::write(&sentinel_path, "no-electron-data");
            return;
        }
    };

    log::info!("Migrating from Electron: {:?} -> {:?}", electron_dir, tauri_data_dir);
    let _ = std::fs::create_dir_all(&tauri_data_dir);

    // ── 1. Migrate settings and API keys from voiceforge-app.json ──
    migrate_settings(app, &electron_dir);

    // ── 2. Migrate API keys to OS keychain ──
    migrate_keychain(app, &electron_dir);

    // ── 3. Copy voiceforge.db (history) ──
    copy_file_if_exists(
        &electron_dir.join("voiceforge.db"),
        &tauri_data_dir.join("voiceforge.db"),
    );

    // ── 4. Copy recordings/ folder ──
    copy_dir_if_exists(
        &electron_dir.join("recordings"),
        &tauri_data_dir.join("recordings"),
    );

    // ── 5. Write sentinel ──
    let _ = std::fs::write(&sentinel_path, "migrated");
    log::info!("Electron migration complete.");
}

fn migrate_settings(app: &AppHandle, electron_dir: &Path) {
    let electron_store_path = electron_dir.join("voiceforge-app.json");
    if !electron_store_path.exists() {
        return;
    }

    let content = match std::fs::read_to_string(&electron_store_path) {
        Ok(c) => c,
        Err(e) => {
            log::warn!("Failed to read Electron store: {}", e);
            return;
        }
    };

    let electron_data: serde_json::Value = match serde_json::from_str(&content) {
        Ok(v) => v,
        Err(e) => {
            log::warn!("Failed to parse Electron store: {}", e);
            return;
        }
    };

    let obj = match electron_data.as_object() {
        Some(o) => o,
        None => return,
    };

    let store = match app.store(STORE_NAME) {
        Ok(s) => s,
        Err(e) => {
            log::warn!("Failed to open Tauri store: {}", e);
            return;
        }
    };

    // Migrate settings keys
    for &key in SETTINGS_KEYS {
        if let Some(val) = obj.get(key) {
            store.set(key, val.clone());
        }
    }

    let _ = store.save();
    log::info!("Migrated {} settings keys.", SETTINGS_KEYS.len());
}

fn migrate_keychain(app: &AppHandle, electron_dir: &Path) {
    let electron_store_path = electron_dir.join("voiceforge-app.json");
    if !electron_store_path.exists() {
        return;
    }

    let content = match std::fs::read_to_string(&electron_store_path) {
        Ok(c) => c,
        Err(_) => return,
    };

    let electron_data: serde_json::Value = match serde_json::from_str(&content) {
        Ok(v) => v,
        Err(_) => return,
    };

    let obj = match electron_data.as_object() {
        Some(o) => o,
        None => return,
    };

    let mut migrated = 0;
    for &key in KEYCHAIN_KEYS {
        if let Some(val) = obj.get(key).and_then(|v| v.as_str()) {
            if val.is_empty() {
                continue;
            }
            // Extract the provider name from "keychain:provider"
            let provider = key.strip_prefix("keychain:").unwrap_or(key);

            // Try to store in OS keychain
            match keyring::Entry::new("VoiceForge", provider) {
                Ok(entry) => {
                    if entry.set_password(val).is_ok() {
                        migrated += 1;
                    }
                }
                Err(e) => {
                    log::warn!("Keyring entry failed for {}: {}", provider, e);
                    // Fallback: store in Tauri store
                    if let Ok(store) = app.store(STORE_NAME) {
                        store.set(key, serde_json::json!(val));
                        let _ = store.save();
                        migrated += 1;
                    }
                }
            }
        }
    }
    log::info!("Migrated {} API keys to keychain.", migrated);
}

fn copy_file_if_exists(src: &Path, dst: &Path) {
    if src.exists() && !dst.exists() {
        if let Err(e) = std::fs::copy(src, dst) {
            log::warn!("Failed to copy {:?} -> {:?}: {}", src, dst, e);
        } else {
            log::info!("Copied {:?}", src.file_name().unwrap_or_default());
        }
    }
}

fn copy_dir_if_exists(src: &Path, dst: &Path) {
    if !src.exists() || !src.is_dir() {
        return;
    }
    if let Err(e) = std::fs::create_dir_all(dst) {
        log::warn!("Failed to create dir {:?}: {}", dst, e);
        return;
    }
    let entries = match std::fs::read_dir(src) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut count = 0;
    for entry in entries.flatten() {
        let src_path = entry.path();
        if src_path.is_file() {
            let dst_path = dst.join(entry.file_name());
            if !dst_path.exists() {
                let _ = std::fs::copy(&src_path, &dst_path);
                count += 1;
            }
        }
    }
    log::info!("Copied {} recordings from Electron.", count);
}
