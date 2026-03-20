import { BrowserWindow, screen } from "electron";
import * as path from "path";

const PILL_WIDTH = 240;
const PILL_HEIGHT = 52;
const EDGE_OFFSET = 24;
const HIDE_ANIMATION_MS = 400;

let pillWindow: BrowserWindow | null = null;
let hideTimeout: ReturnType<typeof setTimeout> | null = null;

function getPillPreloadPath(): string {
  return path.join(__dirname, "pill-preload.js");
}

function getPillHtmlPath(): string {
  return path.join(__dirname, "..", "electron-pill", "pill.html");
}

function getDefaultPosition(): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;
  const { x: workX, y: workY } = primary.workArea;
  return {
    x: workX + width - PILL_WIDTH - EDGE_OFFSET,
    y: workY + height - PILL_HEIGHT - EDGE_OFFSET,
  };
}

export function createPillWindow(): BrowserWindow {
  if (pillWindow && !pillWindow.isDestroyed()) {
    return pillWindow;
  }

  const position = getDefaultPosition();

  pillWindow = new BrowserWindow({
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    x: position.x,
    y: position.y,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    frame: false,
    transparent: true,
    show: false,
    movable: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: getPillPreloadPath(),
    },
  });

  pillWindow.setAlwaysOnTop(true, "screen-saver");
  pillWindow.loadFile(getPillHtmlPath());

  pillWindow.on("closed", () => {
    pillWindow = null;
  });

  return pillWindow;
}

export function getPillWindow(): BrowserWindow | null {
  return pillWindow;
}

export function showPill(): void {
  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }
  const win = pillWindow ?? createPillWindow();
  if (!win.isDestroyed()) {
    win.show();
    win.webContents.send("pill:show");
  }
}

/** Show pill without stealing focus (for external hotkey recording). */
export function showPillInactive(): void {
  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }
  const win = pillWindow ?? createPillWindow();
  if (!win.isDestroyed()) {
    if (typeof (win as BrowserWindow & { showInactive?: () => void }).showInactive === "function") {
      (win as BrowserWindow & { showInactive: () => void }).showInactive();
    } else {
      win.show();
    }
    win.webContents.send("pill:show");
  }
}

export function hidePill(): void {
  if (!pillWindow || pillWindow.isDestroyed()) return;
  pillWindow.webContents.send("pill:hide-request");
  if (hideTimeout) clearTimeout(hideTimeout);
  hideTimeout = setTimeout(() => {
    hideTimeout = null;
    if (pillWindow && !pillWindow.isDestroyed()) {
      pillWindow.hide();
    }
  }, HIDE_ANIMATION_MS);
}

export function updatePillState(state: {
  state: "recording" | "processing" | "transcribing" | "done" | "error" | "info";
  duration?: number;
  level?: number;
  step?: string;
  text?: string;
  message?: string;
}): void {
  if (pillWindow && !pillWindow.isDestroyed()) {
    pillWindow.webContents.send("pill:state", state);
  }
}
