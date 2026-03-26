mod backend;
mod commands;
mod db;
mod foreground_window;
mod migrate;
pub mod screenshot;
mod state;

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

pub use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::default();

    tauri::Builder::default()
        // ── Plugins ──
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        // tauri_plugin_updater: re-enable when signing + JSON endpoint are ready (see README).
        // ── Managed state ──
        .manage(Mutex::new(app_state))
        // ── Commands ──
        .invoke_handler(tauri::generate_handler![
            // App lifecycle
            commands::app::get_version,
            commands::app::app_quit,
            commands::app::minimize_window,
            commands::app::toggle_window,
            commands::app::open_logs_folder,
            commands::app::open_user_data_folder,
            commands::app::restart_backend,
            commands::app::update_recording_state,
            // Clipboard & paste
            commands::clipboard::write_to_clipboard,
            commands::clipboard::paste_at_cursor,
            // Keychain
            commands::keychain::keychain_get,
            commands::keychain::keychain_set,
            commands::keychain::keychain_delete,
            commands::keychain::keychain_get_all,
            // Database / history
            commands::history::history_add,
            commands::history::history_get,
            commands::history::history_clear,
            commands::history::history_delete,
            // Settings
            commands::settings::settings_get,
            commands::settings::settings_set,
            // Startup
            commands::startup::get_startup_enabled,
            commands::startup::set_startup_enabled,
            // Notifications
            commands::notification::show_notification,
            // File I/O
            commands::fs_ops::save_audio_file,
            commands::fs_ops::read_audio_file,
            // Updater
            commands::updater::check_for_updates,
            commands::updater::get_update_channel,
            commands::updater::set_update_channel,
            // Hotkeys
            commands::hotkeys::update_hotkeys,
            commands::hotkeys::validate_hotkey,
            commands::hotkeys::hotkey_capture_uses_native_polling,
            commands::hotkeys::pause_global_hotkeys,
            commands::hotkeys::resume_global_hotkeys,
            commands::hotkeys::start_hotkey_capture,
            commands::hotkeys::stop_hotkey_capture,
            // Context
            commands::context::get_last_context,
            commands::context::clear_context,
            commands::context::update_context_settings,
            // Pill
            commands::pill::show_pill,
            commands::pill::update_pill_state,
            commands::pill::hide_pill,
            commands::pill::save_pill_position,
            // Ask overlay
            commands::ask_window::show_ask,
            commands::ask_window::hide_ask,
            commands::ask_window::save_ask_position,
            commands::ask_window::update_ask_view,
            commands::ask_window::ask_window_close,
            commands::ask_window::ask_window_minimize,
            commands::ask_window::open_url_external,
            // Backend
            commands::backend_cmd::get_backend_port,
        ])
        // ── Window event handling ──
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        // Close-to-tray: hide instead of quit
                        let state = window.state::<Mutex<AppState>>();
                        let is_quitting = state.lock().map(|s| s.is_quitting).unwrap_or(false);
                        if !is_quitting {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                    WindowEvent::Focused(false) => {
                        // Track when user leaves our window (for external app detection)
                        if let Ok(mut state) = window.state::<Mutex<AppState>>().lock() {
                            state.last_external_focus_time = chrono::Utc::now().timestamp_millis();
                        }
                    }
                    _ => {}
                }
            }
        })
        // ── Setup ──
        .setup(|app| {
            let app_handle = app.handle().clone();

            // Migrate settings, API keys, history from Electron (runs once)
            migrate::migrate_from_electron(&app_handle);

            // Initialize database
            db::init_db(&app_handle)?;

            // Start backend sidecar
            let handle_clone = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                match backend::start_backend(&handle_clone).await {
                    Ok(port) => {
                        if let Ok(mut state) = handle_clone.state::<Mutex<AppState>>().lock() {
                            state.backend_port = port;
                        }
                        // Wait for backend to be ready
                        if backend::wait_for_backend(port, 30_000).await {
                            let _ = handle_clone.emit("backend-port", port);
                        } else {
                            let _ = handle_clone.emit("backend:error", "Backend failed to start");
                        }
                    }
                    Err(e) => {
                        log::error!("Failed to start backend: {}", e);
                        let _ = handle_clone.emit("backend:error", format!("Backend error: {}", e));
                    }
                }
            });

            // Register global hotkeys
            commands::hotkeys::register_default_hotkeys(&app_handle);

            // Setup system tray menu events
            commands::tray::setup_tray_menu(&app_handle);

            // Show main window
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            log::error!("Failed to start VoiceForge: {}", e);
            #[cfg(windows)]
            {
                use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
                use windows::core::PCWSTR;
                let msg: Vec<u16> = format!("VoiceForge failed to start:\n{}\n\nPlease check the logs folder.", e)
                    .encode_utf16().chain(std::iter::once(0)).collect();
                let title: Vec<u16> = "VoiceForge Error".encode_utf16().chain(std::iter::once(0)).collect();
                unsafe { MessageBoxW(None, PCWSTR(msg.as_ptr()), PCWSTR(title.as_ptr()), MB_ICONERROR | MB_OK); }
            }
            std::process::exit(1);
        });
}
