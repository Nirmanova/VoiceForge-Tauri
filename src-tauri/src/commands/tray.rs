use tauri::{AppHandle, Emitter, Manager};
use tauri::tray::TrayIconEvent;
use tauri::menu::{MenuBuilder, MenuItemBuilder};

pub fn setup_tray_menu(app: &AppHandle) {
    // The tray icon is configured in tauri.conf.json.
    // Here we handle tray events.
    if let Some(tray) = app.tray_by_id("main") {
        let app_handle = app.clone();
        tray.on_tray_icon_event(move |_tray, event| {
            match event {
                TrayIconEvent::DoubleClick { .. } => {
                    if let Some(win) = app_handle.get_webview_window("main") {
                        if win.is_visible().unwrap_or(false) {
                            let _ = win.hide();
                        } else {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                }
                _ => {}
            }
        });
    }

    // Build tray context menu
    if let Ok(menu) = build_tray_menu(app) {
        if let Some(tray) = app.tray_by_id("main") {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn build_tray_menu(app: &AppHandle) -> Result<tauri::menu::Menu<tauri::Wry>, tauri::Error> {
    let open = MenuItemBuilder::with_id("open", "Open VoiceForge").build(app)?;
    let record = MenuItemBuilder::with_id("toggle_recording", "Start Recording").build(app)?;
    let settings = MenuItemBuilder::with_id("settings", "Settings").build(app)?;
    let history = MenuItemBuilder::with_id("history", "History").build(app)?;
    let updates = MenuItemBuilder::with_id("check_updates", "Check for Updates").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit VoiceForge").build(app)?;

    let menu = MenuBuilder::new(app)
        .item(&open)
        .separator()
        .item(&record)
        .separator()
        .item(&settings)
        .item(&history)
        .separator()
        .item(&updates)
        .separator()
        .item(&quit)
        .build()?;

    // Handle menu item clicks
    let app_handle = app.clone();
    app.on_menu_event(move |_app, event| {
        match event.id().as_ref() {
            "open" => {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "toggle_recording" => {
                crate::commands::hotkeys::begin_recording_from_hotkey(&app_handle, None);
            }
            "settings" => {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                    let _ = app_handle.emit("open-settings", ());
                }
            }
            "history" => {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                    let _ = app_handle.emit("open-history", ());
                }
            }
            "check_updates" => {
                // Trigger update check
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::commands::updater::check_for_updates(handle).await;
                });
            }
            "quit" => {
                use std::sync::Mutex;
                use crate::state::AppState;
                if let Ok(mut state) = app_handle.state::<Mutex<AppState>>().lock() {
                    state.is_quitting = true;
                }
                app_handle.exit(0);
            }
            _ => {}
        }
    });

    Ok(menu)
}
