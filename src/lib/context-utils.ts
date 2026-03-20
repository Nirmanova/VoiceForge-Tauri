/**
 * Shared context utilities for transcription and LLM processing.
 * Extracts getContextPrefixIfEnabled to avoid duplication across hooks.
 */

import { useSettingsStore } from "@/stores/settings-store";
import { analyzeContext } from "@/lib/api-client";
import { buildContextPrefix } from "@/lib/context-prompt";
import { isElectron, electronAPI } from "@/lib/electron";

export async function getContextPrefixIfEnabled(): Promise<string> {
  try {
    const s = useSettingsStore.getState();
    if (!s.advancedSettings.enableContext || !isElectron()) return "";
    const ctx = await electronAPI()?.getLastContext?.();
    if (!ctx) return "";
    // Need at least app (from desktopCapturer) or focusedField (Windows UI Automation)
    const hasApp = !!ctx.app;
    const hasFocused = !!(ctx as { focusedField?: unknown }).focusedField;
    if (!hasApp && !hasFocused) return "";

    // Prefer Windows UI Automation focused field content over OCR when available
    let screenText: string | null = null;
    const focused = (ctx as { focusedField?: { content: string } }).focusedField;
    if (focused?.content?.trim()) {
      screenText = focused.content.trim();
    } else if (
      ctx.screen?.imageBase64 &&
      s.advancedSettings.contextLevel !== "app-only"
    ) {
      try {
        const ocr = await analyzeContext(
          ctx.app!.appName,
          ctx.app!.windowTitle,
          ctx.app!.isBrowser,
          ctx.screen.imageBase64,
        );
        if (ocr.screen_text) screenText = ocr.screen_text;
      } catch {
        /* OCR failure is non-fatal */
      }
    }
    return buildContextPrefix(ctx, screenText);
  } catch {
    return "";
  }
}
