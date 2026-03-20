import { Tray, Menu, nativeImage, BrowserWindow, app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { showPill } from "./pill";

const TOOLTIP_NORMAL = "VoiceForge — Click to open";
const TOOLTIP_RECORDING = "VoiceForge — Recording...";

let tray: Tray | null = null;
let mainWindowRef: BrowserWindow | null = null;
let isRecordingRef: () => boolean = () => false;
let checkForUpdatesRef: (() => void) | null = null;

function getIconPath(): string {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "build");
  const trayPath = path.join(base, "icon-tray.ico");
  const defaultPath = path.join(base, "icon.ico");
  return fs.existsSync(trayPath) ? trayPath : defaultPath;
}

/** 1x1 solid pixel PNG (fallback when build/icon.ico is missing or empty) */
const FALLBACK_ICON_DATAURL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function getIconImage(): Electron.NativeImage {
  const iconPath = getIconPath();
  const img = nativeImage.createFromPath(iconPath);
  if (!img.isEmpty()) return img;
  return nativeImage.createFromDataURL(FALLBACK_ICON_DATAURL);
}

function sendToRenderer(channel: string): void {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send(channel);
  }
}

function triggerToggleRecording(): void {
  const recording = isRecordingRef();
  if (recording) {
    sendToRenderer("recording:stop");
  } else {
    sendToRenderer("recording:start");
    showPill();
  }
}

function updateTooltip(): void {
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(isRecordingRef() ? TOOLTIP_RECORDING : TOOLTIP_NORMAL);
  }
}

export function setMainWindowRef(win: BrowserWindow | null): void {
  mainWindowRef = win;
}

export function setIsRecordingRef(fn: () => boolean): void {
  isRecordingRef = fn;
}

export function setCheckForUpdatesRef(fn: () => void): void {
  checkForUpdatesRef = fn;
}

export function refreshTrayRecordingState(): void {
  updateTooltip();
}

export function createTray(): Tray | null {
  const icon = getIconImage();
  if (icon.isEmpty()) {
    console.log("[VoiceForge] Tray: icon is empty, skipping tray creation");
    return null;
  }
  tray = new Tray(icon);
  tray.setToolTip(TOOLTIP_NORMAL);
  console.log("[VoiceForge] Tray created successfully");

  tray.on("double-click", () => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      if (mainWindowRef.isVisible()) {
        mainWindowRef.hide();
      } else {
        mainWindowRef.show();
        mainWindowRef.focus();
      }
    }
  });

  const getStartupEnabled = (): boolean => {
    return app.getLoginItemSettings().openAtLogin;
  };

  const buildContextMenu = (): Menu => {
    const openItem: Electron.MenuItemConstructorOptions = {
      label: "Open VoiceForge",
      click: () => {
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.show();
          mainWindowRef.focus();
        }
      },
    };

    const startRecordingItem: Electron.MenuItemConstructorOptions = {
      label: "Start Recording",
      click: triggerToggleRecording,
    };

    const settingsItem: Electron.MenuItemConstructorOptions = {
      label: "Settings",
      click: () => {
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.show();
          mainWindowRef.focus();
          sendToRenderer("open-settings");
        }
      },
    };

    const historyItem: Electron.MenuItemConstructorOptions = {
      label: "History",
      click: () => {
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          mainWindowRef.show();
          mainWindowRef.focus();
          sendToRenderer("open-history");
        }
      },
    };

    const startupItem: Electron.MenuItemConstructorOptions = {
      label: "Launch at Startup",
      type: "checkbox",
      checked: getStartupEnabled(),
      click: (menuItem) => {
        app.setLoginItemSettings({ openAtLogin: menuItem.checked });
      },
    };

    const updateItem: Electron.MenuItemConstructorOptions = {
      label: "Check for Updates",
      click: () => {
        if (checkForUpdatesRef) checkForUpdatesRef();
      },
    };

    const quitItem: Electron.MenuItemConstructorOptions = {
      label: "Quit VoiceForge",
      click: () => {
        (global as unknown as { isQuitting?: boolean }).isQuitting = true;
        app.quit();
      },
    };

    return Menu.buildFromTemplate([
      { label: "VoiceForge", enabled: false },
      { type: "separator" },
      openItem,
      startRecordingItem,
      { type: "separator" },
      settingsItem,
      historyItem,
      { type: "separator" },
      startupItem,
      { type: "separator" },
      updateItem,
      { type: "separator" },
      quitItem,
    ]);
  };

  tray.setContextMenu(buildContextMenu());
  return tray;
}

export function destroyTray(): void {
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
    tray = null;
  }
}
