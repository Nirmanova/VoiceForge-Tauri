import { useState, useEffect } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useSettingsStore } from "@/stores/settings-store";
import { isElectron, electronAPI } from "@/lib/electron";
import { getApiBaseUrl, getModelsStatus } from "@/lib/api-client";
import { toast } from "sonner";
import { Download, Loader2, ArrowDownRight, AlignCenter, AlignCenterVertical } from "lucide-react";

const PILL_WIDTH = 240;
const PILL_HEIGHT = 52;
const EDGE_OFFSET = 24;

const DOMAIN_OPTIONS = [
  { value: "general", label: "General" },
  { value: "accounts_audit", label: "Accounts & Audit (CA)" },
  { value: "banking", label: "Banking & Finance" },
  { value: "medical", label: "Medical & Healthcare" },
  { value: "code", label: "Software & Technology" },
  { value: "architecture", label: "Architecture & Construction" },
] as const;

const LOCAL_WHISPER_SIZES = [
  { value: "tiny", label: "Tiny (~75 MB)" },
  { value: "base", label: "Base (~150 MB)" },
  { value: "small", label: "Small (~500 MB)" },
  { value: "medium", label: "Medium (~1.5 GB)" },
  { value: "large-v3", label: "Large v3 (~3 GB)" },
] as const;

export function ProfileTab() {
  const {
    userSystemPrompt,
    setUserSystemPrompt,
    selectedDomain,
    setSelectedDomain,
    localWhisperSize,
    setLocalWhisperSize,
    audioFeedbackEnabled,
    setAudioFeedbackEnabled,
    autoCopyToClipboard,
    setAutoCopyToClipboard,
  } = useSettingsStore();

  const [startup, setStartup] = useState(false);
  const [autoPaste, setAutoPaste] = useState<string>("cursor");
  const [whisperStatus, setWhisperStatus] = useState<Record<string, { downloaded?: boolean; size_mb?: number | null }>>({});
  const [indicStatus, setIndicStatus] = useState<{ downloaded?: boolean }>({});
  const [whisperInstalling, setWhisperInstalling] = useState(false);
  const [indicInstalling, setIndicInstalling] = useState(false);

  const api = electronAPI();

  useEffect(() => {
    if (!isElectron() || !api) return;
    api.getStartupEnabled().then(setStartup);
    api.getSetting?.("desktop:autoPaste").then((v) => setAutoPaste((v as string) ?? "cursor"));
  }, [api]);

  useEffect(() => {
    getModelsStatus()
      .then((data) => {
        setWhisperStatus(data.local_whisper?.models ?? {});
        setIndicStatus(data.indic_whisper ?? {});
      })
      .catch(() => {});
  }, [whisperInstalling, indicInstalling]);

  const handleStartupChange = async (checked: boolean) => {
    setStartup(checked);
    await api?.setStartupEnabled(checked);
    toast.success(checked ? "VoiceForge will start with Windows" : "Startup disabled");
  };

  const handleAutoPasteChange = (value: string) => {
    setAutoPaste(value);
    api?.setSetting?.("desktop:autoPaste", value);
  };

  const handleInstallLocalWhisper = async () => {
    setWhisperInstalling(true);
    try {
      const apiBase = await getApiBaseUrl();
      const res = await fetch(`${apiBase}/stt/install-local-whisper`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: localWhisperSize }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setWhisperStatus((prev) => ({ ...prev, [localWhisperSize]: { downloaded: true } }));
      } else {
        toast.error(data.message || "Install failed");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Install failed");
    } finally {
      setWhisperInstalling(false);
    }
  };

  const handleInstallIndicWhisper = async () => {
    setIndicInstalling(true);
    try {
      const apiBase = await getApiBaseUrl();
      const res = await fetch(`${apiBase}/stt/install-indic-whisper`, {
        method: "POST",
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message);
        setIndicStatus({ downloaded: true });
      } else {
        toast.error(data.message || "Install failed");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Install failed");
    } finally {
      setIndicInstalling(false);
    }
  };

  const whisperDownloaded = whisperStatus[localWhisperSize]?.downloaded ?? false;
  const indicDownloaded = indicStatus.downloaded ?? false;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Profile</h3>
        <p className="text-sm text-muted-foreground">
          Customize your transcription profile: system prompt, domain vocabulary, and app behaviour.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="user-system-prompt">System Prompt (optional)</Label>
        <Textarea
          id="user-system-prompt"
          value={userSystemPrompt}
          onChange={(e) => setUserSystemPrompt(e.target.value)}
          placeholder="Add instructions for the LLM, e.g. accent correction, terminology preferences..."
          rows={4}
          className="font-mono text-sm"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="domain">Domain vocabulary</Label>
        <select
          id="domain"
          value={selectedDomain}
          onChange={(e) => setSelectedDomain(e.target.value)}
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {DOMAIN_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Preserves domain-specific terms (e.g. GST, ITR for CA; CIBIL for banking).
        </p>
      </div>

      <Separator />

      <div>
        <h4 className="font-medium mb-3">App behaviour</h4>
        <div className="space-y-4">
          {/* Auto-copy to clipboard — master toggle, always visible */}
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label>Auto-copy to clipboard</Label>
              <p className="text-sm text-muted-foreground">
                Automatically copy transcription output to clipboard when done
              </p>
            </div>
            <Switch checked={autoCopyToClipboard} onCheckedChange={setAutoCopyToClipboard} />
          </div>

          {/* Auto-paste mode — always shown on desktop */}
          {isElectron() && (
            <div className="space-y-2 pl-4 border-l-2 border-muted">
              <Label>Auto-paste mode</Label>
              <select
                value={autoPaste}
                onChange={(e) => handleAutoPasteChange(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="cursor">Paste at cursor position</option>
                <option value="clipboard">Copy to clipboard only (paste manually with Ctrl+V)</option>
              </select>
              <p className="text-xs text-muted-foreground">
                {autoPaste !== "clipboard"
                  ? autoCopyToClipboard
                    ? "Text is pasted at your cursor and kept in the clipboard."
                    : "Text is pasted at your cursor. Clipboard is restored to what it held before so nothing is left behind."
                  : autoCopyToClipboard
                    ? "Text is copied to your clipboard — paste manually with Ctrl+V."
                    : "Auto-copy is off and clipboard-only mode is selected — transcription output will not be delivered anywhere."}
              </p>
            </div>
          )}

          {isElectron() && (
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
              <p className="text-sm text-muted-foreground">Play sounds when recording starts and stops</p>
            </div>
            <Switch checked={audioFeedbackEnabled} onCheckedChange={setAudioFeedbackEnabled} />
          </div>
        </div>
      </div>

      <Separator />

      {isElectron() && (
        <div>
          <h4 className="font-medium mb-3">Pill widget position</h4>
          <p className="text-sm text-muted-foreground mb-3">
            Choose a starting position for the floating pill. You can also drag it anywhere on screen — it remembers where you left it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const x = window.screen.width - PILL_WIDTH - EDGE_OFFSET;
                const y = window.screen.height - PILL_HEIGHT - EDGE_OFFSET;
                electronAPI()?.savePillPosition?.(x, y);
                toast.success("Pill position set to bottom-right");
              }}
            >
              <ArrowDownRight className="h-3.5 w-3.5 mr-1.5" />
              Bottom Right
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const x = Math.round(window.screen.width / 2 - PILL_WIDTH / 2);
                const y = window.screen.height - PILL_HEIGHT - EDGE_OFFSET;
                electronAPI()?.savePillPosition?.(x, y);
                toast.success("Pill position set to bottom-center");
              }}
            >
              <AlignCenter className="h-3.5 w-3.5 mr-1.5" />
              Bottom Center
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const x = Math.round(window.screen.width / 2 - PILL_WIDTH / 2);
                const y = EDGE_OFFSET;
                electronAPI()?.savePillPosition?.(x, y);
                toast.success("Pill position set to top-center");
              }}
            >
              <AlignCenterVertical className="h-3.5 w-3.5 mr-1.5" />
              Top Center
            </Button>
          </div>
        </div>
      )}

      <Separator />

      <div>
        <h4 className="font-medium mb-3">Local models</h4>
        <p className="text-sm text-muted-foreground mb-4">
          Download models to run transcription offline. Restart the app after installation.
        </p>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg border">
            <div className="flex-1 min-w-[140px]">
              <Label className="text-sm">Local Whisper</Label>
              <select
                value={localWhisperSize}
                onChange={(e) => setLocalWhisperSize(e.target.value)}
                className="mt-1 flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
              >
                {LOCAL_WHISPER_SIZES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              {whisperDownloaded ? (
                <span className="text-sm text-green-600 dark:text-green-400">Downloaded</span>
              ) : (
                <Button
                  size="sm"
                  onClick={handleInstallLocalWhisper}
                  disabled={whisperInstalling}
                >
                  {whisperInstalling ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Download className="h-4 w-4 mr-1" /> Download
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg border">
            <div className="flex-1">
              <Label className="text-sm">IndicWhisper (AI4Bharat)</Label>
              <p className="text-xs text-muted-foreground">For Indian languages</p>
            </div>
            <div className="flex items-center gap-2">
              {indicDownloaded ? (
                <span className="text-sm text-green-600 dark:text-green-400">Downloaded</span>
              ) : (
                <Button
                  size="sm"
                  onClick={handleInstallIndicWhisper}
                  disabled={indicInstalling}
                >
                  {indicInstalling ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      <Download className="h-4 w-4 mr-1" /> Download
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
