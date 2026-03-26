import { useState, useEffect, useCallback } from "react";
import { Search, Trash2, Plus, RefreshCw, ArrowRight, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  getCorrectionsApi,
  saveCorrectionApi,
  deleteCorrectionApi,
  resetCorrectionsApi,
} from "@/lib/api-client";

interface Correction {
  wrong: string;
  correct: string;
  count: number;
}

export function CorrectionsTab() {
  const [corrections, setCorrections] = useState<Correction[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [newWrong, setNewWrong] = useState("");
  const [newCorrect, setNewCorrect] = useState("");
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fetchCorrections = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCorrectionsApi();
      setCorrections(data);
    } catch (e) {
      console.warn("Failed to fetch corrections:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCorrections();
  }, [fetchCorrections]);

  const handleAdd = async () => {
    const wrong = newWrong.trim();
    const correct = newCorrect.trim();
    if (!wrong || !correct) {
      toast.error("Both fields are required.");
      return;
    }
    if (wrong.toLowerCase() === correct.toLowerCase()) {
      toast.error("The wrong and correct values must be different.");
      return;
    }
    setAdding(true);
    try {
      await saveCorrectionApi(wrong, correct, true);
      toast.success(`Correction added: "${wrong}" → "${correct}"`);
      setNewWrong("");
      setNewCorrect("");
      await fetchCorrections();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add correction");
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (word: string) => {
    try {
      await deleteCorrectionApi(word);
      setCorrections((prev) => prev.filter((c) => c.wrong !== word));
      toast.success(`Removed correction for "${word}"`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete correction");
    }
  };

  const handleReset = async () => {
    if (!window.confirm("Delete ALL corrections? This cannot be undone.")) return;
    setResetting(true);
    try {
      const deleted = await resetCorrectionsApi();
      setCorrections([]);
      toast.success(`Cleared ${deleted} correction${deleted !== 1 ? "s" : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to reset corrections");
    } finally {
      setResetting(false);
    }
  };

  const filtered = corrections.filter(
    (c) =>
      c.wrong.toLowerCase().includes(search.toLowerCase()) ||
      c.correct.toLowerCase().includes(search.toLowerCase())
  );

  // Sorted: highest count first, then alphabetically
  const sorted = [...filtered].sort((a, b) => b.count - a.count || a.wrong.localeCompare(b.wrong));

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Corrections</h3>
        <p className="text-sm text-muted-foreground">
          Learned corrections fix recurring transcription mistakes. They are applied by PRISM before
          the final output. Corrections are learned automatically when you edit a transcript — or you
          can add them manually here.
        </p>
      </div>

      {/* Add new correction */}
      <div className="p-4 rounded-lg border space-y-3">
        <Label className="text-sm font-medium">Add a correction manually</Label>
        <div className="flex items-center gap-2">
          <Input
            placeholder="Wrong (as transcribed)"
            value={newWrong}
            onChange={(e) => setNewWrong(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !adding && handleAdd()}
            className="flex-1 text-sm"
          />
          <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
          <Input
            placeholder="Correct (desired)"
            value={newCorrect}
            onChange={(e) => setNewCorrect(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !adding && handleAdd()}
            className="flex-1 text-sm"
          />
          <Button size="sm" onClick={handleAdd} disabled={adding || !newWrong.trim() || !newCorrect.trim()}>
            {adding ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Plus className="h-4 w-4 mr-1" />
                Add
              </>
            )}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Manually added corrections always apply. Auto-learned corrections apply only after being
          confirmed 3+ times (configurable in Advanced settings).
        </p>
      </div>

      <Separator />

      {/* List header */}
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search corrections..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 text-sm h-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {sorted.length} correction{sorted.length !== 1 ? "s" : ""}
          </span>
          <Button variant="ghost" size="sm" onClick={fetchCorrections} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {corrections.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleReset}
              disabled={resetting}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 className="h-4 w-4 mr-1" />
              Clear all
            </Button>
          )}
        </div>
      </div>

      {/* Corrections list */}
      {loading && corrections.length === 0 ? (
        <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin mr-2" />
          Loading corrections…
        </div>
      ) : sorted.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-center gap-2">
          <AlertTriangle className="h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm font-medium text-muted-foreground">
            {search ? "No corrections match your search" : "No corrections yet"}
          </p>
          {!search && (
            <p className="text-xs text-muted-foreground max-w-xs">
              Corrections are learned automatically when you edit a transcript after recording. They
              appear here once confirmed.
            </p>
          )}
        </div>
      ) : (
        <ScrollArea className="h-[320px] rounded-md border">
          <div className="p-1">
            {sorted.map((c) => (
              <div
                key={c.wrong}
                className="flex items-center gap-3 px-3 py-2.5 rounded-md hover:bg-muted/50 group"
              >
                <div className="flex-1 flex items-center gap-2 min-w-0">
                  <span className="text-sm font-mono bg-red-500/10 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded truncate max-w-[150px]">
                    {c.wrong}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                  <span className="text-sm font-mono bg-green-500/10 text-green-600 dark:text-green-400 px-1.5 py-0.5 rounded truncate max-w-[150px]">
                    {c.correct}
                  </span>
                </div>
                <Badge variant="secondary" className="text-xs flex-shrink-0">
                  {c.count}×
                </Badge>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                  onClick={() => handleDelete(c.wrong)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
