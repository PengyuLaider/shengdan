export function encodeWav(chunks, rate) {
  const size = chunks.reduce((sum, c) => sum + c.length, 0),
    all = new Float32Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  const count = Math.floor((size * 16000) / rate),
    data = new ArrayBuffer(44 + count * 2),
    view = new DataView(data);
  const chars = (pos, s) =>
    [...s].forEach((c, i) => view.setUint8(pos + i, c.charCodeAt(0)));
  chars(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  chars(8, "WAVE");
  chars(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  chars(36, "data");
  view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * rate) / 16000),
      end = Math.max(start + 1, Math.floor(((i + 1) * rate) / 16000));
    let sum = 0;
    for (let j = start; j < Math.min(end, size); j++) sum += all[j];
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(
      44 + i * 2,
      Math.round(sample * (sample < 0 ? 32768 : 32767)),
      true,
    );
  }
  return new Blob([data], { type: "audio/wav" });
}
export async function recordAudio(win, onLimit) {
  const audio = new win.AudioContext();
  let stream, source, node, limitTimer, flushTimer;
  const chunks = [];
  let flushing;
  async function close() {
    clearTimeout(limitTimer);
    clearTimeout(flushTimer);
    source?.disconnect();
    node?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    if (audio.state !== "closed") await audio.close();
  }
  try {
    await audio.resume();
    stream = await win.navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true },
    });
    await audio.audioWorklet.addModule(
      new URL("./audio-worklet.js", import.meta.url),
    );
    source = audio.createMediaStreamSource(stream);
    node = new win.AudioWorkletNode(audio, "shengdan-capture");
    node.port.onmessage = (event) => {
      if (event.data === "flushed") flushing?.();
      else chunks.push(event.data);
    };
    source.connect(node);
    node.connect(audio.destination);
    limitTimer = setTimeout(onLimit, 90000);
    return {
      abort: close,
      async finish() {
        const rate = audio.sampleRate;
        try {
          source.disconnect();
          await new Promise((resolve) => {
            flushing = resolve;
            flushTimer = setTimeout(resolve, 250);
            node.port.postMessage("flush");
          });
          return encodeWav(chunks, rate);
        } finally {
          await close();
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
