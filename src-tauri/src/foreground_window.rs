/// Native window focus and keyboard simulation for auto-paste.
/// Replaces electron/foreground-window.ts which used @nut-tree-fork/libnut-win32.

#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, SetForegroundWindow, GetWindowTextW,
};

/// Get the handle of the currently focused window.
#[cfg(windows)]
pub fn get_active_window_handle() -> Option<isize> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0 as usize == 0 {
            None
        } else {
            Some(hwnd.0 as isize)
        }
    }
}

#[cfg(not(windows))]
pub fn get_active_window_handle() -> Option<isize> {
    None
}

/// Focus a window by its native handle.
#[cfg(windows)]
pub fn focus_window(hwnd: isize) -> bool {
    unsafe {
        let h = windows::Win32::Foundation::HWND(hwnd as *mut _);
        SetForegroundWindow(h).as_bool()
    }
}

#[cfg(not(windows))]
pub fn focus_window(_hwnd: isize) -> bool {
    false
}

/// Get the title of a window by handle.
#[cfg(windows)]
pub fn get_window_title(hwnd: isize) -> String {
    unsafe {
        let h = windows::Win32::Foundation::HWND(hwnd as *mut _);
        let mut buf = [0u16; 1024];
        let len = GetWindowTextW(h, &mut buf);
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }
}

#[cfg(not(windows))]
pub fn get_window_title(_hwnd: isize) -> String {
    String::new()
}

/// Simulate Ctrl+V keypress using enigo.
pub fn send_ctrl_v() -> Result<bool, String> {
    use enigo::{Enigo, Key, Keyboard, Settings, Direction};

    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| format!("Failed to create enigo: {}", e))?;

    // Small delay for stability
    std::thread::sleep(std::time::Duration::from_millis(10));

    enigo.key(Key::Control, Direction::Press)
        .map_err(|e| format!("ctrl press: {}", e))?;
    enigo.key(Key::Unicode('v'), Direction::Click)
        .map_err(|e| format!("v click: {}", e))?;
    enigo.key(Key::Control, Direction::Release)
        .map_err(|e| format!("ctrl release: {}", e))?;

    Ok(true)
}

/// Copy selection in the focused window — used by command mode to capture selected text.
pub fn send_ctrl_c() -> Result<bool, String> {
    use enigo::{Enigo, Key, Keyboard, Settings, Direction};

    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| format!("Failed to create enigo: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(10));

    enigo.key(Key::Control, Direction::Press)
        .map_err(|e| format!("ctrl press: {}", e))?;
    enigo.key(Key::Unicode('c'), Direction::Click)
        .map_err(|e| format!("c click: {}", e))?;
    enigo.key(Key::Control, Direction::Release)
        .map_err(|e| format!("ctrl release: {}", e))?;

    Ok(true)
}

/// Undo one edit step — replaces optimistic raw paste with polished text.
pub fn send_ctrl_z() -> Result<bool, String> {
    use enigo::{Enigo, Key, Keyboard, Settings, Direction};

    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| format!("Failed to create enigo: {}", e))?;

    std::thread::sleep(std::time::Duration::from_millis(10));

    enigo.key(Key::Control, Direction::Press)
        .map_err(|e| format!("ctrl press: {}", e))?;
    enigo.key(Key::Unicode('z'), Direction::Click)
        .map_err(|e| format!("z click: {}", e))?;
    enigo.key(Key::Control, Direction::Release)
        .map_err(|e| format!("ctrl release: {}", e))?;

    Ok(true)
}
