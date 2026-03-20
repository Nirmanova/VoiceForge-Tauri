/**
 * Capture and restore the foreground window for auto-paste.
 * Uses @nut-tree-fork/libnut native addon — instant, no PowerShell.
 */

let libnut: {
  getActiveWindow: () => number;
  focusWindow: (handle: number) => void;
  keyTap: (key: string, modifier?: string | string[]) => void;
  setKeyboardDelay: (ms: number) => void;
} | null = null;

try {
  libnut = require("@nut-tree-fork/libnut-win32");
} catch (e) {
  console.warn("[VoiceForge] libnut-win32 not available, paste will use fallback", e);
}

let lastExternalHwnd: number | null = null;

export function setLastExternalHwnd(hwnd: number | null): void {
  lastExternalHwnd = hwnd;
  if (hwnd != null) {
    console.log("[VoiceForge] foreground-window: stored external HWND", hwnd);
  }
}

export function getAndClearLastExternalHwnd(): number | null {
  const h = lastExternalHwnd;
  lastExternalHwnd = null;
  return h;
}

export function getActiveWindowHandle(): number | null {
  if (!libnut) return null;
  try {
    const hwnd = libnut.getActiveWindow();
    return hwnd && hwnd !== 0 ? hwnd : null;
  } catch (e) {
    console.warn("[VoiceForge] getActiveWindow failed", e);
    return null;
  }
}

export function focusWindow(hwnd: number): boolean {
  if (!libnut || !hwnd) return false;
  try {
    libnut.focusWindow(hwnd);
    return true;
  } catch (e) {
    console.warn("[VoiceForge] focusWindow failed for HWND", hwnd, e);
    return false;
  }
}

export function sendCtrlV(): boolean {
  if (!libnut) return false;
  try {
    libnut.setKeyboardDelay(50);
    libnut.keyTap("v", "control");
    return true;
  } catch (e) {
    console.warn("[VoiceForge] keyTap Ctrl+V failed", e);
    return false;
  }
}
