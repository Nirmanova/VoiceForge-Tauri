export const audioRefs = {
  workletNode: null as AudioWorkletNode | null,
  audioContext: null as AudioContext | null,
  analyserNode: null as AnalyserNode | null,
  stream: null as MediaStream | null,
};

export function cleanupAudioRefs(): void {
  if (audioRefs.stream) {
    audioRefs.stream.getTracks().forEach((t) => t.stop());
  }
  if (audioRefs.workletNode) {
    try {
      audioRefs.workletNode.disconnect();
      audioRefs.workletNode.port.close();
    } catch {
      /* ignore */
    }
    audioRefs.workletNode = null;
  }
  if (audioRefs.audioContext?.state !== "closed") {
    audioRefs.audioContext?.close();
  }
  audioRefs.audioContext = null;
  audioRefs.analyserNode = null;
  audioRefs.stream = null;
}

/** Convert Float32Array PCM chunks to a WAV Blob (16kHz mono 16-bit). */
export function float32ChunksToWav(chunks: Float32Array[], sampleRate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const pcm = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    pcm.set(c, offset);
    offset += c.length;
  }
  const int16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    int16[i] = Math.max(-32768, Math.min(32767, pcm[i] * 32768));
  }
  const buffer = new ArrayBuffer(44 + int16.byteLength);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) =>
    [...str].forEach((c, i) => view.setUint8(off + i, c.charCodeAt(0)));
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + int16.byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, int16.byteLength, true);
  new Int16Array(buffer, 44).set(int16);
  return new Blob([buffer], { type: "audio/wav" });
}
