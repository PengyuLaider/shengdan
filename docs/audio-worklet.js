class CapturePCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(2048);
    this.used = 0;
    this.port.onmessage = (event) => {
      if (event.data === "flush") {
        this.flush();
        this.port.postMessage("flushed");
      }
    };
  }
  flush() {
    if (this.used) {
      const part = this.samples.slice(0, this.used);
      this.port.postMessage(part, [part.buffer]);
      this.used = 0;
    }
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input)
      for (const sample of input) {
        this.samples[this.used++] = sample;
        if (this.used === this.samples.length) this.flush();
      }
    return true;
  }
}
registerProcessor("shengdan-capture", CapturePCM);
