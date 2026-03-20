import { useState, useEffect, useCallback, useRef } from "react";
import { Search, Trash2, Copy, ChevronDown, ChevronUp, Trash, RotateCcw, Pencil, Check, Play, Square, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useHistoryStore } from "@/stores/history-store";
import { useSettingsStore } from "@/stores/settings-store";
import { getHistoryApi, deleteHistoryApi, clearHistoryApi, saveCorrectionApi } from "@/lib/api-client";
import { extractCorrections } from "@/lib/correction-diff";
import { isElectron, electronAPI } from "@/lib/electron";
import { toast } from "sonner";
import type { HistoryEntry } from "@/types";

const SEARCH_DEBOUNCE_MS = 300;

interface HistoryTabProps {
  onRegenerateFromHistory?: (entry: HistoryEntry) => void;
}

export function HistoryTab({ onRegenerateFromHistory }: HistoryTabProps) {
  const { entries: storeEntries, deleteEntry: storeDelete, clearHistory: storeClear, setEntries: storeSetEntries } = useHistoryStore();
  const { historyLimit, setHistoryLimit, historyRetentionDays, setHistoryRetentionDays, saveAudioInHistory, setSaveAudioInHistory } = useSettingsStore();
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [useBackend, setUseBackend] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  const fetchEntries = useCallback(async (q: string = "") => {
    if (!useBackend) return;
    setLoading(true);
    try {
      const rows = await getHistoryApi(q, historyLimit > 0 ? historyLimit : 50);
      setEntries(rows.map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        duration: r.duration,
        sttProvider: r.sttProvider,
        sttModel: r.sttModel,
        llmProvider: r.llmProvider,
        llmModel: r.llmModel,
        mode: r.mode,
        rawTranscript: r.rawTranscript,
        processedText: r.processedText,
        audio_file_path: r.audio_file_path,
        dualSTT: r.dualSTT,
      })));
    } catch (e) {
      console.warn("History fetch failed:", e);
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [useBackend, historyLimit]);

  useEffect(() => {
    if (isElectron()) {
      setUseBackend(true);
    }
  }, []);

  useEffect(() => {
    if (useBackend) {
      fetchEntries(search);
    } else {
      setEntries(storeEntries);
    }
  }, [useBackend, search, storeEntries, fetchEntries]);

  useEffect(() => {
    debounceRef.current = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        if (audioRef.current.src) URL.revokeObjectURL(audioRef.current.src);
      }
    };
  }, []);

  const deleteEntry = useCallback(async (id: string) => {
    if (useBackend) {
      try {
        await deleteHistoryApi(id);
        fetchEntries(search);
        toast.success("Entry deleted");
      } catch {
        toast.error("Failed to delete");
      }
    } else {
      storeDelete(id);
      toast.success("Entry deleted");
    }
  }, [useBackend, search, fetchEntries, storeDelete]);

  const clearHistory = useCallback(async () => {
    if (useBackend) {
      try {
        await clearHistoryApi();
        setEntries([]);
        toast.success("History cleared");
      } catch {
        toast.error("Failed to clear");
      }
    } else {
      storeClear();
      storeSetEntries([]);
      toast.success("History cleared");
    }
  }, [useBackend, storeClear, storeSetEntries]);

  const displayEntries = useBackend
    ? entries
    : entries.filter((e) => {
        if (!search) return true;
        const q = search.toLowerCase();
        return e.rawTranscript.toLowerCase().includes(q) || e.processedText.toLowerCase().includes(q) || e.mode.toLowerCase().includes(q);
      });

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard");
  };

  const startEdit = (entry: HistoryEntry) => {
    setEditingId(entry.id);
    setEditText(entry.processedText || entry.rawTranscript);
  };

  const hasProcessedBlock = (e: HistoryEntry) =>
    e.processedText && e.processedText !== e.rawTranscript;

  const cancelEdit = () => {
    setEditingId(null);
    setEditText("");
  };

  const saveEdit = useCallback(async () => {
    if (!editingId) return;
    const entry = entries.find((e) => e.id === editingId);
    if (!entry) return;
    const original = entry.processedText || entry.rawTranscript;
    if (original === editText.trim()) {
      cancelEdit();
      return;
    }
    const corrections = extractCorrections(original, editText);
    try {
      for (const c of corrections) {
        if (c.original) {
          await saveCorrectionApi(c.original, c.corrected);
        }
      }
      setEntries((prev) =>
        prev.map((e) =>
          e.id === editingId ? { ...e, processedText: editText.trim() } : e
        )
      );
      if (corrections.length > 0) {
        toast.success(`Saved ${corrections.length} correction(s) for future transcriptions`);
      }
    } catch {
      toast.error("Failed to save corrections");
    } finally {
      cancelEdit();
    }
  }, [editingId, editText, entries]);

  const formatDuration = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  const formatTime = (timestamp: string) => {
    return new Date(timestamp).toLocaleString();
  };

  const playAudio = useCallback(async (entry: HistoryEntry) => {
    if (!entry.audio_file_path || !electronAPI()?.readAudioFile) return;
    if (playingId === entry.id) {
      audioRef.current?.pause();
      if (audioRef.current?.src) URL.revokeObjectURL(audioRef.current.src);
      audioRef.current = null;
      setPlayingId(null);
      return;
    }
    // Stop any currently playing audio
    if (audioRef.current) {
      audioRef.current.pause();
      if (audioRef.current.src) URL.revokeObjectURL(audioRef.current.src);
      audioRef.current = null;
    }
    try {
      const buf = await electronAPI()!.readAudioFile!(entry.audio_file_path);
      const blob = new Blob([buf], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      setPlayingId(entry.id);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        audioRef.current = null;
        setPlayingId(null);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        audioRef.current = null;
        setPlayingId(null);
        toast.error("Failed to play audio");
      };
      await audio.play();
    } catch {
      toast.error("Failed to load audio");
    }
  }, [playingId]);


  const estimatedSize = (() => {
    const textSize = entries.reduce((sum, e) => sum + e.rawTranscript.length + e.processedText.length, 0);
    const kb = textSize / 1024;
    return kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb.toFixed(1)} KB`;
  })();

  const exportHistoryCSV = (data: HistoryEntry[]) => {
    const esc = (s: string) => `"${(s ?? "").replace(/"/g, '""')}"`;
    const headers = ["Date", "Mode", "STT Provider", "LLM Provider", "Duration (s)", "Confidence", "Raw Transcript", "Processed Text"];
    const rows = data.map((e) => [
      esc(new Date(e.timestamp).toLocaleString()),
      esc(e.mode ?? ""),
      esc(e.sttProvider ?? ""),
      esc(e.llmProvider ?? ""),
      e.duration ? (e.duration / 1000).toFixed(1) : "",
      e.confidence != null ? `${Math.round(e.confidence * 100)}%` : "",
      esc(e.rawTranscript ?? ""),
      esc(e.processedText ?? ""),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `voiceforge-history-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${data.length} entries`);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-medium">History</h3>
          <p className="text-sm text-muted-foreground">Past transcription sessions.</p>
        </div>
        {entries.length > 0 && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportHistoryCSV(entries)}
              title="Export all history as CSV"
            >
              <Download className="h-4 w-4 mr-1" /> Export CSV
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => { clearHistory(); toast.success("History cleared"); }}
            >
              <Trash className="h-4 w-4 mr-1" /> Clear All
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-4 p-4 rounded-lg border bg-muted/30">
        <div className="flex items-center justify-between">
          <div>
            <Label className="text-sm font-medium">Keep recordings in history</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              Currently: {entries.length} entries (~{estimatedSize})
            </p>
          </div>
          <select
            value={String(historyLimit)}
            onChange={(e) => setHistoryLimit(Number(e.target.value))}
            className="bg-secondary text-foreground border border-border rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          >
            <option value="0">Don't keep history</option>
            <option value="10">Last 10</option>
            <option value="25">Last 25</option>
            <option value="50">Last 50</option>
            <option value="100">Last 100</option>
            <option value="-1">Unlimited</option>
          </select>
        </div>

        <div className="flex items-center justify-between">
          <div>
            <Label className="text-sm font-medium">Keep history for</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              Auto-delete after {historyRetentionDays || "Forever"}
            </p>
          </div>
          <select
            value={String(historyRetentionDays)}
            onChange={(e) => setHistoryRetentionDays(Number(e.target.value))}
            className="bg-secondary text-foreground border border-border rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
          >
            <option value="0">Forever</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
        </div>

        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Save audio files in history</p>
            <p className="text-xs text-muted-foreground">Stores audio with transcriptions. Uses more storage.</p>
          </div>
          <Switch
            checked={saveAudioInHistory}
            onCheckedChange={setSaveAudioInHistory}
          />
        </div>
      </div>

      {historyLimit === 0 ? (
        <div className="text-center py-8 text-muted-foreground text-sm">
          History is disabled. Change "Keep recordings in history" above to enable it.
        </div>
      ) : (
        <>
          {(entries.length > 0 || useBackend) && (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search transcriptions..."
                className="pl-9"
              />
            </div>
          )}

          <ScrollArea className="h-[300px]">
            {loading ? (
              <div className="text-center py-8 text-muted-foreground text-sm">Loading...</div>
            ) : displayEntries.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">
                {entries.length === 0 ? "No transcription history yet." : "No results match your search."}
              </div>
            ) : (
              <div className="space-y-2">
                {displayEntries.map((entry) => (
                  <div key={entry.id} className="rounded-lg border overflow-hidden">
                    <button
                      type="button"
                      className="w-full flex items-center justify-between p-3 hover:bg-accent/50 transition-colors text-left"
                      onClick={() => toggleExpand(entry.id)}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">
                            {entry.processedText.slice(0, 80) || entry.rawTranscript.slice(0, 80)}
                            {(entry.processedText.length > 80 || entry.rawTranscript.length > 80) && "..."}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-muted-foreground">{formatTime(entry.timestamp)}</span>
                            <span className="text-xs text-muted-foreground">• {formatDuration(entry.duration)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        <Badge variant="secondary" className="text-xs">{entry.sttProvider}</Badge>
                        <Badge variant="outline" className="text-xs">{entry.llmProvider}</Badge>
                        {entry.confidence != null && (
                          <Badge
                            variant="outline"
                            className={`text-xs ${
                              entry.confidence >= 0.9
                                ? "border-green-500/50 text-green-600 dark:text-green-400"
                                : entry.confidence >= 0.7
                                ? "border-yellow-500/50 text-yellow-600 dark:text-yellow-400"
                                : "border-red-500/50 text-red-600 dark:text-red-400"
                            }`}
                            title={`Confidence: ${(entry.confidence * 100).toFixed(1)}%`}
                          >
                            {Math.round(entry.confidence * 100)}%
                          </Badge>
                        )}
                        {expanded[entry.id] ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </div>
                    </button>

                    {expanded[entry.id] && (
                      <div className="px-3 pb-3 space-y-3">
                        <Separator />
                        {hasProcessedBlock(entry) && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground">Raw Transcript</span>
                              <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => copyText(entry.rawTranscript)}>
                                <Copy className="h-3 w-3 mr-1" /> Copy
                              </Button>
                            </div>
                            <p className="text-sm bg-muted/50 rounded p-2 whitespace-pre-wrap">{entry.rawTranscript}</p>
                          </div>
                        )}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground">
                                {hasProcessedBlock(entry) ? "Processed Text" : "Output"}
                              </span>
                              <div className="flex items-center gap-1">
                                {editingId === entry.id ? (
                                  <>
                                    <Button variant="ghost" size="sm" className="h-6 px-2" onClick={saveEdit}>
                                      <Check className="h-3 w-3 mr-1" /> Save
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-6 px-2" onClick={cancelEdit}>
                                      Cancel
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => startEdit(entry)}>
                                      <Pencil className="h-3 w-3 mr-1" /> Edit
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => copyText(entry.processedText || entry.rawTranscript)}>
                                      <Copy className="h-3 w-3 mr-1" /> Copy
                                    </Button>
                                  </>
                                )}
                              </div>
                          </div>
                          {editingId === entry.id ? (
                              <textarea
                                className="w-full text-sm bg-background border border-border rounded p-2 resize-none min-h-[80px] focus:outline-none focus:ring-1 focus:ring-ring"
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                autoFocus
                              />
                          ) : (
                            <p className="text-sm bg-muted/50 rounded p-2 whitespace-pre-wrap">{entry.processedText || entry.rawTranscript}</p>
                          )}
                        </div>
                        {entry.dualSTT && (
                          <details className="mt-2">
                            <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
                              🔀 Dual STT transcripts
                            </summary>
                            <div className="mt-1 space-y-2">
                              <div>
                                <span className="text-[10px] font-medium text-blue-400">{entry.dualSTT.primaryProvider}:</span>
                                <p className="text-xs bg-muted/30 rounded p-1.5 whitespace-pre-wrap mt-0.5">{entry.dualSTT.primaryTranscript}</p>
                              </div>
                              <div>
                                <span className="text-[10px] font-medium text-purple-400">{entry.dualSTT.secondaryProvider}:</span>
                                <p className="text-xs bg-muted/30 rounded p-1.5 whitespace-pre-wrap mt-0.5">{entry.dualSTT.secondaryTranscript}</p>
                              </div>
                            </div>
                          </details>
                        )}
                        {entry.audio_file_path && isElectron() && electronAPI()?.readAudioFile && (
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7"
                              onClick={() => playAudio(entry)}
                            >
                              {playingId === entry.id ? (
                                <Square className="h-3 w-3 mr-1" /> 
                              ) : (
                                <Play className="h-3 w-3 mr-1" />
                              )}
                              {playingId === entry.id ? "Stop" : "Play audio"}
                            </Button>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>Mode: {entry.mode} | STT: {entry.sttProvider}/{entry.sttModel} | LLM: {entry.llmProvider}/{entry.llmModel}</span>
                          <div className="flex items-center gap-1">
                            {onRegenerateFromHistory && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2"
                                onClick={() => { onRegenerateFromHistory(entry); toast.success("Opening regenerate…"); }}
                              >
                                <RotateCcw className="h-3 w-3 mr-1" /> Regenerate
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-destructive hover:text-destructive"
                              onClick={() => { deleteEntry(entry.id); toast.success("Entry deleted"); }}
                            >
                              <Trash2 className="h-3 w-3 mr-1" /> Delete
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </>
      )}
    </div>
  );
}
