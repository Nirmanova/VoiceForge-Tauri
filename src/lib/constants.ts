import type { STTProvider, LLMProvider, Mode } from "@/types";

/** Default Groq LLM model for best accuracy. */
export const GROQ_DEFAULT_LLM_MODEL = "openai/gpt-oss-120b";

export const VOICE_COMMANDS_INSTRUCTION = `If the transcript contains any of the following spoken editing commands, execute them as instructions rather than transcribing them literally: 'new line' → insert line break; 'new paragraph' → double line break; 'period/full stop' → '.'; 'comma' → ','; 'question mark' → '?'; 'exclamation mark' → '!'; 'delete last sentence' → remove the last sentence; 'scratch that' → remove the last phrase; 'all caps [word]' → capitalize the word.`;

/** PRISM mode prompts for reprocess (when mode has no custom systemPrompt). */
export const PRISM_MODE_PROMPTS: Record<string, string> = {
  dictation:
    "DICTATION MODE: Clean up the speech to readable text. Fix punctuation, capitalization, and sentence breaks. Preserve the exact meaning and all content. No reformatting, no summarizing, no changing structure.",
  email:
    "EMAIL MODE: Format as a professional email. Include: Subject line, greeting, well-structured body paragraphs, and a closing with signature placeholder. Maintain professional tone throughout.",
  chat:
    "CHAT MODE: Format as a casual conversational message. Keep it brief, natural, and informal. Add relevant emojis naturally where appropriate. Do not over-format.",
  code:
    "CODE MODE: Format as clean technical content. Preserve all technical terms, variable names, and identifiers exactly. Use appropriate code formatting where relevant. Do not paraphrase technical instructions.",
};

/** Anti-over-correction guardrails appended to all LLM post-processing prompts. */
export const ACCURACY_GUARDRAILS = `

---ACCURACY GUARDRAILS---
STRICT RULES — what you must never do:
- Do NOT add any words, phrases, or content the speaker did not say
- Do NOT substitute synonyms or rephrase ("commence" for "start", etc.)
- Do NOT remove repetitions — the speaker may have repeated intentionally
- Do NOT change Indian English vocabulary: lakh, crore, prepone, do the needful,
  out of station, revert back — these are correct, leave them exactly as spoken
- Do NOT "improve" grammar if the original meaning is clear
- When uncertain whether something is a disfluency or intentional: PRESERVE it
- Return ONLY the cleaned transcript text. No preamble, no explanation, no alternatives.
---END GUARDRAILS---`;

export const STT_PROVIDERS: STTProvider[] = [
  {
    id: "sarvam",
    name: "Sarvam",
    requiresApiKey: true,
    apiKeyName: "sarvam",
    models: [{ id: "saaras:v3", name: "SAARAS v3 (Best)" }],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "hi-IN", name: "Hindi" },
      { code: "en-IN", name: "English (India)" },
      { code: "ta-IN", name: "Tamil" },
      { code: "te-IN", name: "Telugu" },
      { code: "kn-IN", name: "Kannada" },
      { code: "ml-IN", name: "Malayalam" },
      { code: "bn-IN", name: "Bengali" },
      { code: "mr-IN", name: "Marathi" },
      { code: "gu-IN", name: "Gujarati" },
      { code: "pa-IN", name: "Punjabi" },
      { code: "od-IN", name: "Odia" },
      { code: "ur-IN", name: "Urdu" },
    ],
    note: "Strong accent recognition for Indian languages.",
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    requiresApiKey: true,
    apiKeyName: "elevenlabs",
    models: [
      { id: "scribe_v2", name: "Scribe v2 (Best)" },
      { id: "scribe_v1", name: "Scribe v1" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "ar", name: "Arabic" },
      { code: "pt", name: "Portuguese" },
      { code: "ru", name: "Russian" },
    ],
  },
  {
    id: "groq",
    name: "Groq Whisper",
    requiresApiKey: true,
    apiKeyName: "groq",
    models: [
      { id: "whisper-large-v3", name: "Whisper Large v3 (Best)" },
      { id: "whisper-large-v3-turbo", name: "Whisper Large v3 Turbo" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "pt", name: "Portuguese" },
    ],
    note: "Fast and cost-effective Whisper API.",
  },
  {
    id: "local_whisper",
    name: "Local Whisper",
    requiresApiKey: false,
    apiKeyName: "local_whisper",
    models: [
      { id: "large-v3", name: "Large v3 (Best)" },
      { id: "large-v2", name: "Large v2" },
      { id: "medium", name: "Medium" },
      { id: "small", name: "Small" },
      { id: "base", name: "Base" },
      { id: "tiny", name: "Tiny" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
    ],
    note: "Runs on your machine (faster-whisper). Install: pip install faster-whisper. Uses 16 kHz mono WAV.",
  },
  {
    id: "indic_whisper",
    name: "IndicWhisper (AI4Bharat)",
    requiresApiKey: false,
    apiKeyName: "indic_whisper",
    models: [{ id: "indic_whisper_nodcil", name: "IndicWhisper (Best)" }],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "hi", name: "Hindi" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
    ],
    note: "AI4Bharat model for Indian languages. Install: pip install transformers torch. Uses 16 kHz mono WAV.",
  },
  {
    id: "openai",
    name: "OpenAI",
    requiresApiKey: true,
    apiKeyName: "openai",
    models: [
      { id: "gpt-4o-transcribe", name: "GPT-4o Transcribe (Best)" },
      { id: "gpt-4o-mini-transcribe", name: "GPT-4o Mini Transcribe" },
      { id: "whisper-1", name: "Whisper" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "ar", name: "Arabic" },
      { code: "pt", name: "Portuguese" },
      { code: "ru", name: "Russian" },
      { code: "it", name: "Italian" },
      { code: "nl", name: "Dutch" },
    ],
    note: "Supports 50+ languages.",
  },
  {
    id: "gemini",
    name: "Gemini",
    requiresApiKey: true,
    apiKeyName: "gemini",
    models: [
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro (Best)" },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
      { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "ar", name: "Arabic" },
      { code: "pt", name: "Portuguese" },
    ],
  },
  {
    id: "assemblyai",
    name: "AssemblyAI",
    requiresApiKey: true,
    apiKeyName: "assemblyai",
    models: [
      { id: "universal-3-pro", name: "Universal-3 Pro (Best)" },
      { id: "universal-3", name: "Universal-3" },
      { id: "universal-2", name: "Universal-2" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "pt", name: "Portuguese" },
      { code: "it", name: "Italian" },
      { code: "nl", name: "Dutch" },
      { code: "tr", name: "Turkish" },
      { code: "ru", name: "Russian" },
      { code: "ar", name: "Arabic" },
      { code: "uk", name: "Ukrainian" },
      { code: "vi", name: "Vietnamese" },
    ],
    note: "High accuracy. Async polling API.",
  },
  {
    id: "deepgram",
    name: "Deepgram",
    requiresApiKey: true,
    apiKeyName: "deepgram",
    models: [
      { id: "nova-3", name: "Nova-3 (Latest, Best)" },
      { id: "nova-2", name: "Nova-2 (Stable)" },
      { id: "nova-2-general", name: "Nova-2 General" },
      { id: "nova-2-medical", name: "Nova-2 Medical" },
      { id: "enhanced", name: "Enhanced" },
      { id: "whisper-large", name: "Whisper Large (Deepgram-hosted)" },
      { id: "whisper-medium", name: "Whisper Medium (Deepgram-hosted)" },
    ],
    languages: [
      { code: "auto", name: "Auto Detect" },
      { code: "en", name: "English" },
      { code: "en-IN", name: "English (India)" },
      { code: "hi", name: "Hindi" },
      { code: "es", name: "Spanish" },
      { code: "fr", name: "French" },
      { code: "de", name: "German" },
      { code: "ja", name: "Japanese" },
      { code: "ko", name: "Korean" },
      { code: "zh", name: "Chinese" },
      { code: "pt", name: "Portuguese" },
      { code: "ru", name: "Russian" },
    ],
    note: "Fast, accurate cloud STT with multiple model tiers.",
  },
];

export const LLM_PROVIDERS: LLMProvider[] = [
  {
    id: "groq",
    name: "Groq",
    requiresApiKey: true,
    apiKeyName: "groq",
    models: [
      { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B (Best)" },
      { id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B" },
      { id: "llama-3.3-70b-specdec", name: "Llama 3.3 70B SpecDec" },
      { id: "llama-3.1-8b-instant", name: "Llama 3.1 8B" },
      { id: "deepseek-r1-distill-llama-70b", name: "DeepSeek R1 70B" },
      { id: "gemma2-9b-it", name: "Gemma2 9B" },
      { id: "mixtral-8x7b-32768", name: "Mixtral 8x7B" },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    requiresApiKey: true,
    apiKeyName: "openai",
    models: [
      { id: "o3", name: "o3 (Best)" },
      { id: "gpt-4.1", name: "GPT-4.1" },
      { id: "gpt-4.1-mini", name: "GPT-4.1 Mini" },
      { id: "gpt-4.1-nano", name: "GPT-4.1 Nano" },
      { id: "gpt-4o", name: "GPT-4o" },
      { id: "gpt-4o-mini", name: "GPT-4o Mini" },
      { id: "o4-mini", name: "o4-mini" },
    ],
  },
  {
    id: "gemini",
    name: "Gemini",
    requiresApiKey: true,
    apiKeyName: "gemini",
    models: [
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro (Best)" },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
      { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
      { id: "gemini-2.0-flash-lite", name: "Gemini 2.0 Flash Lite" },
    ],
  },
  {
    id: "anthropic",
    name: "Claude",
    requiresApiKey: true,
    apiKeyName: "anthropic",
    models: [
      { id: "claude-opus-4-5-20251101", name: "Claude Opus 4.5 (Best)" },
      { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4" },
      { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5" },
      { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet" },
      { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku" },
    ],
  },
  {
    id: "ollama",
    name: "Ollama (Local)",
    requiresApiKey: false,
    apiKeyName: "ollama",
    models: [
      { id: "qwen3:8b", name: "Qwen3 8B (Recommended)" },
      { id: "llama3.1:8b", name: "Llama 3.1 8B" },
      { id: "mistral:7b", name: "Mistral 7B" },
    ],
  },
];

/** Built-in mode IDs in display order. Custom modes have IDs not in this set. */
export const BUILTIN_MODE_IDS = ["auto", "dictation", "email", "chat", "code", "raw"] as const;

/** PRISM built-in modes with correct prompts. Auto uses backend AUTO_MODE_PROMPT. */
export const DEFAULT_MODES: Mode[] = [
  {
    id: "auto",
    name: "Auto",
    icon: "✨",
    voiceCommandsEnabled: true,
    systemPrompt: "",
    isBuiltIn: true,
  },
  {
    id: "dictation",
    name: "Dictation",
    icon: "📝",
    voiceCommandsEnabled: true,
    systemPrompt:
      "Clean up the speech to readable text. Fix punctuation, capitalization, and sentence breaks. Preserve exact meaning. No reformatting.",
    isBuiltIn: true,
  },
  {
    id: "email",
    name: "Email",
    icon: "📧",
    voiceCommandsEnabled: true,
    systemPrompt:
      "Format as professional email with subject line, greeting, body paragraphs, and closing.",
    isBuiltIn: true,
  },
  {
    id: "chat",
    name: "Chat",
    icon: "💬",
    voiceCommandsEnabled: true,
    systemPrompt:
      "Format as casual conversational message. Brief, natural, informal. Add relevant emojis.",
    isBuiltIn: true,
  },
  {
    id: "code",
    name: "Code",
    icon: "💻",
    voiceCommandsEnabled: false,
    systemPrompt:
      "Format as clean technical content. Preserve all technical terms exactly. Use code formatting where relevant.",
    isBuiltIn: true,
  },
  {
    id: "raw",
    name: "Raw (No Processing)",
    icon: "📄",
    voiceCommandsEnabled: false,
    systemPrompt: "",
    isBuiltIn: true,
  },
];
