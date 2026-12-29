// Künstliches Uhrticken mit bekannter Wahrheit.
export function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
export function beatTimes({ period = 2, asym = 0, seconds = 60, jitter = 0, start = 1, seed = 1 }) {
  // asym in %: (ab-ba)/period
  const r = rng(seed), g = () => (r() + r() + r() + r() - 2) * Math.sqrt(3);
  const out = [], ab = period / 2 * (1 + asym / 100);
  for (let k = 0; start + k * period < seconds; k++) {
    out.push({ t: start + k * period + g() * jitter, side: 'A' });
    const b = start + k * period + ab + g() * jitter;
    if (b < seconds) out.push({ t: b, side: 'B' });
  }
  return out;
}
export function render(beats, { sr = 48000, seconds = 60, noise = 0.002, levelB = 0.6, seed = 7, clicks = [], hum = 0.01 }) {
  const r = rng(seed), out = new Float32Array(Math.round(sr * seconds));
  for (let i = 0; i < out.length; i++) out[i] = noise * (r() * 2 - 1) + hum * Math.sin(2 * Math.PI * 100 * i / sr);
  const add = (t, f, amp) => {
    // Vorgeräusch, Hauptschlag, Echo
    for (const [dt, a] of [[0, amp], [0.012, amp * 0.5], [0.06, amp * 0.15]]) {
      const s = Math.round((t + dt) * sr);
      for (let i = 0; i < sr * 0.04 && s + i < out.length; i++)
        out[s + i] += a * Math.exp(-i / (sr * 0.005)) * (Math.sin(2 * Math.PI * f * i / sr) + 0.4 * (r() * 2 - 1));
    }
  };
  for (const b of beats) b.side === 'A' ? add(b.t, 2600, 0.12) : add(b.t, 1900, 0.12 * levelB);
  for (const t of clicks) add(t, 3300, 0.15);
  return out;
}
