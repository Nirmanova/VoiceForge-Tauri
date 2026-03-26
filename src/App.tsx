import { useState, useEffect, Component, type ReactNode } from "react";
import type { HistoryEntry } from "@/types";
import { HomeThreeSections } from "@/components/mode-section-cards";
import { SettingsWindow } from "@/components/settings/settings-window";
import { Toaster } from "sonner";
import { checkHealth } from "@/lib/api-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSettingsStore } from "@/stores/settings-store";
import { BUILTIN_MODE_IDS } from "@/lib/constants";
import { useHistoryStore } from "@/stores/history-store";
import { isNativeApp, nativeAPI } from "@/lib/native-api";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { toBackendAccelerator } from "@/lib/hotkey";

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
  if (!isNativeApp()) return;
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
  useEffect(() => {
    if (backendStatus !== "online") return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
    let cancelled = false;
    void import("@/components/floating-widget").then((mod) => {
      if (!cancelled) void mod.warmUpMicrophone();
    });
    return () => {
      cancelled = true;
    };
  }, [backendStatus]);

  useEffect(() => {
    const check = async () => {
      try {
        await checkHealth();
        setBackendStatus("online");
        void import("@/components/floating-widget").then((m) => m.markBackendHealthOk?.());
        if (isNativeApp()) {
          const api = nativeAPI();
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
            "deepgram",
            "perplexity",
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
        if (isNativeApp()) {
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
    const initialDelay = isNativeApp() ? 1500 : 0;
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
    if (!isNativeApp()) return;
    const api = nativeAPI();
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
      if ((window as Window & { __VF_HOTKEY_CAPTURE_ACTIVE?: boolean }).__VF_HOTKEY_CAPTURE_ACTIVE) {
        return;
      }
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

  const hotkeysForShell = useSettingsStore((s) => s.hotkeys);

  // Sync hotkeys to desktop shell when settings change (includes persist rehydrate)
  useEffect(() => {
    if (!isNativeApp() || !nativeAPI()?.updateHotkeys) return;
    const h = hotkeysForShell;
    const backendRuntime = "tauri";
    const payload = {
      toggleRecording: toBackendAccelerator(h.toggleRecording, backendRuntime),
      cycleMode: toBackendAccelerator(h.cycleMode, backendRuntime),
      reprocess: toBackendAccelerator(h.reprocess, backendRuntime),
      toggleDualSTT: toBackendAccelerator(h.toggleDualSTT, backendRuntime),
      cancel: toBackendAccelerator(h.cancelRecording, backendRuntime),
      recordingTriggerMode: h.recordingTriggerMode,
      quickCorrect: h.quickCorrect ? toBackendAccelerator(h.quickCorrect, backendRuntime) : "",
      commandMode: h.commandMode ? toBackendAccelerator(h.commandMode, backendRuntime) : "",
    };
    nativeAPI()!
      .updateHotkeys(payload)
      .then((r) => {
        if (r?.ok === false) {
          console.warn("[VoiceForge] Initial hotkey sync failed: could not register", r.failed);
        }
      })
      .catch((e) => {
        console.warn("[VoiceForge] Initial hotkey sync failed:", e);
      });
  }, [hotkeysForShell]);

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
              <span className="text-sm text-muted-foreground">AI Speech-to-Text · Developed by <span className="font-semibold text-foreground/80">CA Hemant Bajaj</span></span>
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

          <main className="flex-1 flex items-start justify-center p-8 overflow-y-auto min-h-0">
            <HomeThreeSections
              onOpenSettings={() => setSettingsOpen(true)}
              regenerateEntry={regenerateEntry}
              onRegenerateEntryHandled={() => setRegenerateEntry(null)}
            />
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
