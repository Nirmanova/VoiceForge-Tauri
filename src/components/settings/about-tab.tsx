import { useState } from "react";
import { useSettingsStore } from "@/stores/settings-store";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { electronAPI } from "@/lib/electron";

export function AboutTab() {
  const [restarting, setRestarting] = useState(false);
  const hotkeys = useSettingsStore((s) => s.hotkeys);

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">About VoiceForge</h3>
        <p className="text-sm text-muted-foreground">AI-powered speech-to-text with post-processing.</p>
      </div>

      <div className="flex items-center gap-3 p-4 rounded-lg bg-muted/50 border">
        <div className="w-10 h-10 rounded-lg bg-primary flex items-center justify-center text-xl shrink-0">
          🎙
        </div>
        <div>
          <p className="font-semibold">VoiceForge AI</p>
          <p className="text-xs text-muted-foreground">Version 1.0.0 • AI Speech-to-Text + Post-Processing</p>
        </div>
      </div>

      <div className="p-4 rounded-lg bg-primary/5 border border-primary/20">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
            <span className="text-primary font-bold">CA</span>
          </div>
          <div>
            <p className="font-semibold">CA Hemant Bajaj</p>
            <p className="text-sm text-muted-foreground">Chartered Accountant, India</p>
            <p className="text-xs text-muted-foreground mt-0.5">Developer & Creator of VoiceForge</p>
          </div>
        </div>
      </div>

      <Separator />

      <div className="space-y-3">
        <h4 className="font-medium text-sm">Keyboard Shortcuts</h4>
        <div className="space-y-2">
          {[
            { hotkey: hotkeys.toggleRecording, label: "Start/stop recording" },
            { hotkey: hotkeys.cycleMode, label: "Cycle through processing modes" },
            { hotkey: hotkeys.reprocess, label: "Reprocess last transcript with current settings" },
            { hotkey: hotkeys.toggleDualSTT, label: "Toggle dual STT" },
            { hotkey: hotkeys.cancelRecording, label: "Cancel recording" },
          ].map(({ hotkey, label }) => (
            <div key={label} className="flex items-center gap-3 text-sm">
              <kbd className="px-2 py-0.5 text-xs font-mono rounded bg-muted border border-border whitespace-nowrap shrink-0">
                {hotkey}
              </kbd>
              <span className="text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">All hotkeys can be customized in Settings → Hotkeys.</p>
      </div>

      <Separator />

      <div className="space-y-4">
        <h4 className="font-medium text-sm">Desktop App</h4>
        <p className="text-sm text-muted-foreground">
          VoiceForge runs as a Windows desktop app. Install it to use launch at startup,
          auto-paste at cursor, and screen context for smarter mode selection.
        </p>
        {electronAPI()?.restartBackend && (
          <Button
            variant="outline"
            size="sm"
            disabled={restarting}
            onClick={async () => {
              setRestarting(true);
              try {
                const { ok } = await electronAPI()!.restartBackend!();
                if (ok) window.location.reload();
              } finally {
                setRestarting(false);
              }
            }}
          >
            {restarting ? "Restarting backend…" : "Restart backend"}
          </Button>
        )}
      </div>

      <Separator />

      <div className="p-3 rounded-lg bg-muted/50 border space-y-1">
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Workflow:</span>{" "}
          Press <kbd className="px-1 py-0.5 text-xs font-mono rounded bg-background border">{hotkeys.toggleRecording}</kbd>{" "}
          → Speak →{" "}
          Press <kbd className="px-1 py-0.5 text-xs font-mono rounded bg-background border">{hotkeys.toggleRecording}</kbd>{" "}
          again → Switch to any app → Press <kbd className="px-1 py-0.5 text-xs font-mono rounded bg-background border">Ctrl+V</kbd>
        </p>
        <p className="text-xs text-muted-foreground">
          Text is automatically copied to clipboard after processing. All hotkeys work when this VoiceForge window is focused.
        </p>
      </div>
    </div>
  );
}
