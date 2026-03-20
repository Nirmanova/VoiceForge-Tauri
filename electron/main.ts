import { app, BrowserWindow, session, ipcMain, desktopCapturer } from "electron";
import * as path from "path";

function getIconPath(): string {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "build");
  return path.join(base, "icon.ico");
}
import Store from "electron-store";
import { startBackend, waitForBackend, stopBackend, discoverBackendPort, startBackendIfNotRunning, getBackendPort } from "./backend";
import { createTray, setMainWindowRef as setTrayMainRef, setIsRecordingRef as setTrayRecordingRef, setCheckForUpdatesRef, refreshTrayRecordingState } from "./tray";
import {
  registerHotkeys,
  setMainWindowRef as setHotkeysMainRef,
  setPillWindowRef as setHotkeysPillRef,
  setIsRecordingRef as setHotkeysRecordingRef,
  setRecordingStateSetter as setHotkeysRecordingStateSetter,
  getHotkeySettings,
} from "./hotkeys";
import { createPillWindow, getPillWindow } from "./pill";
import { registerIpcHandlers, setMainWindowRef as setIpcMainRef, setGetLastExternalFocusTime, showBackendErrorDialog } from "./ipc-handlers";
import { initDb, closeDb } from "./db";
import { setupUpdater, setMainWindowRef as setUpdaterMainRef, checkForUpdates, stopUpdater } from "./updater";
import { closeLogger } from "./utils";

declare global {
  var isQuitting: boolean | undefined;
}

const isDev = process.env.NODE_ENV === "development" || !app.isPackaged;
const MIN_WIDTH = 520;
const MIN_HEIGHT = 420;
const DEFAULT_WIDTH = 680;
const DEFAULT_HEIGHT = 540;
const STORE_KEY_BOUNDS = "mainWindowBounds";

const store = new Store<{ mainWindowBounds?: { x: number; y: number; width: number; height: number } }>({
  name: "voiceforge-app",
});

let mainWindow: BrowserWindow | null = null;
let isRecording = false;
let lastExternalFocusTime = 0;

function getIsRecording(): boolean {
  return isRecording;
}

export function getLastExternalFocusTime(): number {
  return lastExternalFocusTime;
}

function getPreloadPath(): string {
  return path.join(__dirname, "preload.js");
}

function createMainWindow(): BrowserWindow {
  const bounds = store.get(STORE_KEY_BOUNDS) ?? {
    x: 0,
    y: 0,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  };

  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: "VoiceForge",
    icon: getIconPath(),
    frame: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: getPreloadPath(),
    },
  });

  win.on("close", (e) => {
    if (!global.isQuitting) {
      e.preventDefault();
      win.hide();
    } else {
      const b = win.getBounds();
      store.set(STORE_KEY_BOUNDS, b);
    }
  });

  win.on("closed", () => {
    mainWindow = null;
  });

  win.on("blur", () => {
    lastExternalFocusTime = Date.now();
    refreshTrayRecordingState();
  });

  if (isDev) {
    win.loadURL("http://localhost:5000");
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  return win;
}

function setupCsp(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = isDev
      ? "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:;"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' http://localhost:* https:;";
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });
}

app.disableHardwareAcceleration?.();
app.commandLine.appendSwitch("disable-features", "OutOfBlinkCors");

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  // Keep running in tray; do not quit
});

app.on("before-quit", () => {
  global.isQuitting = true;
  stopBackend();
  closeDb();
  closeLogger();
  stopUpdater();
});

app.whenReady().then(async () => {
  setupCsp();

  // ── Create UI immediately so user sees the window at once ──
  await initDb();
  mainWindow = createMainWindow();
  createPillWindow();

  setIpcMainRef(mainWindow);
  setTrayMainRef(mainWindow);
  setHotkeysMainRef(mainWindow);
  setHotkeysPillRef(() => getPillWindow());
  setUpdaterMainRef(mainWindow);
  setHotkeysRecordingRef(getIsRecording);
  setTrayRecordingRef(getIsRecording);
  setHotkeysRecordingStateSetter((value: boolean) => {
    isRecording = value;
    refreshTrayRecordingState();
  });

  const hotkeyResult = registerHotkeys(getHotkeySettings());
  if (!hotkeyResult.ok && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(
      "backend:error",
      `Hotkey ${hotkeyResult.failed ?? "unknown"} could not be registered. Change it in Settings.`
    );
  }

  createTray();
  registerIpcHandlers();
  setGetLastExternalFocusTime(getLastExternalFocusTime);

  ipcMain.on("recording:state", (_e, value: boolean) => {
    isRecording = Boolean(value);
    refreshTrayRecordingState();
  });

  if (app.isPackaged) {
    setupUpdater();
    setCheckForUpdatesRef(checkForUpdates);
  }

  // Electron 30+ requires explicit permission for screen capture (OCR context)
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
        callback({ video: sources[0], audio: "loopback" });
      }).catch(() => callback({}));
    }
  );

  mainWindow.show();
  mainWindow.focus();

  // ── Start backend in background AFTER window is visible ──
  // App.tsx polls /api/health every 2s and shows "connecting" state.
  // No need to block UI on backend startup.
  if (process.env.SKIP_BACKEND !== "true") {
    startBackend()
      .then(() => waitForBackend(30000))
      .then((ready) => {
        if (ready && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("backend-port", getBackendPort());
        }
        if (!ready && mainWindow && !mainWindow.isDestroyed()) {
          showBackendErrorDialog();
        }
      })
      .catch(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          showBackendErrorDialog();
        }
      });
  } else {
    // SKIP_BACKEND: discover or start backend non-blocking
    (async () => {
      const skipWaitMs = 15000;
      const skipIntervalMs = 500;
      const skipDeadline = Date.now() + skipWaitMs;
      let backendUp = false;
      while (Date.now() < skipDeadline) {
        const port = await discoverBackendPort();
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
            method: "GET",
            signal: AbortSignal.timeout(500),
          });
          if (res.ok) { backendUp = true; break; }
        } catch { /* not ready yet */ }
        await new Promise((r) => setTimeout(r, skipIntervalMs));
      }
      if (!backendUp && (await startBackendIfNotRunning())) {
        await waitForBackend(20000);
      }
    })();
  }
});
