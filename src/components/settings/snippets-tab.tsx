import { useState, useRef, useEffect } from "react";
import { Plus, Pencil, Trash2, Download, Upload, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  getSnippets,
  addSnippet,
  updateSnippet,
  deleteSnippet,
  testSnippets,
  importSnippets,
  exportSnippets,
  type Snippet,
} from "@/lib/api-client";
import { toast } from "sonner";

export function SnippetsTab() {
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [formTrigger, setFormTrigger] = useState("");
  const [formContent, setFormContent] = useState("");
  const [testInput, setTestInput] = useState("");
  const [testResult, setTestResult] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const { snippets: list } = await getSnippets();
      setSnippets(list);
    } catch (e) {
      toast.error("Failed to load snippets");
      setSnippets([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const startCreate = () => {
    setCreating(true);
    setEditing(null);
    setFormTrigger("");
    setFormContent("");
    setTestResult(null);
  };

  const startEdit = (index: number, s: Snippet) => {
    setEditing(index);
    setCreating(false);
    setFormTrigger(s.trigger);
    setFormContent(s.content);
    setTestResult(null);
  };

  const handleSave = async () => {
    if (!formTrigger.trim()) {
      toast.error("Trigger phrase is required");
      return;
    }
    try {
      if (editing !== null) {
        const { snippets: list } = await updateSnippet(editing, formTrigger.trim(), formContent.trim());
        setSnippets(list);
        toast.success("Snippet updated");
        setEditing(null);
      } else {
        const { snippets: list } = await addSnippet(formTrigger.trim(), formContent.trim());
        setSnippets(list);
        toast.success("Snippet added");
        setCreating(false);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    }
  };

  const handleDelete = async (index: number) => {
    try {
      const { snippets: list } = await deleteSnippet(index);
      setSnippets(list);
      toast.success("Snippet deleted");
      if (editing === index) setEditing(null);
      else if (editing !== null && editing > index) setEditing(editing - 1);
    } catch (e) {
      toast.error("Delete failed");
    }
  };

  const handleTest = async () => {
    if (!testInput.trim()) {
      setTestResult(null);
      return;
    }
    try {
      const { expanded } = await testSnippets(testInput);
      setTestResult(expanded);
    } catch (e) {
      toast.error("Test failed");
      setTestResult(null);
    }
  };

  const handleExport = async () => {
    try {
      const { snippets: list } = await exportSnippets();
      const blob = new Blob([JSON.stringify({ snippets: list }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "voiceforge-snippets.json";
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Snippets exported");
    } catch (e) {
      toast.error("Export failed");
    }
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        const list = Array.isArray(data?.snippets) ? data.snippets : Array.isArray(data) ? data : [];
        const normalized = list
          .filter((s: unknown) => s && typeof s === "object" && typeof (s as Snippet).trigger === "string")
          .map((s: Snippet) => ({ trigger: String(s.trigger).trim(), content: String(s.content || "").trim() }))
          .filter((s: Snippet) => s.trigger);
        const { snippets: updated } = await importSnippets(normalized);
        setSnippets(updated);
        toast.success(`Imported ${normalized.length} snippets`);
      } catch {
        toast.error("Invalid JSON or snippet format");
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const showForm = editing !== null || creating;

  if (loading) {
    return (
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">Loading snippets…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-medium">Snippets</h3>
          <p className="text-sm text-muted-foreground">
            Say a trigger phrase while dictating to insert saved content. Applied after transcription.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} disabled={snippets.length === 0}>
            <Download className="h-4 w-4 mr-1" /> Export
          </Button>
          <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload className="h-4 w-4 mr-1" /> Import
          </Button>
          <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
          {!showForm && (
            <Button size="sm" onClick={startCreate}>
              <Plus className="h-4 w-4 mr-1" /> Add Snippet
            </Button>
          )}
        </div>
      </div>

      {showForm ? (
        <div className="space-y-4 border rounded-lg p-4">
          <h4 className="font-medium">{editing !== null ? "Edit Snippet" : "Add Snippet"}</h4>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Trigger phrase</Label>
              <Input
                value={formTrigger}
                onChange={(e) => setFormTrigger(e.target.value)}
                placeholder="e.g., insert disclaimer"
              />
            </div>
            <div className="space-y-2">
              <Label>Content</Label>
              <textarea
                value={formContent}
                onChange={(e) => setFormContent(e.target.value)}
                placeholder="Text to insert when the trigger is spoken"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                rows={3}
              />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => { setEditing(null); setCreating(false); }}>Cancel</Button>
            <Button size="sm" onClick={handleSave}>Save</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Test expansion</Label>
            <div className="flex gap-2">
              <Input
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                placeholder="e.g., Please insert disclaimer and sign off"
              />
              <Button variant="outline" size="sm" onClick={handleTest}>
                <Play className="h-4 w-4 mr-1" /> Test
              </Button>
            </div>
            {testResult !== null && (
              <div className="rounded-md border p-3 text-sm bg-muted/30">
                <p className="text-muted-foreground mb-1">Expanded:</p>
                <p className="whitespace-pre-wrap">{testResult}</p>
              </div>
            )}
          </div>

          <ScrollArea className="h-[350px]">
            {snippets.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">
                No snippets yet. Click &quot;Add Snippet&quot; to get started.
              </div>
            ) : (
              <div className="space-y-2">
                {snippets.map((s, i) => (
                  <div key={i} className="flex items-center justify-between p-3 rounded-lg border hover:bg-accent/50 transition-colors">
                    <div>
                      <p className="font-medium text-sm">&quot;{s.trigger}&quot;</p>
                      <p className="text-xs text-muted-foreground mt-0.5 max-w-md truncate">
                        {s.content || "(empty)"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startEdit(i, s)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => handleDelete(i)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </div>
      )}
    </div>
  );
}
