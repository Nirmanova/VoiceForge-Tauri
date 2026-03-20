import { useRecordingStore } from "@/stores/recording-store";
import { Mic, Check, AlertCircle, XCircle, Headphones, Sparkles } from "lucide-react";

const stateConfig = {
  idle: { icon: Mic, label: "Ready", color: "text-muted-foreground" },
  recording: { icon: Mic, label: "Recording", color: "text-recording" },
  transcribing: { icon: Headphones, label: "Transcribing...", color: "text-processing" },
  processing: { icon: Sparkles, label: "Processing...", color: "text-processing" },
  done: { icon: Check, label: "Done", color: "text-success" },
  error: { icon: AlertCircle, label: "Error", color: "text-destructive" },
  cancelled: { icon: XCircle, label: "Cancelled", color: "text-muted-foreground" },
};

export function StatusIndicator() {
  const state = useRecordingStore((s) => s.state);
  const duration = useRecordingStore((s) => s.duration);
  const error = useRecordingStore((s) => s.error);

  const config = stateConfig[state] || stateConfig.idle;
  const Icon = config.icon;
  const isAnimating = state === "recording" || state === "transcribing" || state === "processing";

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="flex items-center gap-2">
      <div className={`flex items-center gap-1.5 ${config.color}`}>
        <Icon className={`h-4 w-4 ${isAnimating ? "animate-pulse" : ""}`} />
        <span className="text-sm font-medium">{config.label}</span>
      </div>
      {state === "recording" && (
        <span className="text-xs text-muted-foreground font-mono">
          {formatDuration(duration)}
        </span>
      )}
      {state === "error" && error && (
        <span className="text-xs text-destructive truncate max-w-[400px]" title={error}>{error}</span>
      )}
    </div>
  );
}
