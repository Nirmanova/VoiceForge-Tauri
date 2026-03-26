import { useState, useEffect, useCallback } from "react";
import { useSettingsStore } from "@/stores/settings-store";
import { STT_PROVIDERS, LLM_PROVIDERS, BUILTIN_MODE_IDS, DEFAULT_MODES } from "@/lib/constants";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { isNativeApp, nativeAPI } from "@/lib/native-api";
import { getOllamaStatus, pullOllamaModel } from "@/lib/api-client";

function SelectDropdown({
  value,
  onChange,
  options,
  groups,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options?: { value: string; label: string }[];
  groups?: { label: string; options: { value: string; label: string }[] }[];
  label: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-secondary text-foreground border border-border rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer w-full min-w-0"
      title={label}
      aria-label={label}
    >
      {groups
        ? groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))
        : (options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
    </select>
  );
}

export function ProviderBar() {
  const {
    sttProvider, sttModel, sttLanguage,
    llmProvider, llmModel, selectedModeId, modes,
    postProcessingEnabled, setPostProcessingEnabled,
    dualSTTEnabled, secondarySTTProvider, secondarySTTModel, secondarySTTLanguage,
    advancedSettings, setAdvancedSettings,
    extraSTTProviders, addExtraSTTProvider, removeExtraSTTProvider, updateExtraSTTProvider,
    setSTTProvider, setSTTModel, setSTTLanguage,
    setLLMProvider, setLLMModel, setSelectedMode,
    setSecondarySTTProvider, setSecondarySTTModel, setSecondarySTTLanguage,
  } = useSettingsStore();

  const [contextBadge, setContextBadge] = useState<string | null>(null);
  useEffect(() => {
    if (!isNativeApp()) return;
    let cancelled = false;
    nativeAPI()?.getLastContext?.().then((ctx) => {
      if (cancelled) return;
      if (ctx?.app?.appName) {
        setContextBadge(ctx.app.appName);
      } else {
        setContextBadge(null);
      }
    });
    return () => { cancelled = true; };
  }, []);

  // ── Ollama model download state ──────────────────────────────────
  const [ollamaDownloaded, setOllamaDownloaded] = useState<string[]>([]);
  const [ollamaAvailable, setOllamaAvailable] = useState(false);
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStatus, setDownloadStatus] = useState("");

  const refreshOllamaStatus = useCallback(async () => {
    try {
      const status = await getOllamaStatus();
      setOllamaAvailable(status.available);
      setOllamaDownloaded(status.models);
    } catch {
      setOllamaAvailable(false);
      setOllamaDownloaded([]);
    }
  }, []);

  useEffect(() => {
    if (llmProvider === "ollama") {
      refreshOllamaStatus();
    }
  }, [llmProvider, refreshOllamaStatus]);

  const isOllamaModelDownloaded = (modelId: string) => {
    return ollamaDownloaded.some(
      (m) => m === modelId || m.startsWith(modelId + ":") || modelId.startsWith(m + ":")
    );
  };

  const handlePullModel = async () => {
    if (downloadingModel) return;
    setDownloadingModel(llmModel);
    setDownloadProgress(0);
    setDownloadStatus("Starting download...");
    try {
      await pullOllamaModel(llmModel, (percent, status) => {
        setDownloadProgress(percent);
        setDownloadStatus(status);
      });
      await refreshOllamaStatus();
    } catch (e) {
      setDownloadStatus(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloadingModel(null);
    }
  };

  const currentSTT = STT_PROVIDERS.find((p) => p.id === sttProvider) || STT_PROVIDERS[0];
  const currentLLM = LLM_PROVIDERS.find((p) => p.id === llmProvider) || LLM_PROVIDERS[0];
  const currentSecondarySTT = STT_PROVIDERS.find((p) => p.id === secondarySTTProvider) || STT_PROVIDERS[0];

  const handleSecondaryProviderChange = (provider: string) => {
    setSecondarySTTProvider(provider);
    const newProvider = STT_PROVIDERS.find((p) => p.id === provider);
    if (newProvider && newProvider.models.length > 0) {
      setSecondarySTTModel(newProvider.models[0].id);
    }
    if (newProvider && newProvider.languages.length > 0) {
      setSecondarySTTLanguage(newProvider.languages[0].code);
    }
  };

  const handleSTTProviderChange = (provider: string) => {
    setSTTProvider(provider);
    const newProvider = STT_PROVIDERS.find((p) => p.id === provider);
    if (newProvider && newProvider.models.length > 0) {
      setSTTModel(newProvider.models[0].id);
    }
    if (newProvider && newProvider.languages.length > 0) {
      setSTTLanguage(newProvider.languages[0].code);
    }
    if (secondarySTTProvider === provider) {
      const alternatives = STT_PROVIDERS.filter((p) => p.id !== provider);
      if (alternatives.length > 0) {
        handleSecondaryProviderChange(alternatives[0].id);
      }
    }
  };

  const handleLLMProviderChange = (provider: string) => {
    setLLMProvider(provider);
    const newProvider = LLM_PROVIDERS.find((p) => p.id === provider);
    if (newProvider && newProvider.models.length > 0) {
      setLLMModel(newProvider.models[0].id);
    }
  };

  const gridCols = "grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_1.5rem] gap-x-2 gap-y-2.5 items-center";

  useEffect(() => {
    console.log("[VoiceForge] ProviderBar mounted — Post-processing toggle visible, postProcessingEnabled=", postProcessingEnabled);
  }, []);

  return (
    <div className="space-y-2.5">
      <div className={gridCols}>
        <span className="text-xs text-muted-foreground font-medium">STT</span>
        <SelectDropdown
          value={sttProvider}
          onChange={handleSTTProviderChange}
          options={STT_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
          label="STT Provider"
        />
        <SelectDropdown
          value={sttModel}
          onChange={setSTTModel}
          options={currentSTT.models.map((m) => ({ value: m.id, label: m.name }))}
          label="STT Model"
        />
        <SelectDropdown
          value={sttLanguage}
          onChange={setSTTLanguage}
          options={currentSTT.languages.map((l) => ({ value: l.code, label: l.name }))}
          label="Language"
        />
        <span />
      </div>

      {dualSTTEnabled && (
        <>
          <div className={gridCols}>
            <span className="text-xs text-muted-foreground font-medium">2nd</span>
            <SelectDropdown
              value={secondarySTTProvider}
              onChange={handleSecondaryProviderChange}
              options={STT_PROVIDERS
                .filter((p) => p.id !== sttProvider)
                .map((p) => ({ value: p.id, label: p.name }))}
              label="Secondary STT"
            />
            <SelectDropdown
              value={secondarySTTModel}
              onChange={setSecondarySTTModel}
              options={currentSecondarySTT.models.map((m) => ({ value: m.id, label: m.name }))}
              label="Secondary Model"
            />
            <SelectDropdown
              value={secondarySTTLanguage}
              onChange={setSecondarySTTLanguage}
              options={currentSecondarySTT.languages.map((l) => ({ value: l.code, label: l.name }))}
              label="Secondary Language"
            />
            <span />
          </div>
          <div className="flex items-center gap-2 pl-8 text-xs text-muted-foreground">
            <Switch
              id="dual-primary-only"
              checked={Boolean(advancedSettings.dualSttPrimaryOnly)}
              onCheckedChange={(v) => setAdvancedSettings({ dualSttPrimaryOnly: v })}
            />
            <label htmlFor="dual-primary-only" className="cursor-pointer select-none">
              Primary only when non-empty (faster — skips merge when A has text)
            </label>
          </div>
          {extraSTTProviders.map((entry, idx) => {
            const ord = 3 + idx;
            const ordLabel = ord === 3 ? "3rd" : ord === 4 ? "4th" : "5th";
            const availableProviders = STT_PROVIDERS.filter(
              (p) =>
                p.id !== sttProvider &&
                p.id !== secondarySTTProvider &&
                !extraSTTProviders.some((e) => e.id !== entry.id && e.provider === p.id)
            );
            const currentDef = STT_PROVIDERS.find((p) => p.id === entry.provider);
            return (
              <div key={entry.id} className={gridCols}>
                <span className="text-xs text-muted-foreground font-medium">{ordLabel}</span>
                <SelectDropdown
                  value={entry.provider}
                  onChange={(v) =>
                    updateExtraSTTProvider(entry.id, {
                      provider: v,
                      model: STT_PROVIDERS.find((p) => p.id === v)?.models?.[0]?.id || "",
                      language: STT_PROVIDERS.find((p) => p.id === v)?.languages?.[0]?.code || "en",
                    })
                  }
                  options={availableProviders.map((p) => ({ value: p.id, label: p.name }))}
                  label="Extra Provider"
                />
                <SelectDropdown
                  value={entry.model}
                  onChange={(v) => updateExtraSTTProvider(entry.id, { model: v })}
                  options={(currentDef?.models || []).map((m) => ({
                    value: m.id,
                    label: m.name,
                  }))}
                  label="Extra Model"
                />
                <SelectDropdown
                  value={entry.language}
                  onChange={(v) => updateExtraSTTProvider(entry.id, { language: v })}
                  options={(currentDef?.languages || []).map((l) => ({
                    value: l.code,
                    label: l.name,
                  }))}
                  label="Extra Language"
                />
                <button
                  onClick={() => removeExtraSTTProvider(entry.id)}
                  className="text-muted-foreground hover:text-destructive text-sm px-0.5"
                  title="Remove provider"
                >
                  ×
                </button>
              </div>
            );
          })}
          {extraSTTProviders.length < 3 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground font-medium w-8 shrink-0" />
              <button
                onClick={() => {
                  const firstAvailable = STT_PROVIDERS.find(
                    (p) =>
                      p.id !== sttProvider &&
                      p.id !== secondarySTTProvider &&
                      !extraSTTProviders.some((e) => e.provider === p.id)
                  );
                  addExtraSTTProvider({
                    id: crypto.randomUUID(),
                    provider: firstAvailable?.id || "openai",
                    model: firstAvailable?.models?.[0]?.id || "whisper-1",
                    language: firstAvailable?.languages?.[0]?.code || "en",
                  });
                }}
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                + Add provider
              </button>
            </div>
          )}
        </>
      )}

      <div className={gridCols}>
        <span className="text-xs text-muted-foreground font-medium">LLM</span>
        <SelectDropdown
          value={llmProvider}
          onChange={handleLLMProviderChange}
          options={LLM_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
          label="LLM Provider"
        />
        <SelectDropdown
          value={llmModel}
          onChange={setLLMModel}
          options={currentLLM.models.map((m) => ({
            value: m.id,
            label: llmProvider === "ollama"
              ? `${m.name}${isOllamaModelDownloaded(m.id) ? " \u2713" : ""}`
              : m.name,
          }))}
          label="LLM Model"
        />
        <SelectDropdown
          value={(() => {
            const builtinIds = new Set(BUILTIN_MODE_IDS);
            const valid = modes.some((m) => m.id.toLowerCase() === selectedModeId.toLowerCase()) || builtinIds.has(selectedModeId.toLowerCase() as (typeof BUILTIN_MODE_IDS)[number]);
            return valid ? selectedModeId : "auto";
          })()}
          onChange={setSelectedMode}
          groups={(() => {
            const builtinIds = new Set(BUILTIN_MODE_IDS);
            const fromStore = modes.filter((m) => builtinIds.has(m.id.toLowerCase() as (typeof BUILTIN_MODE_IDS)[number]));
            const builtin = BUILTIN_MODE_IDS.map((id) => fromStore.find((m) => m.id.toLowerCase() === id) ?? DEFAULT_MODES.find((m) => m.id === id)).filter(Boolean) as typeof modes;
            const custom = modes.filter((m) => !builtinIds.has(m.id.toLowerCase() as (typeof BUILTIN_MODE_IDS)[number]));
            const groups: { label: string; options: { value: string; label: string }[] }[] = [
              { label: "Built-in", options: builtin.map((m) => ({ value: m.id, label: `${m.icon} ${m.name}` })) },
            ];
            if (custom.length > 0) {
              groups.push({ label: "Custom", options: custom.map((m) => ({ value: m.id, label: `${m.icon} ${m.name}` })) });
            }
            return groups;
          })()}
          label="Mode"
        />
        <span />
      </div>

      {llmProvider === "ollama" && !isOllamaModelDownloaded(llmModel) && (
        <div className="flex items-center gap-2 pl-8 text-xs">
          {!ollamaAvailable ? (
            <span className="text-destructive">Ollama is not running. Start it first.</span>
          ) : downloadingModel ? (
            <>
              <span className="text-muted-foreground">
                {downloadStatus.length > 40 ? downloadStatus.slice(0, 40) + "..." : downloadStatus}
              </span>
              <div className="w-24 h-1.5 bg-secondary rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${downloadProgress}%` }}
                />
              </div>
              <span className="text-muted-foreground">{downloadProgress}%</span>
            </>
          ) : (
            <button
              onClick={handlePullModel}
              className="text-primary hover:text-primary/80 font-medium"
            >
              Download {currentLLM.models.find((m) => m.id === llmModel)?.name || llmModel}
            </button>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-4 flex-shrink-0 pt-1" data-voiceforge="post-processing-row">
        <div className="flex items-center gap-2">
          <Switch
            id="post-processing"
            data-voiceforge="post-processing-toggle"
            checked={postProcessingEnabled}
            onCheckedChange={setPostProcessingEnabled}
          />
          <Label htmlFor="post-processing" className="text-xs text-muted-foreground cursor-pointer">
            Post-processing
          </Label>
        </div>
        {contextBadge && (
          <span className="text-[10px] text-muted-foreground truncate max-w-[120px]" title={contextBadge}>
            📱 {contextBadge}
          </span>
        )}
      </div>
    </div>
  );
}
