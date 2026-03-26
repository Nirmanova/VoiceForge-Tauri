import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { useSettingsStore } from "@/stores/settings-store";
import { BUILTIN_MODE_IDS } from "@/lib/constants";
import { toast } from "sonner";
import type { Mode, PrismFlags } from "@/types";

function BuiltInModeCard({ mode }: { mode: Mode }) {
  const { updateMode } = useSettingsStore();
  const [prompt, setPrompt] = useState(mode.systemPrompt);
  const [voiceCommands, setVoiceCommands] = useState(mode.voiceCommandsEnabled ?? true);

  const handleBlur = () => {
    if (prompt !== mode.systemPrompt) {
      updateMode(mode.id, { systemPrompt: prompt });
    }
    if (voiceCommands !== (mode.voiceCommandsEnabled ?? true)) {
      updateMode(mode.id, { voiceCommandsEnabled: voiceCommands });
    }
  };

  return (
    <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-lg">{mode.icon}</span>
        <span className="text-sm font-medium">{mode.name}</span>
        <span className="text-[10px] text-muted-foreground px-1.5 py-0.5 rounded bg-muted">Built-in</span>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Instructions (optional override)</Label>
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={handleBlur}
          placeholder="Leave empty to use default. Auto mode uses screen context."
          className="min-h-[60px] text-xs"
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id={`voice-${mode.id}`}
          checked={voiceCommands}
          onCheckedChange={(v) => { setVoiceCommands(v); updateMode(mode.id, { voiceCommandsEnabled: v }); }}
          className="scale-75"
        />
        <Label htmlFor={`voice-${mode.id}`} className="text-xs text-muted-foreground cursor-pointer">
          Voice commands
        </Label>
      </div>
    </div>
  );
}

function CustomModeCard({ mode, onDelete }: { mode: Mode; onDelete: () => void }) {
  const { updateMode } = useSettingsStore();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(mode.name);
  const [icon, setIcon] = useState(mode.icon);
  const [prompt, setPrompt] = useState(mode.systemPrompt);

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Name cannot be empty");
      return;
    }
    updateMode(mode.id, { name: trimmed, icon: icon || "📝", systemPrompt: prompt });
    setEditing(false);
    toast.success("Mode updated");
  };

  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/20 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        {editing ? (
          <div className="flex items-center gap-2 flex-1">
            <Input
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              placeholder="📝"
              className="w-12 h-8 text-center text-lg"
            />
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mode name"
              className="flex-1 h-8 text-sm"
            />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-lg">{mode.icon}</span>
            <span className="text-sm font-medium">{mode.name}</span>
          </div>
        )}
        <div className="flex items-center gap-1 shrink-0">
          {editing ? (
            <>
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setEditing(false); setName(mode.name); setIcon(mode.icon); setPrompt(mode.systemPrompt); }}>Cancel</Button>
              <Button size="sm" className="h-7 text-xs" onClick={handleSave}>Save</Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => setEditing(true)} title="Edit">✎</Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                onClick={onDelete}
                title="Delete"
              >
                ×
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Instructions</Label>
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={() => updateMode(mode.id, { systemPrompt: prompt })}
          placeholder="How should the LLM process text for this mode?"
          className="min-h-[60px] text-xs"
        />
      </div>
    </div>
  );
}

type ModesTabProps = { embedded?: boolean };

export function ModesTab({ embedded = false }: ModesTabProps) {
  const {
    modes,
    advancedSettings,
    setAdvancedSettings,
    addMode,
    deleteMode,
  } = useSettingsStore();

  const builtin = modes
    .filter((m) => m.isBuiltIn)
    .sort(
      (a, b) =>
        BUILTIN_MODE_IDS.indexOf(a.id as (typeof BUILTIN_MODE_IDS)[number]) -
        BUILTIN_MODE_IDS.indexOf(b.id as (typeof BUILTIN_MODE_IDS)[number])
    );
  const custom = modes.filter((m) => !m.isBuiltIn);

  const handleAddCustomMode = () => {
    const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
    addMode({
      id,
      name: "New mode",
      icon: "📝",
      systemPrompt: "",
      isBuiltIn: false,
      voiceCommandsEnabled: true,
    });
    toast.success("Custom mode added");
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div>
          <h3 className="text-lg font-medium">Modes</h3>
          <p className="text-sm text-muted-foreground">
            Built-in modes and custom modes. Built-in modes can have their instructions edited but not deleted.
          </p>
        </div>
      )}

      <div>
        <h4 className="font-medium mb-2">Built-in modes</h4>
        <p className="text-xs text-muted-foreground mb-3">
          Edit instructions to customize behavior. Name and icon cannot be changed.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {builtin.map((mode) => (
            <BuiltInModeCard key={mode.id} mode={mode} />
          ))}
        </div>
      </div>

      <Separator />

      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-medium">Custom modes</h4>
          <Button size="sm" variant="outline" onClick={handleAddCustomMode}>
            + Add custom mode
          </Button>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Add your own modes. Fully editable and deletable.
        </p>
        {custom.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 border border-dashed rounded-lg text-center">
            No custom modes yet. Click &quot;Add custom mode&quot; to create one.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {custom.map((mode) => (
              <CustomModeCard
                key={mode.id}
                mode={mode}
                onDelete={() => {
                  deleteMode(mode.id);
                  toast.success("Mode deleted");
                }}
              />
            ))}
          </div>
        )}
      </div>

      <Separator />

      <div className="space-y-3">
        <h4 className="font-medium">Pipeline &amp; PRISM</h4>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label className="text-sm font-medium">Require backend before recording</Label>
            <p className="text-xs text-muted-foreground">Block mic start until health check passes</p>
          </div>
          <Switch
            checked={advancedSettings.requirePipelineReady !== false}
            onCheckedChange={(v) => setAdvancedSettings({ requirePipelineReady: v })}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div className="flex-1 min-w-0">
            <Label className="text-sm font-medium">Mic pre-warm</Label>
            <p className="text-xs text-muted-foreground">
              Keep mic stream alive after recording for instant next start. Set to 0 to disable (mic releases immediately).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-3">
            <input
              type="number"
              min={0}
              max={300}
              step={5}
              value={advancedSettings.micPreWarmSeconds ?? 30}
              onChange={(e) => setAdvancedSettings({ micPreWarmSeconds: Math.max(0, Math.min(300, Number(e.target.value) || 0)) })}
              className="w-16 h-8 rounded-md border border-input bg-transparent px-2 text-sm text-center"
            />
            <span className="text-xs text-muted-foreground">sec</span>
          </div>
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label className="text-sm font-medium">Screen context</Label>
            <p className="text-xs text-muted-foreground">Capture active window info to help PRISM understand context</p>
          </div>
          <Switch
            checked={advancedSettings.enableContext !== false}
            onCheckedChange={(v) => setAdvancedSettings({ enableContext: v })}
          />
        </div>
        {advancedSettings.enableContext !== false && (
          <div className="space-y-1 max-w-md">
            <Label className="text-xs">Context level</Label>
            <select
              value={advancedSettings.contextLevel ?? "app-only"}
              onChange={(e) =>
                setAdvancedSettings({ contextLevel: e.target.value as "app-only" | "screen-ocr" | "vision" })
              }
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
            >
              <option value="app-only">App only (window title &amp; app name)</option>
              <option value="vision">App + Screenshot (sends screenshot to vision LLM)</option>
            </select>
            <p className="text-[11px] text-muted-foreground">
              &quot;App + Screenshot&quot; requires a vision-capable LLM (Gemini, OpenAI, or Claude).
            </p>
          </div>
        )}

        <Separator className="my-2" />

        <div className="space-y-2">
          <div>
            <Label className="text-sm font-medium">PRISM Components</Label>
            <p className="text-xs text-muted-foreground">Toggle individual prompt blocks for testing. All enabled by default.</p>
          </div>
          {([
            ["prismInstructions", "PRISM Instructions", "Your word selection & accuracy rules from Prompts tab"],
            ["domainVocabulary", "Domain Vocabulary", "Predefined terms for selected domain (CA, Banking, etc.)"],
            ["customVocabulary", "Custom Vocabulary", "Your dictionary entries sent to STT hints and LLM"],
            ["learnedCorrections", "Learned Corrections", "Auto-learned word corrections from your edits"],
            ["userProfile", "User Profile", "Your system prompt from Prompts tab"],
            ["screenContext", "Screen Context", "Active app name & window title in LLM prompt"],
            ["screenshot", "Screenshot / Vision", "Screenshot sent to vision-capable LLM"],
            ["outputMode", "Output Mode", "Mode formatting rules (dictation, email, chat, code)"],
          ] as [keyof PrismFlags, string, string][]).map(([key, label, desc]) => (
            <div key={key} className="flex items-center justify-between rounded-lg border p-2.5">
              <div>
                <Label className="text-xs font-medium">{label}</Label>
                <p className="text-[11px] text-muted-foreground">{desc}</p>
              </div>
              <Switch
                checked={(advancedSettings.prismFlags?.[key] as boolean) !== false}
                onCheckedChange={(v) =>
                  setAdvancedSettings({
                    prismFlags: { ...advancedSettings.prismFlags, [key]: v } as PrismFlags,
                  })
                }
              />
            </div>
          ))}
        </div>

        <Separator className="my-2" />

        <div className="space-y-2">
          <div>
            <Label className="text-sm font-medium">Dual STT Pipeline</Label>
            <p className="text-xs text-muted-foreground">Controls how dual/multi STT transcripts are processed.</p>
          </div>
          <div className="flex items-center justify-between rounded-lg border p-2.5">
            <div>
              <Label className="text-xs font-medium">Single-pass PRISM</Label>
              <p className="text-[11px] text-muted-foreground">Merge + format in 1 LLM call instead of 2 (faster, ~2-3s vs ~4-6s)</p>
            </div>
            <Switch
              checked={advancedSettings.prismFlags?.singlePassPrism === true}
              onCheckedChange={(v) =>
                setAdvancedSettings({
                  prismFlags: { ...advancedSettings.prismFlags, singlePassPrism: v } as PrismFlags,
                })
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
