import { autoUpdater } from "electron-updater";
import { BrowserWindow, Notification } from "electron";
import * as path from "path";
import { app } from "electron";
import Store from "electron-store";
import { logger } from "./utils";

const CHECK_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const updateChannelStore = new Store<{ updateChannel?: "stable" | "beta" }>({ name: "voiceforge-app" });

let mainWindowRef: BrowserWindow | null = null;
let checkInterval: ReturnType<typeof setInterval> | null = null;

export function setUpdateChannel(channel: "stable" | "beta"): void {
  updateChannelStore.set("updateChannel", channel);
  autoUpdater.channel = channel;
}

export function getUpdateChannel(): "stable" | "beta" {
  return (updateChannelStore.get("updateChannel") as "stable" | "beta") ?? "stable";
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send(channel, ...args);
  }
}

function getIconPath(): string {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "build");
  return path.join(base, "icon.ico");
}

export function setMainWindowRef(win: BrowserWindow | null): void {
  mainWindowRef = win;
}

export function setupUpdater(): void {
  if (!app.isPackaged) return;

  autoUpdater.channel = getUpdateChannel();
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("update-available", (info) => {
    logger("info", "Update available", info.version);
    send("updater:update-available", { version: info.version, releaseNotes: info.releaseNotes });
    if (Notification.isSupported()) {
      new Notification({
        title: "VoiceForge",
        body: `Version ${info.version} is available`,
        icon: getIconPath(),
      }).show();
    }
  });

  autoUpdater.on("download-progress", (progress) => {
    send("updater:download-progress", {
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  autoUpdater.on("update-downloaded", () => {
    logger("info", "Update downloaded");
    send("updater:ready-to-install");
    if (Notification.isSupported()) {
      new Notification({
        title: "VoiceForge",
        body: "Update ready. Will install on next restart.",
        icon: getIconPath(),
      }).show();
    }
  });

  autoUpdater.on("error", (err) => {
    logger("error", "Updater error", err);
    send("updater:error", err.message);
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((e) => logger("warn", "Initial update check failed", e));
  }, CHECK_DELAY_MS);

  checkInterval = setInterval(() => {
    autoUpdater.checkForUpdates().catch((e) => logger("warn", "Scheduled update check failed", e));
  }, CHECK_INTERVAL_MS);
}

export function checkForUpdates(): void {
  if (!app.isPackaged) return;
  autoUpdater.checkForUpdates().catch((e) => {
    logger("warn", "Manual update check failed", e);
    send("updater:error", e.message);
  });
}

export function downloadUpdate(): void {
  if (!app.isPackaged) return;
  autoUpdater.downloadUpdate().catch((e) => {
    logger("error", "Update download failed", e);
    send("updater:error", e.message);
  });
}

export function installUpdate(): void {
  if (!app.isPackaged) return;
  autoUpdater.quitAndInstall(false, true);
}

export function stopUpdater(): void {
  if (checkInterval) {
    clearInterval(checkInterval);
    checkInterval = null;
  }
}
