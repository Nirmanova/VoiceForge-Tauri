# VoiceForge Desktop

VoiceForge is an Electron desktop app for Windows that wraps the React frontend and Python FastAPI backend for AI-powered speech-to-text with post-processing.

## Git workflow (stable vs experiments)

- **`main`** — keep this branch in a releasable state; merge only when tested.
- **`develop`** — day-to-day features and risky changes (`git checkout develop`).
- **Tag stable snapshots:** `git tag v2.0.0` (example) on `main` when you ship.
- **Second folder without duplicating `.git`:** from repo root, `git worktree add ../Voiceforge-V3-experiment develop` (creates a sibling directory on `develop`).

Large folders are ignored: `node_modules/`, `src-tauri/target/`, bundled `src-tauri/binaries/*.exe` (rebuild with `python backend/build_backend.py`).

### GitHub remotes (Tauri V3 vs legacy)

| Repo | Stack | URL |
|------|--------|-----|
| **VoiceForge-Tauri** (this tree) | Tauri + React + FastAPI | [github.com/Nirmanova/VoiceForge-Tauri](https://github.com/Nirmanova/VoiceForge-Tauri) |
| **VoiceForge** (original) | Electron + React + FastAPI | [github.com/Nirmanova/VoiceForge](https://github.com/Nirmanova/VoiceForge) |

**Push updates:**

```bash
git push -u origin main
git push -u origin develop
git push origin baseline-2026-03-20
```

SSH instead of HTTPS: `git remote set-url origin git@github.com:Nirmanova/VoiceForge-Tauri.git`

### Tauri auto-updates (disabled)

The `tauri-plugin-updater` dependency and `plugins.updater` config are **removed** until you add code signing and a hosted update JSON (see [Tauri updater](https://v2.tauri.app/plugin/updater/)). **Check for Updates** in the tray shows a short notice instead of downloading builds.

## One-click launch (Windows)

To start the full app with one double-click (Vite + Backend + Electron):

1. Double-click **StartVoiceForge.bat** in the project root. It will start the Vite dev server and Python backend in the background, then build and launch Electron.
2. For a desktop shortcut: right-click **StartVoiceForge.bat** → **Send to** → **Desktop (create shortcut)**. You can then launch VoiceForge from the desktop icon.

## Building for distribution

### Full installer (with bundled backend)

1. Build the Python backend into a single exe: `npm run build:backend` (requires PyInstaller: `pip install pyinstaller`). This creates `dist-backend/VoiceForge-Backend.exe`.
2. Build the app and create the Windows installer: `npm run dist:full` (or `npm run build` then `electron-builder --win`).

### Windows code signing (optional)

To sign the installer and avoid SmartScreen warnings, set these environment variables before running electron-builder:

- **WIN_CSC_LINK** — path to your `.pfx` code signing certificate file.
- **WIN_CSC_KEY_PASSWORD** — password for the certificate.

If these are not set, the build completes but the installer will be unsigned.

---

# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type aware lint rules:

- Configure the top-level `parserOptions` property like this:

```js
export default {
  // other rules...
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    project: ['./tsconfig.json', './tsconfig.node.json'],
    tsconfigRootDir: __dirname,
  },
}
```

- Replace `plugin:@typescript-eslint/recommended` to `plugin:@typescript-eslint/recommended-type-checked` or `plugin:@typescript-eslint/strict-type-checked`
- Optionally add `plugin:@typescript-eslint/stylistic-type-checked`
- Install [eslint-plugin-react](https://github.com/jsx-eslint/eslint-plugin-react) and add `plugin:react/recommended` & `plugin:react/jsx-runtime` to the `extends` list
