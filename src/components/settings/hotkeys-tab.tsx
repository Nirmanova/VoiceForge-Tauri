import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Keyboard } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useSettingsStore } from "@/stores/settings-store";
import { formatKeyCombo, validateHotkey, validateCancelHotkey, hotkeysConflict, toBackendAccelerator } from "@/lib/hotkey";
import { toast } from "sonner";
import { isNativeApp, isTauri, nativeAPI } from "@/lib/native-api";

type HotkeyAction =
  | "toggleRecording"
  | "cycleMode"
  | "reprocess"
  | "toggleDualSTT"
  | "cancelRecording"
  | "quickCorrect"
  | "commandMode"
  | "askHotkey";

const ACTION_LABELS: Record<HotkeyAction, { label: string; description: string }> = {
  toggleRecording: { label: "Toggle Recording", description: "Start or stop voice recording" },
  cycleMode: { label: "Cycle Mode", description: "Switch to next processing mode" },
  reprocess: { label: "Reprocess", description: "Reprocess last transcript with current settings" },
  toggleDualSTT: { label: "Toggle Dual STT", description: "Turn dual STT on or off" },
  cancelRecording: { label: "Cancel Recording", description: "Cancel current recording" },
  quickCorrect: {
    label: "Quick correction",
    description: "Copy text to fix, then press — speak the replacement (Tauri desktop)",
  },
  commandMode: {
    label: "Command Mode",
    description: "Select text, then press — speak an editing command (e.g. \"make formal\")",
  },
  askHotkey: {
    label: "Ask / AI conversation",
    description: "Hold (Tauri) or press twice (Electron): speak a question; answers appear in the Ask window",
  },
};

const DEFAULT_HOTKEYS = {
  toggleRecording: "Ctrl+Shift+9",
  cycleMode: "Ctrl+Shift+7",
  reprocess: "Ctrl+Shift+8",
  toggleDualSTT: "Ctrl+Shift+6",
  cancelRecording: "Esc",
  quickCorrect: "",
  commandMode: "",
  askHotkey: "",
};

function HotkeyRow({
  action,
  currentHotkey,
  otherHotkeys,
  peerActionIds,
  onSave,
  allowEscape = false,
}: {
  action: HotkeyAction;
  currentHotkey: string;
  otherHotkeys: string[];
  peerActionIds: HotkeyAction[];
  onSave: (action: HotkeyAction, combo: string) => void;
  allowEscape?: boolean;
}) {
  const [capturing, setCapturing] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  /** False until OS global shortcuts are unregistered (Tauri/Electron) so keydown reaches the page. */
  const [shortcutsReleased, setShortcutsReleased] = useState(false);
  /** Windows Tauri: use Rust GetAsyncKeyState polling — WebView2 often drops Ctrl+Shift+letter keydown. */
  const [tauriNativePollActive, setTauriNativePollActive] = useState(false);

  // ── Helper: process a captured combo string (shared by Tauri + JS paths) ──
  const processCapture = (combo: string, opts?: { endOnError?: boolean }) => {
    const validation = allowEscape ? validateCancelHotkey(combo) : validateHotkey(combo);
    if (!validation.valid) {
      setCaptureError(
        allowEscape
          ? "Press Esc or a modifier+key combination (e.g. Ctrl+Shift+E)."
          : "Must include a modifier key (Ctrl, Shift, Alt, or Meta) plus a non-special key."
      );
      if (opts?.endOnError) setCapturing(false);
      return;
    }
    if (!allowEscape) {
      const conflictIndex = otherHotkeys.findIndex((h) => hotkeysConflict(h, combo));
      if (conflictIndex !== -1) {
        const conflictAction = peerActionIds[conflictIndex];
        const conflictLabel = ACTION_LABELS[conflictAction]?.label || "another hotkey";
        setCaptureError(`Conflicts with "${conflictLabel}". Choose a different combination.`);
        setCaptured(combo);
        if (opts?.endOnError) setCapturing(false);
        return;
      }
    }
    setCaptured(combo);
    setCaptureWarning(validation.warning || null);
    setCaptureError(null);
    setCapturing(false);
  };

  const processCaptureRef = useRef(processCapture);
  processCaptureRef.current = processCapture;

  // ── Capture setup: pause globals so keydown reaches the webview (or native poll on Windows Tauri) ──
  useEffect(() => {
    if (!capturing) return;
    if (!!isTauri()) {
      // Tauri (or pure browser)
      if (isTauri()) {
        let cancelled = false;
        let unlistenCaptured: UnlistenFn | undefined;
        let unlistenCancelled: UnlistenFn | undefined;
        setShortcutsReleased(false);
        setTauriNativePollActive(false);

        const restoreTauriGlobals = () => invoke("stop_hotkey_capture").catch(() => {});

        (async () => {
          try {
            const useNative = await invoke<boolean>("hotkey_capture_uses_native_polling");
            if (cancelled) return;

            if (useNative) {
              const appWin = getCurrentWindow();

              const detach = () => {
                unlistenCaptured?.();
                unlistenCancelled?.();
                unlistenCaptured = undefined;
                unlistenCancelled = undefined;
              };

              // Window-scoped listeners + register before capture starts so `win.emit` from Rust
              // is never missed (global `listen()` can miss WebviewWindow-targeted events).
              unlistenCaptured = await appWin.listen<string>("hotkey:captured", async (event) => {
                if (cancelled) return;
                const raw = event.payload;
                const combo = typeof raw === "string" ? raw : String(raw ?? "");
                if (!combo) return;
                detach();
                await restoreTauriGlobals();
                if (cancelled) return;
                processCaptureRef.current(combo, { endOnError: true });
              });

              unlistenCancelled = await appWin.listen("hotkey:capture-cancelled", async () => {
                if (cancelled) return;
                detach();
                await restoreTauriGlobals();
                setCapturing(false);
                setCaptured(null);
                setCaptureWarning(null);
                setCaptureError(null);
                setTauriNativePollActive(false);
                setShortcutsReleased(false);
              });

              await invoke("start_hotkey_capture");
              if (cancelled) {
                detach();
                await restoreTauriGlobals();
                return;
              }
              setTauriNativePollActive(true);
              setShortcutsReleased(true);
              void appWin.setFocus().catch(() => {});
            } else {
              await invoke("pause_global_hotkeys");
              if (!cancelled) setShortcutsReleased(true);
            }
          } catch (e) {
            console.error("[Hotkeys] Could not start Tauri hotkey capture:", e);
            toast.error("Could not pause global shortcuts for capture. Try again.");
            setCapturing(false);
            setTauriNativePollActive(false);
          }
        })();

        return () => {
          cancelled = true;
          unlistenCaptured?.();
          unlistenCancelled?.();
          setShortcutsReleased(false);
          setTauriNativePollActive(false);
          void restoreTauriGlobals();
        };
      }
      // Pure browser — no global shortcuts to pause.
      setShortcutsReleased(true);
      return () => {
        setShortcutsReleased(false);
      };
    }

    let cancelled = false;
    setShortcutsReleased(false);

    (async () => {
      try {
        await nativeAPI()?.suspendHotkeysForCapture?.();
      } catch (e) {
        console.error("[Hotkeys] Could not pause global shortcuts for capture:", e);
        toast.error("Could not pause global shortcuts for capture. Try again.");
        setCapturing(false);
        return;
      }
      if (!cancelled) setShortcutsReleased(true);
    })();

    return () => {
      cancelled = true;
      setShortcutsReleased(false);
      if (!isTauri()) {
        nativeAPI()?.resumeHotkeysAfterCapture?.().catch(() => {});
      }
    };
  }, [capturing]);

  /** Lets other window-level key handlers (floating widget, debug shortcuts) fully ignore keys while we capture. */
  useEffect(() => {
    const w = window as Window & { __VF_HOTKEY_CAPTURE_ACTIVE?: boolean };
    w.__VF_HOTKEY_CAPTURE_ACTIVE = !!(capturing && shortcutsReleased);
    return () => {
      w.__VF_HOTKEY_CAPTURE_ACTIVE = false;
    };
  }, [capturing, shortcutsReleased]);

  // ── JS keydown capture (Electron, macOS/Linux Tauri, browser) ──
  // Windows Tauri uses native GetAsyncKeyState polling instead — WebView2 often omits Ctrl+Shift+letter.
  useEffect(() => {
    if (!capturing || !shortcutsReleased) return;
    if (isTauri() && tauriNativePollActive) return;

    const isModifierKeyCode = (code: string) =>
      code === "ControlLeft" ||
      code === "ControlRight" ||
      code === "ShiftLeft" ||
      code === "ShiftRight" ||
      code === "AltLeft" ||
      code === "AltRight" ||
      code === "MetaLeft" ||
      code === "MetaRight";

    const handler = (e: KeyboardEvent) => {
      // Never preventDefault on modifier-only keydowns — WebView/Chromium can fail to
      // deliver the following key with ctrlKey/shiftKey set if we cancel those events.
      if (isModifierKeyCode(e.code)) return;

      if (e.key === "Escape" && !allowEscape) {
        e.preventDefault();
        e.stopPropagation();
        setCapturing(false);
        setCaptured(null);
        setCaptureWarning(null);
        setCaptureError(null);
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      if (e.repeat) return;

      const combo = formatKeyCombo(e);
      processCapture(combo);
    };

    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing, shortcutsReleased, tauriNativePollActive, otherHotkeys, peerActionIds, action, allowEscape]);

  const handleSave = () => {
    if (captured && !captureError) {
      onSave(action, captured);
      setCaptured(null);
      setCaptureWarning(null);
    }
  };

  const handleCancel = () => {
    setCaptured(null);
    setCapturing(false);
    setCaptureWarning(null);
    setCaptureError(null);
  };

  const displayHotkey = captured || currentHotkey || "";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between p-4 rounded-lg border">
        <div className="flex items-center gap-3">
          <Keyboard className="h-5 w-5 text-muted-foreground shrink-0" />
          <div>
            <Label className="text-sm font-medium">{ACTION_LABELS[action].label}</Label>
            <p className="text-xs text-muted-foreground">{ACTION_LABELS[action].description}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            {(displayHotkey || "—").split("+").map((key) => (
              <kbd
                key={key}
                className={`px-2 py-1 text-xs font-mono rounded border ${
                  captured
                    ? captureError
                      ? "bg-red-500/10 border-red-500/50 text-red-400"
                      : "bg-blue-500/10 border-blue-500/50 text-blue-400"
                    : "bg-muted border-border"
                }`}
              >
                {key}
              </kbd>
            ))}
          </div>
          {!capturing && !captured && (
            <Button variant="outline" size="sm" onClick={() => setCapturing(true)}>
              Change
            </Button>
          )}
        </div>
      </div>

      {capturing && (
        <div className="mx-4 p-4 rounded-lg border-2 border-blue-500/50 bg-blue-500/5 animate-pulse">
          <p className="text-sm text-center text-blue-400 font-medium">
            {!shortcutsReleased
              ? "Releasing global shortcuts — wait a moment..."
              : "Press your desired key combination..."}
          </p>
          <p className="text-xs text-center text-muted-foreground mt-1">
            {allowEscape ? "Press Esc or any modifier+key combination" : "Press Escape to cancel"}
          </p>
          {allowEscape && (
            <p className="text-xs text-center mt-2">
              <button
                type="button"
                onClick={() => { setCapturing(false); setCaptured(null); setCaptureWarning(null); setCaptureError(null); }}
                className="text-muted-foreground hover:text-foreground underline"
              >
                Cancel
              </button>
            </p>
          )}
        </div>
      )}

      {captured && (
        <div className={`mx-4 p-3 rounded-lg border space-y-2 ${captureError ? "border-red-500/30 bg-red-500/5" : "border-blue-500/30 bg-blue-500/5"}`}>
          {captureError && (
            <p className="text-xs text-red-400 text-center">⚠️ {captureError}</p>
          )}
          {captureWarning && !captureError && (
            <p className="text-xs text-yellow-500 text-center">⚠️ {captureWarning}</p>
          )}
          {!captureError && !captureWarning && (
            <p className="text-xs text-center text-muted-foreground">
              New hotkey: <span className="font-mono font-bold text-blue-400">{captured}</span>
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button size="sm" onClick={handleSave} disabled={!!captureError}>Save</Button>
            <Button size="sm" variant="outline" onClick={handleCancel}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function HotkeysTab() {
  const { hotkeys, setHotkey, setRecordingTriggerMode } = useSettingsStore();

  const toBackendPayload = (h: typeof hotkeys, alt = false) => {
    const backendRuntime = "tauri";
    const convert = (v: string) => {
      const mapped = toBackendAccelerator(v, backendRuntime);
      if (!alt || !isTauri()) return mapped;
      // Fallback aliases for parser differences across Tauri shortcut backends.
      return mapped
        .replaceAll("CmdOrCtrl", "CommandOrControl")
        .replaceAll("Backquote", "Grave")
        .replace(/Key([A-Z])/g, "$1");
    };
    return {
      toggleRecording: convert(h.toggleRecording),
      cycleMode: convert(h.cycleMode),
      reprocess: convert(h.reprocess),
      toggleDualSTT: convert(h.toggleDualSTT),
      cancel: convert(h.cancelRecording),
      recordingTriggerMode: h.recordingTriggerMode,
      quickCorrect: h.quickCorrect ? convert(h.quickCorrect) : "",
      commandMode: h.commandMode ? convert(h.commandMode) : "",
      askHotkey: h.askHotkey ? convert(h.askHotkey) : "",
    };
  };

  const syncHotkeysToElectron = async (h: typeof hotkeys): Promise<void> => {
    if (!isNativeApp() || !nativeAPI()?.updateHotkeys) return;

    const applyUpdate = async (alt: boolean) => {
      const r = await nativeAPI()!.updateHotkeys(toBackendPayload(h, alt));
      if (r?.ok === false) {
        throw new Error(
          `Could not register shortcut "${r.failed ?? "unknown"}". It may be in use by another app.`
        );
      }
    };

    try {
      await applyUpdate(false);
    } catch (e) {
      if (!isTauri()) throw e;
      await applyUpdate(true);
    }
  };

  const handleSave = async (action: HotkeyAction, combo: string) => {
    const prev = useSettingsStore.getState().hotkeys[action];
    const next = { ...useSettingsStore.getState().hotkeys, [action]: combo };
    setHotkey(action, combo);
    try {
      await syncHotkeysToElectron(next);
      toast.success(`${ACTION_LABELS[action].label} set to ${combo}`);
    } catch (err: any) {
      // Revert UI value if backend rejected registration.
      setHotkey(action, prev);
      toast.error(err?.message || `Could not register "${combo}". Try a different key combination.`);
    }
  };

  const handleResetAll = () => {
    useSettingsStore.setState((s) => ({
      hotkeys: {
        ...s.hotkeys,
        toggleRecording: DEFAULT_HOTKEYS.toggleRecording,
        cycleMode: DEFAULT_HOTKEYS.cycleMode,
        reprocess: DEFAULT_HOTKEYS.reprocess,
        toggleDualSTT: DEFAULT_HOTKEYS.toggleDualSTT,
        cancelRecording: DEFAULT_HOTKEYS.cancelRecording,
        quickCorrect: DEFAULT_HOTKEYS.quickCorrect,
        commandMode: DEFAULT_HOTKEYS.commandMode,
        askHotkey: DEFAULT_HOTKEYS.askHotkey,
        recordingTriggerMode: "toggle",
      },
    }));
    void syncHotkeysToElectron(useSettingsStore.getState().hotkeys)
      .then(() => toast.success("All hotkeys reset to defaults"))
      .catch((err: any) => {
        toast.error(err?.message || "Could not re-register default hotkeys.");
      });
  };

  const actions: HotkeyAction[] = [
    "toggleRecording",
    "cycleMode",
    "reprocess",
    "toggleDualSTT",
    "cancelRecording",
    "quickCorrect",
    "commandMode",
    "askHotkey",
  ];

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Hotkeys</h3>
        <p className="text-sm text-muted-foreground">Keyboard shortcuts for quick actions. In the desktop app, global shortcuts work system-wide; when the main window is focused, shortcuts also work as in-app bindings.</p>
        {!isNativeApp() && (
          <p className="text-sm text-amber-600/90 dark:text-amber-400/90 mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            You are not running the VoiceForge desktop shell. Hotkey labels are saved here for display only; system-wide shortcuts require the Electron or Tauri app.
          </p>
        )}
      </div>

      <div className="rounded-lg border p-4 space-y-2">
        <Label className="text-sm font-medium">Recording key behavior (Tauri)</Label>
        <select
          value={hotkeys.recordingTriggerMode ?? "toggle"}
          onChange={(e) => {
            const mode = e.target.value as "toggle" | "hold";
            setRecordingTriggerMode(mode);
            void syncHotkeysToElectron({ ...useSettingsStore.getState().hotkeys, recordingTriggerMode: mode });
          }}
          className="flex h-9 w-full max-w-md rounded-md border border-input bg-transparent px-2 text-sm"
        >
          <option value="toggle">Toggle — press once to start, again to stop</option>
          <option value="hold">Hold — push to talk, release to stop</option>
        </select>
        <p className="text-xs text-muted-foreground">
          The Electron build always uses toggle for the global recording shortcut.
        </p>
      </div>

      <div className="space-y-3">
        {actions.map((action) => {
          const peerIds = actions.filter((a) => a !== action);
          const others = peerIds.map((a) => hotkeys[a]);
          return (
            <HotkeyRow
              key={action}
              action={action}
              currentHotkey={hotkeys[action] ?? DEFAULT_HOTKEYS[action as keyof typeof DEFAULT_HOTKEYS] ?? ""}
              otherHotkeys={others}
              peerActionIds={peerIds}
              onSave={(a, c) => { void handleSave(a, c); }}
              allowEscape={action === "cancelRecording"}
            />
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={handleResetAll}>
          Reset All to Defaults
        </Button>
      </div>
    </div>
  );
}
