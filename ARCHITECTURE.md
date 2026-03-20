# VoiceForge Architecture

VoiceForge is a desktop voice-to-text application that records audio, transcribes it
via configurable STT (Speech-to-Text) providers, optionally post-processes the
transcript through an LLM, and delivers the final text to the user — either by
copying to the clipboard, pasting at the cursor, or displaying in the UI.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Electron (main + renderer) |
| Renderer UI | React 18 + TypeScript, Vite, Tailwind CSS, shadcn/ui |
| State management | Zustand (persisted to localStorage for settings) |
| Backend API | Python 3.9+, FastAPI, Uvicorn |
| Local database | SQLite via better-sqlite3 (Electron main process) |
| Secure storage | OS keychain via electron `safeStorage` / keytar |
| Audio capture | Web Audio API + MediaRecorder in the renderer |
| Updates | electron-updater (GitHub Releases) |

---

## Directory Structure

```
voiceforge-desktop-v2/
├── backend/                    # Python FastAPI backend
│   ├── main.py                 # Uvicorn entry point
│   ├── build_backend.py        # PyInstaller build script
│   ├── requirements.txt        # Python dependencies
│   ├── routers/                # FastAPI route modules
│   │   ├── health.py           # GET /api/health, hardware info
│   │   ├── stt.py              # POST /api/stt/transcribe, transcribe-dual, etc.
│   │   ├── llm.py              # POST /api/llm/process, process-stream
│   │   └── context.py          # POST /api/context/analyze (OCR)
│   └── services/               # Business logic
│       ├── audio_processor.py  # FFmpeg-based audio enhancement & silence removal
│       ├── post_processor.py   # Dictionary replacement, smart post-processing
│       ├── stt_merge.py        # Three-layer dual/multi STT merge logic
│       ├── http_utils.py       # Shared HTTP client helpers
│       ├── hardware.py         # GPU/CPU auto-detection for local models
│       ├── language_map.py     # ISO language code mapping
│       ├── context_analyzer.py # Screenshot OCR via Tesseract
│       ├── stt/                # STT provider implementations
│       │   ├── openai_stt.py
│       │   ├── gemini_stt.py
│       │   ├── groq_stt.py
│       │   ├── sarvam.py
│       │   ├── elevenlabs.py
│       │   ├── assemblyai_stt.py
│       │   ├── local_whisper.py   # faster-whisper (offline)
│       │   └── indic_whisper.py   # IndicWhisper (offline)
│       └── llm/                # LLM provider implementations
│           ├── openai_llm.py
│           ├── claude.py
│           ├── gemini_llm.py
│           ├── groq.py         # Supports streaming
│           └── ollama.py       # Local Ollama models
│
├── electron/                   # Electron main process (TypeScript)
│   ├── main.ts                 # App entry, window creation, lifecycle
│   ├── backend.ts              # Python/exe backend process management
│   ├── preload.ts              # Context bridge (electronAPI)
│   ├── ipc-handlers.ts         # IPC handler registration
│   ├── hotkeys.ts              # Global shortcut registration
│   ├── db.ts                   # SQLite database (history, settings)
│   ├── store.ts                # electron-store for simple key-value state
│   ├── tray.ts                 # System tray icon + menu
│   ├── pill.ts                 # Floating pill overlay window
│   ├── pill-preload.ts         # Preload for the pill window
│   ├── updater.ts              # Auto-update via electron-updater
│   ├── vad.ts                  # Voice Activity Detection process
│   ├── vad-preload.ts          # Preload for VAD worker
│   ├── context.ts              # Active-window context capture
│   ├── foreground-window.ts    # Native foreground window handle
│   ├── fs-utils.ts             # File system helpers (audio saving)
│   └── utils.ts                # Logger, sleep, helpers
│
├── electron-pill/              # Pill overlay HTML/CSS/JS
│   ├── pill.js
│   └── pill.css
│
├── src/                        # React renderer (Vite)
│   ├── App.tsx                 # Root component, backend health polling
│   ├── index.css               # Global styles + Tailwind
│   ├── main.tsx                # React entry point
│   ├── components/
│   │   ├── floating-widget.tsx # Main recording widget + pipeline orchestrator
│   │   ├── waveform.tsx        # Live audio waveform visualizer
│   │   ├── status-indicator.tsx
│   │   ├── pipeline-indicator.tsx
│   │   ├── provider-bar.tsx    # STT/LLM/Mode selector bar
│   │   ├── mic-level-meter.tsx
│   │   ├── ui/                 # shadcn/ui primitives
│   │   └── settings/           # Settings window tabs
│   │       ├── settings-window.tsx
│   │       ├── api-keys-tab.tsx
│   │       ├── audio-tab.tsx
│   │       ├── modes-tab.tsx
│   │       ├── hotkeys-tab.tsx
│   │       ├── dictionary-tab.tsx
│   │       ├── history-tab.tsx
│   │       ├── advanced-tab.tsx
│   │       ├── desktop-tab.tsx
│   │       ├── performance-tab.tsx
│   │       └── about-tab.tsx
│   ├── hooks/
│   │   ├── useRecording.ts     # MediaRecorder lifecycle
│   │   ├── useTranscription.ts # STT dispatch (single, dual, multi)
│   │   ├── useLLMProcessing.ts # LLM post-processing
│   │   ├── useAutoCopy.ts      # Auto clipboard + paste-at-cursor
│   │   └── useHotkeyHandler.ts # IPC/keyboard event routing
│   ├── stores/
│   │   ├── settings-store.ts   # Zustand persisted settings
│   │   ├── recording-store.ts  # Transient recording state
│   │   └── history-store.ts    # History (SQLite-backed in Electron)
│   ├── lib/
│   │   ├── api-client.ts       # Typed fetch wrappers for backend API
│   │   ├── constants.ts        # Provider definitions (STT_PROVIDERS, LLM_PROVIDERS)
│   │   ├── electron.ts         # isElectron(), electronAPI() bridge
│   │   ├── sounds.ts           # Web Audio API feedback tones
│   │   ├── theme.ts            # Dark/light/system theme
│   │   ├── result.ts           # Result monad utility
│   │   └── audio-refs.ts       # Shared refs for MediaRecorder/AudioContext
│   └── types/
│       └── index.ts            # Shared TypeScript interfaces
│
├── dist-electron/              # Compiled Electron main process JS
├── dist/                       # Vite build output (renderer)
├── package.json
├── vite.config.ts
├── tsconfig.json
├── tailwind.config.js
└── ARCHITECTURE.md             # This file
```

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Electron Main Process                            │
│                                                                         │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐ │
│  │ main.ts  │  │backend.ts│  │ hotkeys  │  │  db.ts   │  │ tray.ts  │ │
│  │ Window   │  │ Process  │  │ Global   │  │ SQLite   │  │ System   │ │
│  │ Lifecycle│  │ Manager  │  │ Shortcuts│  │ History  │  │ Tray     │ │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘  └──────────┘ │
│       │              │              │              │                     │
│       │         spawn/manage   register/fire   read/write               │
│       │              │              │              │                     │
│       │    ┌─────────▼──────┐       │              │                    │
│       │    │  Python/exe    │       │              │                    │
│       │    │  Backend       │       │              │                    │
│       │    │  (FastAPI)     │       │              │                    │
│       │    └────────────────┘       │              │                    │
│       │                             │              │                    │
│  ─────┼─────────── IPC ────────────┼──────────────┼─────────────────── │
│       │       (contextBridge)       │              │                    │
│       ▼                             ▼              ▼                    │
│  ┌──────────────────────────────────────────────────────────────────┐   │
│  │                     Renderer Process (React)                     │   │
│  │                                                                  │   │
│  │  ┌──────────────────────────────────────────────────────────┐    │   │
│  │  │ FloatingWidget  ←  useRecording + useTranscription       │    │   │
│  │  │                 ←  useLLMProcessing + useAutoCopy         │    │   │
│  │  └──────────┬───────────────────────────────────────────────┘    │   │
│  │             │                                                    │   │
│  │             ▼                                                    │   │
│  │  ┌──────────────────┐  ┌─────────────┐  ┌──────────────────┐    │   │
│  │  │ recording-store  │  │settings-store│  │  history-store   │    │   │
│  │  │ (Zustand)        │  │(Zustand+     │  │  (Zustand →      │    │   │
│  │  │ transient state  │  │ localStorage)│  │   SQLite IPC)    │    │   │
│  │  └──────────────────┘  └─────────────┘  └──────────────────┘    │   │
│  │                                                                  │   │
│  │  ┌──────────────────────────────────────────────────────────┐    │   │
│  │  │ api-client.ts  →  HTTP fetch  →  http://127.0.0.1:PORT   │    │   │
│  │  └──────────────────────────────────────────────────────────┘    │   │
│  └──────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Data Flow: Recording → STT → LLM → Output

### 1. Recording

The user triggers recording via:
- Clicking the Record button in the `FloatingWidget`
- Pressing the global hotkey (e.g. `Ctrl+Shift+9`)
- Using push-to-talk

The `useRecording` hook acquires a `MediaRecorder` from `navigator.mediaDevices.getUserMedia`,
streams audio chunks into memory, and tracks duration. When the user stops, it produces a
`Blob` of `audio/webm` data.

### 2. Transcription (STT)

The `useTranscription` hook dispatches the audio blob to the Python backend:

- **Single STT**: `POST /api/stt/transcribe` with provider, model, API key, and audio.
- **Dual STT**: `POST /api/stt/transcribe-dual` sends to two providers in parallel.
  The backend uses a three-layer merge (fast path → word merge → LLM merge).
- **Multi STT** (3+ providers): `POST /api/stt/transcribe-multi`.

The backend's `audio_processor.py` optionally enhances audio (noise reduction, silence
removal via FFmpeg) before forwarding to the selected STT provider.

### 3. LLM Post-Processing

If the active mode has a system prompt (anything other than "Raw" mode), the
`useLLMProcessing` hook sends the raw transcript to `POST /api/llm/process`:

```
Raw transcript + system prompt + context → LLM → Processed text
```

Context awareness: If enabled, VoiceForge captures the active window title (and
optionally a screenshot with OCR) before recording. This context is prepended to the
LLM system prompt so the LLM understands what the user is working on.

Streaming is supported for Groq via `POST /api/llm/process-stream`.

### 4. Output

The final text goes through these output channels:

1. **Display** in the FloatingWidget UI
2. **Auto-copy** to clipboard (if enabled)
3. **Auto-paste** at cursor position in the previously focused app (if triggered via
   global hotkey from an external app)
4. **History** stored in SQLite via IPC

### Pipeline Timing

```
User speaks → [Recording] → Stop → [Audio Enhancement] → [STT] → [LLM] → [Copy/Paste]
                                    ~200ms                ~1-5s    ~0.5-3s   ~50ms
```

---

## STT Provider System

### Supported Providers

| Provider | Type | Models |
|----------|------|--------|
| OpenAI | Cloud | whisper-1, gpt-4o-transcribe, gpt-4o-mini-transcribe |
| Gemini | Cloud | gemini-2.0-flash |
| Groq | Cloud | whisper-large-v3, whisper-large-v3-turbo, distil-whisper-large-v3-en |
| Sarvam | Cloud | SAARAS v3 (Indian languages) |
| ElevenLabs | Cloud | scribe_v1 |
| AssemblyAI | Cloud | nano, best |
| Local Whisper | Local | tiny, base, small, medium, large-v3 (faster-whisper) |
| Indic Whisper | Local | ai4bharat/IndicWhisperASR |

### How to Add a New STT Provider

1. **Backend**: Create `backend/services/stt/<provider_name>.py`

   Implement an async function with this signature:

   ```python
   async def transcribe(
       audio_path: str,
       model: str,
       language: str,
       api_key: str,
       *,
       enable_diarization: bool = False,
   ) -> dict:
       """Returns {"transcript": str, "segments": list, "confidence": float}"""
   ```

2. **Backend router**: In `backend/routers/stt.py`, add an import and a case in
   the provider dispatch `if/elif` chain:

   ```python
   elif provider == "my_provider":
       from services.stt.my_provider import transcribe as my_transcribe
       result = await my_transcribe(audio_path, model, language, api_key, ...)
   ```

3. **Frontend constants**: In `src/lib/constants.ts`, add an entry to `STT_PROVIDERS`:

   ```typescript
   {
     id: "my_provider",
     name: "My Provider",
     requiresApiKey: true,
     apiKeyName: "my_provider",
     models: [{ id: "model-v1", name: "Model V1" }],
     languages: [{ code: "en", name: "English" }, ...],
   }
   ```

4. **API key slot**: Add `my_provider: string` to the `ApiKeys` interface in
   `src/types/index.ts` and add a default empty string in `settings-store.ts`.

5. **Backend dependencies**: Add any pip packages to `backend/requirements.txt`.

---

## LLM Provider System

### Supported Providers

| Provider | Models |
|----------|--------|
| OpenAI | gpt-4o, gpt-4o-mini, gpt-4.1, gpt-4.1-mini, gpt-4.1-nano |
| Anthropic (Claude) | claude-sonnet-4-20250514, claude-3.5-haiku |
| Google Gemini | gemini-2.0-flash, gemini-2.5-flash, gemini-2.5-pro |
| Groq | llama-3.3-70b-versatile, llama-3.1-8b-instant (streaming) |
| Ollama | Local models (auto-detected) |

### How to Add a New LLM Provider

1. **Backend**: Create `backend/services/llm/<provider_name>.py`

   Implement:

   ```python
   async def process(
       text: str,
       model: str,
       system_prompt: str,
       api_key: str,
       *,
       timeout: int = 30,
   ) -> dict:
       """Returns {"processed_text": str, "usage": {"prompt_tokens": int, "completion_tokens": int}}"""
   ```

2. **Backend router**: In `backend/routers/llm.py`, add a case in the provider dispatch.

3. **Frontend constants**: Add an entry to `LLM_PROVIDERS` in `src/lib/constants.ts`:

   ```typescript
   {
     id: "my_llm",
     name: "My LLM",
     requiresApiKey: true,
     apiKeyName: "my_llm",
     models: [{ id: "model-1", name: "Model 1" }],
   }
   ```

4. **API key**: Same as STT — add to `ApiKeys` and `settings-store.ts`.

---

## Dual/Multi STT Merge System

When multiple STT providers are used, their transcripts are merged via a three-layer
system in `backend/services/stt_merge.py`:

1. **Fast path**: If transcripts are identical (or nearly so), use as-is.
2. **Word-level merge**: Align words from both transcripts, pick the higher-confidence
   version at each position. Returns a confidence score.
3. **LLM merge** (`needs_llm`): When word-level confidence is low, send both transcripts
   to an LLM with instructions to produce the best combined version. The LLM merge also
   applies the user's mode prompt in a single pass for efficiency.

---

## Error Handling Conventions

### Backend (Python)

- All STT/LLM provider functions raise exceptions on failure.
- The router catches exceptions and returns JSON error responses:
  ```json
  {"error": "Human-readable error message"}
  ```
- HTTP status codes: 400 for bad input, 500 for provider failures.
- LLM processing has a fallback: if the LLM fails, return the raw transcript with
  `"fallback": true` so the user still gets output.

### Frontend (TypeScript)

- API calls throw on non-2xx responses (extracted error message from JSON body).
- The pipeline (`handleStopAndProcess` in `floating-widget.tsx`) catches all errors,
  sets the recording store to error state, and shows a toast.
- The Electron pill overlay shows error state with the message.
- Mutex guards prevent duplicate recording starts/stops.

### Electron Main Process

- Backend process management has PID file tracking to kill stale processes.
- Global shortcut registration reports failures to the renderer.
- All IPC handlers are wrapped in try/catch.

---

## Settings and API Key Storage

### Settings

Settings are stored via Zustand's `persist` middleware, which serializes to
`localStorage` under the key `voiceforge-settings`. The store has a version
number and migration logic for backward compatibility.

Settings include:
- Selected STT/LLM provider and model
- Audio device and quality settings
- Processing modes with custom system prompts
- Dictionary entries for name/acronym correction
- Hotkey bindings
- Dual/multi STT configuration
- Theme, auto-copy, sound preferences

### API Keys

In Electron, API keys are stored in the OS keychain via `safeStorage`:
- Keys are never stored in localStorage when running in Electron.
- On first load, the renderer calls `loadApiKeys()` which fetches from keychain.
- If localStorage has legacy keys, they're migrated to keychain and removed.

In web-only mode, keys are stored in the Zustand persisted store (localStorage).

---

## History Storage

History is stored in SQLite (via `electron/db.ts`) as the single source of truth
in Electron mode:

- `addEntry()` writes to SQLite via IPC, then updates local Zustand state.
- `loadHistory()` fetches from SQLite on app startup (after backend comes online).
- `deleteEntry()` and `clearHistory()` sync to SQLite first.
- In web-only mode, history is kept in an in-memory Zustand array (no persistence).

The SQLite schema stores each history entry as a JSON blob with an auto-increment ID.

---

## Electron IPC Channels

The renderer communicates with the main process via `contextBridge` (`preload.ts`).
Key IPC channels:

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `app:get-backend-port` | Renderer → Main | Get the backend HTTP port |
| `backend:restart` | Renderer → Main | Restart the Python backend |
| `backend:ready` | Main → Renderer | Backend is healthy and ready |
| `backend:error` | Main → Renderer | Backend failed to start |
| `recording:start` | Main → Renderer | Hotkey triggered start |
| `recording:stop` | Main → Renderer | Hotkey triggered stop |
| `recording:cancel` | Main → Renderer | Cancel current recording |
| `recording:state` | Renderer → Main | Sync recording state for tray |
| `mode:cycle` | Main → Renderer | Cycle to next mode |
| `reprocess` | Main → Renderer | Reprocess last transcript |
| `db:history-add` | Renderer → Main | Add history entry to SQLite |
| `db:history-get` | Renderer → Main | Load history from SQLite |
| `keychain:get-all` | Renderer → Main | Load all API keys from keychain |
| `pill:update-state` | Renderer → Main | Update floating pill overlay |
| `paste:execute` | Renderer → Main | Paste text at cursor position |

---

## Floating Pill Overlay

When recording is triggered from an external app (via global hotkey), VoiceForge
shows a small floating "pill" overlay window instead of the main window. This pill:

- Shows recording state with duration timer
- Shows processing steps (Transcribing... → Optimising...)
- Displays audio level visualization
- Auto-hides after completion
- Is always-on-top and click-through

The pill is a separate `BrowserWindow` with its own preload script and HTML/CSS.

---

## Global Hotkeys

Registered via Electron's `globalShortcut` API in `electron/hotkeys.ts`:

| Action | Default Shortcut |
|--------|-----------------|
| Toggle Recording | `Ctrl+Shift+9` |
| Cycle Mode | `Ctrl+Shift+7` |
| Reprocess | `Ctrl+Shift+8` |
| Toggle Dual STT | `Ctrl+Shift+6` |
| Cancel Recording | `Ctrl+Shift+Escape` |
| Push-to-Talk | *(disabled by default)* |

When a hotkey fires, the main process determines whether the user was in an external
app (by comparing foreground window handles) and routes accordingly:
- **External**: Show pill, capture context, set auto-paste flag
- **Internal**: Show pill, no context capture, display in widget

---

## Context Awareness

VoiceForge can capture context about what the user is working on:

1. **App context**: Active window name and title (via native APIs in
   `electron/foreground-window.ts`)
2. **Screen OCR**: Screenshot of the active window, analyzed via Tesseract OCR
   (`backend/services/context_analyzer.py`)
3. **Vision**: Screenshot sent directly to vision-capable LLMs

Context levels (configurable in Settings > Advanced):
- `app-only`: Only window title/app name
- `screen-ocr`: Title + OCR of screen content
- `vision`: Title + raw screenshot for vision models

---

## Audio Processing Pipeline

The backend processes audio before sending to STT providers:

1. **Codec conversion**: Convert from WebM/Opus to WAV (via FFmpeg)
2. **Silence removal**: Remove silent segments based on configurable sensitivity
3. **Audio enhancement**: Noise reduction and normalization
4. **Chunking**: For long recordings, split into chunks and process in parallel

Processed audio stats (original duration, processed duration, saved %) are returned
to the frontend for display.

---

## Build and Development

### Prerequisites

- Node.js 18+
- Python 3.9+
- FFmpeg (in system PATH)
- pnpm (recommended) or npm

### Development Setup

```bash
# Install Node dependencies
pnpm install

# Install Python dependencies
cd backend
pip install -r requirements.txt
cd ..

# Start development (runs both Vite dev server and Electron)
pnpm dev
```

This starts:
1. Vite dev server on port 5000 (renderer hot-reload)
2. Electron main process (spawns the Python backend automatically)

### Production Build

```bash
# Build the renderer
pnpm build

# Build the Electron app (includes packaging)
pnpm electron:build
```

For a standalone Python backend executable:

```bash
cd backend
python build_backend.py
```

### Project Scripts

| Script | Description |
|--------|------------|
| `pnpm dev` | Start development mode |
| `pnpm build` | Build renderer (Vite) |
| `pnpm electron:build` | Package Electron app |
| `pnpm lint` | Run ESLint |
| `pnpm typecheck` | Run TypeScript type checking |

### Quick Start (Windows)

Use the provided batch files:
- `StartVoiceForge.bat` — Normal startup
- `StartVoiceForge-debug.bat` — Startup with debug logging

---

## Auto-Update System

VoiceForge uses `electron-updater` with GitHub Releases:

- Checks for updates on startup and periodically
- Supports `stable` and `beta` update channels
- Downloads in the background, prompts user to install
- Update progress is shown in the UI via IPC events

---

## Modes (System Prompts)

Modes define how the LLM post-processes transcripts. Built-in modes:

- **Raw**: No processing, return transcript as-is
- **Clean**: Fix grammar, punctuation, filler words
- **Professional**: Formal business writing
- **Notes**: Structured bullet points
- **Code**: Format as code documentation/comments
- **Email**: Format as an email

Users can create custom modes with their own system prompts. Modes support
optional voice commands (spoken editing like "new line", "period", etc.).

---

## Testing

### Manual Testing Checklist

1. Record audio → verify waveform displays
2. Stop → verify transcription completes
3. Change STT provider → verify different provider is used
4. Enable dual STT → verify both transcripts appear
5. Change mode → verify LLM processing changes output
6. Test global hotkey from external app → verify paste-at-cursor
7. Open Settings → verify all tabs render correctly
8. Check history → verify entries persist across restarts
9. Test auto-update → verify update notification appears

### Backend Health Check

```bash
curl http://127.0.0.1:8000/api/health
# {"status": "ok", "app": "VoiceForge", "pid": 12345}
```

The health endpoint returns the app name and process ID so the Electron layer
can verify it's communicating with the correct backend instance.
