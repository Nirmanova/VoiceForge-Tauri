export interface Mode {
  id: string;
  name: string;
  icon: string;
  systemPrompt: string;
  isBuiltIn: boolean;
  voiceCommandsEnabled?: boolean;
}

export interface WindowModeRule {
  id: string;
  appPattern: string;      // matched against appName or windowTitle (case-insensitive)
  modeId: string;          // which mode to activate
  matchType: "contains" | "exact" | "startsWith";
  enabled: boolean;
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
  local_whisper: string;
  indic_whisper: string;
  ollama: string;
  deepgram: string;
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
  /** Indian number formatting: "twelve lakh" → "12,00,000". Default on. */
  indianFormatEnabled: boolean;
  /** Auto-promote to vocabulary after N corrections. Default 3. */
  correctionPromoteThreshold: number;
}
