import { CheckCircle, Circle, AlertCircle, Loader2 } from "lucide-react";
import { useRecordingStore } from "@/stores/recording-store";
import { useSettingsStore } from "@/stores/settings-store";
import { STT_PROVIDERS } from "@/lib/constants";

interface Step {
  id: string;
  label: string;
  detail: string;
  status: "pending" | "active" | "done" | "error" | "skipped";
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatSpeechModelUsed(model: string): string {
  if (model === "universal-3-pro") return "Universal-3-Pro";
  if (model === "universal-3") return "Universal-3";
  if (model === "universal-2") return "Universal-2";
  return model;
}

export function PipelineIndicator() {
  const { state, duration, audioStats, chunksTotal, chunksCompleted, lastSTTProvider, lastSTTSpeechModelUsed } = useRecordingStore();
  const { autoCopyToClipboard, selectedModeId, modes, sttProvider, llmProvider, dualSTTEnabled, secondarySTTProvider } = useSettingsStore();

  const showPipeline = state !== "idle" && state !== "cancelled";
  if (!showPipeline) return null;

  const selectedMode = modes.find((m) => m.id === selectedModeId);
  const isRawMode = !selectedMode || selectedMode.id === "raw" || !selectedMode.systemPrompt;


  const stepFor = (id: string): Step["status"] => {
    switch (id) {
      case "recorded":
        if (["transcribing", "processing", "done", "error"].includes(state)) return "done";
        if (state === "recording") return "active";
        return "pending";

      case "optimized":
        if (!audioStats || audioStats.saved_percent < 5) return "skipped";
        if (["processing", "done", "error"].includes(state)) return "done";
        if (state === "transcribing") return "done";
        return "pending";

      case "transcribing":
        if (state === "processing" || state === "done") return "done";
        if (state === "error") return "error";
        if (state === "transcribing") return "active";
        return "pending";

      case "processing":
        if (!dualSTTEnabled && isRawMode) return "skipped";
        if (state === "done") return "done";
        if (state === "error") return "error";
        if (state === "processing") return "active";
        return "pending";

      case "done":
        if (state === "done") return "done";
        if (state === "error") return "error";
        return "pending";

      default:
        return "pending";
    }
  };

  const getDetail = (id: string): string => {
    switch (id) {
      case "recorded":
        return duration > 0 ? formatDuration(duration) : "";
      case "optimized":
        if (!audioStats || audioStats.saved_percent < 5) return "";
        return `${audioStats.original_duration}s → ${audioStats.processed_duration}s (saved ${audioStats.saved_percent}%)`;
      case "transcribing":
        if (dualSTTEnabled && state !== "done") {
          return `${sttProvider} + ${secondarySTTProvider}`;
        }
        if (chunksTotal > 1 && state !== "done") {
          return `${sttProvider} • Chunk ${chunksCompleted}/${chunksTotal}`;
        }
        if (state === "done" && lastSTTProvider) {
          const providerName = STT_PROVIDERS.find((p) => p.id === lastSTTProvider)?.name ?? lastSTTProvider;
          if (lastSTTProvider === "assemblyai" && lastSTTSpeechModelUsed) {
            return `${providerName} (${formatSpeechModelUsed(lastSTTSpeechModelUsed)})`;
          }
          return providerName;
        }
        return sttProvider;
      case "processing":
        if (!dualSTTEnabled && isRawMode) return "Skipped";
        if (dualSTTEnabled) return `Merge + ${selectedMode?.name || "Mode"} • ${llmProvider}`;
        return `${selectedMode?.name || "Mode"} • ${llmProvider}`;
      case "done":
        if (state === "done") return autoCopyToClipboard ? "Copied to clipboard ✓" : "Complete ✓";
        return "";
      default:
        return "";
    }
  };

  const stepDefs = [
    { id: "recorded", label: "Recorded" },
    { id: "optimized", label: "Optimized" },
    { id: "transcribing", label: dualSTTEnabled ? "Transcribing A+B" : "Transcribing" },
    { id: "processing", label: dualSTTEnabled ? "Merge + Process" : "Processing" },
    { id: "done", label: "Done" },
  ];

  const visibleSteps = stepDefs
    .map((def) => ({
      id: def.id,
      label: def.label,
      detail: getDetail(def.id),
      status: stepFor(def.id),
    }))
    .filter((s) => s.status !== "skipped");

  return (
    <div className="flex items-center gap-1 flex-wrap mt-2 px-1">
      {visibleSteps.map((step, i) => (
        <div key={step.id} className="flex items-center gap-1">
          <div className="flex items-center gap-1">
            {step.status === "done" ? (
              <CheckCircle className="h-3.5 w-3.5 text-green-500 shrink-0" />
            ) : step.status === "active" ? (
              <Loader2 className="h-3.5 w-3.5 text-blue-400 animate-spin shrink-0" />
            ) : step.status === "error" ? (
              <AlertCircle className="h-3.5 w-3.5 text-red-500 shrink-0" />
            ) : (
              <Circle className="h-3.5 w-3.5 text-muted-foreground/40 shrink-0" />
            )}
            <div className="flex flex-col">
              <span
                className={`text-xs leading-tight ${
                  step.status === "done"
                    ? "text-green-500"
                    : step.status === "active"
                    ? "text-blue-400 font-medium"
                    : step.status === "error"
                    ? "text-red-500"
                    : "text-muted-foreground/50"
                }`}
              >
                {step.label}
              </span>
              {step.detail && (
                <span className="text-[10px] text-muted-foreground/60 leading-tight max-w-[120px] truncate">
                  {step.detail}
                </span>
              )}
            </div>
          </div>
          {i < visibleSteps.length - 1 && (
            <span className="text-muted-foreground/30 text-xs mx-0.5">→</span>
          )}
        </div>
      ))}
    </div>
  );
}
