import { useState, useCallback } from "react";
import { Eye, EyeOff, CheckCircle, XCircle, Loader2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSettingsStore } from "@/stores/settings-store";
import { testApiKey, installLocalWhisper, installIndicWhisper } from "@/lib/api-client";
import { isElectron, electronAPI } from "@/lib/electron";
import { toast } from "sonner";

type ApiKeyName = "sarvam" | "elevenlabs" | "openai" | "gemini" | "groq" | "anthropic" | "assemblyai" | "deepgram" | "local_whisper" | "indic_whisper" | "ollama";

// API keys: alphabetically by name, then local providers (no key) at the end
const PROVIDERS: { key: ApiKeyName; name: string; type: "stt" | "llm"; link?: string }[] = [
  { key: "anthropic", name: "Anthropic", type: "llm" },
  { key: "assemblyai", name: "AssemblyAI", type: "stt", link: "https://www.assemblyai.com/dashboard/signup" },
  { key: "elevenlabs", name: "ElevenLabs", type: "stt" },
  { key: "gemini", name: "Gemini", type: "stt" },
  { key: "groq", name: "Groq (STT & LLM)", type: "llm" },
  { key: "openai", name: "OpenAI", type: "stt" },
  { key: "sarvam", name: "Sarvam", type: "stt" },
  { key: "deepgram", name: "Deepgram", type: "stt", link: "https://console.deepgram.com/" },
  { key: "ollama", name: "Ollama (Local LLM, no key)", type: "llm" },
  { key: "local_whisper", name: "Local Whisper (no key)", type: "stt" },
  { key: "indic_whisper", name: "IndicWhisper (no key)", type: "stt" },
];

export function ApiKeysTab() {
  const { apiKeys, setApiKey, sttProvider, sttModel } = useSettingsStore();
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [installing, setInstalling] = useState<"local_whisper" | "indic_whisper" | null>(null);
  const [status, setStatus] = useState<Record<string, "valid" | "invalid" | null>>({});

  const handleSaveKey = useCallback(
    (provider: ApiKeyName, key: string) => {
      setApiKey(provider, key);
      if (isElectron()) {
        electronAPI()?.setApiKey?.(provider, key).catch(() => {});
      }
    },
    [setApiKey]
  );

  const toggleVisibility = (key: string) => {
    setVisible((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleTest = async (provider: ApiKeyName, type: "stt" | "llm") => {
    const key = apiKeys[provider];
    if (!key) {
      toast.error("Please enter an API key first");
      return;
    }
    setTesting((prev) => ({ ...prev, [provider]: true }));
    setStatus((prev) => ({ ...prev, [provider]: null as "valid" | "invalid" | null }));
    try {
      const result = await testApiKey(provider, key, type);
      setStatus((prev) => ({ ...prev, [provider]: (result.success ? "valid" : "invalid") as "valid" | "invalid" }));
      if (result.success) {
        toast.success(`${provider} key is valid`);
      } else {
        toast.error(result.message || "Invalid API key");
      }
    } catch (e) {
      setStatus((prev) => ({ ...prev, [provider]: "invalid" as const }));
      const msg = e instanceof Error ? e.message : "Failed to test API key";
      toast.error(msg, { duration: 6000 });
    } finally {
      setTesting((prev) => ({ ...prev, [provider]: false }));
    }
  };

  const handleInstallLocalWhisper = async () => {
    setInstalling("local_whisper");
    const model = sttProvider === "local_whisper" ? sttModel : "tiny";
    toast.info("Installing Local Whisper and downloading model… This may take a few minutes.", { duration: 5000 });
    try {
      const result = await installLocalWhisper(model);
      if (result.success) {
        toast.success(result.message || "Local Whisper ready. Restart VoiceForge to use it.", { duration: 8000 });
      } else {
        toast.error(result.message || "Installation failed");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Installation failed");
    } finally {
      setInstalling(null);
    }
  };

  const handleInstallIndicWhisper = async () => {
    setInstalling("indic_whisper");
    toast.info("Installing IndicWhisper and downloading model… This may take several minutes.", { duration: 5000 });
    try {
      const result = await installIndicWhisper();
      if (result.success) {
        toast.success(result.message || "IndicWhisper ready. Restart VoiceForge to use it.", { duration: 8000 });
      } else {
        toast.error(result.message || "Installation failed");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Installation failed");
    } finally {
      setInstalling(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">API Keys</h3>
        <p className="text-sm text-muted-foreground">Configure API keys for speech-to-text and language model providers.</p>
      </div>
      <div className="space-y-4">
        {PROVIDERS.map(({ key, name, type }) => (
          <div key={key} className="space-y-2">
            <Label htmlFor={key}>{name}</Label>
            <div className="flex items-center gap-2 flex-wrap">
              {key !== "local_whisper" && key !== "indic_whisper" && key !== "ollama" ? (
                <>
                  <div className="relative flex-1 min-w-[200px]">
                    <Input
                      id={key}
                      type={visible[key] ? "text" : "password"}
                      value={apiKeys[key]}
                      onChange={(e) => handleSaveKey(key, e.target.value)}
                      placeholder={`Enter ${name} API key`}
                      className="pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => toggleVisibility(key)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {visible[key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleTest(key, type)}
                    disabled={testing[key] || !apiKeys[key]}
                  >
                    {testing[key] ? <Loader2 className="h-4 w-4 animate-spin" /> : "Test"}
                  </Button>
                </>
              ) : key === "ollama" ? (
                <span className="text-sm text-muted-foreground flex-1">No API key required — uses local Ollama installation.</span>
              ) : (
                <>
                  <span className="text-sm text-muted-foreground flex-1">No API key needed.</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={key === "local_whisper" ? handleInstallLocalWhisper : handleInstallIndicWhisper}
                    disabled={installing !== null}
                  >
                    {installing === key ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4 mr-1" />
                    )}
                    {installing === key ? "Installing…" : "Download & install"}
                  </Button>
                </>
              )}
              {status[key] === "valid" && <CheckCircle className="h-5 w-5 text-green-500" />}
              {status[key] === "invalid" && <XCircle className="h-5 w-5 text-red-500" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
