import { useState, useEffect } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useSettingsStore } from "@/stores/settings-store";
import { isNativeApp, nativeAPI } from "@/lib/native-api";
import { toast } from "sonner";
import { ArrowDownRight, AlignCenter, AlignCenterVertical } from "lucide-react";

const PILL_WIDTH = 240;
const PILL_HEIGHT = 52;
const EDGE_OFFSET = 24;

export function ProfileTab() {
  const {
    audioFeedbackEnabled,
    setAudioFeedbackEnabled,
    autoCopyToClipboard,
    setAutoCopyToClipboard,
  } = useSettingsStore();

  const [startup, setStartup] = useState(false);
  const [autoPaste, setAutoPaste] = useState<string>("cursor");

  const api = nativeAPI();

  useEffect(() => {
    if (!isNativeApp() || !api) return;
    api.getStartupEnabled().then(setStartup);
    api.getSetting?.("desktop:autoPaste").then((v) => setAutoPaste((v as string) ?? "cursor"));
  }, [api]);

  const handleStartupChange = async (checked: boolean) => {
    setStartup(checked);
    await api?.setStartupEnabled(checked);
    toast.success(checked ? "VoiceForge will start with Windows" : "Startup disabled");
  };

  const handleAutoPasteChange = (value: string) => {
    setAutoPaste(value);
    api?.setSetting?.("desktop:autoPaste", value);
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">General</h3>
        <p className="text-sm text-muted-foreground">
          Clipboard, desktop behavior, and the floating pill.
        </p>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="space-y-0.5">
            <Label>Auto-copy to clipboard</Label>
            <p className="text-sm text-muted-foreground">
              Copy transcription output when a run finishes
            </p>
          </div>
          <Switch checked={autoCopyToClipboard} onCheckedChange={setAutoCopyToClipboard} />
        </div>

        {isNativeApp() && (
          <div className="space-y-2 pl-4 border-l-2 border-muted">
            <Label>Auto-paste mode</Label>
            <select
              value={autoPaste}
              onChange={(e) => handleAutoPasteChange(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="cursor">Paste at cursor position</option>
              <option value="clipboard">Copy only — paste manually with Ctrl+V</option>
            </select>
            <p className="text-xs text-muted-foreground">
              {autoPaste !== "clipboard"
                ? autoCopyToClipboard
                  ? "Text is pasted at your cursor and kept in the clipboard."
                  : "Text is pasted at your cursor; clipboard is restored to its previous contents."
                : autoCopyToClipboard
                  ? "Text is on the clipboard — paste with Ctrl+V."
                  : "Auto-copy is off and clipboard-only mode is on — output may not be delivered automatically."}
            </p>
          </div>
        )}

        {isNativeApp() && (
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label>Launch at startup</Label>
              <p className="text-sm text-muted-foreground">Open VoiceForge when you sign in to Windows</p>
            </div>
            <Switch checked={startup} onCheckedChange={handleStartupChange} />
          </div>
        )}

        <div className="flex items-center justify-between">
          <div className="space-y-0.5">
            <Label>Audio feedback</Label>
            <p className="text-sm text-muted-foreground">Sounds when recording starts and stops</p>
          </div>
          <Switch checked={audioFeedbackEnabled} onCheckedChange={setAudioFeedbackEnabled} />
        </div>
      </div>

      {isNativeApp() && (
        <>
          <div>
            <h4 className="font-medium mb-3">Pill position</h4>
            <p className="text-sm text-muted-foreground mb-3">
              Starting position for the floating pill. You can drag it anywhere — the app remembers.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const x = window.screen.width - PILL_WIDTH - EDGE_OFFSET;
                  const y = window.screen.height - PILL_HEIGHT - EDGE_OFFSET;
                  nativeAPI()?.savePillPosition?.(x, y);
                  toast.success("Pill position set to bottom-right");
                }}
              >
                <ArrowDownRight className="h-3.5 w-3.5 mr-1.5" />
                Bottom right
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const x = Math.round(window.screen.width / 2 - PILL_WIDTH / 2);
                  const y = window.screen.height - PILL_HEIGHT - EDGE_OFFSET;
                  nativeAPI()?.savePillPosition?.(x, y);
                  toast.success("Pill position set to bottom-center");
                }}
              >
                <AlignCenter className="h-3.5 w-3.5 mr-1.5" />
                Bottom center
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const x = Math.round(window.screen.width / 2 - PILL_WIDTH / 2);
                  const y = EDGE_OFFSET;
                  nativeAPI()?.savePillPosition?.(x, y);
                  toast.success("Pill position set to top-center");
                }}
              >
                <AlignCenterVertical className="h-3.5 w-3.5 mr-1.5" />
                Top center
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
