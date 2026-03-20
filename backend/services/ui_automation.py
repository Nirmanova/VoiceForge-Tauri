"""
Windows UI Automation — reads the focused element's text via PowerShell.

Used when dictation starts (on hotkey press) to get context-specific vocabulary
hints and field content for the LLM prompt. Falls back to OCR when unavailable.

Windows-only. Returns None on non-Windows or when UI Automation fails.
"""

import json
import logging
import platform
import subprocess
import sys

logger = logging.getLogger("voiceforge.ui_automation")

# In-memory cache per recording session. Cleared when recording stops.
_cached: dict | None = None


def get_focused_context(timeout: float = 2.0) -> dict | None:
    """
    Get the currently focused UI element's text via Windows UI Automation.

    Returns dict with keys: app, field, content.
    Returns None on non-Windows, timeout, or failure.
    """
    if platform.system() != "Windows":
        return None

    global _cached
    if _cached is not None:
        return _cached

    ps_script = r'''
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ErrorActionPreference = "Stop"
try {
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (-not $el) { exit 1 }
    $name = $el.Current.Name
    $content = ""
    $pattern = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        $content = $pattern.Current.Value
    } elseif ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
        $content = $pattern.DocumentRange.GetText(-1).TrimEnd([char]13)
    } else {
        $content = $name
    }
    $proc = $el.Current.ProcessId
    $p = Get-Process -Id $proc -ErrorAction SilentlyContinue
    $app = if ($p) { $p.ProcessName } else { "Unknown" }
    $field = if ($name) { $name } else { "Unknown" }
    $result = @{ app = $app; field = $field; content = ($content -replace "`r`n", "`n").Trim() }
    $result | ConvertTo-Json -Compress
} catch {
    exit 2
}
'''

    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Sta", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
        )
        if proc.returncode != 0:
            logger.debug("UI Automation PowerShell returned %s", proc.returncode)
            return None
        out = (proc.stdout or "").strip()
        if not out:
            return None
        data = json.loads(out)
        if isinstance(data, dict):
            result = {
                "app": str(data.get("app", "")),
                "field": str(data.get("field", "")),
                "content": (str(data.get("content", "")) or "")[:2000],
            }
            _cached = result
            return result
        return None
    except subprocess.TimeoutExpired:
        logger.debug("UI Automation timed out after %.1fs", timeout)
        return None
    except json.JSONDecodeError as e:
        logger.debug("UI Automation JSON parse failed: %s", e)
        return None
    except Exception as e:
        logger.debug("UI Automation failed: %s", e)
        return None


def clear_cache() -> None:
    """Clear the per-recording cache. Call when recording stops."""
    global _cached
    _cached = None
