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
import type { Mode } from "@/types";

const MATCH_TYPE_OPTIONS = [
  { value: "contains", label: "contains" },
  { value: "startsWith", label: "starts with" },
  { value: "exact", label: "exact" },
] as const;

function WindowModeRuleForm() {
  const [pattern, setPattern] = useState("");
  const [matchType, setMatchType] = useState<"contains" | "exact" | "startsWith">("contains");
  const [modeId, setModeId] = useState("");
  const { modes, addWindowModeRule } = useSettingsStore();

  const handleAdd = () => {
    const trimmed = pattern.trim();
    if (!trimmed) {
      toast.error("Enter an app name pattern");
      return;
    }
    if (!modeId) {
      toast.error("Select a mode");
      return;
    }
    addWindowModeRule({
      id: crypto.randomUUID(),
      appPattern: trimmed,
      modeId,
      matchType,
      enabled: true,
    });
    setPattern("");
    setModeId("");
    toast.success("Rule added");
  };

  const builtin = modes.filter((m) => m.isBuiltIn).sort(
    (a, b) => BUILTIN_MODE_IDS.indexOf(a.id as (typeof BUILTIN_MODE_IDS)[number]) - BUILTIN_MODE_IDS.indexOf(b.id as (typeof BUILTIN_MODE_IDS)[number])
  );
  const custom = modes.filter((m) => !m.isBuiltIn);

  return (
    <div className="flex flex-wrap items-end gap-2 p-2 rounded-md border border-dashed border-border">
      <div className="flex-1 min-w-[140px] space-y-1">
        <Label className="text-xs">App name pattern</Label>
        <Input
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="e.g. word, excel"
          className="h-8"
        />
      </div>
      <div className="w-24 space-y-1">
        <Label className="text-xs">Match</Label>
        <select
          value={matchType}
          onChange={(e) => setMatchType(e.target.value as "contains" | "exact" | "startsWith")}
          className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
        >
          {MATCH_TYPE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
      <div className="w-32 space-y-1">
        <Label className="text-xs">Mode</Label>
        <select
          value={modeId}
          onChange={(e) => setModeId(e.target.value)}
          className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
        >
          <option value="">Select...</option>
          {builtin.map((m) => (
            <option key={m.id} value={m.id}>{m.icon} {m.name}</option>
          ))}
          {custom.length > 0 && (
            <>
              <option disabled>──────────</option>
              {custom.map((m) => (
                <option key={m.id} value={m.id}>{m.icon} {m.name}</option>
              ))}
            </>
          )}
        </select>
      </div>
      <Button size="sm" className="h-8" onClick={handleAdd}>Add Rule</Button>
    </div>
  );
}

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

export function ModesTab() {
  const {
    modes,
    windowModeRules,
    addMode,
    updateWindowModeRule,
    deleteWindowModeRule,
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
      <div>
        <h3 className="text-lg font-medium">Modes</h3>
        <p className="text-sm text-muted-foreground">
          Built-in modes and custom modes. Built-in modes can have their instructions edited but not deleted.
        </p>
      </div>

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
        <h4 className="font-medium">Window Mode Rules</h4>
        <p className="text-sm text-muted-foreground">
          Automatically switch modes based on which app you&apos;re dictating into.
        </p>
        <div className="space-y-2">
          {windowModeRules.map((rule) => {
            const mode = modes.find((m) => m.id === rule.modeId);
            return (
              <div
                key={rule.id}
                className="flex items-center gap-2 p-2 rounded-md border border-border bg-muted/30"
              >
                <span className="text-sm font-medium truncate flex-1 min-w-0" title={rule.appPattern}>
                  {rule.appPattern}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                  {rule.matchType}
                </span>
                <span className="text-xs text-muted-foreground shrink-0">→ {mode?.name ?? rule.modeId}</span>
                <Switch
                  checked={rule.enabled}
                  onCheckedChange={(checked) => updateWindowModeRule(rule.id, { enabled: checked })}
                  className="scale-75 shrink-0"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0 text-destructive hover:text-destructive"
                  onClick={() => deleteWindowModeRule(rule.id)}
                >
                  ×
                </Button>
              </div>
            );
          })}
        </div>
        <WindowModeRuleForm />
      </div>
    </div>
  );
}
