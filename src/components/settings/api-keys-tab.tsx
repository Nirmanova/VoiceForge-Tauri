import { useState, useCallback } from "react";
import { Eye, EyeOff, CheckCircle, XCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSettingsStore } from "@/stores/settings-store";
import { testApiKey } from "@/lib/api-client";
import { isNativeApp, nativeAPI } from "@/lib/native-api";
import { toast } from "sonner";
import type { ApiKeys } from "@/types";

type ApiKeyName = keyof ApiKeys;

const PROVIDERS: { key: ApiKeyName; name: string; type: "stt" | "llm"; hint?: string }[] = [
  { key: "anthropic", name: "Anthropic", type: "llm" },
  { key: "assemblyai", name: "AssemblyAI", type: "stt" },
  { key: "elevenlabs", name: "ElevenLabs", type: "stt" },
  { key: "gemini", name: "Gemini", type: "stt" },
  { key: "groq", name: "Groq (STT & LLM)", type: "llm" },
  { key: "openai", name: "OpenAI", type: "stt" },
  { key: "sarvam", name: "Sarvam", type: "stt" },
  { key: "deepgram", name: "Deepgram", type: "stt" },
];

export function ApiKeysTab() {
  const { apiKeys, setApiKey } = useSettingsStore();
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Record<string, "valid" | "invalid" | null>>({});

  const handleSaveKey = useCallback(
    (provider: ApiKeyName, key: string) => {
      setApiKey(provider, key);
      if (isNativeApp()) {
        nativeAPI()?.setApiKey?.(provider, key).catch(() => {});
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

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Providers</h3>
        <p className="text-sm text-muted-foreground">
          API keys for speech-to-text and LLM providers. Choose STT and models in the main widget.
        </p>
      </div>
      <div className="space-y-4">
        {PROVIDERS.map(({ key, name, type, hint }) => (
          <div key={key} className="space-y-2">
            <Label htmlFor={key}>{name}</Label>
            {hint && <p className="text-[11px] text-muted-foreground -mt-1">{hint}</p>}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative flex-1 min-w-[200px]">
                <Input
                  id={key}
                  type={visible[key] ? "text" : "password"}
                  value={apiKeys[key]}
                  onChange={(e) => handleSaveKey(key, e.target.value)}
                  placeholder={`${name} API key`}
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
              {status[key] === "valid" && <CheckCircle className="h-5 w-5 text-green-500" />}
              {status[key] === "invalid" && <XCircle className="h-5 w-5 text-red-500" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
