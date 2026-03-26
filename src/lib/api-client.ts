import { isNativeApp, nativeAPI } from "./native-api";
import type { PrismFlags } from "@/types";

// ── Request abort manager ────────────────────────────────────────────
let _activeController: AbortController | null = null;

/** Abort any in-flight STT or LLM request. Call on Cancel or component unmount. */
export function abortActiveRequest(): void {
  if (_activeController) {
    _activeController.abort(new DOMException("Request cancelled", "AbortError"));
    _activeController = null;
  }
}

/** Check if an error is from an intentional abort (cancel or superseded request). */
export function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message))) return true;
  return false;
}

/** Check if an error is a timeout (not a user cancel). */
export function isTimeoutError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "TimeoutError") return true;
  if (err instanceof Error && /timed?\s*out/i.test(err.message)) return true;
  return false;
}

/** Create a new AbortSignal for the next request. Cancels previous request.
 *  If timeoutMs is provided, auto-aborts after that duration with a TimeoutError. */
function newSignal(timeoutMs?: number): AbortSignal {
  abortActiveRequest();
  _activeController = new AbortController();
  if (timeoutMs && timeoutMs > 0) {
    const ctrl = _activeController;
    setTimeout(() => {
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort(new DOMException("Request timed out", "TimeoutError"));
      }
    }, timeoutMs);
  }
  return _activeController.signal;
}

function getApiBase(): string | Promise<string> {
  if (isNativeApp()) {
    const api = nativeAPI();
    if (api?.getBackendPort) {
      return api.getBackendPort().then((port) => `http://127.0.0.1:${port}/api`);
    }
  }
  return "/api";
}

async function base(): Promise<string> {
  const b = getApiBase();
  return typeof b === "string" ? b : await b;
}

/** Get API base URL (for draft pipeline and other callers that need the base). */
export async function getApiBaseUrl(): Promise<string> {
  return base();
}

export async function getModelsStatus(): Promise<Record<string, unknown>> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/stt/models-status`);
  if (!res.ok) throw new Error(`Models status failed: ${res.status}`);
  return res.json();
}

export interface LLMResult {
  processed_text: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
  fallback?: boolean;
}

export interface STTResult {
  transcript: string;
  segments?: any[];
  speakers?: string[];
  confidence?: number;
  audio_stats?: {
    original_duration: number;
    processed_duration: number;
    saved_percent: number;
    warning?: string;
  };
  chunks_processed?: number;
  /** AssemblyAI: which model was used (e.g. universal-3-pro, universal-2) */
  speech_model_used?: string;
}

export async function checkHealth(): Promise<{ status: string }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/health`);
  if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
  return res.json();
}

// ── History (backend SQLite + FTS5) ────────────────────────────────────────

export interface HistoryEntryApi {
  id: string;
  timestamp: string;
  duration: number;
  sttProvider: string;
  sttModel: string;
  llmProvider: string;
  llmModel: string;
  mode: string;
  rawTranscript: string;
  processedText: string;
  audio_file_path?: string;
  dualSTT?: { primaryProvider: string; secondaryProvider: string; primaryTranscript: string; secondaryTranscript: string };
}

export async function getHistoryApi(q: string = "", limit: number = 50): Promise<HistoryEntryApi[]> {
  const apiBase = await base();
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  params.set("limit", String(limit));
  const res = await fetch(`${apiBase}/history?${params}`);
  if (!res.ok) throw new Error(`History API error ${res.status}`);
  return res.json();
}

export async function addHistoryApi(entry: {
  processed_text: string;
  raw_transcript?: string;
  mode?: string;
  stt_provider?: string;
  stt_provider_b?: string;
  llm_provider?: string;
  llm_model?: string;
  duration_ms?: number;
  audio_file_path?: string;
  token_prompt?: number;
  token_completion?: number;
  confidence?: number;
  dual_stt?: { primaryProvider: string; secondaryProvider: string; primaryTranscript: string; secondaryTranscript: string };
}): Promise<number> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/history`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
  if (!res.ok) throw new Error(`History add failed ${res.status}`);
  const j = await res.json();
  return j.id ?? 0;
}

export async function deleteHistoryApi(id: number | string): Promise<void> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/history/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`History delete failed ${res.status}`);
}

export async function clearHistoryApi(): Promise<number> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/history`, { method: "DELETE" });
  if (!res.ok) throw new Error(`History clear failed ${res.status}`);
  const j = await res.json();
  return j.deleted ?? 0;
}

export async function saveCorrectionApi(
  original: string,
  corrected: string,
  manual: boolean = false,
): Promise<{ promoted?: string }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/corrections`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ original, corrected, manual }),
  });
  if (!res.ok) throw new Error(`Correction save failed ${res.status}`);
  return res.json();
}

export async function getCorrectionsApi(): Promise<Array<{ wrong: string; correct: string; count: number }>> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/corrections`);
  if (!res.ok) throw new Error(`Corrections fetch failed ${res.status}`);
  return res.json();
}

export async function deleteCorrectionApi(word: string): Promise<void> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/corrections/${encodeURIComponent(word)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`Correction delete failed ${res.status}`);
}

export async function resetCorrectionsApi(): Promise<number> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/corrections/reset`, { method: "POST" });
  if (!res.ok) throw new Error(`Corrections reset failed ${res.status}`);
  const j = await res.json();
  return j.deleted ?? 0;
}

export async function cleanupHistoryApi(retentionDays: number): Promise<number> {
  if (retentionDays <= 0) return 0;
  const apiBase = await base();
  const res = await fetch(`${apiBase}/history/cleanup?retention_days=${retentionDays}`, { method: "POST" });
  if (!res.ok) throw new Error(`History cleanup failed ${res.status}`);
  const j = await res.json();
  return j.deleted ?? 0;
}

export interface TranscribeOptions {
  skipAbort?: boolean;
  userSystemPrompt?: string;
  /** Extra PRISM system appendix (Settings → Prompts). */
  prismInstructions?: string;
  /** User-edited mode instructions (Settings → Modes). When set, PRISM prefers this over built-in MODE_DEFINITIONS. */
  modeSystemPrompt?: string;
  domain?: string;
  screenContext?: Record<string, unknown>;
  postProcessing?: boolean;
  llmProvider?: string;
  llmModel?: string;
  llmApiKey?: string;
  mode?: string;
  /** When true with dual STT, skip waiting on secondary if primary transcript is non-empty (faster, less merge). */
  dualSttPrimaryOnly?: boolean;
  /** Granular PRISM component toggles (which prompt blocks to include/exclude). */
  prismFlags?: PrismFlags;
}

async function invokeStreamOnComplete(
  onComplete: (transcript: string, isRaw: boolean, mergeText?: string) => void | Promise<void>,
  transcript: string,
  isRaw: boolean,
  label: string,
  mergeText?: string,
): Promise<void> {
  try {
    await Promise.resolve(onComplete(transcript, isRaw, mergeText));
  } catch (err) {
    console.error(`[VoiceForge] ${label} onComplete failed:`, err);
    throw err;
  }
}

export async function transcribe(
  audioBlob: Blob,
  provider: string,
  model: string,
  language: string,
  apiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 60,
  sttHintPrompt: string = "",
  options?: TranscribeOptions
): Promise<STTResult> {
  const formData = new FormData();
  formData.append("audio", audioBlob, audioBlob.type.includes("wav") ? "recording.wav" : "recording.webm");
  formData.append("provider", provider);
  formData.append("model", model);
  formData.append("language", language);
  formData.append("api_key", apiKey);
  formData.append("dictionary", JSON.stringify(dictionary));
  formData.append("timeout", String(timeout));
  formData.append("stt_hint_prompt", sttHintPrompt);
  formData.append("user_system_prompt", options?.userSystemPrompt ?? "");
  formData.append("prism_instructions", options?.prismInstructions ?? "");
  formData.append("domain", options?.domain ?? "general");
  formData.append("screen_context", JSON.stringify(options?.screenContext ?? {}));
  formData.append("post_processing", String(options?.postProcessing ?? true));
  formData.append("llm_provider", options?.llmProvider ?? "groq");
  formData.append("llm_model", options?.llmModel ?? "");
  formData.append("llm_api_key", options?.llmApiKey ?? "");
  formData.append("mode", options?.mode ?? "auto");
  formData.append("mode_system_prompt", options?.modeSystemPrompt ?? "");
  formData.append("prism_flags", JSON.stringify(options?.prismFlags ?? {}));

  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/stt/transcribe`, {
      method: "POST",
      body: formData,
      ...(options?.skipAbort ? {} : { signal: newSignal((timeout + 30) * 1000) }),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`Transcription timed out after ${timeout + 30}s. Check your internet connection or try a different provider.`);
    }
    console.error("[Debug] Fetch failed:", err);
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `STT API error ${res.status}`);
  }

  return res.json();
}

/**
 * Two-stage streaming transcription.
 * - onRaw(raw) fires after STT completes (~0.5-2s): show raw text immediately
 * - onComplete(transcript, isRaw) fires after PRISM polishing: update to final text
 * Only the final PRISM result should be pasted/saved — raw is widget-only preview.
 */
export async function transcribeStream(
  audioBlob: Blob,
  provider: string,
  model: string,
  language: string,
  apiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 60,
  sttHintPrompt: string = "",
  options: TranscribeOptions | undefined,
  onRaw: (raw: string, meta: { confidence?: number; speakers?: string[]; speechModelUsed?: string }) => void,
  onComplete: (transcript: string, isRaw: boolean) => void | Promise<void>,
): Promise<void> {
  const formData = new FormData();
  formData.append("audio", audioBlob, audioBlob.type.includes("wav") ? "recording.wav" : "recording.webm");
  formData.append("provider", provider);
  formData.append("model", model);
  formData.append("language", language);
  formData.append("api_key", apiKey);
  formData.append("dictionary", JSON.stringify(dictionary));
  formData.append("timeout", String(timeout));
  formData.append("stt_hint_prompt", sttHintPrompt);
  formData.append("user_system_prompt", options?.userSystemPrompt ?? "");
  formData.append("prism_instructions", options?.prismInstructions ?? "");
  formData.append("domain", options?.domain ?? "general");
  formData.append("screen_context", JSON.stringify(options?.screenContext ?? {}));
  formData.append("post_processing", String(options?.postProcessing ?? true));
  formData.append("llm_provider", options?.llmProvider ?? "groq");
  formData.append("llm_model", options?.llmModel ?? "");
  formData.append("llm_api_key", options?.llmApiKey ?? "");
  formData.append("mode", options?.mode ?? "auto");
  formData.append("mode_system_prompt", options?.modeSystemPrompt ?? "");
  formData.append("prism_flags", JSON.stringify(options?.prismFlags ?? {}));

  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/stt/transcribe-stream`, {
      method: "POST",
      body: formData,
      ...(options?.skipAbort ? {} : { signal: newSignal((timeout + 30) * 1000) }),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`Transcription timed out after ${timeout + 30}s. Check your internet connection or try a different provider.`);
    }
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `STT stream error ${res.status}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body from transcribe-stream");
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event.stage === "error") {
          throw new Error(event.error || "Transcription stream error");
        }
        if (event.stage === "transcribed") {
          onRaw(event.raw ?? "", {
            confidence: event.confidence,
            speakers: event.speakers,
            speechModelUsed: event.speech_model_used,
          });
        }
        if (event.stage === "complete") {
          await invokeStreamOnComplete(onComplete, event.transcript ?? "", event.raw === true, "transcribeStream");
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
  // Handle any remaining buffered line
  if (buffer.trim()) {
    try {
      const event = JSON.parse(buffer);
      if (event.stage === "error") throw new Error(event.error || "Transcription stream error");
      if (event.stage === "complete") {
        await invokeStreamOnComplete(onComplete, event.transcript ?? "", event.raw === true, "transcribeStream");
      }
    } catch (e) {
      if (e instanceof SyntaxError) return;
      throw e;
    }
  }
}

export async function processWithLLM(
  text: string,
  provider: string,
  model: string,
  systemPrompt: string,
  apiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 30
): Promise<LLMResult> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/llm/process`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      provider,
      model,
      system_prompt: systemPrompt,
      api_key: apiKey,
      dictionary,
      timeout,
    }),
    signal: newSignal(),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (body.fallback && body.processed_text) {
      return { processed_text: body.processed_text, usage: undefined, fallback: true };
    }
    throw new Error(body.error || `LLM API error ${res.status}`);
  }

  return res.json();
}

/**
 * Stream LLM response (Groq and Ollama). Calls onChunk(delta) for each piece; returns final { processed_text, usage }.
 * If backend sends `restored` (protected terms restored), onRestored(full) is called to replace the display.
 */
export async function processWithLLMStream(
  text: string,
  provider: string,
  model: string,
  systemPrompt: string,
  apiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }>,
  timeout: number,
  onChunk: (delta: string) => void,
  onRestored?: (full: string) => void
): Promise<LLMResult> {
  if (provider !== "groq" && provider !== "ollama" && provider !== "ollama_local") {
    return processWithLLM(text, provider, model, systemPrompt, apiKey, dictionary, timeout);
  }
  const apiBase = await base();
  const res = await fetch(`${apiBase}/llm/process-stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      provider,
      model,
      system_prompt: systemPrompt,
      api_key: apiKey,
      dictionary,
      timeout,
    }),
    signal: newSignal(),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `LLM stream error ${res.status}`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");
  const decoder = new TextDecoder();
  let buffer = "";
  let processedText = "";
  let usage: { prompt_tokens: number; completion_tokens: number } | undefined;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const data = JSON.parse(line);
        if (data.error) throw new Error(data.error);
        if (data.delta) {
          processedText += data.delta;
          onChunk(data.delta);
        }
        if (data.restored) {
          processedText = data.restored;
          onRestored?.(data.restored);
        }
        if (data.done && data.usage) {
          usage = {
            prompt_tokens: data.usage.prompt_tokens ?? 0,
            completion_tokens: data.usage.completion_tokens ?? 0,
          };
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
  if (buffer.trim()) {
    try {
      const data = JSON.parse(buffer);
      if (data.usage) usage = { prompt_tokens: data.usage.prompt_tokens ?? 0, completion_tokens: data.usage.completion_tokens ?? 0 };
    } catch {
      /* ignore */
    }
  }
  return { processed_text: processedText, usage };
}

export interface DualSTTResult {
  primary_transcript: string;
  secondary_transcript: string;
  primary_provider: string;
  secondary_provider: string;
  primary_error?: string;
  secondary_error?: string;
  primary_speech_model_used?: string;
  secondary_speech_model_used?: string;
  speakers?: string[];
  /** Consensus-merged transcript (when backend merge ran). */
  merged_transcript?: string;
  /** "fast_path" | "llm_merge" */
  merge_path?: string;
  merge_confidence?: number;
  sources_used?: string[];
  audio_stats?: {
    original_duration: number;
    processed_duration: number;
    saved_percent: number;
    warning?: string;
  };
}

export async function transcribeDual(
  audioBlob: Blob,
  primaryProvider: string,
  primaryModel: string,
  primaryLanguage: string,
  primaryApiKey: string,
  secondaryProvider: string,
  secondaryModel: string,
  secondaryLanguage: string,
  secondaryApiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 60,
  sttHintPrompt: string = "",
  options?: TranscribeOptions
): Promise<DualSTTResult> {
  const formData = new FormData();
  formData.append("audio", audioBlob, audioBlob.type.includes("wav") ? "recording.wav" : "recording.webm");
  formData.append("primary_provider", primaryProvider);
  formData.append("primary_model", primaryModel);
  formData.append("primary_language", primaryLanguage);
  formData.append("primary_api_key", primaryApiKey);
  formData.append("secondary_provider", secondaryProvider);
  formData.append("secondary_model", secondaryModel);
  formData.append("secondary_language", secondaryLanguage);
  formData.append("secondary_api_key", secondaryApiKey);
  formData.append("dictionary", JSON.stringify(dictionary));
  formData.append("timeout", String(timeout));
  formData.append("stt_hint_prompt", sttHintPrompt);
  formData.append("user_system_prompt", options?.userSystemPrompt ?? "");
  formData.append("prism_instructions", options?.prismInstructions ?? "");
  formData.append("domain", options?.domain ?? "general");
  formData.append("screen_context", JSON.stringify(options?.screenContext ?? {}));
  formData.append("post_processing", String(options?.postProcessing ?? true));
  formData.append("llm_provider", options?.llmProvider ?? "groq");
  formData.append("llm_model", options?.llmModel ?? "");
  formData.append("llm_api_key", options?.llmApiKey ?? "");
  formData.append("mode", options?.mode ?? "auto");
  formData.append("mode_system_prompt", options?.modeSystemPrompt ?? "");
  formData.append("dual_stt_primary_only", String(options?.dualSttPrimaryOnly ?? false));
  formData.append("prism_flags", JSON.stringify(options?.prismFlags ?? {}));

  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/stt/transcribe-dual`, {
      method: "POST",
      body: formData,
      signal: newSignal((timeout + 30) * 1000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`Dual transcription timed out after ${timeout + 30}s. Check your internet connection or try a different provider.`);
    }
    console.error("[Debug] Fetch failed (dual):", err);
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Dual STT API error ${res.status}`);
  }

  return res.json();
}

/**
 * Streaming dual STT — progressive NDJSON events.
 * - onFirstDone: first provider's raw text (show as draft immediately)
 * - onTranscribed: both providers done (raw transcripts)
 * - onComplete: final merged/polished transcript
 */
export async function transcribeDualStream(
  audioBlob: Blob,
  primaryProvider: string,
  primaryModel: string,
  primaryLanguage: string,
  primaryApiKey: string,
  secondaryProvider: string,
  secondaryModel: string,
  secondaryLanguage: string,
  secondaryApiKey: string,
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 60,
  sttHintPrompt: string = "",
  options: TranscribeOptions | undefined,
  onFirstDone: (raw: string, meta: { provider: string; confidence?: number; speakers?: string[] }) => void,
  onTranscribed: (primary: string, secondary: string, meta: { primaryProvider: string; secondaryProvider: string; primaryError?: string; secondaryError?: string }) => void,
  onComplete: (transcript: string, isRaw: boolean, mergeText?: string) => void | Promise<void>,
): Promise<void> {
  const formData = new FormData();
  formData.append("audio", audioBlob, audioBlob.type.includes("wav") ? "recording.wav" : "recording.webm");
  formData.append("primary_provider", primaryProvider);
  formData.append("primary_model", primaryModel);
  formData.append("primary_language", primaryLanguage);
  formData.append("primary_api_key", primaryApiKey);
  formData.append("secondary_provider", secondaryProvider);
  formData.append("secondary_model", secondaryModel);
  formData.append("secondary_language", secondaryLanguage);
  formData.append("secondary_api_key", secondaryApiKey);
  formData.append("dictionary", JSON.stringify(dictionary));
  formData.append("timeout", String(timeout));
  formData.append("stt_hint_prompt", sttHintPrompt);
  formData.append("user_system_prompt", options?.userSystemPrompt ?? "");
  formData.append("prism_instructions", options?.prismInstructions ?? "");
  formData.append("domain", options?.domain ?? "general");
  formData.append("screen_context", JSON.stringify(options?.screenContext ?? {}));
  formData.append("post_processing", String(options?.postProcessing ?? true));
  formData.append("llm_provider", options?.llmProvider ?? "groq");
  formData.append("llm_model", options?.llmModel ?? "");
  formData.append("llm_api_key", options?.llmApiKey ?? "");
  formData.append("mode", options?.mode ?? "auto");
  formData.append("mode_system_prompt", options?.modeSystemPrompt ?? "");
  formData.append("dual_stt_primary_only", String(options?.dualSttPrimaryOnly ?? false));
  formData.append("prism_flags", JSON.stringify(options?.prismFlags ?? {}));

  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/stt/transcribe-dual-stream`, {
      method: "POST",
      body: formData,
      signal: newSignal((timeout + 30) * 1000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`Dual transcription timed out after ${timeout + 30}s. Check your internet connection or try a different provider.`);
    }
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Dual STT stream error ${res.status}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body from transcribe-dual-stream");
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event.stage === "error") {
          throw new Error(event.error || "Dual STT stream error");
        }
        if (event.stage === "first_done") {
          onFirstDone(event.raw ?? "", {
            provider: event.provider ?? "",
            confidence: event.confidence,
            speakers: event.speakers,
          });
        }
        if (event.stage === "transcribed") {
          onTranscribed(event.primary ?? "", event.secondary ?? "", {
            primaryProvider: event.primary_provider ?? "",
            secondaryProvider: event.secondary_provider ?? "",
            primaryError: event.primary_error,
            secondaryError: event.secondary_error,
          });
        }
        if (event.stage === "complete") {
          await invokeStreamOnComplete(onComplete, event.transcript ?? "", event.raw === true, "transcribeDualStream", event.merge_text);
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
  if (buffer.trim()) {
    try {
      const event = JSON.parse(buffer);
      if (event.stage === "error") throw new Error(event.error || "Dual STT stream error");
      if (event.stage === "complete") {
        await invokeStreamOnComplete(onComplete, event.transcript ?? "", event.raw === true, "transcribeDualStream", event.merge_text);
      }
    } catch (e) {
      if (e instanceof SyntaxError) return;
      throw e;
    }
  }
}

// ── Multi-STT ─────────────────────────────────────────────────────────────

export interface MultiSTTProviderConfig {
  provider: string;
  model: string;
  language: string;
  api_key: string;
}

export interface MultiSTTResultEntry {
  provider: string;
  transcript: string;
  error?: string;
  confidence?: number;
  speech_model_used?: string;
}

export interface MultiSTTResult {
  results: MultiSTTResultEntry[];
  merged_transcript: string;
  /** fast_path = deterministic merge; prism = LLM merge (matches backend). Omitted when raw-only response. */
  merge_path?: "fast_path" | "prism";
  merge_confidence?: number;
  sources_used?: string[];
  audio_stats?: {
    original_duration: number;
    processed_duration: number;
    saved_percent: number;
    warning?: string;
  };
}

export async function transcribeMulti(
  audioBlob: Blob,
  providers: MultiSTTProviderConfig[],
  dictionary: Array<{ word: string; pronunciation?: string; context?: string; category: string }> = [],
  timeout: number = 60,
  sttHintPrompt: string = "",
  options?: TranscribeOptions
): Promise<MultiSTTResult> {
  const formData = new FormData();
  formData.append("audio", audioBlob, audioBlob.type.includes("wav") ? "recording.wav" : "recording.webm");
  formData.append("providers_json", JSON.stringify(providers));
  formData.append("dictionary", JSON.stringify(dictionary));
  formData.append("timeout", String(timeout));
  formData.append("stt_hint_prompt", sttHintPrompt);
  formData.append("user_system_prompt", options?.userSystemPrompt ?? "");
  formData.append("prism_instructions", options?.prismInstructions ?? "");
  formData.append("domain", options?.domain ?? "general");
  formData.append("screen_context", JSON.stringify(options?.screenContext ?? {}));
  formData.append("post_processing", String(options?.postProcessing ?? true));
  formData.append("llm_provider", options?.llmProvider ?? "groq");
  formData.append("llm_model", options?.llmModel ?? "");
  formData.append("llm_api_key", options?.llmApiKey ?? "");
  formData.append("mode", options?.mode ?? "auto");
  formData.append("mode_system_prompt", options?.modeSystemPrompt ?? "");
  formData.append("dual_stt_primary_only", String(options?.dualSttPrimaryOnly ?? false));
  formData.append("prism_flags", JSON.stringify(options?.prismFlags ?? {}));

  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/stt/transcribe-multi`, {
      method: "POST",
      body: formData,
      signal: newSignal((timeout + 30) * 1000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new Error(`Multi-STT transcription timed out after ${timeout + 30}s. Check your internet connection or try a different provider.`);
    }
    console.error("[Debug] Fetch failed (multi):", err);
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Multi-STT API error ${res.status}`);
  }

  return res.json();
}

export async function analyzeContext(
  appName: string | null,
  windowTitle: string | null,
  isBrowser: boolean,
  imageBase64: string | null,
): Promise<{ screen_text: string; ocr_available: boolean; message?: string }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/context/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_name: appName,
      window_title: windowTitle,
      is_browser: isBrowser,
      image_base64: imageBase64,
    }),
  });
  if (!res.ok) {
    return { screen_text: "", ocr_available: false };
  }
  return res.json();
}

export async function testApiKey(
  provider: string,
  apiKey: string,
  type: "stt" | "llm"
): Promise<{ success: boolean; message: string }> {
  const apiBase = await base();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/test-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, api_key: apiKey, type }),
    });
  } catch (err) {
    throw new Error(
      "Could not reach the backend. Make sure the app is fully started and try again, or restart VoiceForge."
    );
  }
  const body = await res.json().catch(() => ({})) as { message?: string; error?: string };
  if (!res.ok) {
    throw new Error(body.message || body.error || `API error ${res.status}`);
  }
  return body as { success: boolean; message: string };
}

// ── Snippets (voice template insertion) ────────────────────────────────────

export interface Snippet {
  trigger: string;
  content: string;
}

export async function getSnippets(): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets`);
  if (!res.ok) throw new Error(`Snippets failed: ${res.status}`);
  return res.json();
}

export async function addSnippet(trigger: string, content: string): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trigger, content }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { detail?: string }).detail || `Add failed: ${res.status}`);
  }
  return res.json();
}

export async function updateSnippet(index: number, trigger: string, content: string): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets/${index}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trigger, content }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { detail?: string }).detail || `Update failed: ${res.status}`);
  }
  return res.json();
}

export async function deleteSnippet(index: number): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets/${index}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
  return res.json();
}

export async function testSnippets(text: string): Promise<{ original: string; expanded: string }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Test failed: ${res.status}`);
  return res.json();
}

export async function importSnippets(snippets: Snippet[]): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ snippets }),
  });
  if (!res.ok) throw new Error(`Import failed: ${res.status}`);
  return res.json();
}

export async function exportSnippets(): Promise<{ snippets: Snippet[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/snippets/export`);
  if (!res.ok) throw new Error(`Export failed: ${res.status}`);
  return res.json();
}

// ── Ollama model management ──────────────────────────────────────────

export async function getOllamaStatus(): Promise<{ available: boolean; models: string[] }> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/ollama/status`);
  if (!res.ok) return { available: false, models: [] };
  return res.json();
}

export async function pullOllamaModel(
  model: string,
  onProgress: (percent: number, status: string) => void,
): Promise<void> {
  const apiBase = await base();
  const res = await fetch(`${apiBase}/ollama/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });

  if (!res.ok) throw new Error(`Pull failed: ${res.status}`);
  if (!res.body) throw new Error("No response body for pull stream");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj.error) throw new Error(obj.error);

        const status = obj.status || "";
        let percent = 0;
        if (obj.total && obj.completed) {
          percent = Math.round((obj.completed / obj.total) * 100);
        } else if (status === "success") {
          percent = 100;
        }
        onProgress(percent, status);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("Pull failed")) throw e;
        // Skip malformed lines
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Command Mode
// ---------------------------------------------------------------------------

export interface CommandResult {
  result: string;
  command: string;
  success: boolean;
  error?: string;
}

export async function sendCommand(
  audioBlob: Blob,
  targetText: string,
  appContext: string,
  sttProvider: string,
  sttModel: string,
  sttLanguage: string,
  sttApiKey: string,
  llmProvider: string,
  llmModel: string,
  llmApiKey: string,
  timeout: number = 30,
): Promise<CommandResult> {
  const apiBase = await base();
  const fd = new FormData();
  fd.append("audio", audioBlob, "command.wav");
  fd.append("target_text", targetText);
  fd.append("app_context", appContext);
  fd.append("sample_rate", "16000");
  fd.append("stt_provider", sttProvider);
  fd.append("stt_model", sttModel);
  fd.append("stt_language", sttLanguage);
  fd.append("stt_api_key", sttApiKey);
  fd.append("llm_provider", llmProvider);
  fd.append("llm_model", llmModel);
  fd.append("llm_api_key", llmApiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), (timeout + 30) * 1000);

  try {
    const res = await fetch(`${apiBase}/command`, {
      method: "POST",
      body: fd,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Command endpoint returned ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

