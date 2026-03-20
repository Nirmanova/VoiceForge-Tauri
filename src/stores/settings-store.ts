import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Mode, DictionaryEntry, ApiKeys, AudioSettings, AdvancedSettings, WindowModeRule } from "@/types";
import { DEFAULT_MODES, GROQ_DEFAULT_LLM_MODEL, BUILTIN_MODE_IDS } from "@/lib/constants";

export const DEFAULT_ACCENT_NORMALIZATION_PROMPT = `STEP 1 — ACCENT CORRECTION (apply before anything else):
Fix phonetic errors from a Nagpur Marathi-influenced Indian English speaker.

SH→S: Fix ONLY when the SH version is not valid English.
  shection→section, provisho→proviso, shubject→subject, shignature→signature
  NEVER change: shape, share, should, show, shift, short, sharp, shell, sheet

TH→S: Fix ONLY when the TH version is not valid English.
  thupreme→supreme, thection→section
  NEVER change: the, this, that, there, these, through, think, three, throw

R/L: Fix when L clearly substitutes R in context.
  leturn→return, clore→crore, assesslee→assessee

Numbers: Always use Indian format. ₹10 lakh, ₹2.5 crore. Never million/billion.

CA/Tax terms: Correct spelling always — GST, GSTIN, GSTR, ITR, TDS, TCS, PAN,
Aadhaar, ITC, RCM, IGST, CGST, SGST, assessee, proviso, adjudication,
suo motu, ex parte, SCN, DRC, ASMT, ROC, MCA, NCLT, NCLAT.

Hindi/Marathi words: Keep verbatim, do not translate — matlab, theek hai,
dekho, woh, yeh, lekin, toh, aur, bhi, nahi, haan, accha.

Names and places: Capitalize correctly — Nagpur, Vidarbha, Maharashtra,
Deshpande, Kulkarni, Mahajan, Agarwal, Sharma, Bajaj.

STEP 2 — then apply the following mode instruction:
`;

export interface ExtraSTTProvider {
  id: string;
  provider: string;
  model: string;
  language: string;
}

interface Hotkeys {
  toggleRecording: string;
  cycleMode: string;
  reprocess: string;
  toggleDualSTT: string;
  cancelRecording: string;
}

interface SettingsState {
  apiKeys: ApiKeys;
  sttProvider: string;
  sttModel: string;
  sttLanguage: string;
  llmProvider: string;
  llmModel: string;
  selectedModeId: string;
  modes: Mode[];
  dictionary: DictionaryEntry[];
  audioSettings: AudioSettings;
  advancedSettings: AdvancedSettings;
  hotkeys: Hotkeys;
  historyLimit: number;
  historyRetentionDays: number;  // 0=Forever, 7/30/90=delete after N days
  saveAudioInHistory: boolean;
  autoCopyToClipboard: boolean;
  dualSTTEnabled: boolean;
  secondarySTTProvider: string;
  secondarySTTModel: string;
  secondarySTTLanguage: string;
  extraSTTProviders: ExtraSTTProvider[];
  windowModeRules: WindowModeRule[];
  /** Audio feedback: play tones on recording start/stop/completion */
  audioFeedbackEnabled: boolean;

  /** PRISM profile: custom system prompt for LLM */
  userSystemPrompt: string;
  /** PRISM domain: accounts_audit | banking | medical | code | architecture | general */
  selectedDomain: string;
  /** PRISM: enable post-processing (corrections, formatting, mode) */
  postProcessingEnabled: boolean;
  /** Local Whisper model size: tiny | base | small | medium | large-v3 */
  localWhisperSize: string;

  setUserSystemPrompt: (prompt: string) => void;
  setSelectedDomain: (domain: string) => void;
  setPostProcessingEnabled: (enabled: boolean) => void;
  setLocalWhisperSize: (size: string) => void;

  setApiKey: (provider: keyof ApiKeys, key: string) => void;
  setSTTProvider: (provider: string) => void;
  setSTTModel: (model: string) => void;
  setSTTLanguage: (language: string) => void;
  setLLMProvider: (provider: string) => void;
  setLLMModel: (model: string) => void;
  setSelectedMode: (modeId: string) => void;
  addMode: (mode: Mode) => void;
  updateMode: (id: string, updates: Partial<Mode>) => void;
  deleteMode: (id: string) => void;
  resetMode: (id: string) => void;
  addDictionaryEntry: (entry: DictionaryEntry) => void;
  updateDictionaryEntry: (id: string, updates: Partial<DictionaryEntry>) => void;
  deleteDictionaryEntry: (id: string) => void;
  importDictionary: (entries: DictionaryEntry[]) => void;
  setAudioSettings: (settings: Partial<AudioSettings>) => void;
  setAdvancedSettings: (settings: Partial<AdvancedSettings>) => void;
  setHotkey: (action: keyof Hotkeys, hotkey: string) => void;
  setHistoryLimit: (limit: number) => void;
  setHistoryRetentionDays: (days: number) => void;
  setSaveAudioInHistory: (save: boolean) => void;
  setAutoCopyToClipboard: (auto: boolean) => void;
  setDualSTTEnabled: (enabled: boolean) => void;
  toggleDualSTT: () => void;
  setSecondarySTTProvider: (provider: string) => void;
  setSecondarySTTModel: (model: string) => void;
  setSecondarySTTLanguage: (language: string) => void;
  addExtraSTTProvider: (entry: ExtraSTTProvider) => void;
  removeExtraSTTProvider: (id: string) => void;
  updateExtraSTTProvider: (id: string, updates: Partial<ExtraSTTProvider>) => void;
  setAudioFeedbackEnabled: (enabled: boolean) => void;
  addWindowModeRule: (rule: WindowModeRule) => void;
  updateWindowModeRule: (id: string, updates: Partial<WindowModeRule>) => void;
  deleteWindowModeRule: (id: string) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      apiKeys: {
        sarvam: "",
        elevenlabs: "",
        openai: "",
        gemini: "",
        groq: "",
        anthropic: "",
        assemblyai: "",
        local_whisper: "",
        indic_whisper: "",
        ollama: "",
        deepgram: "",
      },
      sttProvider: "openai",
      sttModel: "whisper-1",
      sttLanguage: "en",
      llmProvider: "groq",
      llmModel: GROQ_DEFAULT_LLM_MODEL,
      selectedModeId: "auto",
      modes: DEFAULT_MODES,
      dictionary: [],
      audioSettings: {
        deviceId: "default",
        noiseCancellation: true,
        autoStopOnSilence: false,
        autoStopSeconds: 3,
        maxRecordingDuration: 300,
        enhanceAudioQuality: true,
        silenceRemovalSensitivity: 0.5,
      },
      advancedSettings: {
        requestTimeout: 60,
        sttTimeout: 60,
        llmTimeout: 30,
        proxyUrl: "",
        smartPostProcessing: true,
        enableContext: true,
        contextLevel: "app-only" as const,
        sttHintPrompt: "",
        accentNormalizationEnabled: false,
        accentNormalizationPrompt: DEFAULT_ACCENT_NORMALIZATION_PROMPT,
        indianFormatEnabled: true,
        correctionPromoteThreshold: 3,
      },
      hotkeys: {
        toggleRecording: "Ctrl+Shift+9",
        cycleMode: "Ctrl+Shift+7",
        reprocess: "Ctrl+Shift+8",
        toggleDualSTT: "Ctrl+Shift+6",
        cancelRecording: "Esc",
      },
      historyLimit: 50,
      historyRetentionDays: 0,  // 0=Forever, 7/30/90=delete after N days
      saveAudioInHistory: false,
      autoCopyToClipboard: true,
      dualSTTEnabled: false,
      secondarySTTProvider: "sarvam",
      secondarySTTModel: "saaras:v3",
      secondarySTTLanguage: "en-IN",
      extraSTTProviders: [],
      windowModeRules: [],
      audioFeedbackEnabled: true,

      userSystemPrompt: "",
      selectedDomain: "general",
      postProcessingEnabled: true,
      localWhisperSize: "base",

      setUserSystemPrompt: (userSystemPrompt) => set({ userSystemPrompt }),
      setSelectedDomain: (selectedDomain) => set({ selectedDomain }),
      setPostProcessingEnabled: (postProcessingEnabled) => set({ postProcessingEnabled }),
      setLocalWhisperSize: (localWhisperSize) => set({ localWhisperSize }),

      setApiKey: (provider, key) =>
        set((s) => ({ apiKeys: { ...s.apiKeys, [provider]: key } })),
      setSTTProvider: (provider) => {
        const currentSecondary = get().secondarySTTProvider;
        const updates: Partial<SettingsState> = { sttProvider: provider };
        if (currentSecondary === provider) {
          const alternatives = ["sarvam", "openai", "elevenlabs", "gemini", "groq", "assemblyai", "deepgram", "local_whisper", "indic_whisper"].filter(p => p !== provider);
          updates.secondarySTTProvider = alternatives[0];
        }
        set(updates);
      },
      setSTTModel: (model) => set({ sttModel: model }),
      setSTTLanguage: (language) => set({ sttLanguage: language }),
      setLLMProvider: (provider) => set({ llmProvider: provider }),
      setLLMModel: (model) => set({ llmModel: model }),
      setSelectedMode: (modeId) => set({ selectedModeId: modeId }),
      addMode: (mode) => set((s) => ({ modes: [...s.modes, mode] })),
      updateMode: (id, updates) =>
        set((s) => {
          const mode = s.modes.find((m) => m.id === id);
          if (!mode) return s;
          if (mode.isBuiltIn) {
            const allowed = { systemPrompt: updates.systemPrompt, voiceCommandsEnabled: updates.voiceCommandsEnabled };
            const filtered = Object.fromEntries(Object.entries(allowed).filter(([, v]) => v !== undefined));
            return { modes: s.modes.map((m) => (m.id === id ? { ...m, ...filtered } : m)) };
          }
          return { modes: s.modes.map((m) => (m.id === id ? { ...m, ...updates } : m)) };
        }),
      deleteMode: (id) =>
        set((s) => {
          const mode = s.modes.find((m) => m.id === id);
          if (mode?.isBuiltIn) return s;
          return {
            modes: s.modes.filter((m) => m.id !== id),
            selectedModeId: s.selectedModeId === id ? "auto" : s.selectedModeId,
          };
        }),
      resetMode: (id) => {
        const defaultMode = DEFAULT_MODES.find((m) => m.id === id);
        if (defaultMode) {
          set((s) => ({
            modes: s.modes.map((m) => (m.id === id ? { ...defaultMode } : m)),
          }));
        }
      },
      addDictionaryEntry: (entry) =>
        set((s) => ({ dictionary: [...s.dictionary, entry] })),
      updateDictionaryEntry: (id, updates) =>
        set((s) => ({
          dictionary: s.dictionary.map((d) =>
            d.id === id ? { ...d, ...updates } : d
          ),
        })),
      deleteDictionaryEntry: (id) =>
        set((s) => ({
          dictionary: s.dictionary.filter((d) => d.id !== id),
        })),
      importDictionary: (entries) => set({ dictionary: entries }),
      setAudioSettings: (settings) =>
        set((s) => ({
          audioSettings: { ...s.audioSettings, ...settings },
        })),
      setAdvancedSettings: (settings) =>
        set((s) => ({
          advancedSettings: { ...s.advancedSettings, ...settings },
        })),
      setHotkey: (action, hotkey) =>
        set((s) => ({ hotkeys: { ...s.hotkeys, [action]: hotkey } })),
      setHistoryLimit: (historyLimit) => set({ historyLimit }),
      setHistoryRetentionDays: (historyRetentionDays) => set({ historyRetentionDays }),
      setSaveAudioInHistory: (saveAudioInHistory) => set({ saveAudioInHistory }),
      setAutoCopyToClipboard: (autoCopyToClipboard) => set({ autoCopyToClipboard }),
      setDualSTTEnabled: (dualSTTEnabled) => set({ dualSTTEnabled }),
      toggleDualSTT: () => set((s) => ({ dualSTTEnabled: !s.dualSTTEnabled })),
      setSecondarySTTProvider: (secondarySTTProvider) => set({ secondarySTTProvider }),
      setSecondarySTTModel: (secondarySTTModel) => set({ secondarySTTModel }),
      setSecondarySTTLanguage: (secondarySTTLanguage) => set({ secondarySTTLanguage }),
      addExtraSTTProvider: (entry) =>
        set((s) => ({ extraSTTProviders: [...s.extraSTTProviders, entry] })),
      removeExtraSTTProvider: (id) =>
        set((s) => ({ extraSTTProviders: s.extraSTTProviders.filter((e) => e.id !== id) })),
      updateExtraSTTProvider: (id, updates) =>
        set((s) => ({
          extraSTTProviders: s.extraSTTProviders.map((e) =>
            e.id === id ? { ...e, ...updates } : e
          ),
        })),
      setAudioFeedbackEnabled: (audioFeedbackEnabled) => set({ audioFeedbackEnabled }),
      addWindowModeRule: (rule) =>
        set((s) => ({ windowModeRules: [...s.windowModeRules, rule] })),
      updateWindowModeRule: (id, updates) =>
        set((s) => ({
          windowModeRules: s.windowModeRules.map((r) =>
            r.id === id ? { ...r, ...updates } : r
          ),
        })),
      deleteWindowModeRule: (id) =>
        set((s) => ({
          windowModeRules: s.windowModeRules.filter((r) => r.id !== id),
        })),
    }),
    {
      name: "voiceforge-settings",
      version: 25,
      partialize: (state) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { apiKeys, ...rest } = state;
        return rest; // apiKeys never written to localStorage
      },
      migrate: (persistedState: any, version: number) => {
        if (version < 2) {
          const oldHotkey = persistedState.hotkey || "Ctrl+Shift+9";
          persistedState.hotkeys = {
            toggleRecording: oldHotkey,
            cycleMode: "Ctrl+Shift+7",
            reprocess: "Ctrl+Shift+8",
            toggleDualSTT: "Ctrl+Shift+6",
          };
          delete persistedState.hotkey;
        }
        if (version < 3) {
          persistedState.dualSTTEnabled = persistedState.dualSTTEnabled ?? false;
          persistedState.secondarySTTProvider = persistedState.secondarySTTProvider ?? "sarvam";
          persistedState.secondarySTTModel = persistedState.secondarySTTModel ?? "saaras:v3";
          persistedState.secondarySTTLanguage = persistedState.secondarySTTLanguage ?? "en-IN";
        }
        if (version < 4) {
          persistedState.hotkeys = persistedState.hotkeys ?? {};
          persistedState.hotkeys.toggleDualSTT = persistedState.hotkeys.toggleDualSTT ?? "Ctrl+Shift+6";
        }
        if (version < 5) {
          persistedState.audioSettings = persistedState.audioSettings ?? {};
          persistedState.audioSettings.enhanceAudioQuality = persistedState.audioSettings.enhanceAudioQuality ?? true;
          persistedState.advancedSettings = persistedState.advancedSettings ?? {};
          persistedState.advancedSettings.smartPostProcessing = persistedState.advancedSettings.smartPostProcessing ?? true;
        }
        if (version < 6) {
          persistedState.advancedSettings = persistedState.advancedSettings ?? {};
          persistedState.advancedSettings.enableContext = persistedState.advancedSettings.enableContext ?? true;
          persistedState.advancedSettings.contextLevel = persistedState.advancedSettings.contextLevel ?? "app-only";
          persistedState.audioSettings = persistedState.audioSettings ?? {};
          persistedState.audioSettings.silenceRemovalSensitivity = persistedState.audioSettings.silenceRemovalSensitivity ?? 0.5;
        }
        if (version < 7) {
          if (
            (persistedState as any).llmProvider === "groq" &&
            (persistedState as any).llmModel === "llama-3.3-70b-versatile"
          ) {
            (persistedState as any).llmModel =
              "meta-llama/llama-4-maverick-17b-128e-instruct";
          }
        }
        if (version < 17) {
          // Migrate from deprecated llama-4-maverick (Feb 2026) to llama-3.3-70b-versatile
          if (
            (persistedState as any).llmProvider === "groq" &&
            (persistedState as any).llmModel === "meta-llama/llama-4-maverick-17b-128e-instruct"
          ) {
            (persistedState as any).llmModel = GROQ_DEFAULT_LLM_MODEL;
          }
        }
        if (version < 9) {
          (persistedState as any).extraSTTProviders =
            (persistedState as any).extraSTTProviders ?? [];
        }
        if (version < 10) {
          const h = (persistedState as any).hotkeys ?? {};
          h.cancelRecording = h.cancelRecording ?? "Esc";
          (persistedState as any).hotkeys = h;
        }
        if (version < 11) {
          persistedState.advancedSettings = persistedState.advancedSettings ?? {};
          persistedState.advancedSettings.sttHintPrompt =
            persistedState.advancedSettings.sttHintPrompt ?? "";
        }
        if (version < 12) {
          persistedState.windowModeRules = persistedState.windowModeRules ?? [];
        }
        if (version < 13) {
          persistedState.apiKeys = persistedState.apiKeys ?? {};
          persistedState.apiKeys.assemblyai = persistedState.apiKeys.assemblyai ?? "";
        }
        if (version < 14) {
          persistedState.advancedSettings = persistedState.advancedSettings ?? {};
          persistedState.advancedSettings.accentNormalizationEnabled =
            persistedState.advancedSettings.accentNormalizationEnabled ?? false;
          persistedState.advancedSettings.accentNormalizationPrompt =
            persistedState.advancedSettings.accentNormalizationPrompt ?? "";
          persistedState.advancedSettings.indianFormatEnabled =
            persistedState.advancedSettings.indianFormatEnabled ?? true;
          persistedState.advancedSettings.correctionPromoteThreshold =
            persistedState.advancedSettings.correctionPromoteThreshold ?? 3;
        }
        if (version < 15) {
          delete (persistedState as any).uploadCodec;
        }
        if (version < 18) {
          persistedState.historyRetentionDays = persistedState.historyRetentionDays ?? 0;
        }
        if (version < 19) {
          persistedState.userSystemPrompt = persistedState.userSystemPrompt ?? "";
          persistedState.selectedDomain = persistedState.selectedDomain ?? "general";
          persistedState.postProcessingEnabled = persistedState.postProcessingEnabled ?? true;
          persistedState.localWhisperSize = persistedState.localWhisperSize ?? "base";
        }
        if (version < 20) {
          // PRISM cleanup: remove VAD, diarization, notification on completion
          if (persistedState.audioSettings) delete persistedState.audioSettings.vadSensitivity;
          if (persistedState.advancedSettings) delete persistedState.advancedSettings.enableDiarization;
          delete persistedState.showCopyNotification;
        }
        if (version < 21) {
          // Ensure Auto mode exists for users upgrading from pre-PRISM
          const modes = persistedState.modes ?? [];
          const hasAuto = Array.isArray(modes) && modes.some((m: { id?: string }) => m?.id === "auto");
          if (!hasAuto) {
            const autoMode = {
              id: "auto",
              name: "Auto",
              icon: "✨",
              voiceCommandsEnabled: true,
              systemPrompt: "",
              isBuiltIn: true,
            };
            persistedState.modes = [autoMode, ...modes];
          }
          // If selectedModeId is invalid (e.g. old "clean"), default to auto
          const validIds = (persistedState.modes ?? []).map((m: { id?: string }) => m?.id).filter(Boolean);
          if (
            persistedState.selectedModeId &&
            !validIds.includes(persistedState.selectedModeId)
          ) {
            persistedState.selectedModeId = "auto";
          }
        }
        if (version < 23) {
          console.log("[VoiceForge] Running migration v23 (PRISM modes alignment)");
          const BUILT_IN_IDS = new Set(BUILTIN_MODE_IDS);
          const oldModes: Array<{ id?: string; name?: string; icon?: string; systemPrompt?: string; isBuiltIn?: boolean; voiceCommandsEnabled?: boolean }> = persistedState.modes ?? [];

          // 1. Custom modes = anything NOT in BUILT_IN_IDS (Clean, Prompt Generation, Convert to Marathi, etc.)
          const seenCustomIds = new Set<string>();
          const customModes: Mode[] = [];
          for (const m of oldModes) {
            if (!m?.id) continue;
            const id = String(m.id).toLowerCase();
            if (BUILT_IN_IDS.has(id as (typeof BUILTIN_MODE_IDS)[number])) continue;
            const origId = String(m.id);
            if (seenCustomIds.has(origId)) continue;
            seenCustomIds.add(origId);
            customModes.push({
              id: origId,
              name: m.name ?? origId,
              icon: m.icon ?? "📝",
              systemPrompt: m.systemPrompt ?? "",
              isBuiltIn: false,
              voiceCommandsEnabled: m.voiceCommandsEnabled ?? true,
            });
          }

          // 2. Replace with correct 6 built-ins (Auto first, always)
          const correctBuiltIns = [...DEFAULT_MODES];
          persistedState.modes = [...correctBuiltIns, ...customModes];
          persistedState.selectedModeId = "auto";
          console.log("[VoiceForge] Migration v23 complete: modes=", persistedState.modes.length, "selectedModeId=auto");
        }
        if (version < 24) {
          console.log("[VoiceForge] Running migration v24 (force-replace built-in modes)");
          const BUILT_IN_IDS_V24 = new Set(["auto", "dictation", "email", "chat", "code", "raw"]);
          const oldModes: Array<{ id?: string; name?: string; icon?: string; systemPrompt?: string; isBuiltIn?: boolean; voiceCommandsEnabled?: boolean }> = persistedState.modes ?? [];

          // Keep only genuinely custom modes (id NOT in built-in set)
          const seenCustomIds = new Set<string>();
          const customModes: Mode[] = [];
          for (const m of oldModes) {
            if (!m?.id) continue;
            const idLower = String(m.id).toLowerCase();
            if (BUILT_IN_IDS_V24.has(idLower)) continue;
            const origId = String(m.id);
            if (seenCustomIds.has(origId)) continue;
            seenCustomIds.add(origId);
            customModes.push({
              id: origId,
              name: m.name ?? origId,
              icon: m.icon ?? "📝",
              systemPrompt: m.systemPrompt ?? "",
              isBuiltIn: false,
              voiceCommandsEnabled: m.voiceCommandsEnabled ?? true,
            });
          }

          // Force-replace all built-in slots with correct definitions
          persistedState.modes = [...DEFAULT_MODES, ...customModes];
          // Reset to auto if current selection is invalid
          const validIds = persistedState.modes.map((m: { id?: string }) => m?.id).filter(Boolean);
          if (!validIds.includes(persistedState.selectedModeId)) {
            persistedState.selectedModeId = "auto";
          }
          console.log("[VoiceForge] Migration v24 complete: modes=", persistedState.modes.length, "builtIn=", DEFAULT_MODES.length, "custom=", customModes.length);
        }
        if (version < 25) {
          persistedState.audioFeedbackEnabled = persistedState.audioFeedbackEnabled ?? true;
        }
        if (version < 16) {
          const keys = persistedState.apiKeys;
          if (keys && typeof keys === "object") {
            (window as unknown as { __pendingKeytarMigration?: Record<string, string> }).__pendingKeytarMigration = keys;
          }
          delete persistedState.apiKeys;
        }
        return persistedState;
      },
    }
  )
);
