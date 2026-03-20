---
name: VoiceForge V3 Codebase Audit
overview: "A full read-based audit of the VoiceForge V3 stack (React/Vite + Tauri + FastAPI backend): correctness issues, dependency gaps, dead code, transcription pipeline bottlenecks, and prioritized improvements—including technology upgrades and operational risks."
todos:
  - id: fix-timeout-retry
    content: "Clarify or fix _with_timeout: factory for single STT, min(user, cap) for provider timeouts, or remove dead branches"
    status: pending
  - id: http-client-dual-multi
    content: Pass request.app.state.http_client into dual/multi STT transcribe calls for openai/groq/assemblyai
    status: pending
  - id: audio-pipeline
    content: Either re-wire WAV normalization or delete audio_preprocessor + unused convert_to_wav and update local_whisper docs
    status: pending
  - id: types-merge-path
    content: Align MultiSTTResult.merge_path TypeScript with backend (prism / fast_path / llm_merge)
    status: pending
  - id: temp-cleanup
    content: Namespace VoiceForge temp dirs and only delete those on startup
    status: pending
  - id: version-updater
    content: Unify APP_VERSION with app 2.0.0; configure or gate Tauri updater placeholders
    status: pending
isProject: false
---

# VoiceForge V3 — Detailed Codebase Audit

## Scope and architecture

The app is a **Tauri 2** desktop shell (`[package.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\package.json)`, `[src-tauri/tauri.conf.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src-tauri\tauri.conf.json)`) with a **React 18 + Vite** UI (`[src/](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src)`) talking to a **FastAPI** backend (`[backend/main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)`) spawned on a dynamic localhost port (`[src-tauri/src/backend.rs](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src-tauri\src\backend.rs)`). STT flows through `[backend/routers/stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)`; optional **PRISM** post-processing calls LLMs via `[backend/services/prism_llm.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\prism_llm.py)`.

```mermaid
flowchart LR
  subgraph ui [Frontend]
    React[React UI / Pill]
    API[api-client.ts]
  end
  subgraph shell [Tauri]
    Port[getBackendPort]
  end
  subgraph py [Python Backend]
    STT[routers/stt.py]
    Providers[STT providers]
    PRISM[prism_llm]
  end
  React --> API
  API --> Port
  API -->|HTTP /api| STT
  STT --> Providers
  STT --> PRISM
```



---

## 1. Bugs, fragile behavior, and dependency / config gaps

### 1.1 Retry and timeout semantics vs comments (`[backend/routers/stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)`)

- `**_with_timeout**` documents retries for transient errors, but `**/transcribe` and `/transcribe-stream` pass a bare coroutine with `is_factory=False**`. On a retryable **error dict** from a provider, the code **returns immediately** (`if not is_factory: return result`), so **no retry**. On **timeout**, retry only runs when `is_factory=True`, so **single-provider routes do not retry timeouts** either.
- `**t = timeout or STT_PROVIDER_TIMEOUTS.get(...)`**: the `STT_PROVIDER_TIMEOUTS` map is only used when the client-supplied `timeout` is falsy (e.g. `0`). With the default form value `**timeout=60`**, those per-provider caps (e.g. AssemblyAI `18.0`) are **never applied**, so comments like “AssemblyAI uses polling so needs longer” are **misleading** relative to actual behavior.

### 1.2 Dual / multi STT omit shared `httpx` client (`[backend/routers/stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)`)

- Single-provider paths pass `client=http_client` into **OpenAI, Groq, AssemblyAI** (`[openai_stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt\openai_stt.py)` supports it).
- `**run_stt` / `run_one` in dual, dual-stream, and multi** call `transcribe(...)` **without** `client`, so those flows **lose connection pooling** from [`main.py` lifespan](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py) (`app.state.http_client`). **Impact**: extra TLS handshakes and higher tail latency under load—not a functional “break,” but a real performance regression vs single STT.

### 1.3 Audio pipeline documentation vs implementation

- `[backend/main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)` sets `app.state.audio_preprocessor = None` and states FFmpeg preprocessing was removed.
- `[backend/services/audio_processor.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\audio_processor.py)` `**encode_audio_for_provider` is a no-op** (returns the input path). `convert_to_wav` and `PROVIDER_SAMPLE_RATES` are unused by the router.
- `[backend/services/stt/local_whisper.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt\local_whisper.py)` still documents “16-bit PCM mono WAV at 16 kHz (as produced by the audio_processor pipeline)”—**that pipeline is not wired**. In practice many providers accept **WebM/Opus** from the recorder (see MIME branching in `[openai_stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt\openai_stt.py)`), but **local/Indic paths may be more format-sensitive**—worth validating end-to-end.

### 1.4 Optional / commented Python dependencies (`[backend/requirements.txt](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\requirements.txt)`)

- `**faster-whisper`, `torch`, `transformers` are commented out**; local STT and `/stt/models-status` / install endpoints assume they may be absent. **Not broken by design**, but **“Local Whisper / IndicWhisper” features fail until in-app or manual install**—UX and error surfaces should be explicit everywhere (settings + first-use).

### 1.5 Version and release configuration drift

- **Backend** `APP_VERSION = "1.0.0"` in `[main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)` vs **app** `2.0.0` in `[package.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\package.json)` / `[tauri.conf.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src-tauri\tauri.conf.json)`—confusing for support, logs, and `/health`.
- **Tauri updater** in `[tauri.conf.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src-tauri\tauri.conf.json)` still has **placeholder** `REPLACE_WITH_*` values—**auto-updates are non-functional** until configured.

### 1.6 Risky temp-directory cleanup (`[backend/main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)` `_cleanup_stale_temp_files`)

- Deletes **any** subdirectory of the system temp whose name is **32 hex chars** and older than 1 hour. **Other applications** also use UUID-like temp folders—**theoretical data loss / surprise deletion**. Safer approach: restrict to a **VoiceForge-specific prefix** under `tempfile.gettempdir()` or only delete paths **known** to be created by this app.

### 1.7 Frontend type mismatch (multi-STT)

- `[src/lib/api-client.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\api-client.ts)` types `MultiSTTResult.merge_path` as `"fast_path" | "needs_llm"`, but the backend returns `**"prism"`** for LLM merge ([`stt.py` transcribe-multi](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)). `**needs_llm` / `llm_merge` naming is inconsistent** with backend (`stt_merge.py` uses `"llm_merge"` internally vs API `"prism"`). **Impact**: TypeScript gives a **false sense of safety**; any UI branching on `merge_path` can be wrong.

### 1.8 Vite-only dev without Tauri (`[vite.config.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\vite.config.ts)`)

- Comment: **no `/api` proxy**. `[api-client.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\api-client.ts)` falls back to `**/api`** when not under Tauri/Electron shim. **Running `npm run dev:vite` alone** (no backend, no proxy) **will not reach the API**—not a prod bug, but a **common dev footgun**.

### 1.9 In-app `pip install` (`[backend/routers/stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)` `install-local-whisper` / `install-indic-whisper`)

- Spawns `**pip install`** against the **current Python environment**. **Bundled PyInstaller** users may not have a writable or expected environment—**failures or partial installs** are likely; also a **supply-chain surface** if ever exposed without hardening.

---

## 2. Dead code and repository clutter


| Item                                                                                                                                                        | Notes                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[backend/audio_preprocessor.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\audio_preprocessor.py)`                                 | Large FFmpeg pipeline; **only referenced** as `app.state.audio_preprocessor = None` in `[main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)`. **Effectively dead.** |
| `[audio_processor.convert_to_wav](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\audio_processor.py)`, `PROVIDER_SAMPLE_RATES` | **Not called** from routers; only `encode_audio_for_provider` (passthrough) is used.                                                                                                                  |
| `STT_PROVIDER_TIMEOUTS`                                                                                                                                     | **Rarely effective** with default client timeout (see §1.1).                                                                                                                                          |
| Retry branches in `_with_timeout` for `is_factory=False`                                                                                                    | **No practical retry** for single STT; either use a factory or simplify.                                                                                                                              |
| `[.claude/worktrees/friendly-jepsen/](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\.claude\worktrees\friendly-jepsen)`                        | **Duplicate tree** (older `audio_processor` with `convert_to_wav` etc.). **Should not ship** with releases; add to `.gitignore` or remove.                                                            |


The `[electron.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\electron.ts)` adapter is **not dead**: Tauri is treated as Electron-compatible (`isTauri` → `electronAPI` → `[tauri-api.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\tauri-api.ts)`).

---

## 3. Bottlenecks for transcription **speed** and **accuracy**

### Speed (latency)

- **Network round-trips**: Upload full blob, then provider RTT; shared `httpx` client mitigates TLS for single STT only (§1.2).
- **Sequential PRISM**: After STT, `[call_prism_llm](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\prism_llm.py)` adds **up to 30s** bounded wait—dominates short utterances when enabled.
- **Dual / multi STT**: Wall-clock ~**max(primary, secondary)** for parallel providers, **plus** merge/LLM—by design slower than single STT but better quality.
- **Streaming endpoints** (`[/transcribe-stream](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\routers\stt.py)`, `/transcribe-dual-stream`) improve **perceived** speed (raw text early); final paste should still wait for **complete** event (`[api-client.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\api-client.ts)` comments align with this).
- **Local Whisper**: First model load and CPU/GPU path from `[hardware.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\hardware.py)`; `beam_size=1` in `[local_whisper.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt\local_whisper.py)` favors speed over accuracy.

### Accuracy

- **Single-provider limits**: Hints truncated (e.g. OpenAI prompt cap logic in `[openai_stt.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt\openai_stt.py)`); **dictionary + long context** compete for the same budget.
- **PRISM / LLM**: Can fix formatting and merge disagreements but may **hallucinate or over-edit**; fail-open to raw is implemented—**good**, but user education matters.
- **Merge heuristics** (`[stt_merge.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\stt_merge.py)`): Sarvam-priority rules and similarity thresholds are **deterministic**; edge cases (two non-Sarvam providers, ambiguous segments) still funnel to LLM.
- **OCR context** (`[context_analyzer.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\services\context_analyzer.py)`): Optional; **quality depends on Tesseract** install and traineddata—silent degradation when missing.

---

## 4. Functionality, design, and technology improvements

- **Unify timeout policy**: Either honor `STT_PROVIDER_TIMEOUTS` as **caps** (`t = min(user, cap)`) or remove the table and document a single user-controlled timeout.
- **Implement real retries for single STT** (pass a **coroutine factory** `lambda: provider.transcribe(...)`) or remove retry constants to avoid misleading maintainers.
- **Pass `http_client` through dual/multi `run_stt` / `run_one`** for OpenAI, Groq, AssemblyAI (and any other module that accepts it).
- **Wire or delete `audio_preprocessor` / `convert_to_wav`**: If you want guaranteed 16 kHz mono WAV for all providers, **re-enable one clear path**; otherwise **delete dead modules** and fix docstrings in local STT.
- **Align types and enums** for `merge_path` across backend and `[api-client.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\api-client.ts)`.
- **Single source of truth for version** (inject from CI into Rust + Python + frontend).
- **Configure or hide updater** until endpoints and signing keys are real.
- **Safer temp cleanup** (namespaced temp dirs).
- **Testing**: No test layout was observed in the audited paths—add **contract tests** for STT routers (mock providers), **merge tests** for `stt_merge`, and **smoke tests** for Tauri command surface.
- **Observability**: Structured logging correlation id per request; optional OpenTelemetry for STT+PRISM spans.

---

## 5. Newer technology / approaches (high level)

- **Streaming STT natively** (WebSocket / SSE from Deepgram, AssemblyAI v3 streaming, etc.) to reduce **time-to-first-token** vs upload-then-wait—would require frontend capture pipeline changes.
- **On-device VAD + chunking** to send audio incrementally and reduce perceived latency (WebRTC, `@ricky0123/vad-web`, or native Tauri audio).
- **WebGPU / ONNX** paths for local models where `faster-whisper` / CTranslate2 fits; evaluate **Whisper.cpp** sidecar for predictable CPU performance on Windows.
- **Structured output / JSON schema** from PRISM LLM calls to reduce free-text polish variance (where providers support it).
- **Dependency pinning strategy**: lockfile for Python (e.g. `uv lock` / `pip-tools`) alongside PyInstaller **explicit hidden imports** in `[build_backend.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\build_backend.py)` to avoid **drift between dev and bundled** backends.

---

## 6. Other suggestions

- **Security hygiene**: API keys travel **localhost-only** (acceptable for desktop); ensure **no remote exposure** of the backend (already bound to `127.0.0.1` in `[main.py](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\backend\main.py)` `__main__` block—verify sidecar matches).
- **Accessibility & UX**: Large surface in `[floating-widget.tsx](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\components\floating-widget.tsx)`—consider splitting for maintainability; ensure **keyboard / screen reader** paths for core actions.
- **ESLint** `[package.json](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\package.json)` `--max-warnings 0` is strict—good for quality if CI runs `npm run lint`.
- **LLM `processWithLLM` / stream** in `[api-client.ts](d:\App Developement\Voice to text\Voiceforge\Voiceforge V3\src\lib\api-client.ts)` uses `newSignal()` **without** a timeout—long-hanging requests rely on backend only; consider **client-side timeouts** symmetric with STT.

---

## Summary table (severity-oriented)

- **High priority fixes**: Misleading retry/timeout behavior; dual/multi missing `http_client`; temp cleanup safety; type/`merge_path` inconsistency; version/updater placeholders.
- **Medium**: Dead audio preprocessor / unused conversion; docs vs actual audio format; in-app pip reliability.
- **Lower / strategic**: Streaming STT, stronger test coverage, structured PRISM outputs, dependency locking for bundles.

This audit is based on **static analysis** of the repository (no runtime tests executed in this pass). After you approve, a follow-up implementation phase can address items in priority order.