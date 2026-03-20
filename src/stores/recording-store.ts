import { create } from "zustand";
import type { RecordingState } from "@/types";

interface AudioStats {
  original_duration: number;
  processed_duration: number;
  saved_percent: number;
  warning?: string;
}

interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

interface RecordingStoreState {
  state: RecordingState;
  rawTranscript: string;
  processedText: string;
  audioBlob: Blob | null;
  duration: number;
  error: string;
  speakers: string[];
  isRecording: boolean;
  startTime: number | null;
  audioStats: AudioStats | null;
  tokenUsage: TokenUsage | null;
  chunksTotal: number;
  chunksCompleted: number;
  lastSTTProvider: string;
  lastSTTModel: string;
  lastSTTLanguage: string;
  /** AssemblyAI: model actually used (e.g. universal-3-pro, universal-2) */
  lastSTTSpeechModelUsed: string;
  primaryTranscript: string;
  secondaryTranscript: string;
  isDraft: boolean;
  /** STT confidence score (0–1) returned by the provider */
  confidence: number | null;

  setState: (state: RecordingState) => void;
  setRawTranscript: (text: string) => void;
  setProcessedText: (text: string) => void;
  setAudioBlob: (blob: Blob | null) => void;
  setDuration: (duration: number) => void;
  setError: (error: string) => void;
  setSpeakers: (speakers: string[]) => void;
  setStartTime: (time: number | null) => void;
  setAudioStats: (stats: AudioStats | null) => void;
  setTokenUsage: (usage: TokenUsage | null) => void;
  setChunks: (total: number, completed: number) => void;
  setLastSTT: (provider: string, model: string, language: string, speechModelUsed?: string) => void;
  setPrimaryTranscript: (primaryTranscript: string) => void;
  setSecondaryTranscript: (secondaryTranscript: string) => void;
  setIsDraft: (isDraft: boolean) => void;
  setConfidence: (confidence: number | null) => void;
  reset: () => void;
}

export const useRecordingStore = create<RecordingStoreState>((set) => ({
  state: "idle",
  rawTranscript: "",
  processedText: "",
  audioBlob: null,
  duration: 0,
  error: "",
  speakers: [],
  isRecording: false,
  startTime: null,
  audioStats: null,
  tokenUsage: null,
  chunksTotal: 0,
  chunksCompleted: 0,
  lastSTTProvider: "",
  lastSTTModel: "",
  lastSTTLanguage: "",
  lastSTTSpeechModelUsed: "",
  primaryTranscript: "",
  secondaryTranscript: "",
  isDraft: false,
  confidence: null,

  setState: (state) =>
    set({ state, isRecording: state === "recording" }),
  setRawTranscript: (rawTranscript) => set({ rawTranscript }),
  setProcessedText: (processedText) => set({ processedText }),
  setAudioBlob: (audioBlob) => set({ audioBlob }),
  setDuration: (duration) => set({ duration }),
  setError: (error) => set({ error, state: "error" }),
  setSpeakers: (speakers) => set({ speakers }),
  setStartTime: (startTime) => set({ startTime }),
  setAudioStats: (audioStats) => set({ audioStats }),
  setTokenUsage: (tokenUsage) => set({ tokenUsage }),
  setChunks: (chunksTotal, chunksCompleted) => set({ chunksTotal, chunksCompleted }),
  setLastSTT: (lastSTTProvider, lastSTTModel, lastSTTLanguage, lastSTTSpeechModelUsed) =>
    set({ lastSTTProvider, lastSTTModel, lastSTTLanguage, lastSTTSpeechModelUsed: lastSTTSpeechModelUsed ?? "" }),
  setPrimaryTranscript: (primaryTranscript) => set({ primaryTranscript }),
  setSecondaryTranscript: (secondaryTranscript) => set({ secondaryTranscript }),
  setIsDraft: (isDraft) => set({ isDraft }),
  setConfidence: (confidence) => set({ confidence }),
  reset: () =>
    set({
      state: "idle",
      rawTranscript: "",
      processedText: "",
      audioBlob: null,
      duration: 0,
      error: "",
      speakers: [],
      isRecording: false,
      startTime: null,
      audioStats: null,
      tokenUsage: null,
      chunksTotal: 0,
      chunksCompleted: 0,
      lastSTTProvider: "",
      lastSTTModel: "",
      lastSTTLanguage: "",
      lastSTTSpeechModelUsed: "",
      primaryTranscript: "",
      secondaryTranscript: "",
      isDraft: false,
      confidence: null,
    }),
}));
