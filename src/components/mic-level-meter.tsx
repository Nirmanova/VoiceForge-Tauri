import { useEffect, useRef, useState } from "react";

interface MicLevelMeterProps {
  /** When provided (e.g. during recording), use this analyser instead of creating a preview stream. */
  analyserNode?: AnalyserNode | null;
  /** When provided (e.g. in Settings), start a preview stream with this device to show level. "default" = default device. */
  deviceId?: string;
  className?: string;
}

/**
 * Displays current microphone input level (0–100%).
 * - With analyserNode: uses the given analyser (e.g. from recording).
 * - With deviceId: starts a preview stream with the selected device (e.g. in Settings Audio tab).
 */
export function MicLevelMeter({ analyserNode, deviceId, className = "" }: MicLevelMeterProps) {
  const [level, setLevel] = useState(0);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);

  // Preview mode: deviceId set, no analyser from parent → create our own stream and analyser
  useEffect(() => {
    if (analyserNode != null || deviceId == null) {
      setPreviewReady(false);
      return;
    }

    let cancelled = false;
    setPreviewError(null);
    setPreviewReady(false);

    const startPreview = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId === "default"
            ? true
            : { deviceId: { exact: deviceId } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const ctx = new AudioContext();
        contextRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        analyserRef.current = analyser;
        if (!cancelled) setPreviewReady(true);
      } catch (e: unknown) {
        if (!cancelled) {
          setPreviewError(e instanceof Error ? e.message : "Microphone access denied");
        }
      }
    };

    startPreview();

    return () => {
      cancelled = true;
      setPreviewReady(false);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (contextRef.current) {
        contextRef.current.close();
        contextRef.current = null;
      }
      analyserRef.current = null;
    };
  }, [analyserNode, deviceId]);

  // Animation: read level from analyser (either from parent or from preview)
  useEffect(() => {
    const analyser = analyserNode ?? analyserRef.current;
    if (!analyser) {
      setLevel(0);
      return;
    }

    const dataArray = new Uint8Array(analyser.frequencyBinCount);

    const update = () => {
      analyser.getByteTimeDomainData(dataArray);
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) {
        const n = (dataArray[i] - 128) / 128;
        sum += n * n;
      }
      const rms = Math.sqrt(sum / dataArray.length);
      const levelPercent = Math.min(100, Math.round(rms * 200));
      setLevel(levelPercent);
      rafRef.current = requestAnimationFrame(update);
    };

    rafRef.current = requestAnimationFrame(update);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [analyserNode, previewReady]);

  if (previewError) {
    return (
      <div className={`text-sm text-muted-foreground ${className}`}>
        Mic preview: {previewError}
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
        <div
          className="h-full bg-primary rounded-full transition-all duration-75"
          style={{ width: `${level}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground w-8 tabular-nums">{level}%</span>
    </div>
  );
}
