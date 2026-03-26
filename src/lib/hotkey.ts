export interface ParsedHotkey {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
}

export function parseHotkey(hotkeyString: string): ParsedHotkey {
  const parts = hotkeyString.split("+");
  const result: ParsedHotkey = { ctrl: false, shift: false, alt: false, meta: false, key: "" };

  for (const part of parts) {
    const lower = part.toLowerCase().trim();
    if (lower === "ctrl" || lower === "control") result.ctrl = true;
    else if (lower === "shift") result.shift = true;
    else if (lower === "alt") result.alt = true;
    else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "win") result.meta = true;
    else result.key = lower;
  }

  return result;
}

export function matchesHotkey(event: KeyboardEvent, hotkeyString: string): boolean {
  const lower = hotkeyString.toLowerCase().trim();
  // Special case: Esc/Escape (used for cancel recording)
  if (lower === "esc" || lower === "escape") {
    return event.key === "Escape" && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
  }

  const parsed = parseHotkey(hotkeyString);

  if (parsed.ctrl !== event.ctrlKey) return false;
  if (parsed.shift !== event.shiftKey) return false;
  if (parsed.alt !== event.altKey) return false;
  if (parsed.meta !== event.metaKey) return false;

  const eventKey = event.key.toLowerCase();
  const eventCode = event.code.toLowerCase()
    .replace(/^key/, "")
    .replace(/^digit/, "")
    .replace(/^numpad/, "numpad");

  return eventKey === parsed.key || eventCode === parsed.key;
}

export function formatKeyCombo(event: KeyboardEvent): string {
  if (event.key === "Escape") return "Esc";

  const parts: string[] = [];

  if (event.ctrlKey) parts.push("Ctrl");
  if (event.shiftKey) parts.push("Shift");
  if (event.altKey) parts.push("Alt");
  if (event.metaKey) parts.push("Meta");

  let key = event.code;
  key = key.replace(/^Key/, "");
  key = key.replace(/^Digit/, "");
  if (key === "Space") key = "Space";

  if (!["Control", "Shift", "Alt", "Meta"].includes(event.key)) {
    parts.push(key);
  }

  return parts.join("+");
}

const COMMON_SHORTCUTS = [
  "Ctrl+C", "Ctrl+V", "Ctrl+Z", "Ctrl+S", "Ctrl+A",
  "Ctrl+W", "Ctrl+T", "Alt+F4",
];

export function validateHotkey(combo: string): { valid: boolean; warning?: string } {
  const parsed = parseHotkey(combo);
  const hasModifier = parsed.ctrl || parsed.shift || parsed.alt || parsed.meta;

  if (!hasModifier) {
    return { valid: false };
  }

  if (!parsed.key) {
    return { valid: false };
  }

  const badKeys = ["escape", "enter", "tab", "esc"];
  if (badKeys.includes(parsed.key)) {
    return { valid: false };
  }

  const match = COMMON_SHORTCUTS.find((s) => s.toLowerCase() === combo.toLowerCase());
  if (match) {
    return { valid: true, warning: `"${combo}" conflicts with a common system shortcut.` };
  }

  return { valid: true };
}

export function hotkeysConflict(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Validate hotkey for cancel recording — allows Esc/Escape (no modifier required). */
export function validateCancelHotkey(combo: string): { valid: boolean; warning?: string } {
  const lower = combo.toLowerCase().trim();
  if (lower === "esc" || lower === "escape") {
    return { valid: true };
  }
  return validateHotkey(combo);
}

/**
 * Convert a UI/display combo (e.g. "Ctrl+Shift+Backquote") into a backend accelerator.
 * Tauri is stricter about token names than Electron.
 */
export function toBackendAccelerator(
  combo: string,
  runtime: "tauri"
): string {
  const parts = combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return combo;

  const mapped = parts.map((raw) => {
    const t = raw.toLowerCase();

    if (t === "ctrl" || t === "control") {
      return runtime === "tauri" ? "CmdOrCtrl" : "Ctrl";
    }
    if (t === "commandorcontrol" || t === "cmdorctrl" || t === "cmdorcontrol") {
      return runtime === "tauri" ? "CmdOrCtrl" : "Ctrl";
    }
    if (t === "shift") return "Shift";
    if (t === "alt" || t === "option") return "Alt";
    if (t === "meta" || t === "win" || t === "windows" || t === "command" || t === "cmd") {
      return runtime === "tauri" ? "Super" : "Meta";
    }
    if (t === "esc" || t === "escape") return "Esc";
    if (t === "return") return "Enter";
    if (t === "backquote" || t === "grave" || t === "`") return "Backquote";

    if (/^[a-z]$/i.test(raw)) {
      const upper = raw.toUpperCase();
      return runtime === "tauri" ? `Key${upper}` : upper;
    }
    if (/^[0-9]$/.test(raw)) return raw;
    return raw;
  });

  return mapped.join("+");
}
