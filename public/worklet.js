// Reicht das Mikrofonsignal samt exakter Sample-Position an die App weiter.
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    if (!this.n) this.start = currentFrame;
    this.buf.set(ch, this.n);
    this.n += ch.length;
    if (this.n >= 1024) {
      this.port.postMessage({ frame: this.start, samples: this.buf }, [this.buf.buffer]);
      this.buf = new Float32Array(1024); this.n = 0;
    }
    return true;
  }
}
registerProcessor('tap', Tap);
