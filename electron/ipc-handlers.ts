import {
  ipcMain,
  app,
  BrowserWindow,
  clipboard,
  Notification,
  dialog,
  shell,
} from "electron";
import * as path from "path";
import Store from "electron-store";

let keytar: { getPassword: (s: string, k: string) => Promise<string | null>; setPassword: (s: string, k: string, v: string) => Promise<void>; deletePassword: (s: string, k: string) => Promise<boolean> } | null = null;
try {
  keytar = require("keytar");
} catch {
  keytar = null;
}
import { getBackendPort, stopBackend, startBackend, waitForBackend } from "./backend";
import {
  registerHotkeys,
  setHotkeySettings,
  validateHotkey,
  getHotkeySettings,
  HotkeySettings,
} from "./hotkeys";
import { hidePill, updatePillState } from "./pill";
import { getAndClearLastExternalHwnd, focusWindow, sendCtrlV } from "./foreground-window";
import { getStoredContext, clearStoredContext, type CapturedContext } from "./context";
import {
  addHistoryEntry,
  getHistory,
  deleteHistoryEntry,
  clearHistory,
  HistoryEntry,
} from "./db";
import { saveAudioFile, readAudioFile } from "./fs-utils";
import { checkForUpdates, downloadUpdate, installUpdate, getUpdateChannel, setUpdateChannel } from "./updater";
import { sleep, logger } from "./utils";

const KEYCHAIN_SERVICE = "VoiceForge";
const API_KEYS = ["sarvam", "openai", "anthropic", "groq", "gemini", "elevenlabs", "assemblyai", "local_whisper", "indic_whisper"];

let mainWindowRef: BrowserWindow | null = null;
const settingsStore = new Store({ name: "voiceforge-app" });

let _getLastExternalFocusTimeRef: () => number = () => 0;

let _contextEnabled = true;
let _contextLevel = "app-only";

export function getContextSettings(): { enabled: boolean; level: string } {
  return { enabled: _contextEnabled, level: _contextLevel };
}

export function setGetLastExternalFocusTime(fn: () => number): void {
  _getLastExternalFocusTimeRef = fn;
}

export function getLastExternalFocusTimeFromRef(): number {
  return _getLastExternalFocusTimeRef();
}

export function setMainWindowRef(win: BrowserWindow | null): void {
  mainWindowRef = win;
}

function getIconPath(): string {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "build");
  return path.join(base, "icon.ico");
}

export function registerIpcHandlers(): void {
  ipcMain.handle("app:get-version", () => app.getVersion());

  ipcMain.handle("app:get-backend-port", () => getBackendPort());

  ipcMain.handle("app:quit", () => {
    (global as unknown as { isQuitting?: boolean }).isQuitting = true;
    app.quit();
  });

  ipcMain.handle("app:minimize", () => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) mainWindowRef.minimize();
  });

  ipcMain.handle("app:open-logs", () => shell.openPath(app.getPath("logs")));
  ipcMain.handle("app:open-user-data", () => shell.openPath(app.getPath("userData")));

  ipcMain.handle("app:restart-backend", async () => {
    stopBackend();
    await new Promise((r) => setTimeout(r, 1500));
    await startBackend();
    const ok = await waitForBackend(25000);
    return { ok };
  });

  ipcMain.handle("app:toggle-window", () => {
    if (!mainWindowRef || mainWindowRef.isDestroyed()) return;
    if (mainWindowRef.isVisible()) mainWindowRef.hide();
    else {
      mainWindowRef.show();
      mainWindowRef.focus();
    }
  });

  ipcMain.handle("hotkeys:update", async (_e, newHotkeys: Partial<HotkeySettings>) => {
    const current = getHotkeySettings();
    const merged = { ...current, ...newHotkeys };
    setHotkeySettings(merged);
    const result = registerHotkeys(merged);
    return result;
  });

  ipcMain.handle("hotkeys:validate", async (_e, accelerator: string) => validateHotkey(accelerator));

  // NOTE: Paste uses @nut-tree-fork/libnut-win32 (simulates Ctrl+V via native input).
  // Known limitation: paste does not work into UAC-elevated windows on Windows 11
  // because elevated processes block input injection from non-elevated sources.
  // This is a Windows security boundary — no workaround without running VoiceForge
  // as administrator, which is not recommended.
  ipcMain.handle("clipboard:write", (_e, text: string) => {
    if (!text || typeof text !== "string") return;
    clipboard.writeText(text);
  });

  ipcMain.handle("paste:execute", async (_e, text: string) => {
    if (!text || typeof text !== "string") {
      console.log("[VoiceForge] paste:execute skipped: no text");
      return { success: false, fallback: "clipboard" };
    }
    console.log("[VoiceForge] paste:execute start, length:", text.length);

    clipboard.writeText(text);
    console.log("[VoiceForge] paste:execute clipboard written (main)");

    const externalHwnd = getAndClearLastExternalHwnd();
    if (externalHwnd != null) {
      console.log("[VoiceForge] paste:execute focusing external HWND", externalHwnd);
      focusWindow(externalHwnd);
      await sleep(200);

      try {
        const ok = sendCtrlV();
        console.log("[VoiceForge] paste:execute sendCtrlV result", ok);
        return ok ? { success: true } : { success: false, fallback: "clipboard" };
      } catch (err) {
        console.warn("[VoiceForge] paste:execute sendCtrlV failed (text is in clipboard)", err);
        logger("warn", "Paste Ctrl+V failed", err);
        return { success: false, fallback: "clipboard" };
      }
    }

    return { success: false, fallback: "clipboard" };
  });

  ipcMain.handle("keychain:get", async (_e, key: string) => {
    try {
      if (keytar) return await keytar.getPassword(KEYCHAIN_SERVICE, key);
    } catch (err) {
      logger("warn", "keytar get failed", key, err);
    }
    return (settingsStore.get(`keychain:${key}`) as string | undefined) ?? null;
  });

  ipcMain.handle("keychain:set", async (_e, key: string, value: string) => {
    try {
      if (keytar) await keytar.setPassword(KEYCHAIN_SERVICE, key, value);
    } catch (err) {
      logger("warn", "keytar set failed, using store", key, err);
    }
    settingsStore.set(`keychain:${key}`, value);
  });

  ipcMain.handle("keychain:delete", async (_e, key: string) => {
    try {
      if (keytar) await keytar.deletePassword(KEYCHAIN_SERVICE, key);
    } catch {
      // ignore
    }
    settingsStore.delete(`keychain:${key}`);
  });

  ipcMain.handle("keychain:get-all", async () => {
    const out: Record<string, string> = {};
    for (const key of API_KEYS) {
      try {
        if (keytar) {
          const val = await keytar.getPassword(KEYCHAIN_SERVICE, key);
          if (val) out[key] = val;
        }
        if (!out[key]) {
          const fallback = settingsStore.get(`keychain:${key}`);
          if (typeof fallback === "string") out[key] = fallback;
        }
      } catch {
        const fallback = settingsStore.get(`keychain:${key}`);
        if (typeof fallback === "string") out[key] = fallback;
      }
    }
    return out;
  });

  ipcMain.handle("pill:update-state", (_e, state: unknown) => {
    updatePillState(state as Parameters<typeof updatePillState>[0]);
  });

  ipcMain.handle("pill:hide", () => hidePill());

  ipcMain.on("pill:close-requested", () => hidePill());

  ipcMain.handle("db:history-add", async (_e, entry: HistoryEntry) => {
    try {
      return await addHistoryEntry(entry);
    } catch (err) {
      logger("error", "db:history-add failed", err);
      throw err;
    }
  });

  ipcMain.handle("db:history-get", (_e, limit: number) => getHistory(limit ?? 100));

  ipcMain.handle("db:history-clear", async () => { await clearHistory(); });

  ipcMain.handle("db:history-delete", async (_e, id: number) => { await deleteHistoryEntry(id); });

  ipcMain.handle("settings:get", (_e, key?: string) => {
    if (key == null) return settingsStore.store;
    if (key === "desktop:autoPaste") {
      const v = settingsStore.get(key);
      return v !== undefined && v !== null ? v : "cursor";
    }
    return settingsStore.get(key);
  });

  ipcMain.handle("settings:set", (_e, key: string, value: unknown) => {
    settingsStore.set(key, value);
  });

  ipcMain.handle("startup:get", () => app.getLoginItemSettings().openAtLogin);

  ipcMain.handle("startup:set", (_e, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath });
    return { success: true };
  });

  ipcMain.handle("notification:show", (_e, title: string, body: string) => {
    if (Notification.isSupported()) {
      new Notification({ title, body, icon: getIconPath() }).show();
    }
  });

  ipcMain.handle("updater:check", () => checkForUpdates());

  ipcMain.handle("updater:download", () => downloadUpdate());

  ipcMain.handle("updater:install", () => installUpdate());

  ipcMain.handle("updater:get-channel", () => getUpdateChannel());

  ipcMain.handle("updater:set-channel", (_e, channel: "stable" | "beta") => setUpdateChannel(channel));

  ipcMain.handle("context:get-last", (): CapturedContext | null => {
    return getStoredContext();
  });

  ipcMain.handle("context:clear", () => {
    clearStoredContext();
  });

  ipcMain.handle("context:update-settings", (_e, settings: { enabled: boolean; level: string }) => {
    _contextEnabled = settings.enabled;
    _contextLevel = settings.level;
  });

  ipcMain.handle("fs:save-audio", async (_e, buffer: ArrayBuffer, filename: string) => {
    return saveAudioFile(Buffer.from(buffer), filename);
  });

  ipcMain.handle("fs:read-audio", async (_e, filePath: string) => {
    return readAudioFile(filePath);
  });
}

export function showBackendErrorDialog(): void {
  const opts = {
    type: "error" as const,
    title: "VoiceForge",
    message: "VoiceForge backend failed to start.",
    detail:
      "Try reinstalling or check if Python is installed. You can open the logs folder to inspect backend output.",
    buttons: ["Open logs folder", "OK"],
  };
  const win = mainWindowRef && !mainWindowRef.isDestroyed() ? mainWindowRef : null;
  (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)).then(({ response }) => {
    if (response === 0) {
      const logsPath = app.getPath("logs");
      shell.openPath(logsPath);
    }
  });
}
