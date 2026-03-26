import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { useSettingsStore } from "@/stores/settings-store";
import { ModesTab } from "./modes-tab";

export function PromptsTab() {
  const {
    userSystemPrompt,
    setUserSystemPrompt,
    prismInstructions,
    setPrismInstructions,
  } = useSettingsStore();

  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-lg font-medium">Prompts & output</h3>
        <p className="text-sm text-muted-foreground">
          System prompt, extra PRISM rules, output modes, and pipeline settings.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="user-system-prompt">System prompt (profile)</Label>
        <Textarea
          id="user-system-prompt"
          value={userSystemPrompt}
          onChange={(e) => setUserSystemPrompt(e.target.value)}
          placeholder="e.g. accent correction, terminology, tone — shown as USER PROFILE in PRISM."
          rows={4}
          className="font-mono text-sm"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="prism-instructions">PRISM instructions (optional)</Label>
        <Textarea
          id="prism-instructions"
          value={prismInstructions}
          onChange={(e) => setPrismInstructions(e.target.value)}
          placeholder="Extra rules appended to the PRISM system prompt after formatting / merge defaults — tweak behavior without changing code."
          rows={5}
          className="font-mono text-sm"
        />
      </div>

      <Separator />

      <div className="space-y-1">
        <h4 className="font-medium">Modes &amp; pipeline</h4>
        <p className="text-xs text-muted-foreground mb-2">
          Output modes and screen context for PRISM.
        </p>
      </div>
      <ModesTab embedded />
    </div>
  );
}
