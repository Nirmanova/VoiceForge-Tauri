/**
 * Contextual awareness — captures what the user is looking at when
 * they press the hotkey.  Uses Electron's built-in desktopCapturer
 * so there are zero extra native dependencies.
 *
 * Two capture levels:
 *   "app-only"   — window title + app name  (tiny 1×1 thumbnails, fast)
 *   "screen-ocr" — above + JPEG screenshot  (max 1280 px wide)
 *   "vision"     — same as screen-ocr data, renderer decides how to use it
 *
 * Data is stored in memory only.  Never written to disk.  Auto-expires
 * after 90 seconds (stale context from a previous recording is useless).
 */

import { desktopCapturer } from "electron";

export interface AppContext {
  appName: string;
  windowTitle: string;
  isBrowser: boolean;
}

export interface ScreenContext {
  imageBase64: string;
  width: number;
  height: number;
}

export interface FocusedFieldContext {
  app: string;
  field: string;
  content: string;
}

export interface CapturedContext {
  app: AppContext | null;
  screen: ScreenContext | null;
  focusedField: FocusedFieldContext | null;
  capturedAt: number;
}

const BROWSERS = [
  "chrome", "firefox", "edge", "brave", "opera",
  "vivaldi", "safari", "arc", "chromium",
];

const CONTEXT_TTL_MS = 90_000;

let _stored: CapturedContext | null = null;

function deriveAppName(title: string): string {
  const parts = title.split(" - ");
  return parts.length > 1 ? parts[parts.length - 1].trim() : title || "Unknown";
}

function isBrowserTitle(title: string): boolean {
  const lower = title.toLowerCase();
  return BROWSERS.some((b) => lower.includes(b));
}

function matchSourceToHwnd(
  sources: Electron.DesktopCapturerSource[],
  hwnd: number,
): Electron.DesktopCapturerSource | undefined {
  return sources.find((s) => {
    const parts = s.id.split(":");
    if (parts.length < 2) return false;
    return parseInt(parts[1], 10) === hwnd;
  });
}

/**
 * Fetch focused element context from backend (Windows UI Automation).
 * Returns null on non-Windows or when backend is unavailable.
 */
async function fetchFocusedContext(port: number): Promise<FocusedFieldContext | null> {
  if (process.platform !== "win32") return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/context/focused`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data.app === "string" && typeof data.content === "string") {
      return {
        app: data.app,
        field: typeof data.field === "string" ? data.field : "",
        content: data.content,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Capture context for the window identified by `hwnd`.
 *
 * @param hwnd         Native window handle of the active (external) window
 * @param includeScreen  Whether to grab a screenshot (heavier, ~200-400 ms)
 * @param backendPort    Optional backend port for Windows UI Automation focused context
 */
export async function captureAndStoreContext(
  hwnd: number,
  includeScreen: boolean = false,
  backendPort?: number,
): Promise<void> {
  try {
    const thumbSize = includeScreen
      ? { width: 1280, height: 960 }
      : { width: 1, height: 1 };

    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: thumbSize,
      fetchWindowIcons: false,
    });

    const source = matchSourceToHwnd(sources, hwnd);

    if (!source) {
      console.log("[VoiceForge] context: no desktopCapturer source matched HWND", hwnd);
      const focused = backendPort != null ? await fetchFocusedContext(backendPort) : null;
      _stored = { app: null, screen: null, focusedField: focused, capturedAt: Date.now() };
      return;
    }

    const app: AppContext = {
      appName: deriveAppName(source.name),
      windowTitle: source.name,
      isBrowser: isBrowserTitle(source.name),
    };

    let screen: ScreenContext | null = null;
    if (includeScreen) {
      const thumb = source.thumbnail;
      if (thumb && !thumb.isEmpty()) {
        const size = thumb.getSize();
        const jpeg = thumb.toJPEG(85);
        screen = {
          imageBase64: jpeg.toString("base64"),
          width: size.width,
          height: size.height,
        };
      }
    }

    const focused = backendPort != null ? await fetchFocusedContext(backendPort) : null;
    _stored = { app, screen, focusedField: focused, capturedAt: Date.now() };
    console.log(
      "[VoiceForge] context captured:",
      app.appName,
      "|",
      app.windowTitle.slice(0, 60),
      "| screen:",
      screen ? `${screen.width}x${screen.height}` : "none",
    );
  } catch (e) {
    console.warn("[VoiceForge] context capture failed:", e);
    _stored = { app: null, screen: null, focusedField: null, capturedAt: Date.now() };
  }
}

export function getStoredContext(): CapturedContext | null {
  if (!_stored) return null;
  if (Date.now() - _stored.capturedAt > CONTEXT_TTL_MS) {
    _stored = null;
    return null;
  }
  return _stored;
}

export function clearStoredContext(): void {
  _stored = null;
}
