/**
 * Tauri v2 adapter implementing the NativeAPI interface.
 * All consumer components (App.tsx, floating-widget.tsx, settings tabs)
 * work unchanged — they code against the NativeAPI interface.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { NativeAPI, PillState, HistoryEntry } from "./native-api";

// Track event listeners for cleanup — stores the Promise so off() can
// await it even if listen() hasn't resolved yet (prevents race/leak).
const listenerMap = new Map<string, Map<(...args: unknown[]) => void, Promise<UnlistenFn>>>();

export const tauriAPI: NativeAPI = {
  getVersion: () => invoke<string>("get_version"),

  getBackendPort: () => invoke<number>("get_backend_port"),

  quit: () => invoke<void>("app_quit"),

  minimizeWindow: () => invoke<void>("minimize_window"),

  toggleWindow: () => invoke<void>("toggle_window"),

  openLogsFolder: () => invoke<string>("open_logs_folder"),

  openUserDataFolder: () => invoke<string>("open_user_data_folder"),

  restartBackend: () => invoke<{ ok: boolean }>("restart_backend"),

  updateHotkeys: (hotkeys: unknown) =>
    invoke<{ ok: boolean; failed?: string }>("update_hotkeys", { newHotkeys: hotkeys }),

  validateHotkey: (accelerator: string) =>
    invoke<boolean>("validate_hotkey", { accelerator }),

  writeToClipboard: (text: string) =>
    invoke<void>("write_to_clipboard", { text }),

  pasteAtCursor: (text: string, keepInClipboard?: boolean, pasteMode?: string) =>
    invoke<{ success: boolean; fallback?: string }>("paste_at_cursor", {
      text,
      keepInClipboard: keepInClipboard ?? true,
      pasteMode: pasteMode ?? null,
    }),

  getApiKey: (key: string) =>
    invoke<string | null>("keychain_get", { key }),

  setApiKey: (key: string, value: string) =>
    invoke<void>("keychain_set", { key, value }),

  deleteApiKey: (key: string) =>
    invoke<void>("keychain_delete", { key }),

  getAllApiKeys: () =>
    invoke<Record<string, string>>("keychain_get_all"),

  updatePillState: (state: PillState) =>
    invoke<void>("update_pill_state", { state }),

  hidePill: () => invoke<void>("hide_pill"),

  addHistory: (entry: HistoryEntry) =>
    invoke<number>("history_add", { entry }),

  getHistory: (limit: number) =>
    invoke<HistoryEntry[]>("history_get", { limit }),

  clearHistory: () => invoke<void>("history_clear"),

  deleteHistory: (id: number) =>
    invoke<void>("history_delete", { id }),

  getSetting: (key?: string) =>
    invoke<unknown>("settings_get", { key: key ?? null }),

  setSetting: (key: string, val: unknown) =>
    invoke<void>("settings_set", { key, val }),

  getStartupEnabled: () =>
    invoke<boolean>("get_startup_enabled"),

  setStartupEnabled: (enabled: boolean) =>
    invoke<void>("set_startup_enabled", { enabled }),

  showNotification: (title: string, body: string) =>
    invoke<void>("show_notification", { title, body }),

  saveAudioFile: (buffer: ArrayBuffer, filename: string) =>
    invoke<string>("save_audio_file", { buffer: Array.from(new Uint8Array(buffer)), filename }),

  readAudioFile: (filePath: string) =>
    invoke<number[]>("read_audio_file", { filePath }).then(
      (arr) => new Uint8Array(arr).buffer as ArrayBuffer
    ),

  /** Shows a notice: in-app auto-update is off until updater is configured in Rust. */
  checkForUpdates: () => invoke<void>("check_for_updates"),

  downloadUpdate: () => invoke<void>("check_for_updates"),

  installUpdate: () => invoke<void>("check_for_updates"),

  getUpdateChannel: () =>
    invoke<"stable" | "beta">("get_update_channel"),

  setUpdateChannel: (channel: "stable" | "beta") =>
    invoke<void>("set_update_channel", { channel }),

  getLastContext: () =>
    invoke<{
      app: { appName: string; windowTitle: string; isBrowser: boolean } | null;
      screen: { imageBase64: string; width: number; height: number } | null;
      focusedField: { app: string; field: string; content: string } | null;
      capturedAt: number;
    } | null>("get_last_context"),

  clearContext: () => invoke<void>("clear_context"),

  updateContextSettings: (settings: { enabled: boolean; level: string }) =>
    invoke<void>("update_context_settings", { settings }),

  on: (channel: string, callback: (...args: unknown[]) => void) => {
    // Map Electron-style event channels to Tauri event listeners.
    // Store the Promise itself so off() can await it even if listen()
    // hasn't resolved yet — prevents the race where off() runs before
    // listen() completes, leaving orphaned listeners.
    const unlistenPromise = listen(channel, (event) => {
      callback(event.payload);
    });

    if (!listenerMap.has(channel)) {
      listenerMap.set(channel, new Map());
    }
    listenerMap.get(channel)?.set(callback, unlistenPromise);
  },

  off: (channel: string, callback: (...args: unknown[]) => void) => {
    const channelListeners = listenerMap.get(channel);
    if (channelListeners) {
      const unlistenPromise = channelListeners.get(callback);
      if (unlistenPromise) {
        // Await the promise, THEN call the unlisten fn.
        // If already resolved, .then() fires synchronously in microtask.
        // If still pending, cleanup queues until listen() completes.
        unlistenPromise.then((fn) => fn()).catch(() => {});
        channelListeners.delete(callback);
      }
    }
  },

  setRecordingState: (value: boolean) => {
    // In Tauri, we use invoke instead of ipcRenderer.send
    invoke("update_recording_state", { value }).catch(() => {});
  },

  savePillPosition: (x: number, y: number) =>
    invoke<void>("save_pill_position", { x, y }),
};
