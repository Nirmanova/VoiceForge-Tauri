import { useEffect, useRef, useState } from "react";
import { useRecordingStore } from "@/stores/recording-store";
import { audioRefs } from "@/lib/audio-refs";

/** Decode audio blob to normalized samples for waveform display (single channel, downsampled). */
async function decodeBlobToSamples(blob: Blob): Promise<Float32Array | null> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const ctx = new AudioContext();
    const buffer = await ctx.decodeAudioData(arrayBuffer);
    ctx.close();
    const ch = buffer.getChannelData(0);
    return ch;
  } catch {
    return null;
  }
}

export function Waveform() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>(0);
  const isRecording = useRecordingStore((s) => s.isRecording);
  const audioBlob = useRecordingStore((s) => s.audioBlob);
  const [playbackSamples, setPlaybackSamples] = useState<Float32Array | null>(null);

  // Decode audioBlob when not recording, for playback waveform
  useEffect(() => {
    if (isRecording || !audioBlob || audioBlob.size === 0) {
      setPlaybackSamples(null);
      return;
    }
    let cancelled = false;
    decodeBlobToSamples(audioBlob).then((samples) => {
      if (!cancelled && samples) setPlaybackSamples(samples);
    });
    return () => {
      cancelled = true;
    };
  }, [isRecording, audioBlob]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.scale(dpr, dpr);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const getDims = () => {
      const dpr = window.devicePixelRatio || 1;
      return { w: canvas.width / dpr, h: canvas.height / dpr };
    };

    const drawStaticWaveform = (samples: Float32Array) => {
      const { w, h } = getDims();
      ctx.clearRect(0, 0, w, h);
      const len = samples.length;
      if (len === 0) return;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#22c55e";
      ctx.beginPath();
      for (let i = 0; i < w; i++) {
        const idx = Math.min(Math.floor((i / w) * len), len - 1);
        const v = samples[idx];
        const y = h / 2 + (v * h * 0.4);
        if (i === 0) ctx.moveTo(i, y);
        else ctx.lineTo(i, y);
      }
      ctx.stroke();
    };

    const drawIdleLine = () => {
      const { w, h } = getDims();
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "#3f3f46";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
    };

    // ── Recording: animate at 60fps via rAF ──
    if (isRecording) {
      const dpr = window.devicePixelRatio || 1;
      const draw = () => {
        const w = canvas.width / dpr;
        const h = canvas.height / dpr;
        ctx.clearRect(0, 0, w, h);

        const analyserNode = audioRefs.analyserNode;
        if (analyserNode) {
          const bufferLength = analyserNode.frequencyBinCount;
          const dataArray = new Uint8Array(bufferLength);
          analyserNode.getByteTimeDomainData(dataArray);

          ctx.lineWidth = 2;
          ctx.strokeStyle = "#ef4444";
          ctx.beginPath();

          const sliceWidth = w / bufferLength;
          let x = 0;

          for (let i = 0; i < bufferLength; i++) {
            const v = dataArray[i] / 128.0;
            const y = (v * h) / 2;

            if (i === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
            x += sliceWidth;
          }

          ctx.lineTo(w, h / 2);
          ctx.stroke();
        }

        animationRef.current = requestAnimationFrame(draw);
      };

      draw();

      return () => {
        if (animationRef.current) {
          cancelAnimationFrame(animationRef.current);
          animationRef.current = 0;
        }
      };
    }

    // ── Static states: draw once, redraw only on resize ──
    const drawStatic = () => {
      if (playbackSamples && playbackSamples.length > 0) {
        drawStaticWaveform(playbackSamples);
      } else {
        drawIdleLine();
      }
    };

    drawStatic();

    // Redraw on canvas resize (window resize, layout changes)
    const observer = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      const c = canvas.getContext("2d");
      if (c) c.scale(dpr, dpr);
      drawStatic();
    });
    observer.observe(canvas);

    return () => observer.disconnect();
  }, [isRecording, playbackSamples]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-10 rounded"
    />
  );
}
