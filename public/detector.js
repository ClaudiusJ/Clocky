// Tick-Erkennung und Auswertung. Reine Rechenlogik ohne Browser-APIs, damit sie in Node testbar ist.
// Alle Zeiten in Sekunden, abgeleitet aus der Sample-Position (nicht aus der Systemuhr).

const HOP = 0.0005;          // Auflösung der Hüllkurve
const CAPTURE = 0.04;        // so lange wird nach dem Auslösen das Maximum gesucht
const PRE = 0.01;
const LOCKOUT = 0.15;        // Nachhall ignorieren
const TOL = 0.012;           // erlaubte Streuung zwischen gleichartigen Schlägen
const MAX_SINGLE = 1.35;     // längere Schläge gibt es bei Standuhren praktisch nicht

export const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Findet einzelne Schläge im Tonsignal und meldet {t, level}. */
export class TickDetector {
  constructor(sampleRate, onTick) {
    this.sr = sampleRate;
    this.onTick = onTick;
    this.sensitivity = 1;                 // größer = empfindlicher
    this.hopLen = Math.max(1, Math.round(sampleRate * HOP));
    this.hopSec = this.hopLen / sampleRate;
    // Hochpass 700 Hz gegen Brummen, Stimmen-Grundton und Trittschall
    const w = 2 * Math.PI * 700 / sampleRate, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
    this.b0 = (1 + c) / 2 / a0; this.b1 = -(1 + c) / a0; this.a1 = -2 * c / a0; this.a2 = (1 - al) / a0;
    this.reset();
  }

  reset() {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.peak = 0; this.n = 0;
    this.pre = [];
    this.capture = null;
    this.lockUntil = -1;
    this.blockMax = 0; this.blockN = 0; this.blocks = [];
    this.noise = 0; this.levels = []; this.lastTick = -1;
    this.started = null;
  }

  get threshold() {
    const tick = this.levels.length ? median(this.levels) : 0;
    return Math.max(this.noise * 3, tick * 0.15, 0.0003) / this.sensitivity;
  }

  /** startFrame: absolute Position des ersten Samples im Block */
  process(samples, startFrame) {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y = this.b0 * x + this.b1 * this.x1 + this.b0 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
      const a = y < 0 ? -y : y;
      if (a > this.peak) this.peak = a;
      if (++this.n === this.hopLen) {
        this.#hop(this.peak, (startFrame + i + 1) / this.sr);
        this.peak = 0; this.n = 0;
      }
    }
  }

  #hop(v, t) {
    if (this.started === null) this.started = t;
    // Grundrauschen: 40-%-Perzentil der 10-ms-Maxima der letzten 3 s
    if (v > this.blockMax) this.blockMax = v;
    if (++this.blockN >= 20) {
      this.blocks.push(this.blockMax);
      this.onBlock?.(this.blockMax, t);
      if (this.blocks.length > 300) this.blocks.shift();
      this.blockMax = 0; this.blockN = 0;
      if (this.blocks.length % 10 === 0 || this.blocks.length < 10) {
        const s = [...this.blocks].sort((a, b) => a - b);
        this.noise = s[Math.floor(s.length * 0.4)];
      }
      // Nach langer Stille den gelernten Pegel vergessen (z. B. nach einem lauten Schlag)
      if (this.levels.length && t - this.lastTick > 3) { this.levels.shift(); this.lastTick += 0.5; }
    }
    this.pre.push({ v, t });
    if (this.pre.length > PRE / HOP) this.pre.shift();

    if (this.capture) {
      this.capture.push({ v, t });
      if (t - this.capture.t0 >= CAPTURE) this.#emit();
    } else if (t > this.lockUntil && t - this.started > 0.5 && v > this.threshold) {
      this.capture = [...this.pre];
      this.capture.t0 = t;
    }
  }

  #emit() {
    const c = this.capture;
    this.capture = null;
    let peak = 0;
    for (const h of c) peak = Math.max(peak, h.v);
    const lim = peak * 0.3;
    const k = c.findIndex((h) => h.v >= lim);
    let t = c[k].t;
    if (k > 0) t -= this.hopSec * (1 - (lim - c[k - 1].v) / (c[k].v - c[k - 1].v));
    this.lockUntil = t + LOCKOUT;
    this.lastTick = t;
    this.levels.push(peak);
    if (this.levels.length > 9) this.levels.shift();
    this.onTick({ t, level: peak });
  }
}

/** Längste Kette von Ereignissen im Abstand D (einzelne dürfen fehlen). */
function longestTrack(ev, D) {
  let best = [];
  for (let s = 0; s < ev.length; s++) {
    if (best.length >= ev.length - s) break;
    const track = [{ e: ev[s], k: 0 }];
    let cur = s;
    for (;;) {
      let hit = -1, hk = 0;
      for (let k = 1; k <= 4 && hit < 0; k++) {
        const target = ev[cur].t + k * D;
        let bd = TOL * 1.6;
        for (let j = cur + 1; j < ev.length && ev[j].t < target + bd; j++) {
          const d = Math.abs(ev[j].t - target);
          if (d < bd) { bd = d; hit = j; hk = k; }
        }
      }
      if (hit < 0) break;
      track.push({ e: ev[hit], k: track[track.length - 1].k + hk });
      cur = hit;
    }
    if (track.length > best.length) best = track;
  }
  return best;
}

/**
 * Sucht in einer Ereignisliste das Uhrwerk.
 * Ergebnis: {period, A, B} mit den beiden Schlagseiten, oder {single:true}, wenn nur eine Seite hörbar ist, oder null.
 */
export function analyze(ev) {
  if (ev.length < 6) return null;
  const last = ev[ev.length - 1].t;
  const cand = [];
  for (let i = Math.max(0, ev.length - 40); i < ev.length; i++)
    for (let j = i + 1; j < ev.length; j++) {
      const d = ev[j].t - ev[i].t;
      if (d > 2.7) break;
      if (d > 0.25) cand.push(d);
    }
  cand.sort((a, b) => a - b);
  let best = 0;
  const scored = cand.map((D) => {
    let hit = 0, n = 0;
    const diffs = [];
    for (let i = 0, j = 0; i < ev.length; i++) {
      const target = ev[i].t + D;
      if (target > last + TOL) break;
      n++;
      while (j < ev.length && ev[j].t < target - TOL) j++;
      if (j < ev.length && ev[j].t <= target + TOL) { hit++; diffs.push(ev[j].t - ev[i].t); }
    }
    const score = hit >= 3 ? hit / n : 0;
    best = Math.max(best, score);
    return { D, score, diffs };
  });
  if (best < 0.55) return null;
  const pick = scored.find((s) => s.score >= best * 0.85);
  const D = median(pick.diffs);

  const X = longestTrack(ev, D);
  if (X.length < 3) return null;
  const inX = new Set(X.map((p) => p.e));

  // Zweite Schlagseite: übrige Ereignisse mit gleicher Phasenlage
  const rest = [];
  for (const e of ev) {
    if (inX.has(e)) continue;
    let p = null;
    for (const q of X) { if (q.e.t < e.t) p = q; else break; }
    if (p && e.t - p.e.t < D) rest.push({ e, off: e.t - p.e.t });
  }
  let Y = [];
  for (const r of rest) {
    const g = rest.filter((q) => Math.abs(q.off - r.off) < TOL * 1.6);
    if (g.length > Y.length) Y = g;
  }

  const span = X[X.length - 1].k + 1;
  if (X.length / span < 0.5) return null;
  if (Y.length >= 3 && Y.length >= X.length * 0.5)
    return { period: D, A: X.map((p) => p.e), B: Y.map((p) => p.e) };
  if (D > MAX_SINGLE) return { single: true, period: D, A: X.map((p) => p.e), B: [] };
  const A = X.filter((p) => p.k % 2 === 0).map((p) => p.e), B = X.filter((p) => p.k % 2).map((p) => p.e);
  if (A.length < 3 || B.length < 3) return null;
  return { period: 2 * D, A, B };
}

/** Lineare Regression über gleichseitige Schläge: Periodendauer und deren Standardfehler. */
export function fitPeriod(times, approx) {
  const n = times.length;
  if (n < 4) return null;
  const ks = [0];
  for (let i = 1; i < n; i++) ks.push(ks[i - 1] + Math.max(1, Math.round((times[i] - times[i - 1]) / approx)));
  const mk = ks.reduce((a, b) => a + b) / n, mt = times.reduce((a, b) => a + b) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (ks[i] - mk) ** 2; sxy += (ks[i] - mk) * (times[i] - mt); }
  const period = sxy / sxx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (times[i] - mt - period * (ks[i] - mk)) ** 2;
  return { period, se: Math.sqrt(sse / (n - 2) / sxx), span: times[n - 1] - times[0] };
}

/** Verfolgt die Uhr über die Zeit: Seiten, Symmetrie, Tempo, Laufzeit bis Stillstand. */
export class ClockTracker {
  constructor() { this.window = 24; this.reset(); }

  reset() { this.events = []; this.run = null; this.mark = -Infinity; this.leftSide = null; this.single = false; this.period = null; }

  addTick(e) {
    this.events.push(e);
    if (this.events.length > 20000) this.events.splice(0, 5000);
  }

  /** Nutzer hat etwas verstellt: Mittelwerte neu beginnen. */
  markAdjustment(t) { this.mark = t; if (this.run) this.run.marks.push(t); }

  /** Aufruf, wenn das Pendel (von vorn gesehen) ganz links ist. */
  setLeft(t) {
    if (!this.run || !this.period) return false;
    const A = this.run.beats.filter((e) => e.side === 'A');
    const a = A[A.length - 1];
    const s = this.symmetry();
    if (!a || !s) return false;
    const phase = (((t - a.t) % this.period) + this.period) % this.period;
    this.leftSide = phase < s.ab ? 'A' : 'B';   // letzter Schlag vor dem Umkehrpunkt gehört zur linken Seite
    return true;
  }

  /** Regelmäßig aufrufen; liefert optional die gerade beendete Laufzeitmessung. */
  update(now) {
    const since = Math.max(now - this.window, this.run ? -Infinity : (this.lastEnd ?? -Infinity));
    const recent = this.events.filter((e) => e.t > since);
    const isLive = (q) => q && !q.single && now - Math.max(q.A[q.A.length - 1].t, q.B[q.B.length - 1].t) < 3 * q.period;
    let r = analyze(recent), live = isLive(r);
    this.single = !!(r && r.single);
    // Taktsprung (Uhr angestoßen): der alte Rhythmus dominiert noch das Fenster, also nur das Neueste ansehen
    if (!live && this.run) {
      for (const w of [12, 8]) {
        const q = analyze(recent.filter((e) => e.t > now - w));
        if (isLive(q)) { r = q; live = true; this.rateFrom = Math.min(q.A[0].t, q.B[0].t) - 0.01; break; }
      }
    }
    if (live) {
      let same = 0, flip = 0;
      for (const e of r.A) { if (e.side === 'A') same++; else if (e.side === 'B') flip++; }
      for (const e of r.B) { if (e.side === 'B') same++; else if (e.side === 'A') flip++; }
      const [A, B] = flip > same ? [r.B, r.A] : [r.A, r.B];
      for (const e of recent) e.side = null;
      for (const e of A) e.side = 'A';
      for (const e of B) e.side = 'B';
      this.period = r.period;
      const beats = [...A, ...B].sort((a, b) => a.t - b.t);
      if (!this.run) { this.run = { start: beats[0].t, last: 0, beats: [], history: [], marks: [] }; this.leftSide = null; this.rateFrom = -Infinity; }
      const from = beats[0].t;
      this.run.beats = this.run.beats.filter((e) => e.t < from).concat(beats);
      this.run.last = beats[beats.length - 1].t;
      const s = this.symmetry();
      const h = this.run.history;
      if (s && (!h.length || now - h[h.length - 1].t >= 2)) h.push({ t: now, pct: s.pct });
    }
    if (this.run && now - this.run.last > 8) return this.finish();
    return null;
  }

  /** Lauf abschließen (Stillstand oder Messung beendet). */
  finish() {
    const run = this.run;
    if (!run) return null;
    const s = this.symmetry();
    this.run = null; this.period = null; this.lastEnd = run.last; this.mark = -Infinity;
    return { duration: run.last - run.start, pct: s ? s.pct : null, history: run.history, start: run.start };
  }

  /** ab: Zeit A->B, ba: Zeit B->A; pct: Unterschied in % der vollen Periode (0 = perfekt). */
  symmetry() {
    if (!this.run) return null;
    const b = this.run.beats.filter((e) => e.t > this.mark).slice(-18);
    const ab = [], ba = [];
    for (let i = 1; i < b.length; i++) {
      const d = b[i].t - b[i - 1].t;
      if (b[i].side === b[i - 1].side || d > this.period) continue;
      (b[i].side === 'B' ? ab : ba).push(d);
    }
    if (ab.length < 2 || ba.length < 2) return null;
    const x = median(ab), y = median(ba);
    return { ab: x, ba: y, diff: x - y, pct: (x - y) / (x + y) * 100 };
  }

  /** Schläge pro Stunde samt 95-%-Unsicherheit, letzte max. 10 Minuten seit der letzten Verstellung. */
  rate(now) {
    if (!this.run) return null;
    const from = Math.max(this.mark, this.rateFrom, now - 600);
    const t = this.run.beats.filter((e) => e.side === 'A' && e.t > from).map((e) => e.t);
    const f = fitPeriod(t, this.period);
    if (!f) return null;
    const bph = 7200 / f.period;
    return { bph, err: bph * 2 * f.se / f.period, span: f.span };
  }

  /**
   * Welche Gehäuseseite anheben? Dauert der Ausschlag nach links (linker bis rechter Schlag) länger,
   * liegt der rechte Schlag weiter außen: linke Seite etwas anheben.
   */
  advice() {
    const s = this.symmetry();
    if (!s || !this.leftSide) return null;
    const leftSwing = this.leftSide === 'A' ? s.ab : s.ba, rightSwing = this.leftSide === 'A' ? s.ba : s.ab;
    return leftSwing > rightSwing ? 'links' : 'rechts';
  }
}
