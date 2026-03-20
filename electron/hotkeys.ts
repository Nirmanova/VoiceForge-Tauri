import { globalShortcut, BrowserWindow } from "electron";
import Store from "electron-store";
import { logger } from "./utils";
import { showPillInactive } from "./pill";
import { getActiveWindowHandle, setLastExternalHwnd } from "./foreground-window";
import { captureAndStoreContext, clearStoredContext } from "./context";
import { getContextSettings } from "./ipc-handlers";
import { getBackendPort } from "./backend";

export interface HotkeySettings {
  toggleRecording: string;
  cycleMode: string;
  reprocess: string;
  toggleDualSTT: string;
  cancel: string;
}

const DEFAULT_HOTKEYS: HotkeySettings = {
  toggleRecording: "CommandOrControl+Shift+9",
  cycleMode: "CommandOrControl+Shift+7",
  reprocess: "CommandOrControl+Shift+8",
  toggleDualSTT: "CommandOrControl+Shift+6",
  cancel: "Esc",
};

const STORE_KEY = "hotkeys";

const store = new Store<Record<string, string>>({ name: "voiceforge-app" });

let mainWindowRef: BrowserWindow | null = null;
let pillWindowRef: (() => BrowserWindow | null) | null = null;
let isRecordingRef: () => boolean = () => false;
let setRecordingStateRef: ((value: boolean) => void) | null = null;
let registered: string[] = [];
let _hotkeyLock = false;

export function getHotkeySettings(): HotkeySettings {
  const saved = store.get(STORE_KEY) as Partial<HotkeySettings> | undefined;
  if (saved && typeof saved === "object") {
    return {
      toggleRecording: saved.toggleRecording ?? DEFAULT_HOTKEYS.toggleRecording,
      cycleMode: saved.cycleMode ?? DEFAULT_HOTKEYS.cycleMode,
      reprocess: saved.reprocess ?? DEFAULT_HOTKEYS.reprocess,
      toggleDualSTT: saved.toggleDualSTT ?? DEFAULT_HOTKEYS.toggleDualSTT,
      cancel: saved.cancel ?? DEFAULT_HOTKEYS.cancel,
    };
  }
  return { ...DEFAULT_HOTKEYS };
}

export function setHotkeySettings(settings: Partial<HotkeySettings>): void {
  const current = getHotkeySettings();
  const next = { ...current, ...settings };
  store.set(STORE_KEY, next);
}

export function setMainWindowRef(win: BrowserWindow | null): void {
  mainWindowRef = win;
}

export function setPillWindowRef(fn: () => BrowserWindow | null): void {
  pillWindowRef = fn;
}

export function setIsRecordingRef(fn: () => boolean): void {
  isRecordingRef = fn;
}

export function setRecordingStateSetter(fn: (value: boolean) => void): void {
  setRecordingStateRef = fn;
}

function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send(channel, ...args);
  }
}

function getWindowHwnd(win: BrowserWindow | null): number | null {
  if (!win || win.isDestroyed()) return null;
  try {
    const buf = win.getNativeWindowHandle();
    if (!buf || buf.length === 0) return null;
    return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
  } catch {
    return null;
  }
}

function showPill(): void {
  if (pillWindowRef) {
    const pill = pillWindowRef();
    if (pill && !pill.isDestroyed()) {
      pill.show();
      pill.webContents.send("pill:show");
    }
  }
}

function sendPillState(state: { state: string; duration?: number; text?: string; step?: string; message?: string }): void {
  if (pillWindowRef) {
    const pill = pillWindowRef();
    if (pill && !pill.isDestroyed()) {
      pill.webContents.send("pill:state", state);
    }
  }
}

function hidePill(): void {
  if (pillWindowRef) {
    const pill = pillWindowRef();
    if (pill && !pill.isDestroyed()) {
      pill.webContents.send("pill:hide-request");
    }
  }
}

export function unregisterHotkeys(): void {
  for (const acc of registered) {
    try {
      globalShortcut.unregister(acc);
    } catch {
      // ignore
    }
  }
  registered = [];
}

export function registerHotkeys(settings?: HotkeySettings): { ok: boolean; failed?: string } {
  unregisterHotkeys();
  const hotkeys = settings ?? getHotkeySettings();

  const toRegister: { accelerator: string; action: () => void }[] = [
    {
      accelerator: hotkeys.toggleRecording,
      action: () => {
        const recording = isRecordingRef();
        if (recording) {
          _hotkeyLock = false;
          if (setRecordingStateRef) setRecordingStateRef(false);
          sendToRenderer("recording:stop");
          // Clear UI Automation cache so next recording gets fresh focused context
          fetch(`http://127.0.0.1:${getBackendPort()}/api/context/clear-focused-cache`, {
            method: "POST",
          }).catch(() => {});
        } else {
          if (_hotkeyLock) return;
          _hotkeyLock = true;
          setTimeout(() => { _hotkeyLock = false; }, 2000);
          if (setRecordingStateRef) setRecordingStateRef(true);

          // Use foreground window identity, NOT isFocused(). When a global hotkey fires,
          // Windows may already have given our app focus, so isFocused() would be true
          // and we'd wrongly treat this as in-app. Instead: get foreground HWND first;
          // if it's not our main/pill window, user was in an external app → auto-paste.
          const fgHwnd = getActiveWindowHandle();
          const mainHwnd = getWindowHwnd(mainWindowRef);
          const pill = pillWindowRef?.();
          const pillHwnd = pill && !pill.isDestroyed() ? getWindowHwnd(pill) : null;
          const isExternal =
            (fgHwnd != null && fgHwnd !== mainHwnd && fgHwnd !== pillHwnd) ||
            (fgHwnd == null && mainWindowRef != null && !mainWindowRef.isFocused());

          console.log("[VoiceForge] hotkey: fgHwnd=", fgHwnd, "mainHwnd=", mainHwnd, "pillHwnd=", pillHwnd, "isExternal=", isExternal);

          if (isExternal) {
            setLastExternalHwnd(fgHwnd);
            showPillInactive();
            // Capture context BEFORE recording starts so PRISM has it when processing.
            const ctxSettings = getContextSettings();
            if (ctxSettings.enabled && fgHwnd != null) {
              const includeScreen = ctxSettings.level !== "app-only";
              const port = getBackendPort();
              captureAndStoreContext(fgHwnd, includeScreen, port)
                .catch(() => {})
                .finally(() => {
                  sendPillState({ state: "recording", duration: 0 });
                  sendToRenderer("recording:start", !isExternal);
                });
            } else {
              sendPillState({ state: "recording", duration: 0 });
              sendToRenderer("recording:start", !isExternal);
            }
          } else {
            setLastExternalHwnd(null);
            clearStoredContext();
            showPill();
            sendPillState({ state: "recording", duration: 0 });
            sendToRenderer("recording:start", !isExternal);
          }
        }
      },
    },
    {
      accelerator: hotkeys.cycleMode,
      action: () => {
        showPill();
        sendToRenderer("mode:cycle");
      },
    },
    {
      accelerator: hotkeys.reprocess,
      action: () => {
        console.log("[VoiceForge] Reprocess hotkey fired, sending 'reprocess' to renderer");
        showPill();
        sendPillState({ state: "processing", step: "Reprocessing..." });
        sendToRenderer("reprocess");
      },
    },
    {
      accelerator: hotkeys.toggleDualSTT,
      action: () => {
        showPill();
        sendToRenderer("dualSTT:toggle");
      },
    },
  ];

  if (
    hotkeys.cancel &&
    hotkeys.cancel.trim() !== "" &&
    !["escape", "esc"].includes(hotkeys.cancel.toLowerCase().trim())
  ) {
    toRegister.push({
      accelerator: hotkeys.cancel,
      action: () => {
        sendToRenderer("recording:cancel");
        hidePill();
      },
    });
  }

  for (const { accelerator, action } of toRegister) {
    const ok = globalShortcut.register(accelerator, action);
    console.log(`[VoiceForge] Hotkey registered: ${accelerator} → ${ok}`);
    if (ok) {
      registered.push(accelerator);
    } else {
      // Ctrl+Shift+Esc is reserved by Windows (Task Manager). Skip it and continue.
      const isReservedCancel =
        /CommandOrControl\+Shift\+Escape|Ctrl\+Shift\+Escape|Control\+Shift\+Escape/i.test(accelerator);
      if (isReservedCancel) {
        logger("warn", "Hotkey registration failed (skipping — reserved by Windows)", accelerator);
        console.warn(`[VoiceForge] Cancel hotkey ${accelerator} is reserved by Windows. Use Esc when window is focused.`);
        continue;
      }
      unregisterHotkeys();
      logger("warn", "Hotkey registration failed", accelerator);
      console.warn(`[VoiceForge] Hotkey failed to register: ${accelerator}`);
      return { ok: false, failed: accelerator };
    }
  }

  return { ok: true };
}

export function validateHotkey(accelerator: string): boolean {
  if (!accelerator || accelerator.trim() === "") return false;
  const ok = globalShortcut.register(accelerator, () => {});
  if (ok) {
    globalShortcut.unregister(accelerator);
    return true;
  }
  return false;
}
