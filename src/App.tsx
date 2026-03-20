import { useState, useEffect, Component, type ReactNode } from "react";
import type { HistoryEntry } from "@/types";
import { FloatingWidget } from "@/components/floating-widget";
import { SettingsWindow } from "@/components/settings/settings-window";
import { Toaster } from "sonner";
import { checkHealth } from "@/lib/api-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSettingsStore } from "@/stores/settings-store";
import { BUILTIN_MODE_IDS } from "@/lib/constants";
import { useHistoryStore } from "@/stores/history-store";
import { isElectron, electronAPI } from "@/lib/electron";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { toast } from "sonner";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ background: "#0a0a0f", color: "#ef4444", minHeight: "100vh", padding: "40px", fontFamily: "monospace" }}>
          <h1 style={{ fontSize: "24px", marginBottom: "16px" }}>React Error</h1>
          <pre style={{ whiteSpace: "pre-wrap", color: "#e4e4e7" }}>{this.state.error.message}</pre>
          <pre style={{ whiteSpace: "pre-wrap", color: "#a1a1aa", marginTop: "8px", fontSize: "12px" }}>{this.state.error.stack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Load history from Electron backend into Zustand store. */
function loadElectronHistory() {
  if (!isElectron()) return;
  import("@/lib/api-client").then(({ getHistoryApi }) => getHistoryApi("", 50))
    .then((rows: any[]) => {
      if (!rows?.length) return;
      const { setEntries } = useHistoryStore.getState();
      if (typeof setEntries !== "function") return;
      setEntries(
        rows.map((r: any) => ({
          id: String(r.id ?? crypto.randomUUID()),
          timestamp: r.timestamp || new Date().toISOString(),
          duration: r.duration ?? 0,
          sttProvider: r.sttProvider || "",
          sttModel: r.sttModel || "",
          llmProvider: r.llmProvider || "",
          llmModel: r.llmModel || "",
          mode: r.mode || "",
          rawTranscript: r.rawTranscript || "",
          processedText: r.processedText || "",
          audio_file_path: r.audio_file_path || undefined,
          dualSTT: r.dualSTT,
        }))
      );
    })
    .catch((e) => { console.warn("History load failed:", e); });
}

function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [regenerateEntry, setRegenerateEntry] = useState<HistoryEntry | null>(null);
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");
  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  }
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const hotkeys = useSettingsStore((s: ReturnType<typeof useSettingsStore.getState>) => s.hotkeys);

  useEffect(() => {
    const check = async () => {
      try {
        await checkHealth();
        setBackendStatus("online");
        if (isElectron()) {
          const api = electronAPI();
          // One-time migration: write keys from old localStorage to keytar
          const pending = (window as unknown as { __pendingKeytarMigration?: Record<string, string> }).__pendingKeytarMigration;
          if (pending && typeof pending === "object") {
            for (const [provider, key] of Object.entries(pending)) {
              if (key && typeof key === "string") {
                try {
                  await api?.setApiKey?.(provider, key);
                } catch {
                  /* non-fatal */
                }
              }
            }
            delete (window as unknown as { __pendingKeytarMigration?: Record<string, string> }).__pendingKeytarMigration;
          }
          // Load API keys from keytar into Zustand
          const KEY_PROVIDERS = [
            "sarvam",
            "groq",
            "assemblyai",
            "openai",
            "elevenlabs",
            "gemini",
            "anthropic",
            "local_whisper",
            "indic_whisper",
            "deepgram",
          ] as const;
          for (const provider of KEY_PROVIDERS) {
            try {
              const key = await api?.getApiKey?.(provider);
              if (key) {
                useSettingsStore.getState().setApiKey(provider, key);
              }
            } catch {
              /* non-fatal — key simply not set yet */
            }
          }
        }
        if (isElectron()) {
          import("@/lib/api-client").then(({ cleanupHistoryApi }) => {
            const retention = useSettingsStore.getState().historyRetentionDays ?? 0;
            if (retention > 0) cleanupHistoryApi(retention).catch(() => {});
          }).catch(() => {});
          loadElectronHistory();
        }
      } catch {
        setBackendStatus("offline");
      }
    };
    // In Electron, backend may be started by .bat slightly after window opens; give it a moment before first check
    const initialDelay = isElectron() ? 1500 : 0;
    const initialTimer = setTimeout(check, initialDelay);
    const interval = setInterval(check, 30000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, []);

  // When offline, retry health check with exponential backoff (2s → 4s → 8s → … → 30s cap)
  useEffect(() => {
    if (backendStatus !== "offline") return;
    let cancelled = false;
    let delay = 2000;
    const MAX_DELAY = 30000;

    const retry = async () => {
      if (cancelled) return;
      try {
        await checkHealth();
        if (cancelled) return;
        setBackendStatus("online");
        loadElectronHistory();
      } catch {
        // Stay offline — schedule next retry with backoff
        delay = Math.min(delay * 2, MAX_DELAY);
        if (!cancelled) setTimeout(retry, delay);
      }
    };

    const timer = setTimeout(retry, delay);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [backendStatus]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!isElectron()) return;
    const api = electronAPI();
    const onOpenSettings = () => setSettingsOpen(true);
    const onOpenHistory = () => setSettingsOpen(true);
    api?.on?.("open-settings", onOpenSettings);
    api?.on?.("open-history", onOpenHistory);
    return () => {
      api?.off?.("open-settings", onOpenSettings);
      api?.off?.("open-history", onOpenHistory);
    };
  }, []);

  // Diagnostic: run checkLayout() in DevTools console, or press Ctrl+Shift+D
  useEffect(() => {
    const checkLayout = () => {
      const postToggle = document.querySelector('[data-voiceforge="post-processing-toggle"]');
      const transOutput = document.querySelector('[data-voiceforge="transcription-output"]');
      const rect = (el: Element | null) => el ? (el as HTMLElement).getBoundingClientRect() : null;
      const info = {
        postProcessingToggle: { exists: !!postToggle, rect: rect(postToggle) },
        transcriptionOutput: { exists: !!transOutput, rect: rect(transOutput) },
      };
      console.log("[VoiceForge] Layout check:", info);
      return info;
    };
    (window as unknown as { voiceforgeCheckLayout?: () => unknown }).voiceforgeCheckLayout = checkLayout;
    const t = setTimeout(() => { checkLayout(); }, 1500);
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "D") {
        e.preventDefault();
        checkLayout();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      delete (window as unknown as { voiceforgeCheckLayout?: () => unknown }).voiceforgeCheckLayout;
    };
  }, []);

  // Fix invalid selectedModeId (e.g. old "clean") — ensure Auto is default
  useEffect(() => {
    const { modes, selectedModeId, setSelectedMode } = useSettingsStore.getState();
    const validIds = new Set([
      ...BUILTIN_MODE_IDS,
      ...modes.filter((m) => !m.isBuiltIn).map((m) => m.id.toLowerCase()),
    ]);
    if (!selectedModeId || !validIds.has(selectedModeId.toLowerCase())) {
      setSelectedMode("auto");
    }
  }, []);

  // Sync hotkeys to Electron on load (Electron uses its own store)
  useEffect(() => {
    if (!isElectron() || !electronAPI()?.updateHotkeys) return;
    const h = useSettingsStore.getState().hotkeys;
    electronAPI()!.updateHotkeys({
      toggleRecording: h.toggleRecording,
      cycleMode: h.cycleMode,
      reprocess: h.reprocess,
      toggleDualSTT: h.toggleDualSTT,
      cancel: h.cancelRecording,
    });
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === "accepted") {
      setInstallPrompt(null);
      toast.success("VoiceForge installed! Find it in your Start Menu.");
    }
  };

  if (backendStatus === "checking") {
    return (
      <div style={{
        background: "#0a0a0f", color: "#e4e4e7",
        minHeight: "100vh", display: "flex",
        alignItems: "center", justifyContent: "center",
        flexDirection: "column", gap: "16px"
      }}>
        <div className="loading-spinner" />
        <p style={{ fontSize: "14px", color: "#71717a" }}>
          Starting VoiceForge...
        </p>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <TooltipProvider>
        <div className="min-h-screen bg-background text-foreground flex flex-col">
          <header className="border-b border-border px-6 py-3 flex items-center justify-between bg-card">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <img
                  src="/icon-192.png"
                  alt="VoiceForge"
                  className="w-8 h-8 rounded-lg object-contain"
                />
                <h1 className="text-lg font-bold">VoiceForge</h1>
              </div>
              <span className="text-xs text-muted-foreground">AI Speech-to-Text · Developed by CA Hemant Bajaj</span>
            </div>
            <div className="flex items-center gap-3">
              {installPrompt && (
                <Button variant="outline" size="sm" onClick={handleInstall} className="h-7 text-xs">
                  <Download className="h-3.5 w-3.5 mr-1" /> Install App
                </Button>
              )}
              <div className="flex items-center gap-1.5">
                <div
                  className={`w-2 h-2 rounded-full ${
                    backendStatus === "online"
                      ? "bg-green-500"
                      : backendStatus === "offline"
                      ? "bg-red-500"
                      : "bg-yellow-500 animate-pulse"
                  }`}
                />
                <span className="text-xs text-muted-foreground">
                  {backendStatus === "online"
                    ? "Backend Online"
                    : backendStatus === "offline"
                    ? "Backend Offline"
                    : "Checking..."}
                </span>
              </div>
            </div>
          </header>

          <main className="flex-1 flex items-start justify-center p-6 overflow-y-auto min-h-0">
            <div className="w-full max-w-3xl py-4">
              <FloatingWidget
                onOpenSettings={() => setSettingsOpen(true)}
                regenerateEntry={regenerateEntry}
                onRegenerateEntryHandled={() => setRegenerateEntry(null)}
              />

              <p className="mt-6 text-center text-xs text-muted-foreground">
                <kbd className="px-1 py-0.5 bg-secondary text-secondary-foreground rounded text-[11px] font-mono">{hotkeys.toggleRecording}</kbd> record
                {" · "}
                <kbd className="px-1 py-0.5 bg-secondary text-secondary-foreground rounded text-[11px] font-mono">{hotkeys.cycleMode}</kbd> mode
                {" · "}
                <kbd className="px-1 py-0.5 bg-secondary text-secondary-foreground rounded text-[11px] font-mono">{hotkeys.reprocess}</kbd> reprocess
                {" · "}
                <kbd className="px-1 py-0.5 bg-secondary text-secondary-foreground rounded text-[11px] font-mono">{hotkeys.toggleDualSTT}</kbd> dual STT
                {" · "}
                <kbd className="px-1 py-0.5 bg-secondary text-secondary-foreground rounded text-[11px] font-mono">{hotkeys.cancelRecording ?? "Esc"}</kbd> cancel
              </p>

              <div className="mt-10 flex justify-center">
                <div className="flex items-center gap-3 px-5 py-2.5 rounded-full bg-card border border-border/60 shadow-sm">
                  <div className="w-8 h-8 rounded-lg bg-primary/15 flex items-center justify-center shrink-0">
                    <img src="/icon-192.png" alt="VoiceForge" className="w-6 h-6 rounded object-contain" />
                  </div>
                  <span className="text-sm font-medium text-muted-foreground tracking-wide">
                    Developed by{" "}
                    <span className="text-foreground font-semibold">CA Hemant Bajaj</span>,{" "}
                    <span className="text-foreground font-semibold">India</span>
                  </span>
                </div>
              </div>
            </div>
          </main>

          <SettingsWindow
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            onRegenerateFromHistory={(entry: HistoryEntry) => {
              setRegenerateEntry(entry);
              setSettingsOpen(false);
            }}
          />
          <Toaster
            theme="dark"
            position="bottom-right"
            toastOptions={{
              style: {
                background: "#18181b",
                border: "1px solid #3f3f46",
                color: "#e4e4e7",
              },
            }}
          />
        </div>
      </TooltipProvider>
    </ErrorBoundary>
  );
}

export default App;
