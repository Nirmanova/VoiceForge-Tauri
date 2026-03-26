import { useCallback, useEffect, useRef } from "react";
import { useRecordingStore } from "@/stores/recording-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useHistoryStore } from "@/stores/history-store";
import { ProviderBar } from "@/components/provider-bar";
import { Waveform } from "@/components/waveform";
import { StatusIndicator } from "@/components/status-indicator";
import { PipelineIndicator } from "@/components/pipeline-indicator";
import {
  transcribe,
  transcribeStream,
  processWithLLM,
  transcribeDualStream,
  transcribeMulti,
  analyzeContext,
  abortActiveRequest,
  isAbortError,
  sendCommand,
  type MultiSTTProviderConfig,
  type TranscribeOptions,
  checkHealth,
} from "@/lib/api-client";
import { buildContextPrefix } from "@/lib/context-prompt";
import { STT_PROVIDERS, LLM_PROVIDERS, PRISM_MODE_PROMPTS, BUILTIN_MODE_IDS, DEFAULT_MODES } from "@/lib/constants";
import { matchesHotkey } from "@/lib/hotkey";
import { audioRefs, float32ChunksToWav } from "@/lib/audio-refs";
import { isNativeApp, nativeAPI } from "@/lib/native-api";
import { Mic, Square, Settings, Copy, Check, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { useState } from "react";
import { extractCorrections } from "@/lib/correction-diff";
import type { CorrectionSuggestion } from "@/types";
import { RegenerateDialog, type RegenerateOptions } from "@/components/regenerate-dialog";

/** True when STT will be followed by a PRISM LLM call (post-processing on + API key + not raw mode). */
function willRunPrismPolish(opts: TranscribeOptions): boolean {
  const mode = (opts.mode || "auto").toLowerCase();
  if (mode === "raw") return false;
  if (opts.postProcessing === false) return false;
  return Boolean((opts.llmApiKey || "").trim());
}

let _recordingMutex = false;
let _recordingMutexAt = 0; // timestamp when mutex was acquired
const RECORDING_MUTEX_TIMEOUT_MS = 5000; // auto-clear stale mutex after 5s
let _stopProcessingMutex = false;
let _stopProcessingMutexAt = 0; // timestamp when mutex was acquired
let _pendingStop = false; // true when stop event arrived before recording fully started
const STOP_PROCESSING_MUTEX_TIMEOUT_MS = 15000; // auto-clear stale mutex after 15s

/** Hide pill from the main window after success UI — avoids racing `finally` hide vs async `handleAutoCopy` re-showing the pill on WebView2. */
let _pillHideTimer: ReturnType<typeof setTimeout> | null = null;
const PILL_AUTO_HIDE_MS = 1500;

function scheduleFloatingPillHide() {
  if (!isNativeApp()) return;
  if (_pillHideTimer) clearTimeout(_pillHideTimer);
  _pillHideTimer = setTimeout(() => {
    _pillHideTimer = null;
    nativeAPI()?.hidePill?.();
  }, PILL_AUTO_HIDE_MS);
}

// ── Audio feedback tones (Web Audio API, no external files) ────────
// Shared AudioContext singleton — created on-demand and auto-closed
// after 60s of inactivity to save battery.
let _toneCtx: AudioContext | null = null;
let _toneIdleTimer: ReturnType<typeof setTimeout> | null = null;
const TONE_IDLE_TIMEOUT_MS = 60_000; // 60 seconds

function getToneContext(): AudioContext {
  if (!_toneCtx || _toneCtx.state === "closed") {
    _toneCtx = new AudioContext();
  }
  if (_toneCtx.state === "suspended") {
    _toneCtx.resume();
  }
  return _toneCtx;
}

function scheduleToneCtxClose(): void {
  if (_toneIdleTimer) clearTimeout(_toneIdleTimer);
  _toneIdleTimer = setTimeout(() => {
    if (_toneCtx && _toneCtx.state !== "closed") {
      _toneCtx.close();
      _toneCtx = null;
    }
  }, TONE_IDLE_TIMEOUT_MS);
}

// Warm up the tone context on the first user gesture (click/keydown)
// so it's already "running" when the first hotkey fires.
function _ensureToneCtxRunning() {
  try { getToneContext(); scheduleToneCtxClose(); } catch { /* non-fatal */ }
}
if (typeof window !== "undefined") {
  const _warmOnce = () => {
    _ensureToneCtxRunning();
    window.removeEventListener("click", _warmOnce);
    window.removeEventListener("keydown", _warmOnce);
  };
  window.addEventListener("click", _warmOnce, { once: true });
  window.addEventListener("keydown", _warmOnce, { once: true });
}

function playStartTone() {
  try {
    const ctx = getToneContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(440, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(880, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.15);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.15);
    scheduleToneCtxClose();
  } catch { /* non-fatal */ }
}

function playStopTone() {
  try {
    const ctx = getToneContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(440, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.15);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.15);
    scheduleToneCtxClose();
  } catch { /* non-fatal */ }
}

function playCompletionChime() {
  try {
    const ctx = getToneContext();
    // Two overlapping tones: C5 (523Hz) and E5 (659Hz)
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    const gain2 = ctx.createGain();
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc1.frequency.setValueAtTime(523, ctx.currentTime);
    osc2.frequency.setValueAtTime(659, ctx.currentTime);
    gain1.gain.setValueAtTime(0.2, ctx.currentTime);
    gain1.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.2);
    gain2.gain.setValueAtTime(0.2, ctx.currentTime);
    gain2.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.2);
    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.2);
    osc2.start(ctx.currentTime);
    osc2.stop(ctx.currentTime + 0.2);
    scheduleToneCtxClose();
  } catch { /* non-fatal */ }
}

// ── Pre-warm microphone + worklet for instant recording start ───────
// After the first recording, we keep mic stream + AudioContext + worklet
// loaded in the background so the next recording starts instantly.
// Auto-teardown after idle timeout (user-configurable, default 30s, 0 = disabled).
const PCM_SAMPLE_RATE = 16000;
let _warmStream: MediaStream | null = null;
let _warmAudioCtx: AudioContext | null = null;
let _warmWorkletReady = false;
let _warmIdleTimer: ReturnType<typeof setTimeout> | null = null;

function _getWarmIdleTimeoutMs(): number {
  const secs = useSettingsStore.getState().advancedSettings.micPreWarmSeconds ?? 30;
  return secs * 1000;
}

/** Recent successful checkHealth — skip blocking gate when user starts again soon. */
let _healthOkAt = 0;
const HEALTH_CACHE_MS = 30_000;

/** Called when App (or elsewhere) confirms backend is up — speeds first recording start. */
export function markBackendHealthOk(): void {
  _healthOkAt = Date.now();
}

function teardownWarmMic(): void {
  if (_warmStream) { _warmStream.getTracks().forEach(t => t.stop()); _warmStream = null; }
  if (_warmAudioCtx && _warmAudioCtx.state !== "closed") { _warmAudioCtx.close(); }
  _warmAudioCtx = null;
  _warmWorkletReady = false;
}

export async function warmUpMicrophone(): Promise<void> {
  try {
    const timeoutMs = _getWarmIdleTimeoutMs();
    // Pre-warming disabled (0 seconds) — tear down any existing warm refs
    if (timeoutMs <= 0) {
      teardownWarmMic();
      return;
    }

    // Don't re-warm if already warm and valid
    if (_warmStream?.active && _warmAudioCtx && _warmAudioCtx.state !== "closed" && _warmWorkletReady) {
      // Reset idle timer
      if (_warmIdleTimer) clearTimeout(_warmIdleTimer);
      _warmIdleTimer = setTimeout(teardownWarmMic, timeoutMs);
      return;
    }

    // Clean up stale warm refs
    teardownWarmMic();

    const audioSettings = useSettingsStore.getState().audioSettings;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: audioSettings.deviceId !== "default"
          ? { exact: audioSettings.deviceId }
          : undefined,
        noiseSuppression: audioSettings.noiseCancellation,
        echoCancellation: true,
        autoGainControl: true,
      },
    });

    const audioContext = new AudioContext({ sampleRate: PCM_SAMPLE_RATE });
    const workletUrl = new URL("audio/pcm-processor.worklet.js", window.location.href).href;
    await audioContext.audioWorklet.addModule(workletUrl);

    // Store warm refs — NOT connected yet, no data flows
    _warmStream = stream;
    _warmAudioCtx = audioContext;
    _warmWorkletReady = true;

    // Schedule auto-teardown after idle timeout
    if (_warmIdleTimer) clearTimeout(_warmIdleTimer);
    _warmIdleTimer = setTimeout(teardownWarmMic, timeoutMs);
  } catch {
    // Non-fatal — cold path will be used instead
    _warmStream = null;
    _warmAudioCtx = null;
    _warmWorkletReady = false;
  }
}

async function getPrismOptions(): Promise<TranscribeOptions> {
  const s = useSettingsStore.getState();
  const ctx = isNativeApp() ? await nativeAPI()?.getLastContext?.() : null;
  const llmProv = LLM_PROVIDERS.find((p) => p.id === s.llmProvider);
  const llmApiKey = llmProv ? (s.apiKeys[llmProv.apiKeyName as keyof typeof s.apiKeys] || "") : "";
  const mid = (s.selectedModeId || "auto").toLowerCase();
  const selectedMode = s.modes.find((m) => m.id === s.selectedModeId)
    ?? DEFAULT_MODES.find((m) => m.id === s.selectedModeId);
  let mode: string;
  if (mid === "raw") {
    mode = "raw";
  } else if (mid === "auto") {
    mode = "auto";
  } else if (BUILTIN_MODE_IDS.includes(mid as (typeof BUILTIN_MODE_IDS)[number])) {
    mode = mid;
  } else {
    mode = "custom";
  }
  const modePromptFromStore = (selectedMode?.systemPrompt || "").trim();
  const modeSystemPrompt =
    mode === "auto" || mode === "raw"
      ? ""
      : modePromptFromStore || PRISM_MODE_PROMPTS[mid] || "";
  if (mode === "custom" && !modeSystemPrompt) {
    console.warn("[VoiceForge] Custom mode selected but no system prompt found. Mode ID:", s.selectedModeId);
  }

  const flags = s.advancedSettings.prismFlags;
  const screenContext: Record<string, unknown> = {};
  if (ctx) {
    if (ctx.app) screenContext.app = ctx.app;
    // Suppress screenshot at frontend level when flag is off (avoids sending large base64)
    if (ctx.screen && flags?.screenshot !== false) screenContext.screen = ctx.screen;
    if (ctx.focusedField) screenContext.focusedField = ctx.focusedField;
    screenContext.capturedAt = ctx.capturedAt;
  }
  return {
    userSystemPrompt: s.userSystemPrompt,
    prismInstructions: s.prismInstructions,
    modeSystemPrompt,
    domain: s.selectedDomain,
    screenContext,
    postProcessing: s.postProcessingEnabled,
    llmProvider: s.llmProvider,
    llmModel: s.llmModel,
    llmApiKey: llmApiKey || undefined,
    mode,
    dualSttPrimaryOnly: Boolean(s.advancedSettings.dualSttPrimaryOnly),
    prismFlags: flags,
  };
}

/**
 * Retrieve captured context (app name, window title, optional OCR text)
 * and return a prompt prefix string.  Returns "" if context is disabled
 * or unavailable.
 */
async function getContextPrefixIfEnabled(sttLanguage?: string): Promise<string> {
  try {
    const s = useSettingsStore.getState();
    if (!s.advancedSettings.enableContext) return "";
    if (!isNativeApp()) return "";

    const ctx = await nativeAPI()?.getLastContext?.();
    if (!ctx?.app) return "";

    const lang = sttLanguage ?? s.sttLanguage;

    let screenText: string | null = null;

    if (
      ctx.screen?.imageBase64 &&
      s.advancedSettings.contextLevel !== "app-only"
    ) {
      try {
        const ocr = await analyzeContext(
          ctx.app.appName,
          ctx.app.windowTitle,
          ctx.app.isBrowser,
          ctx.screen.imageBase64,
        );
        if (ocr.screen_text) screenText = ocr.screen_text;
      } catch {
        /* OCR failure is non-fatal */
      }
    }

    return buildContextPrefix(ctx, screenText, lang);
  } catch {
    return "";
  }
}

interface FloatingWidgetProps {
  onOpenSettings: () => void;
  /** When set, load this history entry and open regenerate dialog */
  regenerateEntry?: import("@/types").HistoryEntry | null;
  onRegenerateEntryHandled?: () => void;
}

export function FloatingWidget({ onOpenSettings, regenerateEntry, onRegenerateEntryHandled }: FloatingWidgetProps) {
  const recStore = useRecordingStore();
  const recordingState = useRecordingStore((s) => s.state);
  const settings = useSettingsStore();
  const addHistory = useHistoryStore((s) => s.addEntry);
  const chunksRef = useRef<Float32Array[]>([]);
  const totalChunkSizeRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastLoudAtRef = useRef<number>(0);
  const stopRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const MAX_MEMORY_SIZE = 50 * 1024 * 1024; // 50MB
  const MAX_UPLOAD_SIZE = 100 * 1024 * 1024; // 100MB
  const recordingStartFocusRef = useRef<number>(0);
  const shouldAutoPasteRef = useRef<boolean>(false);
  /** Clipboard text for quick-correction flow (set from recording:start payload). */
  const voiceCorrectionOriginalRef = useRef<string | null>(null);
  /** Raw pasted at cursor before PRISM finishes; upgraded with Ctrl+Z + paste when polish returns. */
  const optimisticPasteSessionRef = useRef<{ active: boolean; raw: string }>({
    active: false,
    raw: "",
  });
  const originalTextRef = useRef<string>("");
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [pendingCorrections, setPendingCorrections] = useState<CorrectionSuggestion[]>([]);
  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false);
  const [regenerateFromEntry, setRegenerateFromEntry] = useState<import("@/types").HistoryEntry | null>(null);

  async function applyVoiceCorrectionIfNeeded(spokenRaw: string, polished: string): Promise<string> {
    const original = voiceCorrectionOriginalRef.current;
    if (original == null || !original.trim()) return polished;
    voiceCorrectionOriginalRef.current = null;
    const s = useSettingsStore.getState();
    const llmProv = LLM_PROVIDERS.find((p) => p.id === s.llmProvider);
    const apiKey = llmProv ? (s.apiKeys[llmProv.apiKeyName as keyof typeof s.apiKeys] || "") : "";
    if (!apiKey.trim()) {
      toast.warning("Add an LLM API key in Settings to use quick correction.");
      return polished;
    }
    const llmTimeout = s.advancedSettings.llmTimeout ?? s.advancedSettings.requestTimeout;
    const userMessage =
      `ORIGINAL TEXT (from clipboard, to replace):\n"""\n${original}\n"""\n\n` +
      `USER SPOKE (raw STT):\n"""\n${spokenRaw}\n"""\n\n` +
      `POLISHED TRANSCRIPT (reference):\n"""\n${polished}\n"""\n\n` +
      `Output ONLY the final text that should replace the original in the document. No quotes or explanation.`;
    const system =
      "You replace document text using spoken instructions. Prefer the polished transcript when it fixes unclear speech; " +
      "use spoken content for names and numbers when they clearly correct the original. Output nothing but the replacement text.";
    try {
      if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Correcting..." });
      const result = await processWithLLM(
        userMessage,
        s.llmProvider,
        s.llmModel,
        system,
        apiKey,
        s.dictionary,
        llmTimeout,
      );
      const out = result.processed_text?.trim();
      return out || polished;
    } catch (e) {
      console.error(e);
      toast.error("Quick correction failed; using transcript as-is.");
      return polished;
    }
  }

  async function tryOptimisticPasteAtCursor(raw: string): Promise<boolean> {
    if (!isNativeApp() || !raw.trim()) return false;
    const api = nativeAPI();
    if (!api?.pasteAtCursor) return false;
    const autoPasteMode = (await api.getSetting?.("desktop:autoPaste")) as string | undefined;
    if (autoPasteMode === "clipboard" || !shouldAutoPasteRef.current) return false;
    const { autoCopyToClipboard } = useSettingsStore.getState();
    try {
      const r = await api.pasteAtCursor(raw, autoCopyToClipboard, "optimistic");
      return Boolean(r?.success);
    } catch {
      return false;
    }
  }

  async function tryUpgradePolishedPaste(polished: string): Promise<boolean> {
    if (!isNativeApp() || !polished.trim()) return false;
    const api = nativeAPI();
    if (!api?.pasteAtCursor) return false;
    const autoPasteMode = (await api.getSetting?.("desktop:autoPaste")) as string | undefined;
    if (autoPasteMode === "clipboard" || !shouldAutoPasteRef.current) return false;
    const { autoCopyToClipboard } = useSettingsStore.getState();
    try {
      const r = await api.pasteAtCursor(polished, autoCopyToClipboard, "upgrade");
      return Boolean(r?.success);
    } catch {
      return false;
    }
  }

  async function finishElectronPasteFeedback(text: string) {
    if (!isNativeApp()) return;
    const api = nativeAPI();
    try {
      await api?.updatePillState?.({
        state: "done",
        text: text.slice(0, 40) + (text.length > 40 ? "..." : ""),
      });
    } catch {
      /* ignore */
    }
    if (useSettingsStore.getState().audioFeedbackEnabled) playCompletionChime();
    scheduleFloatingPillHide();
  }

  useEffect(() => {
    if (isNativeApp()) {
      nativeAPI()?.setRecordingState?.(recordingState === "recording");
    }
  }, [recordingState]);

  useEffect(() => {
    if (isNativeApp()) {
      const { enableContext, contextLevel } = useSettingsStore.getState().advancedSettings;
      nativeAPI()?.updateContextSettings?.({ enabled: enableContext, level: contextLevel });
    }
  }, [settings.advancedSettings.enableContext, settings.advancedSettings.contextLevel]);

  useEffect(() => {
    if (!regenerateEntry) return;
    recStore.setRawTranscript(regenerateEntry.rawTranscript);
    recStore.setProcessedText(regenerateEntry.processedText);
    recStore.setState("done");
    if (regenerateEntry.audio_file_path && isNativeApp()) {
      nativeAPI()?.readAudioFile?.(regenerateEntry.audio_file_path).then((buf) => {
        recStore.setAudioBlob(new Blob([buf], { type: "audio/wav" }));
      }).catch(() => { /* non-fatal */ });
    }
    setRegenerateFromEntry(regenerateEntry);
    setRegenerateDialogOpen(true);
    onRegenerateEntryHandled?.();
  }, [regenerateEntry]);

  const startRecording = useCallback(async (fromHotkeyExternal?: boolean) => {
    setIsEditing(false);
    setPendingCorrections([]);
    // Cancel any pending pill-hide timer from a previous recording cycle
    // so it doesn't fire mid-recording and hide the pill prematurely.
    if (_pillHideTimer) { clearTimeout(_pillHideTimer); _pillHideTimer = null; }
    // Auto-clear stale mutex (safety: if a previous start got stuck)
    if (_recordingMutex && Date.now() - _recordingMutexAt > RECORDING_MUTEX_TIMEOUT_MS) {
      console.warn("[VoiceForge] Recording mutex was stale (acquired %dms ago), clearing", Date.now() - _recordingMutexAt);
      _recordingMutex = false;
    }
    if (_recordingMutex) return;
    _recordingMutex = true;
    _recordingMutexAt = Date.now();
    optimisticPasteSessionRef.current = { active: false, raw: "" };
    const adv = useSettingsStore.getState().advancedSettings;
    if (adv.requirePipelineReady !== false) {
      const now = Date.now();
      if (now - _healthOkAt >= HEALTH_CACHE_MS) {
        try {
          await checkHealth();
          _healthOkAt = Date.now();
        } catch {
          _recordingMutex = false;
          toast.error("Backend is not ready. Wait for VoiceForge to finish starting.");
          recStore.setError("Backend unavailable");
          return;
        }
      }
    }
    // When called from Electron IPC hotkey, the tone was already played
    // in onStart before any async work. For in-window triggers (button
    // click, renderer keyboard shortcut), play it here.
    if (!fromHotkeyExternal && useSettingsStore.getState().audioFeedbackEnabled) playStartTone();
    if (!fromHotkeyExternal) shouldAutoPasteRef.current = false;
    const audioSettings = useSettingsStore.getState().audioSettings;
    try {
      // Cancel warm-up idle timer so it doesn't fire during recording
      if (_warmIdleTimer) { clearTimeout(_warmIdleTimer); _warmIdleTimer = null; }

      let stream: MediaStream;
      let audioContext: AudioContext;
      let workletNode: AudioWorkletNode;

      // Fast path: reuse pre-warmed mic stream + AudioContext + worklet
      if (_warmStream?.active && _warmAudioCtx && _warmAudioCtx.state !== "closed" && _warmWorkletReady) {
        stream = _warmStream;
        audioContext = _warmAudioCtx;
        workletNode = new AudioWorkletNode(audioContext, "pcm-processor");
        // Consume warm refs — will re-warm after this recording
        _warmStream = null;
        _warmAudioCtx = null;
        _warmWorkletReady = false;
      } else {
        // Cold path: first recording or warm refs expired
        // Clean up stale warm refs if any
        if (_warmStream) { _warmStream.getTracks().forEach(t => t.stop()); _warmStream = null; }
        if (_warmAudioCtx && _warmAudioCtx.state !== "closed") { _warmAudioCtx.close(); }
        _warmAudioCtx = null;
        _warmWorkletReady = false;

        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: audioSettings.deviceId !== "default"
              ? { exact: audioSettings.deviceId }
              : undefined,
            noiseSuppression: audioSettings.noiseCancellation,
            echoCancellation: true,
            autoGainControl: true,
          },
        });
        audioContext = new AudioContext({ sampleRate: PCM_SAMPLE_RATE });
        const workletUrl = new URL("audio/pcm-processor.worklet.js", window.location.href).href;
        await audioContext.audioWorklet.addModule(workletUrl);
        workletNode = new AudioWorkletNode(audioContext, "pcm-processor");
      }

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      chunksRef.current = [];
      totalChunkSizeRef.current = 0;
      workletNode.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
        if (e.data && e.data.byteLength > 0) {
          chunksRef.current.push(new Float32Array(e.data));
          totalChunkSizeRef.current += e.data.byteLength;
          if (totalChunkSizeRef.current > MAX_MEMORY_SIZE) {
            toast.warning("Recording is very large. Consider stopping soon.", { id: "large-recording", duration: 5000 });
          }
        }
      };
      source.connect(workletNode);

      audioRefs.workletNode = workletNode;
      audioRefs.audioContext = audioContext;
      audioRefs.analyserNode = analyser;
      audioRefs.stream = stream;
      recStore.setStartTime(Date.now());
      recordingStartFocusRef.current = Date.now();
      recStore.setState("recording");
      _recordingMutex = false;

      // If stop event arrived while we were setting up, stop immediately
      if (_pendingStop) {
        _pendingStop = false;
        stopRecordingRef.current?.();
        return;
      }

      // ── Real-time audio level → pill waveform ─────────────────────────
      try {
        audioCtxRef.current = audioContext;
        const levelAnalyser = audioContext.createAnalyser();
        levelAnalyser.fftSize = 256;
        levelAnalyser.smoothingTimeConstant = 0.6;
        source.connect(levelAnalyser);
        analyserRef.current = levelAnalyser;
        if (audioContext.state === "suspended") {
          await audioContext.resume();
        }

        const dataArray = new Uint8Array(levelAnalyser.frequencyBinCount);
        lastLoudAtRef.current = Date.now();
        levelIntervalRef.current = setInterval(() => {
          if (!analyserRef.current) return;
          analyserRef.current.getByteTimeDomainData(dataArray);
          let sumSq = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const v = (dataArray[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / dataArray.length);
          const level = Math.min(1, rms * 4);
          if (isNativeApp()) {
            nativeAPI()?.updatePillState?.({ state: "recording", level });
          }
          // Auto-stop on silence (Settings → Audio → Auto-stop on Silence)
          const { autoStopOnSilence, autoStopSeconds } = useSettingsStore.getState().audioSettings;
          const now = Date.now();
          const SILENCE_LEVEL_THRESHOLD = 0.06;
          if (autoStopOnSilence && autoStopSeconds > 0) {
            if (level >= SILENCE_LEVEL_THRESHOLD) {
              lastLoudAtRef.current = now;
            } else if (now - lastLoudAtRef.current >= autoStopSeconds * 1000) {
              stopRecordingRef.current?.();
            }
          }
        }, 150);
      } catch {
        // non-fatal: pill waveform stays as CSS animation fallback
      }

      const maxDuration = audioSettings.maxRecordingDuration;
      timerRef.current = setInterval(() => {
        const start = useRecordingStore.getState().startTime;
        if (start) {
          const elapsed = (Date.now() - start) / 1000;
          recStore.setDuration(elapsed);
          if (elapsed >= maxDuration) {
            stopRecording();
          }
        }
      }, 100);
    } catch (err: any) {
      _recordingMutex = false;
      toast.error("Microphone access denied. Please allow microphone access.");
      recStore.setError(err.message || "Failed to start recording");
    }
  }, []);

  const stopRecording = useCallback(async () => {
    if (_stopProcessingMutex) {
      // Auto-clear stale mutex after timeout (prevents deadlock if previous call errored)
      if (Date.now() - _stopProcessingMutexAt > STOP_PROCESSING_MUTEX_TIMEOUT_MS) {
        console.warn("[VoiceForge] _stopProcessingMutex was stale, auto-clearing");
        _stopProcessingMutex = false;
      } else {
        return;
      }
    }
    _stopProcessingMutex = true;
    _stopProcessingMutexAt = Date.now();
    if (useSettingsStore.getState().audioFeedbackEnabled) playStopTone();

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    // Tear down audio level sampling (analyser shares main audioContext)
    if (levelIntervalRef.current) {
      clearInterval(levelIntervalRef.current);
      levelIntervalRef.current = null;
    }
    if (analyserRef.current) {
      analyserRef.current.disconnect();
      analyserRef.current = null;
    }
    audioCtxRef.current = null;

    // 1. Stop mic tracks first — cuts new audio input but worklet still
    //    processes its final buffered quantum (~128 samples)
    if (audioRefs.stream) {
      audioRefs.stream.getTracks().forEach((t) => t.stop());
    }

    // 2. Wait one render quantum (~8ms at 16kHz) for worklet to flush
    //    its final buffer via postMessage. 5ms is usually enough fast-path.
    await new Promise(resolve => setTimeout(resolve, 5));

    // 3. Now safe to disconnect worklet and assemble WAV
    if (audioRefs.workletNode) {
      try {
        audioRefs.workletNode.disconnect();
        audioRefs.workletNode.port.close();
      } catch {
        /* ignore */
      }
      audioRefs.workletNode = null;
    }
    const audioBlob: Blob | null =
      chunksRef.current.length > 0
        ? float32ChunksToWav(chunksRef.current, PCM_SAMPLE_RATE)
        : null;
    if (audioBlob) recStore.setAudioBlob(audioBlob);

    if (audioRefs.audioContext) {
      audioRefs.audioContext.close();
    }

    audioRefs.analyserNode = null;
    _recordingMutex = false;

    // Pre-warm mic + worklet in background for the next recording (fire-and-forget)
    warmUpMicrophone().catch(() => {});

    console.log("[Debug] Audio blob size:", audioBlob?.size ?? 0, "type:", audioBlob?.type ?? "null");

    if (!audioBlob || audioBlob.size === 0) {
      recStore.setState("idle");
      if (isNativeApp()) {
        nativeAPI()?.hidePill?.();
      }
      _stopProcessingMutex = false;
      return;
    }

    if (audioBlob.size > MAX_UPLOAD_SIZE) {
      recStore.setError(
        `Recording too large (${(audioBlob.size / 1024 / 1024).toFixed(1)}MB). Maximum is 100MB.`
      );
      recStore.setState("error");
      toast.error("Recording too large to process. Please record a shorter clip.");
      _stopProcessingMutex = false;
      return;
    }

    // Always read settings fresh from the store so stale IPC callbacks
    // still pick up the user's current mode, provider, and API keys.
    const s = useSettingsStore.getState();



    // ==================== COMMAND MODE PATH ====================
    if (useRecordingStore.getState().mode === "command") {
      try {
        if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Command...", mode: "command" });
        recStore.setState("transcribing");

        const sttProvider = STT_PROVIDERS.find((p) => p.id === s.commandSttProvider);
        const sttApiKey = s.apiKeys[(sttProvider?.apiKeyName ?? "") as keyof typeof s.apiKeys] || "";
        const llmProv = LLM_PROVIDERS.find((p) => p.id === s.commandLlmProvider);
        const llmApiKey = llmProv ? (s.apiKeys[llmProv.apiKeyName as keyof typeof s.apiKeys] || "") : "";
        const targetText = useRecordingStore.getState().targetText;

        const commandResult = await sendCommand(
          audioBlob,
          targetText,
          "",  // app_context — could be enriched later
          s.commandSttProvider,
          s.commandSttModel,
          s.commandSttLanguage,
          sttApiKey,
          s.commandLlmProvider,
          s.commandLlmModel,
          llmApiKey,
        );

        if (!commandResult.success) {
          throw new Error(commandResult.error || "Command processing failed");
        }

        recStore.setRawTranscript(commandResult.command);
        recStore.setProcessedText(commandResult.result);
        recStore.setState("done");

        toast.success(`Command: "${commandResult.command.slice(0, 50)}"`);
        await handleAutoCopy(commandResult.result);
      } catch (err: any) {
        const msg = err.message || "Command mode failed";
        console.error("[VoiceForge] Command mode failed:", err);
        recStore.setError(msg);
        toast.error(msg);
        if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "error", message: msg });
      } finally {
        // Always reset mode back to dictation so the next hotkey press
        // starts clean (mirrors the ask-mode path which also resets).
        recStore.setMode("dictation");
        if (levelIntervalRef.current) {
          clearInterval(levelIntervalRef.current);
          levelIntervalRef.current = null;
        }
        audioCtxRef.current = null;
        _stopProcessingMutex = false;
        _recordingMutex = false;
      }
      return;
    }

    try {
      if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Transcribing..." });
      // ==================== DUAL STT PATH ====================
      if (s.dualSTTEnabled) {
        if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Transcribing..." });
        recStore.setState("transcribing");

        const primarySTT = STT_PROVIDERS.find((p) => p.id === s.sttProvider);
        const primaryApiKeyName = primarySTT?.apiKeyName as keyof typeof s.apiKeys;
        const primaryApiKey = s.apiKeys[primaryApiKeyName] || "";

        const secondarySTT = STT_PROVIDERS.find((p) => p.id === s.secondarySTTProvider);
        const secondaryApiKeyName = secondarySTT?.apiKeyName as keyof typeof s.apiKeys;
        const secondaryApiKey = s.apiKeys[secondaryApiKeyName] || "";

        if (primarySTT?.requiresApiKey && !primaryApiKey) {
          throw new Error(`No API key for ${primarySTT?.name}. Go to Settings → Providers.`);
        }
        if (secondarySTT?.requiresApiKey && !secondaryApiKey) {
          throw new Error(`No API key for ${secondarySTT?.name}. Go to Settings → Providers.`);
        }
        const sttTimeout = s.advancedSettings.sttTimeout ?? s.advancedSettings.requestTimeout;

        // ═══════════════════════════════════════════════════════════════════
        // MULTI-STT PATH (3+ providers)
        // ═══════════════════════════════════════════════════════════════════
        if (s.extraSTTProviders && s.extraSTTProviders.length > 0) {
          for (const extra of s.extraSTTProviders) {
            const def = STT_PROVIDERS.find((p) => p.id === extra.provider);
            if (!def?.requiresApiKey) {
              throw new Error(`Unsupported STT provider: ${extra.provider}. Use Settings → Providers.`);
            }
            const key = s.apiKeys[def.apiKeyName as keyof typeof s.apiKeys] || "";
            if (!key) {
              throw new Error(`No API key for ${def.name}. Go to Settings → Providers.`);
            }
          }

          const providerConfigs: MultiSTTProviderConfig[] = [
            {
              provider: s.sttProvider,
              model: s.sttModel,
              language: s.sttLanguage,
              api_key: primaryApiKey,
            },
            {
              provider: s.secondarySTTProvider,
              model: s.secondarySTTModel,
              language: s.secondarySTTLanguage,
              api_key: secondaryApiKey,
            },
            ...s.extraSTTProviders.map((extra) => {
              const def = STT_PROVIDERS.find((p) => p.id === extra.provider);
              return {
                provider: extra.provider,
                model: extra.model,
                language: extra.language,
                api_key: s.apiKeys[def?.apiKeyName as keyof typeof s.apiKeys] || "",
              };
            }),
          ];

          const prismOpts = await getPrismOptions();
          const multiResult = await transcribeMulti(
            audioBlob,
            providerConfigs,
            s.dictionary,
            sttTimeout,
            s.advancedSettings.sttHintPrompt ?? "",
            prismOpts,
          );

          if (multiResult.audio_stats) recStore.setAudioStats(multiResult.audio_stats);

          const successful = multiResult.results.filter((r) => r.transcript && !r.error);
          const failed = multiResult.results.filter((r) => r.error);
          failed.forEach((f) => toast.warning(`${f.provider} failed: ${f.error}`));

          if (successful.length === 0) {
            throw new Error("All STT providers failed.");
          }

          let mergedTranscript = multiResult.merged_transcript ?? "";
          if (!mergedTranscript.trim()) {
            throw new Error("No merged transcript from providers.");
          }

          const primaryResult = multiResult.results.find((r) => r.provider === s.sttProvider);
          const usedResult = primaryResult?.transcript ? primaryResult : successful[0];
          const usedConfig = providerConfigs.find((c) => c.provider === usedResult.provider);
          mergedTranscript = await applyVoiceCorrectionIfNeeded(usedResult.transcript, mergedTranscript);
          recStore.setRawTranscript(usedResult.transcript);
          recStore.setProcessedText(mergedTranscript);
          recStore.setLastSTT(usedResult.provider, usedConfig?.model ?? "", usedConfig?.language ?? "", usedResult.speech_model_used);
          recStore.setState("done");
          addHistoryEntry(usedResult.transcript, mergedTranscript);
          recStore.setLastDictationOutput(mergedTranscript);
          await handleAutoCopy(mergedTranscript);
          toast.success("Multi-STT complete!");
          return;
        }

        // ── Dual path (no extra providers) — streaming for progressive UI ──
        const llmProvider = LLM_PROVIDERS.find((p) => p.id === s.llmProvider);
        const llmApiKeyForMerge = llmProvider ? (s.apiKeys[llmProvider.apiKeyName as keyof typeof s.apiKeys] || "") : "";
        const prismOpts = await getPrismOptions();
        prismOpts.llmApiKey = llmApiKeyForMerge || prismOpts.llmApiKey;

        let dualPrimaryTranscript = "";
        let dualSecondaryTranscript = "";
        let dualPrimaryError: string | undefined;
        let dualSecondaryError: string | undefined;

        await transcribeDualStream(
          audioBlob,
          s.sttProvider,
          s.sttModel,
          s.sttLanguage,
          primaryApiKey,
          s.secondarySTTProvider,
          s.secondarySTTModel,
          s.secondarySTTLanguage,
          secondaryApiKey,
          s.dictionary,
          sttTimeout,
          s.advancedSettings.sttHintPrompt ?? "",
          prismOpts,
          // onFirstDone: show first provider's raw transcript as draft immediately
          (raw, meta) => {
            if (!raw.trim()) return;
            recStore.setRawTranscript(raw);
            recStore.setProcessedText(raw);
            recStore.setIsDraft(true);
            recStore.setState(willRunPrismPolish(prismOpts) ? "processing" : "done");
            if (meta.speakers?.length) recStore.setSpeakers(meta.speakers);
            if (meta.confidence != null) recStore.setConfidence(meta.confidence);
            if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Merging..." });
          },
          // onTranscribed: both providers done
          (primary, secondary, meta) => {
            dualPrimaryTranscript = primary;
            dualSecondaryTranscript = secondary;
            dualPrimaryError = meta.primaryError;
            dualSecondaryError = meta.secondaryError;
            recStore.setPrimaryTranscript(primary);
            recStore.setSecondaryTranscript(secondary);

            if (meta.primaryError && !primary) {
              toast.warning(`${primarySTT?.name} failed. Using ${secondarySTT?.name} only.`);
            } else if (meta.secondaryError && !secondary) {
              toast.warning(`${secondarySTT?.name} failed. Using ${primarySTT?.name} only.`);
            }
          },
          // onComplete: final merged/polished transcript
          async (transcript, _isRaw, mergeText) => {
            if (!transcript.trim()) {
              recStore.setError(
                dualPrimaryError || dualSecondaryError
                  ? `No transcript. ${primarySTT?.name}: ${dualPrimaryError || "empty"}. ${secondarySTT?.name}: ${dualSecondaryError || "empty"}.`
                  : "No speech detected. Try speaking clearly and avoid long pauses."
              );
              recStore.setState("idle");
              if (isNativeApp()) nativeAPI()?.hidePill?.();
              return;
            }
            const rawCombined = dualPrimaryTranscript || dualSecondaryTranscript || transcript;
            const finalText = await applyVoiceCorrectionIfNeeded(rawCombined, transcript);
            recStore.setRawTranscript(rawCombined);
            recStore.setProcessedText(finalText);
            if (mergeText) recStore.setMergeText(mergeText);
            recStore.setIsDraft(false);
            // Read fresh settings — this callback fires seconds after s was captured
            const freshS = useSettingsStore.getState();
            recStore.setLastSTT(freshS.sttProvider, freshS.sttModel, freshS.sttLanguage);
            recStore.setState("done");
            addHistoryEntry(rawCombined, finalText);
            recStore.setLastDictationOutput(finalText);
            toast.success("Dual STT complete!");
            await handleAutoCopy(finalText);
          },
        );
        return;
      }
      // ==================== END DUAL STT PATH ====================

      if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Transcribing..." });
      recStore.setState("transcribing");

      const sttProvider = STT_PROVIDERS.find((p) => p.id === s.sttProvider);
      const apiKeyName = sttProvider?.apiKeyName as keyof typeof s.apiKeys;
      const sttApiKey = s.apiKeys[apiKeyName] || "";

      if (sttProvider?.requiresApiKey && !sttApiKey) {
        throw new Error(`No API key set for ${sttProvider?.name || s.sttProvider}. Go to Settings → Providers.`);
      }
      const sttTimeout = s.advancedSettings.sttTimeout ?? s.advancedSettings.requestTimeout;

      const prismOpts = await getPrismOptions();
      const polishAfterStt = willRunPrismPolish(prismOpts);

      // Two-stage streaming: STT (onRaw) then PRISM (onComplete).
      await transcribeStream(
        audioBlob,
        s.sttProvider,
        s.sttModel,
        s.sttLanguage,
        sttApiKey,
        s.dictionary,
        sttTimeout,
        s.advancedSettings.sttHintPrompt ?? "",
        prismOpts,
        // onRaw: STT complete — show immediately as draft; paste raw at cursor while PRISM runs (desktop)
        (raw, meta) => {
          if (!raw.trim()) return; // ignore empty (will error properly in onComplete)
          recStore.setRawTranscript(raw);
          recStore.setProcessedText(raw);
          { const cs = useSettingsStore.getState(); recStore.setLastSTT(cs.sttProvider, cs.sttModel, cs.sttLanguage, meta.speechModelUsed); }
          if (meta.speakers?.length) recStore.setSpeakers(meta.speakers);
          if (meta.confidence != null) recStore.setConfidence(meta.confidence);
          recStore.setIsDraft(true);  // shows "Polishing..." badge, locks editing
          // Stay in "processing" while PRISM runs so the widget shows a polish stage, not only the pill.
          recStore.setState(polishAfterStt ? "processing" : "done");
          if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Polishing..." });
          void (async () => {
            if (!polishAfterStt) return;
            const qc = voiceCorrectionOriginalRef.current;
            if (qc != null && qc.trim() !== "") return;
            const ok = await tryOptimisticPasteAtCursor(raw);
            if (ok) optimisticPasteSessionRef.current = { active: true, raw };
          })();
        },
        // onComplete: PRISM done — update to polished text, then paste/save
        async (transcript, _isRaw) => {
          const sess = optimisticPasteSessionRef.current;
          optimisticPasteSessionRef.current = { active: false, raw: "" };
          if (!transcript.trim()) {
            recStore.setError("No speech detected. Try speaking clearly and avoid long pauses.");
            recStore.setState("idle");
            if (isNativeApp()) nativeAPI()?.hidePill?.();
            return;
          }
          const raw = useRecordingStore.getState().rawTranscript || transcript;
          const finalText = await applyVoiceCorrectionIfNeeded(raw, transcript);
          recStore.setProcessedText(finalText);
          recStore.setIsDraft(false); // removes "Polishing..." badge, unlocks editing
          addHistoryEntry(raw, finalText);
          recStore.setLastDictationOutput(finalText);
          recStore.setState("done");
          toast.success("Transcription complete!");

          const usedOptimistic = sess.active && isNativeApp();

          if (usedOptimistic) {
            if (finalText !== sess.raw) {
              const upgraded = await tryUpgradePolishedPaste(finalText);
              if (!upgraded) {
                toast.warning("Polished text is on the clipboard — paste to replace the draft if needed.");
                try {
                  await nativeAPI()?.writeToClipboard?.(finalText);
                } catch {
                  /* ignore */
                }
              }
            }
            await finishElectronPasteFeedback(finalText);
            return;
          }

          await handleAutoCopy(finalText);
        },
      ).catch((err: any) => {
        optimisticPasteSessionRef.current = { active: false, raw: "" };
        recStore.setIsDraft(false);
        throw err;
      });
    } catch (err: any) {
      abortActiveRequest();
      if (isAbortError(err)) {
        console.warn("[VoiceForge] Request aborted:", err);
        recStore.setState("idle");
        if (isNativeApp()) nativeAPI()?.hidePill?.();
        return;
      }
      const msg = err.message || "Processing failed";
      console.error("[VoiceForge] Transcription failed:", err);
      recStore.setError(msg);
      toast.error(msg);
      if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "error", message: msg });
    } finally {
      if (levelIntervalRef.current) {
        clearInterval(levelIntervalRef.current);
        levelIntervalRef.current = null;
      }
      audioCtxRef.current = null;
      _stopProcessingMutex = false;
      _recordingMutex = false;
      // Do not hide the pill here: it races async handleAutoCopy + updatePillState ("done"),
      // which can reshow the WebView. Hide is scheduled from handleAutoCopy after success.
    }
  }, []);

  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  const handleAutoCopy = async (text: string) => {
    const { autoCopyToClipboard } = useSettingsStore.getState();
    console.log("[VoiceForge] handleAutoCopy called", { autoCopyToClipboard, hasText: !!text, length: text?.length, shouldAutoPaste: shouldAutoPasteRef.current });
    if (!text || text.trim() === "") {
      console.warn("[VoiceForge] handleAutoCopy skipped: no text");
      return;
    }

    if (isNativeApp()) {
      const api = nativeAPI();
      try {
        const autoPasteMode = (await api?.getSetting?.("desktop:autoPaste")) as string | undefined;
        const wantCursorPaste = autoPasteMode !== "clipboard"; // "cursor" or undefined = try paste
        const shouldPaste = wantCursorPaste && shouldAutoPasteRef.current;
        console.log("[VoiceForge] handleAutoCopy Electron path, shouldAutoPasteRef =", shouldAutoPasteRef.current, "autoPasteMode =", autoPasteMode, "autoCopyToClipboard =", autoCopyToClipboard);

        if (shouldPaste && api?.pasteAtCursor) {
          try {
            const result = await api.pasteAtCursor(text, autoCopyToClipboard);
            console.log("[VoiceForge] handleAutoCopy pasteAtCursor result", result);
          } catch (pasteErr) {
            console.error("[VoiceForge] handleAutoCopy pasteAtCursor threw", pasteErr);
          }
        } else if (autoCopyToClipboard) {
          if (api?.writeToClipboard) {
            try {
              await api.writeToClipboard(text);
            } catch (clipErr) {
              console.warn("[VoiceForge] handleAutoCopy writeToClipboard failed", clipErr);
            }
          } else {
            try {
              await navigator.clipboard.writeText(text);
            } catch (clipErr) {
              console.warn("[VoiceForge] handleAutoCopy renderer clipboard failed", clipErr);
            }
          }
        }

        try {
          await api?.updatePillState?.({ state: "done", text: text.slice(0, 40) + (text.length > 40 ? "..." : "") });
        } catch {}
      } finally {
        if (useSettingsStore.getState().audioFeedbackEnabled) playCompletionChime();
        scheduleFloatingPillHide();
      }
      return;
    }

    if (!autoCopyToClipboard) {
      if (useSettingsStore.getState().audioFeedbackEnabled) playCompletionChime();
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      if (useSettingsStore.getState().audioFeedbackEnabled) playCompletionChime();
    } catch (err) {
      console.error("[VoiceForge] handleAutoCopy error", err);
      toast.error("Failed to copy to clipboard.");
    }
  };

  const buildSystemPrompt = (modeSystemPrompt: string): string => {
    const { accentNormalizationEnabled, accentNormalizationPrompt } =
      useSettingsStore.getState().advancedSettings;
    if (
      !accentNormalizationEnabled ||
      !accentNormalizationPrompt?.trim()
    ) {
      return modeSystemPrompt;
    }
    if (modeSystemPrompt?.trim()) {
      return accentNormalizationPrompt.trimEnd() + "\n\n" + modeSystemPrompt;
    }
    return accentNormalizationPrompt;
  };

  const addHistoryEntry = async (raw: string, processed: string) => {
    const { saveAudioInHistory } = useSettingsStore.getState();
    const state = useRecordingStore.getState();
    const settingsState = useSettingsStore.getState();

    const entry: any = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      duration: state.duration,
      sttProvider: settingsState.sttProvider,
      sttModel: settingsState.sttModel,
      llmProvider: settingsState.llmProvider,
      llmModel: settingsState.llmModel,
      mode: settingsState.selectedModeId,
      rawTranscript: raw,
      processedText: processed,
      speakers: state.speakers,
      confidence: state.confidence ?? undefined,
    };

    if (state.tokenUsage) {
      entry.tokenUsage = state.tokenUsage;
    }

    if (settingsState.dualSTTEnabled && state.primaryTranscript && state.secondaryTranscript) {
      entry.dualSTT = {
        primaryProvider: settingsState.sttProvider,
        secondaryProvider: settingsState.secondarySTTProvider,
        primaryTranscript: state.primaryTranscript,
        secondaryTranscript: state.secondaryTranscript,
      };
    }

    if (saveAudioInHistory && state.audioBlob && isNativeApp()) {
      try {
        const buf = await state.audioBlob.arrayBuffer();
        const filename = `recording_${Date.now()}.webm`;
        const filePath = await nativeAPI()?.saveAudioFile(buf, filename);
        if (filePath) (entry as any).audio_file_path = filePath;
      } catch { /* non-fatal */ }
    }

    if (isNativeApp()) {
      import("@/lib/api-client").then(({ addHistoryApi }) => {
        addHistoryApi({
          processed_text: processed,
          raw_transcript: raw || undefined,
          mode: settingsState.selectedModeId,
          stt_provider: settingsState.sttProvider || undefined,
          stt_provider_b: settingsState.dualSTTEnabled ? settingsState.secondarySTTProvider : undefined,
          llm_provider: settingsState.llmProvider || undefined,
          duration_ms: state.duration ? Math.round(state.duration * 1000) : undefined,
          audio_file_path: (entry as any).audio_file_path || undefined,
          token_prompt: state.tokenUsage?.prompt_tokens,
          token_completion: state.tokenUsage?.completion_tokens,
          confidence: state.confidence ?? undefined,
          dual_stt: (entry as any).dualSTT,
        })
          .then((id) => {
            if (id) (entry as any).id = String(id);
            addHistory(entry);
          })
          .catch(() => { /* non-fatal */ });
      }).catch(() => addHistory(entry));
    } else {
      addHistory(entry);
    }
  };

  const handleReprocess = useCallback(async (opts?: RegenerateOptions & { audioFilePath?: string }) => {
    const storeState = useRecordingStore.getState();
    let { rawTranscript, audioBlob, lastSTTProvider, lastSTTModel, lastSTTLanguage } = storeState;

    if (opts?.audioFilePath && isNativeApp()) {
      try {
        const buf = await nativeAPI()!.readAudioFile!(opts.audioFilePath);
        audioBlob = new Blob([buf], { type: "audio/wav" });
      } catch (err: any) {
        toast.error("Could not load audio: " + (err?.message || "Unknown error"));
        return;
      }
    }

    if (!rawTranscript && !audioBlob) {
      toast.error("No previous recording to reprocess");
      return;
    }

    const s = useSettingsStore.getState();
    const sttOverride = opts?.sttOverride;
    const llmOverride = opts?.llmOverride;

    const sttProvider = sttOverride?.provider ?? s.sttProvider;
    const sttModel = sttOverride?.model ?? s.sttModel;
    const sttLanguage = sttOverride?.language ?? s.sttLanguage;
    const llmProvider = llmOverride?.provider ?? s.llmProvider;
    const llmModel = llmOverride?.model ?? s.llmModel;

    const sttChanged =
      audioBlob &&
      (sttProvider !== lastSTTProvider || sttModel !== lastSTTModel || sttLanguage !== lastSTTLanguage);

    const sttTimeout = s.advancedSettings.sttTimeout ?? s.advancedSettings.requestTimeout;
    const llmTimeout = s.advancedSettings.llmTimeout ?? s.advancedSettings.requestTimeout;
    let currentRawTranscript = rawTranscript;

    if (sttChanged && audioBlob) {
      recStore.setState("transcribing");
      try {
        const sttProv = STT_PROVIDERS.find((p) => p.id === sttProvider);
        const apiKeyName = sttProv?.apiKeyName as keyof typeof s.apiKeys;
        const sttApiKey = s.apiKeys[apiKeyName] || "";

        if (sttProv?.requiresApiKey && !sttApiKey) {
          throw new Error(`No API key for ${sttProv?.name || sttProvider}`);
        }
        const prismOpts = await getPrismOptions();
        const sttResult = await transcribe(
          audioBlob,
          sttProvider,
          sttModel,
          sttLanguage,
          sttApiKey,
          s.dictionary,
          sttTimeout,
          s.advancedSettings.sttHintPrompt ?? "",
          prismOpts,
        );

        if (sttResult.audio_stats) {
          recStore.setAudioStats(sttResult.audio_stats);
        }

        const finalTranscript = sttResult.transcript ?? "";
        if (!finalTranscript.trim()) {
          throw new Error("No speech detected in this recording.");
        }
        recStore.setRawTranscript(finalTranscript);
        recStore.setProcessedText(finalTranscript);
        recStore.setLastSTT(sttProvider, sttModel, sttLanguage, sttResult.speech_model_used);
        recStore.setState("done");
        addHistoryEntry(finalTranscript, finalTranscript);
        await handleAutoCopy(finalTranscript);
        toast.success("Re-transcription complete!");
        return;
      } catch (err: any) {
        if (isAbortError(err)) {
          recStore.setState("idle");
          return;
        }
        recStore.setError(err.message || "Re-transcription failed");
        toast.error(err.message || "Re-transcription failed");
        return;
      }
    }

    const selectedMode = s.modes.find((m) => m.id === s.selectedModeId);

    const modePrompt = selectedMode?.systemPrompt || PRISM_MODE_PROMPTS[selectedMode?.id ?? ""] || "";
    const useRaw = !selectedMode || selectedMode.id === "raw" || selectedMode.id === "auto" || !modePrompt;

    if (useRaw) {
      recStore.setProcessedText(currentRawTranscript);
      recStore.setState("done");
      addHistoryEntry(currentRawTranscript, currentRawTranscript);
      await handleAutoCopy(currentRawTranscript);
      toast.success("Reprocessed (raw mode)");
      return;
    }

    if (isNativeApp()) nativeAPI()?.updatePillState?.({ state: "processing", step: "Optimising..." });
    recStore.setState("processing");

    try {
      const reprocessCtx = await getContextPrefixIfEnabled();
      const llmProv = LLM_PROVIDERS.find((p) => p.id === llmProvider);
      const llmApiKeyName = llmProv?.apiKeyName as keyof typeof s.apiKeys;
      const llmApiKey = s.apiKeys[llmApiKeyName] || "";

      const result = await processWithLLM(
        currentRawTranscript,
        llmProvider,
        llmModel,
        buildSystemPrompt(reprocessCtx + modePrompt),
        llmApiKey,
        s.dictionary,
        llmTimeout
      );

      if (result.fallback) {
        toast.warning("Post-processing failed. Showing raw transcript instead.");
      }

      if (result.usage) {
        recStore.setTokenUsage(result.usage);
      }

      recStore.setProcessedText(result.processed_text);
      recStore.setState("done");
      await handleAutoCopy(result.processed_text);
      if (!result.fallback) {
        toast.success("Reprocessed successfully!");
      }
    } catch (err: any) {
      if (isAbortError(err)) {
        recStore.setState("idle");
        return;
      }
      recStore.setError(err.message || "Reprocessing failed");
      toast.error(err.message || "Reprocessing failed");
    }
  }, []);

  const toggleRecording = useCallback(() => {
    const currentState = useRecordingStore.getState().state;
    if (currentState === "recording") {
      stopRecording();
    } else if (currentState === "idle" || currentState === "done" || currentState === "error" || currentState === "cancelled") {
      recStore.reset();
      startRecording();
    }
  }, [startRecording, stopRecording]);

  const cycleMode = useCallback(() => {
    const { modes, selectedModeId, setSelectedMode } = useSettingsStore.getState();
    const currentIndex = modes.findIndex((m) => m.id === selectedModeId);
    const nextIndex = (currentIndex + 1) % modes.length;
    const nextMode = modes[nextIndex];
    setSelectedMode(nextMode.id);
    toast.info(`Mode: ${nextMode.icon} ${nextMode.name}`, { duration: 1500 });
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    const api = nativeAPI();
    const onStart = async (payload?: unknown) => {
      _pendingStop = false;
      const state = useRecordingStore.getState().state;
      if (state === "recording") return;
      let wasFocused = true;
      let quickCorrection = false;
      let isAskStart = false;
      let isCommandStart = false;
      if (typeof payload === "boolean") {
        wasFocused = payload;
        voiceCorrectionOriginalRef.current = null;
      } else if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        const o = payload as {
          wasFocused?: boolean;
          correctionOriginal?: string;
          commandMode?: boolean;
          askMode?: boolean;
          targetText?: string;
        };
        if (typeof o.wasFocused === "boolean") wasFocused = o.wasFocused;
        if (o.askMode) {
          isAskStart = true;
          recStore.reset();
          recStore.setMode("ask");
          voiceCorrectionOriginalRef.current = null;
        } else if (o.commandMode) {
          isCommandStart = true;
          // Command Mode: set mode and target text, skip quick correction
          recStore.reset();
          recStore.setMode("command");
          const capturedText = (typeof o.targetText === "string" && o.targetText.trim()) ? o.targetText.trim() : "";
          recStore.setTargetText(capturedText || useRecordingStore.getState().lastDictationOutput || "");
          voiceCorrectionOriginalRef.current = null;
        } else if (typeof o.correctionOriginal === "string" && o.correctionOriginal.trim()) {
          voiceCorrectionOriginalRef.current = o.correctionOriginal.trim();
          quickCorrection = true;
        } else {
          voiceCorrectionOriginalRef.current = null;
        }
      } else {
        voiceCorrectionOriginalRef.current = null;
      }
      // Reset store BEFORE reading mode so we never see stale state from a
      // previous command/ask invocation.  Command and ask paths already called
      // reset+setMode above, so the guard keeps their freshly-set mode intact.
      if (!isCommandStart && !isAskStart) recStore.reset();
      // Derive mode from the PAYLOAD flags, not from stale store state.
      // This guarantees each hotkey press determines its own mode fresh.
      const isCommandMode = isCommandStart;
      const isAskMode = isAskStart;
      // Auto-paste at cursor only when the target app likely has focus: global hotkey while
      // VoiceForge main window was NOT focused (wasFocused === false), or quick-correction/command-mode.
      // In-app recording keeps this false so we do not paste using a stale external HWND.
      shouldAutoPasteRef.current = quickCorrection || isCommandMode || wasFocused === false;
      recordingStartFocusRef.current = Date.now();
      // Play start tone IMMEDIATELY on hotkey — before any async work.
      // This gives the user instant audible feedback.
      if (useSettingsStore.getState().audioFeedbackEnabled) playStartTone();
      if (isCommandMode) {
        nativeAPI()?.updatePillState?.({ state: "recording", duration: 0, mode: "command" });
      }
      startRecording(wasFocused === false);
    };
    const onStop = () => {
      if (useRecordingStore.getState().state === "recording") {
        stopRecording();
      } else {
        _pendingStop = true;
      }
    };
    const onCancel = () => {
      const state = useRecordingStore.getState().state;
      if (state === "transcribing" || state === "processing") {
        voiceCorrectionOriginalRef.current = null;
        abortActiveRequest();
        recStore.setMode("dictation");
        recStore.setState("cancelled");
        return;
      }
      if (state === "recording") {
        voiceCorrectionOriginalRef.current = null;
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (levelIntervalRef.current) {
          clearInterval(levelIntervalRef.current);
          levelIntervalRef.current = null;
        }
        if (analyserRef.current) {
          analyserRef.current.disconnect();
          analyserRef.current = null;
        }
        audioCtxRef.current = null;
        if (audioRefs.workletNode) {
          try {
            audioRefs.workletNode.disconnect();
            audioRefs.workletNode.port.close();
          } catch {
            /* ignore */
          }
          audioRefs.workletNode = null;
        }
        if (audioRefs.audioContext) {
          audioRefs.audioContext.close();
        }
        audioRefs.analyserNode = null;
        recStore.setMode("dictation");
        recStore.setState("cancelled");
      }
    };
    const onCycle = () => {
      cycleMode();
      const { modes, selectedModeId } = useSettingsStore.getState();
      const m = modes.find((x) => x.id === selectedModeId);
      if (m) nativeAPI()?.updatePillState?.({ state: "info", text: `Mode: ${m.name}` });
    };
    const onReprocess = () => {
      console.log("[VoiceForge] Renderer received 'reprocess' IPC event");
      const state = useRecordingStore.getState().state;
      const hasTranscript = useRecordingStore.getState().rawTranscript.length > 0;
      if (hasTranscript && state !== "recording" && state !== "transcribing" && state !== "processing") {
        console.log("[VoiceForge] Renderer calling handleReprocess()");
        handleReprocess();
      } else {
        console.log("[VoiceForge] Reprocess skipped: hasTranscript=", hasTranscript, "state=", state);
      }
    };
    const onDualSTTToggle = () => {
      useSettingsStore.getState().toggleDualSTT();
      const enabled = useSettingsStore.getState().dualSTTEnabled;
      nativeAPI()?.updatePillState?.({ state: "info", text: enabled ? "Dual STT: ON" : "Dual STT: OFF" });
    };
    api?.on?.("recording:start", onStart as (...args: unknown[]) => void);
    api?.on?.("recording:stop", onStop as (...args: unknown[]) => void);
    api?.on?.("recording:cancel", onCancel);
    api?.on?.("mode:cycle", onCycle);
    api?.on?.("reprocess", onReprocess);
    api?.on?.("dualSTT:toggle", onDualSTTToggle);
    return () => {
      api?.off?.("recording:start", onStart as (...args: unknown[]) => void);
      api?.off?.("recording:stop", onStop as (...args: unknown[]) => void);
      api?.off?.("recording:cancel", onCancel);
      api?.off?.("mode:cycle", onCycle);
      api?.off?.("reprocess", onReprocess);
      api?.off?.("dualSTT:toggle", onDualSTTToggle);
    };
  }, [startRecording, stopRecording, cycleMode, handleReprocess, abortActiveRequest]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((window as Window & { __VF_HOTKEY_CAPTURE_ACTIVE?: boolean }).__VF_HOTKEY_CAPTURE_ACTIVE) {
        return;
      }
      const hotkeys = useSettingsStore.getState().hotkeys;

      // Cancel recording: always process in renderer (Escape can't be a global shortcut in Electron)
      if (matchesHotkey(e, hotkeys.cancelRecording)) {
        e.preventDefault();
        abortActiveRequest();
        // Always reset mode to dictation on cancel — prevents stale mode
        // from leaking into the next recording session.
        if (curMode !== "dictation") {
          useRecordingStore.getState().setMode("dictation");
        }
        if (state === "recording") {
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          if (levelIntervalRef.current) {
            clearInterval(levelIntervalRef.current);
            levelIntervalRef.current = null;
          }
          if (analyserRef.current) {
            analyserRef.current.disconnect();
            analyserRef.current = null;
          }
          audioCtxRef.current = null;
          if (audioRefs.workletNode) {
            try {
              audioRefs.workletNode.disconnect();
              audioRefs.workletNode.port.close();
            } catch {
              /* ignore */
            }
            audioRefs.workletNode = null;
          }
          if (audioRefs.stream) {
            audioRefs.stream.getTracks().forEach((t) => t.stop());
          }
          if (audioRefs.audioContext) {
            audioRefs.audioContext.close();
          }
          audioRefs.analyserNode = null;
          recStore.setState("cancelled");
          if (isNativeApp()) nativeAPI()?.hidePill?.();
          setTimeout(() => recStore.setState("idle"), 1500);
        }
        return;
      }

      if (isNativeApp()) return;
      // Other hotkeys in Electron are handled by main process global shortcuts

      if (matchesHotkey(e, hotkeys.toggleRecording)) {
        e.preventDefault();
        toggleRecording();
        return;
      }

      if (matchesHotkey(e, hotkeys.cycleMode)) {
        e.preventDefault();
        const currentState = useRecordingStore.getState().state;
        if (currentState === "recording" || currentState === "transcribing" || currentState === "processing") {
          return;
        }
        cycleMode();
        return;
      }

      if (matchesHotkey(e, hotkeys.reprocess)) {
        e.preventDefault();
        const currentState = useRecordingStore.getState().state;
        const hasTranscript = useRecordingStore.getState().rawTranscript.length > 0;
        if (hasTranscript && currentState !== "recording" && currentState !== "transcribing" && currentState !== "processing") {
          handleReprocess();
        }
        return;
      }

    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [toggleRecording, cycleMode, handleReprocess]);

  const handleCopy = () => {
    const text = recStore.processedText || recStore.rawTranscript;
    if (text) {
      navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Copied to clipboard!");
    }
  };

  const handleEditStart = () => {
    const currentText = recStore.processedText || recStore.rawTranscript;
    if (!currentText || recStore.state === "recording") return;
    originalTextRef.current = currentText;
    setEditText(currentText);
    setIsEditing(true);
    setPendingCorrections([]);
  };

  const handleEditSave = () => {
    if (!isEditing) return;
    setIsEditing(false);
    const corrections = extractCorrections(originalTextRef.current, editText);
    if (corrections.length > 0) {
      setPendingCorrections(corrections);
    }
    if (editText !== originalTextRef.current) {
      recStore.setProcessedText(editText);
      navigator.clipboard.writeText(editText).catch(() => {});
    }
  };

  const handleLearnCorrection = (correction: CorrectionSuggestion) => {
    const { addDictionaryEntry, dictionary } = useSettingsStore.getState();
    const alreadyExists = dictionary.some(
      d => d.word.toLowerCase() === correction.corrected.toLowerCase()
    );
    if (alreadyExists) {
      toast.info(`"${correction.corrected}" is already in your dictionary.`);
    } else {
      addDictionaryEntry({
        id: crypto.randomUUID(),
        word: correction.corrected,
        pronunciation: correction.original || undefined,
        context: "Auto-learned from correction",
        category: correction.category,
      });
      toast.success(`Learned "${correction.corrected}" — will recognize it next time.`);
    }
    setPendingCorrections(prev => prev.filter(c => c.corrected !== correction.corrected));
  };

  const handleDismissCorrections = () => setPendingCorrections([]);

  const borderClass =
    recStore.state === "recording"
      ? "recording-glow border-recording"
      : recStore.state === "transcribing" || recStore.state === "processing"
      ? "border-processing"
      : recStore.state === "done"
      ? "border-success"
      : "border-border";

  const hotkeys = settings.hotkeys;

  return (
    <div className={`glassmorphism rounded-xl border-2 ${borderClass} transition-all duration-300 w-full max-w-3xl mx-auto`}>
      {(recStore.state === "transcribing" || recStore.state === "processing") && (
        <div className="processing-shimmer absolute inset-0 rounded-xl pointer-events-none" />
      )}

      <div className="p-5 space-y-4 relative">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <ProviderBar />
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <label className="flex items-center gap-2 cursor-pointer min-w-0">
              <div className="w-8 flex justify-center shrink-0">
                <Switch
                  checked={settings.dualSTTEnabled}
                  onCheckedChange={settings.setDualSTTEnabled}
                  className="scale-75"
                  disabled={recStore.state === "recording" || recStore.state === "transcribing" || recStore.state === "processing"}
                />
              </div>
              <span className="text-xs text-muted-foreground">
                {settings.extraSTTProviders?.length ? "Multi-STT" : "Dual STT"}
              </span>
            </label>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="flex items-center gap-2 min-w-0 rounded-md hover:bg-accent transition-colors text-left"
                >
                  <div className="w-8 flex justify-center shrink-0">
                    <Settings className="h-4 w-4" />
                  </div>
                  <span className="text-xs text-muted-foreground">Settings</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>Open Settings</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setRegenerateDialogOpen(true)}
                  disabled={!recStore.rawTranscript.length || recStore.state === "recording" || recStore.state === "transcribing" || recStore.state === "processing"}
                  className="flex items-center gap-2 min-w-0 rounded-md hover:bg-accent transition-colors text-left disabled:opacity-50 disabled:pointer-events-none"
                >
                  <div className="w-8 flex justify-center shrink-0">
                    <RotateCcw className="h-4 w-4" />
                  </div>
                  <span className="text-xs text-muted-foreground">Regenerate</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>Regenerate with different models</TooltipContent>
            </Tooltip>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                onClick={toggleRecording}
                variant={recStore.state === "recording" ? "destructive" : "default"}
                size="sm"
                className="h-9 px-4"
                disabled={recStore.state === "transcribing" || recStore.state === "processing"}
              >
                {recStore.state === "recording" ? (
                  <>
                    <Square className="h-3.5 w-3.5 mr-1" />
                    Stop
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5 mr-1" />
                    Record
                  </>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {recStore.state === "recording" ? `Stop recording (${hotkeys.toggleRecording})` : `Start recording (${hotkeys.toggleRecording})`}
            </TooltipContent>
          </Tooltip>

          <div className="flex-1">
            <Waveform />
          </div>

          <StatusIndicator />
        </div>

        <PipelineIndicator />

        {((recStore.processedText || recStore.rawTranscript) && recStore.state !== "recording") || (recStore.state === "transcribing" || recStore.state === "processing") || recStore.state === "error" ? (
          <div className="mt-2 p-3 bg-secondary/50 rounded-lg" data-voiceforge="transcription-output">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground font-medium">
                  {recStore.state === "error" ? "Transcription failed" : recStore.processedText ? "Processed Output" : recStore.rawTranscript ? "Raw Transcript" : recStore.state === "transcribing" ? "Transcribing..." : "Processing..."}
                </span>
                {recStore.isDraft && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 bg-amber-500/10 border border-amber-500/20 rounded-full px-2 py-0.5 ml-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                    Refining...
                  </span>
                )}
                {recStore.tokenUsage && (
                  <span className="text-[10px] text-muted-foreground/60">
                    • {recStore.tokenUsage.prompt_tokens} in → {recStore.tokenUsage.completion_tokens} out tokens
                  </span>
                )}
              </div>
              {(recStore.processedText || recStore.rawTranscript) && recStore.state !== "error" && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2"
                onClick={handleCopy}
              >
                {copied ? (
                  <Check className="h-3 w-3 mr-1 text-success" />
                ) : (
                  <Copy className="h-3 w-3 mr-1" />
                )}
                <span className="text-xs">{copied ? "Copied" : "Copy"}</span>
              </Button>
              )}
            </div>
            {recStore.state === "error" && recStore.error ? (
              <p className="text-sm text-destructive whitespace-pre-wrap">
                {recStore.error}
              </p>
            ) : isEditing ? (
              <div className="space-y-2">
                <textarea
                  className="w-full text-sm bg-background border border-border rounded p-2 resize-none min-h-[60px] max-h-40 overflow-y-auto focus:outline-none focus:ring-1 focus:ring-primary"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleEditSave();
                    if (e.key === "Escape") { setIsEditing(false); }
                  }}
                />
                <div className="flex gap-2">
                  <Button size="sm" className="h-6 px-2 text-xs" onClick={handleEditSave}>
                    Save (Ctrl+Enter)
                  </Button>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs"
                    onClick={() => setIsEditing(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <p
                className="text-sm whitespace-pre-wrap max-h-40 overflow-y-auto cursor-text hover:bg-muted/30 rounded px-1 -mx-1 transition-colors"
                onClick={handleEditStart}
                title="Click to edit and teach VoiceForge"
              >
                {recStore.processedText || recStore.rawTranscript || (recStore.state === "transcribing" ? "Transcribing..." : recStore.state === "processing" ? "Processing..." : "")}
              </p>
            )}
            {pendingCorrections.length > 0 && (
              <div className="mt-2 p-2 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-amber-600">
                    💡 Learn from your corrections?
                  </span>
                  <button
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                    onClick={handleDismissCorrections}
                  >
                    Dismiss
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {pendingCorrections.map((c) => (
                    <button
                      key={c.corrected}
                      className="inline-flex items-center gap-1 text-xs bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 rounded-full px-2 py-0.5 transition-colors"
                      onClick={() => handleLearnCorrection(c)}
                      title={c.original ? `VoiceForge said "${c.original}"` : "New word to learn"}
                    >
                      + {c.corrected}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-muted-foreground mt-1">
                  Added words improve accuracy in future recordings.
                </p>
              </div>
            )}
            {/* Pipeline stages (shown when stages differ) */}
            {(recStore.primaryTranscript || recStore.rawTranscript !== recStore.processedText) && (
              <details className="mt-2">
                <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground select-none">
                  📋 Show pipeline stages
                </summary>
                <div className="mt-2 space-y-2">
                  {/* RAW — Primary STT */}
                  {recStore.primaryTranscript && (
                    <div>
                      <span className="text-[10px] font-medium text-blue-400 uppercase tracking-wide">
                        Raw — {STT_PROVIDERS.find((p) => p.id === settings.sttProvider)?.name ?? settings.sttProvider}
                      </span>
                      <p className="text-xs text-muted-foreground bg-muted/30 rounded p-1.5 mt-0.5 whitespace-pre-wrap">
                        {recStore.primaryTranscript}
                      </p>
                    </div>
                  )}
                  {/* RAW — Secondary STT */}
                  {recStore.secondaryTranscript && (
                    <div>
                      <span className="text-[10px] font-medium text-purple-400 uppercase tracking-wide">
                        Raw — {STT_PROVIDERS.find((p) => p.id === settings.secondarySTTProvider)?.name ?? settings.secondarySTTProvider}
                      </span>
                      <p className="text-xs text-muted-foreground bg-muted/30 rounded p-1.5 mt-0.5 whitespace-pre-wrap">
                        {recStore.secondaryTranscript}
                      </p>
                    </div>
                  )}
                  {/* Merge Pass — two-pass pipeline (word selection + merge) */}
                  {recStore.mergeText && (
                    <div>
                      <span className="text-[10px] font-medium text-amber-400 uppercase tracking-wide">
                        Merge Pass — {LLM_PROVIDERS.find((p) => p.id === settings.llmProvider)?.name ?? settings.llmProvider}
                      </span>
                      <p className="text-xs text-muted-foreground bg-muted/30 rounded p-1.5 mt-0.5 whitespace-pre-wrap">
                        {recStore.mergeText}
                      </p>
                    </div>
                  )}
                  {/* Format Pass — two-pass pipeline (mode formatting) */}
                  {recStore.processedText &&
                    recStore.processedText !== recStore.mergeText && (
                    <div>
                      <span className="text-[10px] font-medium text-green-400 uppercase tracking-wide">
                        Format Pass — {LLM_PROVIDERS.find((p) => p.id === settings.llmProvider)?.name ?? settings.llmProvider}
                      </span>
                      <p className="text-xs text-muted-foreground bg-muted/30 rounded p-1.5 mt-0.5 whitespace-pre-wrap">
                        {recStore.processedText}
                      </p>
                    </div>
                  )}
                  {/* Single STT: LLM output (no merge pass) */}
                  {!recStore.mergeText && recStore.processedText &&
                    recStore.processedText !== recStore.rawTranscript && (
                    <div>
                      <span className="text-[10px] font-medium text-green-400 uppercase tracking-wide">
                        LLM — {LLM_PROVIDERS.find((p) => p.id === settings.llmProvider)?.name ?? settings.llmProvider}
                      </span>
                      <p className="text-xs text-muted-foreground bg-muted/30 rounded p-1.5 mt-0.5 whitespace-pre-wrap">
                        {recStore.processedText}
                      </p>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        ) : null}
      </div>

      <RegenerateDialog
        open={regenerateDialogOpen}
        onOpenChange={(open) => {
          setRegenerateDialogOpen(open);
          if (!open) setRegenerateFromEntry(null);
        }}
        hasAudio={!!(recStore.audioBlob || regenerateFromEntry?.audio_file_path)}
        hasRawTranscript={!!recStore.rawTranscript.length}
        currentSttProvider={settings.sttProvider}
        currentSttModel={settings.sttModel}
        currentSttLanguage={settings.sttLanguage}
        currentLlmProvider={settings.llmProvider}
        currentLlmModel={settings.llmModel}
        onRegenerate={async (opts) => {
          await handleReprocess({
            ...opts,
            audioFilePath: opts?.audioFilePath ?? regenerateFromEntry?.audio_file_path,
          });
        }}
        fromEntry={regenerateFromEntry}
      />
    </div>
  );
}
