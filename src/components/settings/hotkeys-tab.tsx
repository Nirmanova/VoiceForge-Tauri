import { useState, useEffect } from "react";
import { Keyboard } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useSettingsStore } from "@/stores/settings-store";
import { formatKeyCombo, validateHotkey, validateCancelHotkey, hotkeysConflict } from "@/lib/hotkey";
import { toast } from "sonner";
import { isElectron, electronAPI } from "@/lib/electron";

type HotkeyAction = "toggleRecording" | "cycleMode" | "reprocess" | "toggleDualSTT" | "cancelRecording";

const ACTION_LABELS: Record<HotkeyAction, { label: string; description: string }> = {
  toggleRecording: { label: "Toggle Recording", description: "Start or stop voice recording" },
  cycleMode: { label: "Cycle Mode", description: "Switch to next processing mode" },
  reprocess: { label: "Reprocess", description: "Reprocess last transcript with current settings" },
  toggleDualSTT: { label: "Toggle Dual STT", description: "Turn dual STT on or off" },
  cancelRecording: { label: "Cancel Recording", description: "Cancel current recording" },
};

const DEFAULT_HOTKEYS = {
  toggleRecording: "Ctrl+Shift+9",
  cycleMode: "Ctrl+Shift+7",
  reprocess: "Ctrl+Shift+8",
  toggleDualSTT: "Ctrl+Shift+6",
  cancelRecording: "Esc",
};

function HotkeyRow({
  action,
  currentHotkey,
  otherHotkeys,
  onSave,
  allowEscape = false,
}: {
  action: HotkeyAction;
  currentHotkey: string;
  otherHotkeys: string[];
  onSave: (action: HotkeyAction, combo: string) => void;
  allowEscape?: boolean;
}) {
  const [capturing, setCapturing] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const [captureWarning, setCaptureWarning] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  useEffect(() => {
    if (!capturing) return;

    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;

      if (e.key === "Escape" && !allowEscape) {
        setCapturing(false);
        setCaptured(null);
        setCaptureWarning(null);
        setCaptureError(null);
        return;
      }

      const combo = formatKeyCombo(e);
      const validation = allowEscape ? validateCancelHotkey(combo) : validateHotkey(combo);

      if (!validation.valid) {
        setCaptureError(
          allowEscape
            ? "Press Esc or a modifier+key combination (e.g. Ctrl+Shift+E)."
            : "Must include a modifier key (Ctrl, Shift, Alt, or Meta) plus a non-special key."
        );
        return;
      }

      if (!allowEscape) {
        const conflictIndex = otherHotkeys.findIndex((h) => hotkeysConflict(h, combo));
        if (conflictIndex !== -1) {
          const conflictActions: HotkeyAction[] = ["toggleRecording", "cycleMode", "reprocess", "toggleDualSTT"];
          const conflictAction = conflictActions.filter((a) => a !== action)[conflictIndex];
          const conflictLabel = ACTION_LABELS[conflictAction]?.label || "another hotkey";
          setCaptureError(`Conflicts with "${conflictLabel}". Choose a different combination.`);
          setCaptured(combo);
          return;
        }
      }

      setCaptured(combo);
      setCaptureWarning(validation.warning || null);
      setCaptureError(null);
      setCapturing(false);
    };

    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [capturing, otherHotkeys, action, allowEscape]);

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
            Press your desired key combination...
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
  const { hotkeys, setHotkey } = useSettingsStore();

  const syncHotkeysToElectron = (h: typeof hotkeys) => {
    if (!isElectron() || !electronAPI()?.updateHotkeys) return;
    electronAPI()!.updateHotkeys({
      toggleRecording: h.toggleRecording,
      cycleMode: h.cycleMode,
      reprocess: h.reprocess,
      toggleDualSTT: h.toggleDualSTT,
      cancel: h.cancelRecording,
    });
  };

  const handleSave = (action: HotkeyAction, combo: string) => {
    setHotkey(action, combo);
    const next = { ...hotkeys, [action]: combo };
    syncHotkeysToElectron(next);
    toast.success(`${ACTION_LABELS[action].label} set to ${combo}`);
  };

  const handleResetAll = () => {
    setHotkey("toggleRecording", DEFAULT_HOTKEYS.toggleRecording);
    setHotkey("cycleMode", DEFAULT_HOTKEYS.cycleMode);
    setHotkey("reprocess", DEFAULT_HOTKEYS.reprocess);
    setHotkey("toggleDualSTT", DEFAULT_HOTKEYS.toggleDualSTT);
    setHotkey("cancelRecording", DEFAULT_HOTKEYS.cancelRecording);
    syncHotkeysToElectron({ ...hotkeys, ...DEFAULT_HOTKEYS });
    toast.success("All hotkeys reset to defaults");
  };

  const actions: HotkeyAction[] = ["toggleRecording", "cycleMode", "reprocess", "toggleDualSTT", "cancelRecording"];

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Hotkeys</h3>
        <p className="text-sm text-muted-foreground">Keyboard shortcuts for quick actions. All hotkeys work when this window is focused.</p>
      </div>

      <div className="space-y-3">
        {actions.map((action) => {
          const others = actions
            .filter((a) => a !== action)
            .map((a) => hotkeys[a]);
          return (
            <HotkeyRow
              key={action}
              action={action}
              currentHotkey={hotkeys[action] ?? DEFAULT_HOTKEYS[action as keyof typeof DEFAULT_HOTKEYS] ?? ""}
              otherHotkeys={others}
              onSave={handleSave}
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
