use std::net::TcpListener;
use std::process::Command;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// Find a free port by binding to port 0.
pub fn find_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind: {}", e))?;
    let port = listener.local_addr()
        .map_err(|e| format!("Failed to get addr: {}", e))?
        .port();
    drop(listener);
    Ok(port)
}

/// Start the Python backend process.
/// In development: runs `python backend/main.py`
/// In production: runs the bundled VoiceForge-Backend sidecar executable
pub async fn start_backend(app: &AppHandle) -> Result<u16, String> {
    let port = find_free_port()?;
    let is_dev = cfg!(debug_assertions);

    if is_dev {
        start_python_backend(app, port)?;
    } else {
        start_bundled_backend(app, port)?;
    }

    log::info!("Starting backend on port {}", port);
    Ok(port)
}

fn start_python_backend(_app: &AppHandle, port: u16) -> Result<(), String> {
    // In dev mode, CARGO_MANIFEST_DIR points to src-tauri/, go up one level for project root
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let project_root = manifest_dir.parent()
        .unwrap_or(manifest_dir);
    let main_py = project_root.join("backend").join("main.py");

    if !main_py.exists() {
        return Err(format!("backend/main.py not found at {:?}", main_py));
    }

    let python = find_python()?;
    log::info!("Starting Python backend: {} {:?} on port {}", python, main_py, port);

    let mut cmd = Command::new(&python);
    cmd.arg(&main_py)
        .current_dir(project_root)
        .env("VOICEFORGE_PORT", port.to_string())
        .env("PYTHONPATH", project_root.join("backend").to_str().unwrap_or(""))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::inherit())
        .stderr(std::process::Stdio::inherit());

    // Set tesseract env vars if available
    let tesseract_dir = project_root.join("tesseract");
    if tesseract_dir.exists() {
        cmd.env("VOICEFORGE_TESSERACT_CMD", tesseract_dir.join("tesseract.exe"))
            .env("TESSDATA_PREFIX", tesseract_dir.join("tessdata"));
    }

    cmd.spawn().map_err(|e| format!("Failed to spawn python: {}", e))?;
    Ok(())
}

fn start_bundled_backend(app: &AppHandle, port: u16) -> Result<(), String> {
    let resource_dir = app.path().resource_dir()
        .map_err(|e| format!("Failed to get resource dir: {}", e))?;

    let backend_exe = resource_dir.join("binaries")
        .join("VoiceForge-Backend.exe");

    if !backend_exe.exists() {
        return Err(format!("Backend executable not found at {:?}", backend_exe));
    }

    let mut cmd = Command::new(&backend_exe);
    cmd.env("VOICEFORGE_PORT", port.to_string())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());

    let tesseract_dir = resource_dir.join("tesseract");
    if tesseract_dir.exists() {
        cmd.env("VOICEFORGE_TESSERACT_CMD", tesseract_dir.join("tesseract.exe"))
            .env("TESSDATA_PREFIX", tesseract_dir.join("tessdata"));
    }

    cmd.spawn().map_err(|e| format!("Failed to spawn backend: {}", e))?;
    Ok(())
}

fn find_python() -> Result<String, String> {
    for exe in &["python", "python3", "py"] {
        let result = Command::new(exe)
            .arg("--version")
            .output();
        if let Ok(output) = result {
            if output.status.success() {
                return Ok(exe.to_string());
            }
        }
    }
    Err("Python not found. Install Python 3.9+ and add to system PATH.".to_string())
}

/// Poll the backend health endpoint until it responds OK.
pub async fn wait_for_backend(port: u16, max_wait_ms: u64) -> bool {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .unwrap_or_default();

    let start = Instant::now();
    let max_duration = Duration::from_millis(max_wait_ms);

    while start.elapsed() < max_duration {
        let url = format!("http://127.0.0.1:{}/api/health", port);
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<serde_json::Value>().await {
                    if body.get("ready") == Some(&serde_json::Value::Bool(true)) {
                        return true;
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(600)).await;
    }
    false
}
