"""
Build VoiceForge-Backend with PyInstaller (--onedir for fast startup).
Run from project root: python backend/build_backend.py
Requires: pip install pyinstaller
Output: dist-backend/VoiceForge-Backend/VoiceForge-Backend.exe
        + auto-copies to src-tauri/binaries/ for Tauri bundling
"""
import shutil
import subprocess
import sys
import os
from pathlib import Path

ROOT = Path(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)

# ── Validate required directories exist ──
required_dirs = ["backend/routers", "backend/services"]
for d in required_dirs:
    if not (ROOT / d).is_dir():
        print(f"ERROR: Required directory not found: {d}")
        print(f"       Expected at: {ROOT / d}")
        sys.exit(1)

SEP = ";" if sys.platform == "win32" else ":"

cmd = [
    sys.executable, "-m", "PyInstaller",
    "--onedir",
    "--name", "VoiceForge-Backend",
    "--distpath", "dist-backend",
    "--workpath", "build-pyinstaller",
    "--specpath", "build-pyinstaller",
    f"--add-data=backend/routers{SEP}routers",
    f"--add-data=backend/services{SEP}services",
    "--hidden-import", "uvicorn.logging",
    "--hidden-import", "uvicorn.loops",
    "--hidden-import", "uvicorn.loops.auto",
    "--hidden-import", "uvicorn.protocols",
    "--hidden-import", "uvicorn.protocols.http",
    "--hidden-import", "uvicorn.protocols.http.auto",
    "--hidden-import", "uvicorn.protocols.websockets",
    "--hidden-import", "uvicorn.protocols.websockets.auto",
    "--hidden-import", "uvicorn.lifespan",
    "--hidden-import", "uvicorn.lifespan.on",
    "--hidden-import", "fastapi",
    "--hidden-import", "pydub",
    "--hidden-import", "httpx",
    "--hidden-import", "pytesseract",
    "--hidden-import", "PIL",
    "--hidden-import", "PIL.Image",
    "--hidden-import", "PIL.ImageEnhance",
    "--hidden-import", "numpy",
    "--hidden-import", "multipart",
    "--hidden-import", "python_multipart",
    "--hidden-import", "static_ffmpeg",
    "--collect-all", "uvicorn",
    "--collect-all", "fastapi",
    "--collect-all", "pytesseract",
    "--collect-all", "PIL",
    "--collect-all", "numpy",
    "--collect-all", "static_ffmpeg",
    "--noconfirm",
    "backend/main.py",
]
subprocess.run(cmd, check=True)

# ── Copy exe to Tauri sidecar binaries folder ──
built_exe = ROOT / "dist-backend" / "VoiceForge-Backend" / "VoiceForge-Backend.exe"
tauri_binaries = ROOT / "src-tauri" / "binaries"

if not built_exe.exists():
    print(f"ERROR: PyInstaller output not found at {built_exe}")
    sys.exit(1)

tauri_binaries.mkdir(parents=True, exist_ok=True)

# Tauri expects the sidecar binary named with the Rust target triple
target_name = "VoiceForge-Backend-x86_64-pc-windows-msvc.exe"
dest = tauri_binaries / target_name

shutil.copy2(built_exe, dest)
size_mb = dest.stat().st_size / (1024 * 1024)
print(f"\nVoiceForge-Backend built successfully!")
print(f"  PyInstaller output: dist-backend/VoiceForge-Backend/")
print(f"  Tauri sidecar:      {dest} ({size_mb:.1f} MB)")
