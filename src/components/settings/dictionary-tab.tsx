import { useState, useRef } from "react";
import { Plus, Pencil, Trash2, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { useSettingsStore } from "@/stores/settings-store";
import { toast } from "sonner";
import type { DictionaryEntry } from "@/types";

const CATEGORIES: DictionaryEntry["category"][] = ["name", "technical", "acronym", "jargon"];

const DOMAIN_OPTIONS = [
  { value: "general", label: "General" },
  { value: "accounts_audit", label: "Accounts & Audit (CA)" },
  { value: "banking", label: "Banking & Finance" },
  { value: "medical", label: "Medical & Healthcare" },
  { value: "code", label: "Software & Technology" },
  { value: "architecture", label: "Architecture & Construction" },
] as const;

type DictionaryTabProps = { embedded?: boolean };

export function DictionaryTab({ embedded = false }: DictionaryTabProps) {
  const { dictionary, addDictionaryEntry, updateDictionaryEntry, deleteDictionaryEntry, importDictionary, selectedDomain, setSelectedDomain } = useSettingsStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<string>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formWord, setFormWord] = useState("");
  const [formPronunciation, setFormPronunciation] = useState("");
  const [formContext, setFormContext] = useState("");
  const [formCategory, setFormCategory] = useState<DictionaryEntry["category"]>("technical");

  const filtered = filter === "all" ? dictionary : dictionary.filter((d) => d.category === filter);

  const startCreate = () => {
    setCreating(true);
    setEditing(null);
    setFormWord("");
    setFormPronunciation("");
    setFormContext("");
    setFormCategory("technical");
  };

  const startEdit = (entry: DictionaryEntry) => {
    setEditing(entry.id);
    setCreating(false);
    setFormWord(entry.word);
    setFormPronunciation(entry.pronunciation || "");
    setFormContext(entry.context || "");
    setFormCategory(entry.category);
  };

  const handleSave = () => {
    if (!formWord.trim()) {
      toast.error("Word is required");
      return;
    }
    if (editing) {
      updateDictionaryEntry(editing, {
        word: formWord,
        pronunciation: formPronunciation || undefined,
        context: formContext || undefined,
        category: formCategory,
      });
      toast.success("Entry updated");
      setEditing(null);
    } else {
      addDictionaryEntry({
        id: `dict-${Date.now()}`,
        word: formWord,
        pronunciation: formPronunciation || undefined,
        context: formContext || undefined,
        category: formCategory,
      });
      toast.success("Entry added");
      setCreating(false);
    }
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(dictionary, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "voiceforge-dictionary.json";
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Dictionary exported");
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const entries = JSON.parse(event.target?.result as string);
        if (Array.isArray(entries)) {
          importDictionary(entries);
          toast.success(`Imported ${entries.length} entries`);
        } else {
          toast.error("Invalid dictionary format");
        }
      } catch {
        toast.error("Failed to parse JSON file");
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const showForm = editing !== null || creating;

  return (
    <div className="space-y-6">
      {!embedded && (
        <div>
          <h3 className="text-lg font-medium">Dictionary</h3>
          <p className="text-sm text-muted-foreground">Domain preset and custom vocabulary for better transcription.</p>
        </div>
      )}

      {!embedded && (
        <div className="space-y-2">
          <Label htmlFor="domain-preset">Domain preset</Label>
          <select
            id="domain-preset"
            value={selectedDomain}
            onChange={(e) => setSelectedDomain(e.target.value)}
            className="flex h-9 w-full max-w-md rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {DOMAIN_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground max-w-xl">
            Built-in term lists for PRISM (e.g. GST, ITR for CA). Combine with custom vocabulary below.
          </p>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div>
          {embedded ? (
            <>
              <h4 className="font-medium">Custom vocabulary</h4>
              <p className="text-xs text-muted-foreground">
                Words and pronunciations sent to STT hints and PRISM (exact spellings when context fits).
              </p>
            </>
          ) : (
            <>
              <h4 className="font-medium">Custom vocabulary</h4>
              <p className="text-xs text-muted-foreground">Words and pronunciations sent to STT hints and PRISM.</p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} disabled={dictionary.length === 0}>
            <Download className="h-4 w-4 mr-1" /> Export
          </Button>
          <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload className="h-4 w-4 mr-1" /> Import
          </Button>
          <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
          {!showForm && (
            <Button size="sm" onClick={startCreate}>
              <Plus className="h-4 w-4 mr-1" /> Add Entry
            </Button>
          )}
        </div>
      </div>

      {!showForm && (
        <div className="flex items-center gap-2">
          <Label className="text-sm">Filter:</Label>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{cat.charAt(0).toUpperCase() + cat.slice(1)}</option>
            ))}
          </select>
        </div>
      )}

      {showForm ? (
        <div className="space-y-4 border rounded-lg p-4">
          <h4 className="font-medium">{editing ? "Edit Entry" : "Add Entry"}</h4>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Word</Label>
              <Input value={formWord} onChange={(e) => setFormWord(e.target.value)} placeholder="e.g., Kubernetes" />
            </div>
            <div className="space-y-2">
              <Label>Pronunciation</Label>
              <Input value={formPronunciation} onChange={(e) => setFormPronunciation(e.target.value)} placeholder="e.g., koo-ber-net-ees" />
            </div>
            <div className="space-y-2">
              <Label>Context</Label>
              <Input value={formContext} onChange={(e) => setFormContext(e.target.value)} placeholder="e.g., container orchestration" />
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <select
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as DictionaryEntry["category"])}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat.charAt(0).toUpperCase() + cat.slice(1)}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => { setEditing(null); setCreating(false); }}>Cancel</Button>
            <Button size="sm" onClick={handleSave}>Save</Button>
          </div>
        </div>
      ) : (
        <ScrollArea className="h-[350px]">
          {filtered.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">
              No dictionary entries yet. Click "Add Entry" to get started.
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between p-3 rounded-lg border hover:bg-accent/50 transition-colors">
                  <div className="flex items-center gap-3">
                    <div>
                      <p className="font-medium text-sm">{entry.word}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        {entry.pronunciation && <span className="text-xs text-muted-foreground">/{entry.pronunciation}/</span>}
                        {entry.context && <span className="text-xs text-muted-foreground">• {entry.context}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="text-xs">{entry.category}</Badge>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startEdit(entry)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => { deleteDictionaryEntry(entry.id); toast.success("Entry deleted"); }}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      )}
    </div>
  );
}
