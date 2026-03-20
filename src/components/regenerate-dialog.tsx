import { useState, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { STT_PROVIDERS, LLM_PROVIDERS } from "@/lib/constants";
import type { HistoryEntry } from "@/types";

export interface RegenerateOptions {
  sttOverride?: { provider: string; model: string; language: string };
  llmOverride?: { provider: string; model: string };
  /** Path to load audio from (for history entries with saved audio) */
  audioFilePath?: string;
}

interface RegenerateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasAudio: boolean;
  hasRawTranscript: boolean;
  currentSttProvider: string;
  currentSttModel: string;
  currentSttLanguage: string;
  currentLlmProvider: string;
  currentLlmModel: string;
  onRegenerate: (opts?: RegenerateOptions) => Promise<void>;
  /** When set, we're regenerating from a history entry (for display) */
  fromEntry?: HistoryEntry | null;
}

function SelectDropdown({
  value,
  onChange,
  options,
  label,
  className = "",
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`bg-secondary text-foreground border border-border rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer w-full min-w-0 ${className}`}
      title={label}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function RegenerateDialog({
  open,
  onOpenChange,
  hasAudio,
  hasRawTranscript,
  currentSttProvider,
  currentSttModel,
  currentSttLanguage,
  currentLlmProvider,
  currentLlmModel,
  onRegenerate,
  fromEntry,
}: RegenerateDialogProps) {
  const [sttProvider, setSttProvider] = useState(currentSttProvider);
  const [sttModel, setSttModel] = useState(currentSttModel);
  const [sttLanguage, setSttLanguage] = useState(currentSttLanguage);
  const [llmProvider, setLlmProvider] = useState(currentLlmProvider);
  const [llmModel, setLlmModel] = useState(currentLlmModel);
  const [loading, setLoading] = useState(false);

  const currentSTT = STT_PROVIDERS.find((p) => p.id === sttProvider) || STT_PROVIDERS[0];
  const currentLLM = LLM_PROVIDERS.find((p) => p.id === llmProvider) || LLM_PROVIDERS[0];

  const handleSttProviderChange = (provider: string) => {
    setSttProvider(provider);
    const p = STT_PROVIDERS.find((x) => x.id === provider);
    if (p?.models.length) setSttModel(p.models[0].id);
    if (p?.languages.length) setSttLanguage(p.languages[0].code);
  };

  const handleLlmProviderChange = (provider: string) => {
    setLlmProvider(provider);
    const p = LLM_PROVIDERS.find((x) => x.id === provider);
    if (p?.models.length) setLlmModel(p.models[0].id);
  };

  const runWithCurrent = useCallback(async () => {
    setLoading(true);
    try {
      await onRegenerate(fromEntry?.audio_file_path ? { audioFilePath: fromEntry.audio_file_path } : undefined);
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }, [onRegenerate, onOpenChange, fromEntry?.audio_file_path]);

  const runWithStt = useCallback(async () => {
    setLoading(true);
    try {
      await onRegenerate({
        sttOverride: { provider: sttProvider, model: sttModel, language: sttLanguage },
        audioFilePath: fromEntry?.audio_file_path,
      });
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }, [onRegenerate, onOpenChange, sttProvider, sttModel, sttLanguage, fromEntry?.audio_file_path]);

  const runWithLlm = useCallback(async () => {
    setLoading(true);
    try {
      await onRegenerate({
        llmOverride: { provider: llmProvider, model: llmModel },
      });
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }, [onRegenerate, onOpenChange, llmProvider, llmModel]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Regenerate</DialogTitle>
          <DialogDescription>
            {fromEntry
              ? "Re-run transcription or post-processing with different models."
              : "Re-run the last recording with different models or current settings."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Re-run with current settings</span>
              <Button size="sm" onClick={runWithCurrent} disabled={loading || !hasRawTranscript}>
                {loading ? "Running…" : "Run"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Uses your current STT and LLM settings from the provider bar.
            </p>
          </div>

          <div className="border-t border-border pt-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">Re-transcribe with different STT</span>
              {!hasAudio && (
                <span className="text-xs text-muted-foreground shrink-0">No audio available</span>
              )}
            </div>
            {hasAudio ? (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <Label className="text-xs text-muted-foreground">Provider</Label>
                  <SelectDropdown
                    value={sttProvider}
                    onChange={handleSttProviderChange}
                    options={STT_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
                    label="STT Provider"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Model</Label>
                  <SelectDropdown
                    value={sttModel}
                    onChange={setSttModel}
                    options={currentSTT.models.map((m) => ({ value: m.id, label: m.name }))}
                    label="Model"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Language</Label>
                  <SelectDropdown
                    value={sttLanguage}
                    onChange={setSttLanguage}
                    options={currentSTT.languages.map((l) => ({ value: l.code, label: l.name }))}
                    label="Language"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Enable &quot;Save audio in history&quot; in Settings → History for future recordings.
              </p>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={runWithStt}
              disabled={loading || !hasAudio}
            >
              Re-transcribe
            </Button>
          </div>

          <div className="border-t border-border pt-4 space-y-2">
            <span className="text-sm font-medium">Re-process with different LLM</span>
            {hasRawTranscript ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs text-muted-foreground">Provider</Label>
                    <SelectDropdown
                      value={llmProvider}
                      onChange={handleLlmProviderChange}
                      options={LLM_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
                      label="LLM Provider"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Model</Label>
                    <SelectDropdown
                      value={llmModel}
                      onChange={setLlmModel}
                      options={currentLLM.models.map((m) => ({ value: m.id, label: m.name }))}
                      label="Model"
                    />
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={runWithLlm} disabled={loading}>
                  Re-process
                </Button>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">No transcript to process.</p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
