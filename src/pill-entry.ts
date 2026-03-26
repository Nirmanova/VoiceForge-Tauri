/**
 * Pill overlay entry point for Tauri.
 * Listens to Tauri events for pill state updates.
 */
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const pill = document.getElementById("pill")!;
const iconRecording = document.getElementById("iconRecording")!;
const iconProcessing = document.getElementById("iconProcessing")!;
const iconDone = document.getElementById("iconDone")!;
const iconError = document.getElementById("iconError")!;
const iconInfo = document.getElementById("iconInfo")!;
const statusText = document.getElementById("statusText")!;
const subText = document.getElementById("subText")!;
const durationEl = document.getElementById("duration")!;
const closeBtn = document.getElementById("closeBtn")!;

let hideTimeout: ReturnType<typeof setTimeout> | null = null;
let durationInterval: ReturnType<typeof setInterval> | null = null;

const DONE_HIDE_MS = 2000;
const ERROR_HIDE_MS = 4000;
const INFO_HIDE_MS = 1500;

let isCommandMode = false;

function setState(name: string) {
  pill.className = "pill " + (name || "") + (isCommandMode ? " command-mode" : "");
  iconRecording.classList.toggle("active", name === "recording");
  iconProcessing.classList.toggle("active", name === "processing" || name === "transcribing");
  iconDone.classList.toggle("active", name === "done");
  iconError.classList.toggle("active", name === "error");
  iconInfo.classList.toggle("active", name === "info");
  const waveform = document.getElementById("waveform");
  if (waveform) waveform.style.display = name === "recording" ? "" : "none";
}

function formatDuration(ms: number): string {
  if (ms == null || ms <= 0) return "";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m + ":" + (sec < 10 ? "0" : "") + sec;
}

function scheduleHide(ms: number) {
  if (hideTimeout) clearTimeout(hideTimeout);
  hideTimeout = setTimeout(() => {
    hideTimeout = null;
    invoke("hide_pill").catch(() => {});
  }, ms);
}

// Close button
closeBtn.addEventListener("click", () => {
  invoke("hide_pill").catch(() => {});
});

// ── Tauri event listeners ──

// Reset pill state when shown
listen("pill:show", () => {
  setState("");
  statusText.textContent = "Ready";
  subText.textContent = "";
  durationEl.textContent = "";
  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }
});

// State updates from the main window
interface PillPayload {
  state: "recording" | "processing" | "transcribing" | "done" | "error" | "info";
  duration?: number;
  level?: number;
  step?: string;
  text?: string;
  message?: string;
  mode?: "dictation" | "command";
}

listen<PillPayload>("pill:state", (event) => {
  const payload = event.payload;
  if (!payload || !payload.state) return;

  // Track command mode for visual styling
  if (payload.mode === "command") isCommandMode = true;
  else if (payload.mode === "dictation" || payload.state === "done" || payload.state === "error") isCommandMode = false;

  const s = payload.state;

  if (s === "recording") {
    setState("recording");
    statusText.textContent = isCommandMode ? "Command..." : "Recording...";
    subText.textContent = "";
    if (!durationInterval) {
      durationEl.textContent = formatDuration(payload.duration || 0);
      const start = Date.now();
      durationInterval = setInterval(() => {
        durationEl.textContent = formatDuration(Date.now() - start);
      }, 100);
    }
    // Live waveform bars driven by real audio level
    if (payload.level != null) {
      const level = Math.max(0.08, Math.min(1, payload.level));
      const spans = document.querySelectorAll<HTMLSpanElement>(".waveform span");
      const multipliers = [0.55, 0.85, 1.0, 0.90, 0.95, 0.65];
      spans.forEach((span, i) => {
        const h = Math.round(6 + level * multipliers[i] * 10);
        span.style.setProperty("height", h + "px", "important");
        span.style.transform = "none";
      });
    }
  } else if (s === "processing") {
    if (durationInterval) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    setState("processing");
    statusText.textContent = payload.step || "Processing...";
    subText.textContent = "";
    durationEl.textContent = "";
  } else if (s === "transcribing") {
    if (durationInterval) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    setState("transcribing");
    statusText.textContent = payload.step || "Transcribing...";
    subText.textContent = "";
    durationEl.textContent = "";
  } else if (s === "done") {
    if (durationInterval) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    setState("done");
    let text = payload.text || "";
    if (text.length > 40) text = text.slice(0, 40) + "...";
    statusText.textContent = text || "Done";
    subText.textContent = "";
    durationEl.textContent = "";
    // Self-schedule hide as a robust fallback — the main window also
    // schedules via scheduleFloatingPillHide, but if its timer is
    // cleared or never fires, the pill must still disappear.
    scheduleHide(DONE_HIDE_MS);
  } else if (s === "error") {
    if (durationInterval) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    setState("error");
    statusText.textContent = "Error";
    subText.textContent = payload.message || "Something went wrong";
    durationEl.textContent = "";
    scheduleHide(ERROR_HIDE_MS);
  } else if (s === "info") {
    if (durationInterval) {
      clearInterval(durationInterval);
      durationInterval = null;
    }
    setState("info");
    statusText.textContent = payload.text || "";
    subText.textContent = "";
    durationEl.textContent = "";
    scheduleHide(INFO_HIDE_MS);
  }
});

// Hide animation trigger
listen("pill:hide-request", () => {
  pill.classList.add("hiding");
  if (hideTimeout) clearTimeout(hideTimeout);
  hideTimeout = null;
});

// ── Position persistence ──
// The pill uses -webkit-app-region:drag for native OS dragging.
// We listen to the Tauri window move event and save the final position
// so it can be restored next time the pill is shown.
let moveDebounce: ReturnType<typeof setTimeout> | null = null;
const pillWindow = getCurrentWindow();

pillWindow.listen("tauri://move", async () => {
  if (moveDebounce) clearTimeout(moveDebounce);
  moveDebounce = setTimeout(async () => {
    try {
      const pos = await pillWindow.outerPosition();
      const factor = await pillWindow.scaleFactor();
      // Convert physical pixels → logical pixels before saving
      await invoke("save_pill_position", {
        x: Math.round(pos.x / factor),
        y: Math.round(pos.y / factor),
      });
    } catch {
      // Non-critical: ignore save failures
    }
  }, 300); // Debounce 300ms — fires after drag finishes
}).catch(() => {});
