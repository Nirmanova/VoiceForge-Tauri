# VoiceForge - 40-Item Implementation Status

Status as of codebase audit. **Done** = implemented. **Partial** = partly done. **Not done** = missing.

---

## SECTION 0 - HOTKEY REGRESSION FIX
- 0.1-0.5: **Done** - Refs set once, Escape kept, 2000ms lock. Verify manually.

## SECTION 1 - BUILD AND DISTRIBUTION
- 1A: **Partial** - getIconPath() correct; build/icon.ico **missing** (only generate_icon.py in build/).
- 1B, 1C, 1D: **Done** - electron-builder.yml, build_backend.py, backend path, scripts.

## SECTION 2 - AUTO-UPDATE
- 2A, 2B: **Done** - downloadUpdate IPC, setCheckForUpdatesRef, channel get/set, Stable/Beta in Advanced.

## SECTION 3 - RECORDING AND AUDIO
- 3A: **Done** - 50MB warning in floating-widget.
- 3B: **Done** - 100MB guard before transcribe.
- 3C: **Done** - mic-level-meter.tsx in Settings.
- 3D: **Partial** - Waveform has playbackSamples; no explicit play button for replay.
- 3E: **Done** - autoStopSeconds slider in Audio tab.

## SECTION 4 - STT PIPELINE
- 4A: **Done** - Groq, Local Whisper, IndicWhisper in backend and constants.
- 4B: **Done** - Sarvam Semaphore(3) parallel chunking.
- 4C: **Done** - Auto-detect language.
- 4D: **Not done** - No call_with_retry in stt router.
- 4E: **Done** - Offline models + download/delete UI in API Keys tab.

## SECTION 5 - LLM POST-PROCESSING
- 5A: **Done** - sttTimeout / llmTimeout split.
- 5B: **Done** - processWithLLMStream and token-by-token in widget.
- 5C: **Not done** - No "Test Prompt" in Mode editor.

## SECTION 6 - DUAL STT
- 6A: **Not done** - Still secondarySTT only; no sttProviders array or transcribe-multi.
- 6B: **Done** - Similarity skip (textSimilarity) before merge.
- 6C: **Partial** - transcribe_dual _cleanup_paths **not in finally** (temp leak on exception).

## SECTION 7 - HISTORY
- 7A: **Not done** - No load from SQLite on startup; addHistory uses store addEntry only, not IPC.
- 7B: **Partial** - Search exists; no Mode/Provider filters or "Showing X of Y".

## SECTION 8 - HOTKEYS AND AUTO-PASTE
- 8A: **Done** - desktop:autoPaste in handleAutoCopy and Desktop tab.
- 8B: **Not verified** - Tray submenus not fully audited.
- 8C: **Not done** - No per-mode hotkey or mode:activate.

## SECTION 9 - SETTINGS
- 9A: **Done** - Tabs present.
- 9B: **Done** - API key password + eye toggle.
- 9C: **Not done** - No settings import/export.
- 9D: **Not verified** - Dictionary import validation.
- 9E: **Partial** - Reset to default exists; no "Modified" badge.
- 9F: **Not done** - No token estimate in mode editor.

## SECTION 10 - VISUAL AND UX
- 10A: **Not done** - No first-run onboarding.
- 10B: **Done** - Backend offline banner, Restart Backend, View Logs.
- 10C: **Not done** - No pill bounds check.
- 10D: **Not done** - No expandable transcript.
- 10E: **Not done** - No inline diff view.
- 10F: **Done** - Silence trim in PipelineIndicator.
- 10G: **Not done** - No Copy as Markdown/Plain.
- 10H: **Not done** - No skeleton loading in transcript area.
- 10I: **Done** - Toaster top-right.
- 10J: **Partial** - theme.ts exists; no Settings theme toggle.

## SECTION 11 - ERROR HANDLING
- 11A, 11B: **Not verified** - OCR timeout and CORS need check.

## SECTION 12 - BAT AND STARTUP
- 12.1-12.2: **Done** - Conditional npm/pip, "Node dependencies ready".

---

## SUMMARY
- **Done:** about 28 items.
- **Partial:** about 6 items.
- **Not done:** about 12 items.

## QUICK FIXES RECOMMENDED
1. **transcribe_dual** - Put _cleanup_paths in a `finally` block.
2. **build/icon.ico** - Generate or add icon (e.g. run generate_icon.py if it produces icon.ico).
3. **7A History** - On init call getHistory(200) and load store; on add call addHistory IPC then update store.
4. **4D STT retry** - Add call_with_retry(1) around provider calls in stt router.
