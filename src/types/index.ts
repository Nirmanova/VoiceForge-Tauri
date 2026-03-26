export interface Mode {
  id: string;
  name: string;
  icon: string;
  systemPrompt: string;
  isBuiltIn: boolean;
  voiceCommandsEnabled?: boolean;
}

export interface DictionaryEntry {
  id: string;
  word: string;
  pronunciation?: string;
  context?: string;
  category: "name" | "technical" | "acronym" | "jargon";
}

export interface CorrectionSuggestion {
  original: string;   // what VoiceForge said
  corrected: string;  // what the user typed instead
  category: DictionaryEntry["category"];
}

export interface HistoryEntry {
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
  audioBlob?: string;
  audio_file_path?: string;
  speakers?: string[];
  tokenUsage?: { prompt_tokens: number; completion_tokens: number };
  confidence?: number | null;
  dualSTT?: {
    primaryProvider: string;
    secondaryProvider: string;
    primaryTranscript: string;
    secondaryTranscript: string;
  };
}

export type RecordingState =
  | "idle"
  | "recording"
  | "transcribing"
  | "processing"
  | "done"
  | "error"
  | "cancelled";

export interface STTProvider {
  id: string;
  name: string;
  models: STTModel[];
  languages: Language[];
  requiresApiKey: boolean;
  apiKeyName: string;
  note?: string;
}

export interface STTModel {
  id: string;
  name: string;
}

export interface LLMProvider {
  id: string;
  name: string;
  models: LLMModel[];
  requiresApiKey: boolean;
  apiKeyName: string;
}

export interface LLMModel {
  id: string;
  name: string;
}

export interface Language {
  code: string;
  name: string;
}

export interface TranscribeRequest {
  audio_path: string;
  provider: string;
  model: string;
  language: string;
  api_key: string;
  dictionary?: DictionaryEntry[];
}

export interface TranscribeResponse {
  transcript: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  speakers?: string[];
  confidence?: number;
}

export interface LLMProcessRequest {
  text: string;
  provider: string;
  model: string;
  system_prompt: string;
  api_key: string;
  dictionary?: DictionaryEntry[];
}

export interface LLMProcessResponse {
  processed_text: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

export interface ApiKeys {
  sarvam: string;
  elevenlabs: string;
  openai: string;
  gemini: string;
  groq: string;
  anthropic: string;
  assemblyai: string;
  ollama: string;
  deepgram: string;
  perplexity: string;
}

export interface AudioSettings {
  deviceId: string;
  noiseCancellation: boolean;
  autoStopOnSilence: boolean;
  autoStopSeconds: number;
  maxRecordingDuration: number;
  enhanceAudioQuality: boolean;
  silenceRemovalSensitivity: number;
}

export type ContextLevel = "app-only" | "screen-ocr" | "vision";

/** Granular toggles for individual PRISM prompt components. */
export interface PrismFlags {
  /** User's word selection & accuracy rules (Settings → Prompts). */
  prismInstructions: boolean;
  /** Predefined domain terms (CA, Banking, Medical, Code, Architecture). */
  domainVocabulary: boolean;
  /** User's dictionary entries sent to STT hints and LLM. */
  customVocabulary: boolean;
  /** Auto-learned word corrections from editing history. */
  learnedCorrections: boolean;
  /** Custom system prompt (Settings → Prompts). */
  userProfile: boolean;
  /** Active app name & window title. */
  screenContext: boolean;
  /** Screenshot sent to vision-capable LLM. */
  screenshot: boolean;
  /** Mode-specific formatting rules (dictation, email, chat, code). */
  outputMode: boolean;
  /** Dual STT: combine merge + format into 1 LLM call instead of 2. */
  singlePassPrism: boolean;
}

export interface AdvancedSettings {
  requestTimeout: number;
  /** STT (transcription) timeout in seconds. Falls back to requestTimeout if unset. */
  sttTimeout?: number;
  /** LLM (post-processing) timeout in seconds. Falls back to requestTimeout if unset. */
  llmTimeout?: number;
  proxyUrl: string;
  smartPostProcessing: boolean;
  enableContext: boolean;
  contextLevel: ContextLevel;
  /** Global STT hint injected into every provider call. Use for accent/pronunciation guidance. */
  sttHintPrompt: string;
  accentNormalizationEnabled: boolean;
  accentNormalizationPrompt: string;
  /** Auto-promote to vocabulary after N corrections. Default 3. */
  correctionPromoteThreshold: number;
  /** Block recording start until /api/health responds (avoids dead-air when backend is down). */
  requirePipelineReady: boolean;
  /** Dual/multi STT: if primary returns text, skip other engines (faster, no cross-provider merge). */
  dualSttPrimaryOnly?: boolean;
  /** Granular PRISM component toggles for testing and latency control. */
  prismFlags?: PrismFlags;
  /** Keep mic stream alive after recording for instant next start. 0 = disabled. Default 30s. */
  micPreWarmSeconds?: number;
}

/** Keyboard shortcuts (global). recordingTriggerMode / quickCorrect are Tauri-first; Electron uses toggle-only for the main key. */
export interface HotkeysConfig {
  toggleRecording: string;
  cycleMode: string;
  reprocess: string;
  toggleDualSTT: string;
  cancelRecording: string;
  recordingTriggerMode: "toggle" | "hold";
  /** Global shortcut to start "quick correction" (clipboard + speak). Empty = disabled. */
  quickCorrect: string;
  /** Global shortcut for Command Mode (select text + speak editing command). Empty = disabled. */
  commandMode: string;
  /** Global shortcut for Ask / conversation mode. Empty = disabled. */
  askHotkey: string;
}
