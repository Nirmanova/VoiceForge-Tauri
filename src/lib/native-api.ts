export const isTauri = (): boolean => {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== "undefined"
  );
};

/** True when running inside a native desktop shell (currently Tauri). */
export const isNativeApp = (): boolean => {
  return isTauri();
};

import { tauriAPI } from "./tauri-api";

export function nativeAPI(): NativeAPI | undefined {
  if (isTauri()) {
    return tauriAPI;
  }
  return undefined;
}

export interface PillState {
  state: "recording" | "processing" | "transcribing" | "done" | "error" | "info";
  duration?: number;
  step?: string;
  text?: string;
  message?: string;
  level?: number;
  mode?: "dictation" | "command";
}

export interface HistoryEntry {
  id?: number;
  created_at: number;
  raw_transcript?: string | null;
  processed_text: string;
  mode: string;
  stt_provider?: string | null;
  stt_provider_b?: string | null;
  llm_provider?: string | null;
  duration_ms?: number | null;
  audio_file_path?: string | null;
  token_prompt?: number | null;
  token_completion?: number | null;
  confidence?: number | null;
}

export interface NativeAPI {
  getVersion: () => Promise<string>;
  getBackendPort: () => Promise<number>;
  quit: () => Promise<void>;
  minimizeWindow: () => Promise<void>;
  toggleWindow: () => Promise<void>;
  openLogsFolder?: () => Promise<string>;
  openUserDataFolder?: () => Promise<string>;
  restartBackend?: () => Promise<{ ok: boolean }>;
  updateHotkeys: (hotkeys: unknown) => Promise<{ ok: boolean; failed?: string }>;
  validateHotkey: (accelerator: string) => Promise<boolean>;
  suspendHotkeysForCapture?: () => Promise<void>;
  resumeHotkeysAfterCapture?: () => Promise<void>;
  writeToClipboard: (text: string) => Promise<void>;
  pasteAtCursor: (
    text: string,
    keepInClipboard?: boolean,
    pasteMode?: "normal" | "optimistic" | "upgrade"
  ) => Promise<{ success: boolean; fallback?: string }>;
  getApiKey: (key: string) => Promise<string | null>;
  setApiKey: (key: string, value: string) => Promise<void>;
  deleteApiKey: (key: string) => Promise<void>;
  getAllApiKeys: () => Promise<Record<string, string>>;
  updatePillState: (state: PillState) => Promise<void>;
  hidePill: () => Promise<void>;
  addHistory: (entry: HistoryEntry) => Promise<number>;
  getHistory: (limit: number) => Promise<HistoryEntry[]>;
  clearHistory: () => Promise<void>;
  deleteHistory: (id: number) => Promise<void>;
  getSetting: (key?: string) => Promise<unknown>;
  setSetting: (key: string, val: unknown) => Promise<void>;
  getStartupEnabled: () => Promise<boolean>;
  setStartupEnabled: (enabled: boolean) => Promise<void>;
  showNotification: (title: string, body: string) => Promise<void>;
  saveAudioFile: (buffer: ArrayBuffer, filename: string) => Promise<string>;
  readAudioFile: (filePath: string) => Promise<ArrayBuffer>;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  getUpdateChannel: () => Promise<"stable" | "beta">;
  setUpdateChannel: (channel: "stable" | "beta") => Promise<void>;
  getLastContext: () => Promise<{
    app: { appName: string; windowTitle: string; isBrowser: boolean } | null;
    screen: { imageBase64: string; width: number; height: number } | null;
    focusedField: { app: string; field: string; content: string } | null;
    capturedAt: number;
  } | null>;
  clearContext: () => Promise<void>;
  updateContextSettings: (settings: { enabled: boolean; level: string }) => Promise<void>;

  on: (channel: string, callback: (...args: unknown[]) => void) => void;
  off: (channel: string, callback: (...args: unknown[]) => void) => void;
  setRecordingState?: (value: boolean) => void;
  savePillPosition?: (x: number, y: number) => Promise<void>;
}
