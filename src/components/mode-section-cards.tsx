import type { ReactNode } from "react";
import { Mic, Pencil } from "lucide-react";
import { useSettingsStore } from "@/stores/settings-store";
import { STT_PROVIDERS, LLM_PROVIDERS } from "@/lib/constants";
import type { ApiKeys } from "@/types";
import { FloatingWidget } from "@/components/floating-widget";
import type { HistoryEntry } from "@/types";

function hasSttKey(apiKeys: ApiKeys, providerId: string): boolean {
  const p = STT_PROVIDERS.find((x) => x.id === providerId);
  if (!p?.requiresApiKey) return true;
  return Boolean((apiKeys[p.apiKeyName as keyof ApiKeys] || "").trim());
}

function hasLlmKey(apiKeys: ApiKeys, providerId: string): boolean {
  const p = LLM_PROVIDERS.find((x) => x.id === providerId);
  if (!p?.requiresApiKey) return true;
  return Boolean((apiKeys[p.apiKeyName as keyof ApiKeys] || "").trim());
}

function HotkeyCol({ children }: { children: ReactNode }) {
  return (
    <div className="w-[210px] shrink-0 flex flex-col justify-center gap-3 border-l border-border/50 pl-5 ml-2">
      {children}
    </div>
  );
}

function HkRow({ keys, label, badgeClass }: { keys: string; label: string; badgeClass: string }) {
  const d = keys?.trim() ? keys : "[not set]";
  const muted = !keys?.trim();
  const capitalized = label.charAt(0).toUpperCase() + label.slice(1);
  return (
    <div className={`flex items-center gap-2.5 ${muted ? "text-muted-foreground/60" : ""}`}>
      <kbd
        className={`px-3 py-1.5 rounded-md text-sm font-bold font-mono min-w-[120px] text-center whitespace-nowrap border border-white/15 shadow-md ${badgeClass}`}
      >
        {d}
      </kbd>
      <span className="text-foreground/80 font-semibold text-sm">{capitalized}</span>
    </div>
  );
}

function MiniSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
}) {
  return (
    <label className="flex items-center gap-2 min-w-0 text-xs">
      <span className="text-muted-foreground w-8 shrink-0">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 min-w-0 bg-secondary border border-border rounded-md px-2 py-1 text-xs"
        aria-label={label}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function HomeThreeSections(props: {
  onOpenSettings: () => void;
  regenerateEntry: HistoryEntry | null;
  onRegenerateEntryHandled: () => void;
}) {
  const hotkeys = useSettingsStore((s) => s.hotkeys);
  const apiKeys = useSettingsStore((s) => s.apiKeys);

  const commandSttProvider = useSettingsStore((s) => s.commandSttProvider);
  const commandSttModel = useSettingsStore((s) => s.commandSttModel);
  const commandSttLanguage = useSettingsStore((s) => s.commandSttLanguage);
  const commandLlmProvider = useSettingsStore((s) => s.commandLlmProvider);
  const commandLlmModel = useSettingsStore((s) => s.commandLlmModel);
  const setCommandSttProvider = useSettingsStore((s) => s.setCommandSttProvider);
  const setCommandSttModel = useSettingsStore((s) => s.setCommandSttModel);
  const setCommandSttLanguage = useSettingsStore((s) => s.setCommandSttLanguage);
  const setCommandLlmProvider = useSettingsStore((s) => s.setCommandLlmProvider);
  const setCommandLlmModel = useSettingsStore((s) => s.setCommandLlmModel);

  const sttProvOptions = STT_PROVIDERS.map((p) => ({
    value: p.id,
    label: p.name,
    disabled: !hasSttKey(apiKeys, p.id),
  }));

  const cmdStt = STT_PROVIDERS.find((p) => p.id === commandSttProvider);
  const cmdLlm = LLM_PROVIDERS.find((p) => p.id === commandLlmProvider);

  // All LLM providers should be selectable even without an API key.
  // Missing keys are surfaced as errors at query time, not by disabling the dropdown.
  const llmOptionsCommand = LLM_PROVIDERS.map((p) => ({
    value: p.id,
    label: p.name + (!hasLlmKey(apiKeys, p.id) && p.requiresApiKey ? " (no key)" : ""),
    disabled: false,
  }));

  return (
    <div className="w-full max-w-5xl mx-auto pl-16 py-4 flex flex-col gap-5">
      <div className="flex gap-3 items-stretch">
        <div className="flex-1 min-w-0 rounded-xl border border-[#534AB7]/40 bg-[#7F77DD]/10 p-5 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Mic className="h-4 w-4 text-[#534AB7]" />
            <span className="text-sm font-semibold">Transcription</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">Dictation mode</span>
          </div>
          <FloatingWidget
            onOpenSettings={props.onOpenSettings}
            regenerateEntry={props.regenerateEntry}
            onRegenerateEntryHandled={props.onRegenerateEntryHandled}
          />
        </div>
        <HotkeyCol>
          <HkRow keys={hotkeys.toggleRecording} label="record" badgeClass="bg-[#534AB7]/30 text-[#9B93F0]" />
          <HkRow keys={hotkeys.cycleMode} label="mode" badgeClass="bg-zinc-700/50 text-zinc-300" />
          <HkRow keys={hotkeys.reprocess} label="reprocess" badgeClass="bg-zinc-700/50 text-zinc-300" />
          <HkRow keys={hotkeys.toggleDualSTT} label="dual STT" badgeClass="bg-zinc-700/50 text-zinc-300" />
          <HkRow keys={hotkeys.cancelRecording ?? "Esc"} label="cancel" badgeClass="bg-zinc-700/50 text-zinc-300" />
        </HotkeyCol>
      </div>

      <div className="flex gap-3 items-stretch">
        <div className="flex-1 min-w-0 rounded-xl border border-[#1D9E75]/35 bg-[#1D9E75]/10 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Pencil className="h-4 w-4 text-[#1D9E75]" />
            <span className="text-sm font-semibold">Command mode</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Edit selected text by voice
            </span>
          </div>
          <div className="space-y-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">STT</div>
            <div className="grid gap-2 sm:grid-cols-3">
              <MiniSelect
                label="Pr."
                value={commandSttProvider}
                onChange={(v) => {
                  setCommandSttProvider(v);
                  const np = STT_PROVIDERS.find((p) => p.id === v);
                  if (np?.models[0]) setCommandSttModel(np.models[0].id);
                }}
                options={sttProvOptions}
              />
              <MiniSelect
                label="Md."
                value={commandSttModel}
                onChange={setCommandSttModel}
                options={(cmdStt?.models ?? []).map((m) => ({ value: m.id, label: m.name }))}
              />
              <MiniSelect
                label="Lang"
                value={commandSttLanguage}
                onChange={setCommandSttLanguage}
                options={(cmdStt?.languages ?? []).map((l) => ({ value: l.code, label: l.name }))}
              />
            </div>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground pt-1">LLM</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <MiniSelect
                label="Pr."
                value={commandLlmProvider}
                onChange={(v) => {
                  setCommandLlmProvider(v);
                  const np = LLM_PROVIDERS.find((p) => p.id === v);
                  if (np?.models[0]) setCommandLlmModel(np.models[0].id);
                }}
                options={llmOptionsCommand}
              />
              <MiniSelect
                label="Md."
                value={commandLlmModel}
                onChange={setCommandLlmModel}
                options={(cmdLlm?.models ?? []).map((m) => ({ value: m.id, label: m.name }))}
              />
            </div>
          </div>
        </div>
        <HotkeyCol>
          <HkRow keys={hotkeys.commandMode} label="command" badgeClass="bg-[#1D9E75]/30 text-[#5CDBA8]" />
        </HotkeyCol>
      </div>

      <div className="flex gap-3 items-stretch">
        <div className="flex-1 min-w-0 border-t border-border/50 pt-5 mt-2 text-center">
          <p className="text-base font-semibold tracking-wide text-foreground/80">
            Developed by <span className="font-bold text-foreground">CA Hemant Bajaj</span>
          </p>
        </div>
        <div className="w-[210px] shrink-0 pl-5 ml-2" />
      </div>
    </div>
  );
}
