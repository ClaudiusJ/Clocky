import { TickDetector, ClockTracker } from './detector.js';

const $ = (id) => document.getElementById(id);
const nf = (x, d = 0) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const dur = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, z = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${z} h` : `${m}:${z} min`; };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privater Modus */ } },
};
const COL = { A: '#338ced', B: '#e76624', ink: '#efefef', ink2: '#9c9c9c', grid: '#303030', axis: '#474747', good: '#0aac23', warn: '#fbb315', bad: '#dc3c3d' };
// Faustwerte in % der vollen Periode
const GOOD = 2, OK = 5, MAX = 20;

// Nur der mitgelieferte lokale Server (server.mjs) nimmt Tonproben an, sonst wird heruntergeladen
const LOCAL_SERVER = ['8443', '8080'].includes(location.port);

const tracker = new ClockTracker();
let ctx, stream, detector, node, wake, timer, running = false, now = 0, lastFrameEnd = null;
let blocks = [], ring, ringPos = 0, ringFull = false, runs = store.get('runs', []), chart = null, lastRun = null, selected = null;

// ---------- Skala ----------
const polar = (pct, r) => { const a = Math.max(-MAX, Math.min(MAX, pct)) / MAX * 75 * Math.PI / 180; return [150 + r * Math.sin(a), 135 - r * Math.cos(a)]; };
$('arcs').innerHTML = [[-MAX, -OK, COL.bad], [-OK, -GOOD, COL.warn], [-GOOD, GOOD, COL.good], [GOOD, OK, COL.warn], [OK, MAX, COL.bad]].map(([a, b, c]) => {
  const [x1, y1] = polar(a + 0.15, 108), [x2, y2] = polar(b - 0.15, 108);
  return `<path d="M${x1} ${y1}A108 108 0 0 1 ${x2} ${y2}" stroke="${c}"/>`;
}).join('');

// ---------- Aufnahme ----------
async function start() {
  if (!navigator.mediaDevices?.getUserMedia) { status('Kein Mikrofonzugriff: Die Seite muss über https geöffnet sein.', COL.bad); return; }
  $('start').disabled = true;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const resumed = ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    await resumed;
    await ctx.audioWorklet.addModule('worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'tap');
    const mute = ctx.createGain(); mute.gain.value = 0;
    src.connect(node).connect(mute).connect(ctx.destination);
    tracker.reset(); tracker.lastEnd = undefined;
    detector = new TickDetector(ctx.sampleRate, (e) => tracker.addTick(e));
    detector.onBlock = (v, t) => { blocks.push({ v, t }); if (blocks.length > 700) blocks.splice(0, 100); };
    setSens();
    ring = new Float32Array(ctx.sampleRate * 30); ringPos = 0; ringFull = false; blocks = []; now = 0; lastFrameEnd = null;
    node.port.onmessage = ({ data }) => onAudio(data);
    stream.getAudioTracks()[0].onended = () => stop('Mikrofon wurde beendet.');
    running = true;
    timer = setInterval(tick, 500);
    requestAnimationFrame(drawStrip);
    lockScreen();
    $('start').textContent = 'Messung beenden';
    $('start').classList.remove('primary');
    status('Ich höre zu …', COL.warn);
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop()); ctx?.close(); ctx = null;
    status(e.name === 'NotAllowedError' ? 'Mikrofon nicht erlaubt. Bitte in den Browser-Einstellungen freigeben.' : `Mikrofon lässt sich nicht starten: ${e.message}`, COL.bad);
  }
  $('start').disabled = false;
}

function stop(msg = 'Messung beendet') {
  if (!running) return;
  running = false;
  clearInterval(timer);
  saveRun(tracker.finish(), true);
  stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  ctx.close(); wake?.release().catch(() => {}); wake = null;
  $('start').textContent = 'Messung starten'; $('start').classList.add('primary');
  status(msg, COL.axis);
  render();
}

function onAudio({ frame, samples }) {
  if (!running) return;
  // Lücke (z. B. Anruf): Zeitbezug ist verloren, also sauber neu anfangen
  if (lastFrameEnd !== null && frame !== lastFrameEnd) { saveRun(tracker.finish(), true); tracker.lastEnd = frame / ctx.sampleRate; detector.reset(); }
  lastFrameEnd = frame + samples.length;
  detector.process(samples, frame);
  for (const s of samples) { ring[ringPos++] = s; if (ringPos === ring.length) { ringPos = 0; ringFull = true; } }
  now = lastFrameEnd / ctx.sampleRate;
}

async function lockScreen() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* nicht unterstützt */ } }
document.addEventListener('visibilitychange', () => {
  if (!running) return;
  if (document.hidden) stop('Messung beendet, weil die App im Hintergrund war.');
});

// ---------- Auswertung ----------
function tick() {
  const ended = tracker.update(now);
  if (ended) saveRun(ended, false);
  if (tracker.run) status('Uhr läuft', COL.good);
  else if (tracker.single) status('Ich höre nur jeden zweiten Schlag. Handy anders legen oder Empfindlichkeit erhöhen.', COL.warn);
  else if (lastRun && now - lastRun.end < 60) status(`Kein Ticken mehr. Gelaufen: ${dur(lastRun.duration)}`, COL.bad);
  else status(detector.levels.length ? 'Suche gleichmäßiges Ticken …' : 'Ich höre zu …', COL.warn);
  render();
}

function saveRun(r, interrupted) {
  if (!r) return;
  lastRun = { duration: r.duration, end: r.start + r.duration };
  if (r.duration < 5) return;
  runs.unshift({ at: Date.now(), duration: r.duration, pct: r.pct, interrupted });
  runs = runs.slice(0, 30);
  store.set('runs', runs);
  renderRuns();
}

function status(text, color) {
  if ($('statusText').textContent !== text) $('statusText').textContent = text;
  $('dot').style.background = color;
}

function render() {
  const run = tracker.run, s = tracker.symmetry();
  $('runtime').textContent = run ? dur(run.last - run.start) : '';
  $('left').disabled = !s; $('adjusted').disabled = !run; $('send').disabled = !running;
  // Vorzeichen: ist die Seite bekannt, bedeutet rechts auf der Skala "Ausschlag nach rechts dauert länger"
  const known = tracker.leftSide, sign = known === 'A' ? -1 : 1;
  $('gl').textContent = known ? 'links länger' : ''; $('gr').textContent = known ? 'rechts länger' : '';
  $('la').textContent = known ? (known === 'A' ? 'Ausschlag nach links' : 'Ausschlag nach rechts') : 'Tick → Tack';
  $('lb').textContent = known ? (known === 'A' ? 'Ausschlag nach rechts' : 'Ausschlag nach links') : 'Tack → Tick';
  $('needle').setAttribute('opacity', s ? 1 : 0.25);
  if (s) {
    const p = Math.abs(s.pct);
    $('needle').style.transform = `rotate(${Math.max(-MAX, Math.min(MAX, s.pct * sign)) / MAX * 75}deg)`;
    $('symValue').textContent = `${nf(Math.abs(s.diff) * 1000)} ms`;
    $('verdict').textContent = p < GOOD ? '✓ Schön gleichmäßig' : p < OK ? '△ Fast, noch etwas ausgleichen' : '✕ Hinkt deutlich';
    $('va').textContent = `${nf(s.ab, 3)} s`; $('vb').textContent = `${nf(s.ba, 3)} s`;
  } else {
    $('symValue').textContent = '–'; $('va').textContent = $('vb').textContent = '–';
    $('verdict').textContent = run ? 'Messe neu …' : '';
  }
  const adv = tracker.advice();
  $('advice').hidden = !adv;
  if (adv) $('advice').textContent = Math.abs(s.pct) < GOOD ? 'Passt so. Jetzt laufen lassen und beobachten.'
    : `Hebe die ${adv === 'links' ? 'linke' : 'rechte'} Seite der Uhr ein kleines Stück an (z. B. mit Pappe) und tippe auf „Ich habe etwas verstellt“. Wird der Wert größer statt kleiner, nimm die andere Seite.`;

  const r = tracker.rate(now), target = parseFloat($('target').value);
  $('bph').textContent = r && r.span > 15 ? nf(r.bph, r.err < 0.5 ? 1 : 0) : '–';
  $('bphInfo').textContent = r && r.span > 15 ? `Schläge pro Stunde, entspricht rechnerisch einem Pendel von rund ${nf(9.81 * (3600 / r.bph / Math.PI) ** 2 * 100)} cm` : 'Schläge pro Stunde';
  if (r && target > 0 && r.span > 60) {
    const d = (r.bph / target - 1) * 86400, e = r.err / target * 86400;
    $('rate').textContent = Math.abs(d) > 7200 ? 'Soll passt nicht zur Uhr' : `${nf(Math.abs(d), Math.abs(d) < 10 ? 1 : 0)} s/Tag ${d >= 0 ? 'zu schnell' : 'zu langsam'}`;
    $('rateInfo').textContent = `Streuung ±${nf(e, 1)} s/Tag nach ${dur(r.span)}. Dazu kommen einige Sekunden durch die Uhr im Gerät selbst.`;
  } else {
    $('rate').textContent = '';
    $('rateInfo').textContent = target > 0 ? 'Wird nach etwa einer Minute Ticken angezeigt.' : '3600 gilt nur für Uhren mit Sekundenpendel (rund 1 m lang).';
  }
  if (run) chart = { start: run.start, marks: [...run.marks], pts: run.history.map((h) => ({ t: h.t, v: h.pct * sign })) };
  drawChart();
}

function renderRuns() {
  $('runs').replaceChildren(...runs.map((r) => {
    const tr = document.createElement('tr');
    for (const t of [new Date(r.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), dur(r.duration) + (r.interrupted ? ' (abgebrochen)' : ''), r.pct == null ? '–' : `${nf(Math.abs(r.pct), 1)} %`]) {
      const td = document.createElement('td'); td.textContent = t; tr.append(td);
    }
    return tr;
  }));
  $('noRuns').hidden = runs.length > 0; $('clearRuns').hidden = !runs.length;
}

// ---------- Zeichnen ----------
function prep(cv) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = +cv.getAttribute('data-h') || (cv.setAttribute('data-h', cv.getAttribute('height')), +cv.getAttribute('height'));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  g.font = '12px system-ui'; g.textBaseline = 'middle';
  return [g, w, h];
}

function drawStrip() {
  if (!running) return;
  requestAnimationFrame(drawStrip);
  const [g, w, h] = prep($('strip')), span = 6, x = (t) => w - (now - t) / span * w;
  const vis = blocks.filter((b) => b.t > now - span);
  const thr = detector.threshold, max = Math.max(thr * 2, ...vis.map((b) => b.v)), y = (v) => h - 2 - Math.sqrt(v / max) * (h - 22);
  g.fillStyle = COL.axis;
  for (const b of vis) g.fillRect(x(b.t), y(b.v), Math.max(1, w / 600), h - y(b.v));
  g.strokeStyle = COL.ink2; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(0, y(thr)); g.lineTo(w, y(thr)); g.stroke(); g.setLineDash([]);
  for (let i = tracker.events.length - 1; i >= 0 && tracker.events[i].t > now - span; i--) {
    const e = tracker.events[i];
    g.fillStyle = COL[e.side] ?? COL.ink2; g.beginPath(); g.arc(x(e.t), 9, 5, 0, 7); g.fill();
  }
}

function drawChart() {
  const [g, w, h] = prep($('chart')), L = 40, R = 8, T = 8, B = 22;
  const pts = chart?.pts ?? [], x0 = chart?.start ?? 0, x1 = Math.max(x0 + 60, pts.length ? pts[pts.length - 1].t : 0);
  const max = Math.max(10, Math.ceil(Math.max(0, ...pts.map((p) => Math.abs(p.v))) / 10) * 10);
  const x = (t) => L + (t - x0) / (x1 - x0) * (w - L - R), y = (v) => T + (max - v) / (2 * max) * (h - T - B);
  g.lineWidth = 1; g.textAlign = 'right';
  for (const v of [-max, 0, max]) {
    g.strokeStyle = v ? COL.grid : COL.axis; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(w - R, y(v)); g.stroke();
    g.fillStyle = COL.ink2; g.fillText(`${v} %`, L - 6, y(v));
  }
  g.textAlign = 'left'; g.fillText('0:00', L, h - 8); g.textAlign = 'right'; g.fillText(dur(x1 - x0), w - R, h - 8);
  g.strokeStyle = COL.ink2; g.setLineDash([4, 4]);
  for (const m of chart?.marks ?? []) { g.beginPath(); g.moveTo(x(m), T); g.lineTo(x(m), h - B); g.stroke(); }
  g.setLineDash([]);
  g.strokeStyle = COL.A; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(x(p.t), y(p.v)) : g.moveTo(x(p.t), y(p.v)))); g.stroke();
  if (selected !== null && pts.length) {
    const want = x0 + (selected - L) / (w - L - R) * (x1 - x0);
    const p = pts.reduce((a, b) => (Math.abs(b.t - want) < Math.abs(a.t - want) ? b : a));
    g.strokeStyle = COL.ink2; g.lineWidth = 1; g.beginPath(); g.moveTo(x(p.t), T); g.lineTo(x(p.t), h - B); g.stroke();
    g.fillStyle = COL.A; g.beginPath(); g.arc(x(p.t), y(p.v), 5, 0, 7); g.fill();
    $('chartTip').textContent = `Nach ${dur(p.t - x0)}: ${nf(Math.abs(p.v), 1)} % Unterschied`;
  }
}

// ---------- Bedienung ----------
function setSens() { if (detector) detector.sensitivity = 2 ** +$('sens').value; }
$('sens').oninput = setSens;
$('start').onclick = () => (running ? stop() : start());
$('left').addEventListener('pointerdown', () => { if (!$('left').disabled) { tracker.setLeft(ctx.currentTime); render(); } });
$('left').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { tracker.setLeft(ctx.currentTime); render(); } });
$('adjusted').onclick = () => { tracker.markAdjustment(now); render(); };
$('clearRuns').onclick = () => { if (confirm('Alle Läufe löschen?')) { runs = []; store.set('runs', runs); renderRuns(); } };
$('target').value = store.get('target', '');
$('target').oninput = () => { store.set('target', $('target').value); render(); };
for (const ev of ['pointerdown', 'pointermove']) $('chart').addEventListener(ev, (e) => { selected = e.offsetX; drawChart(); });
addEventListener('resize', drawChart);

$('send').onclick = async () => {
  const pcm = ringFull ? [ring.subarray(ringPos), ring.subarray(0, ringPos)] : [ring.subarray(0, ringPos)];
  const n = pcm.reduce((a, b) => a + b.length, 0), v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, ctx.sampleRate, true); v.setUint32(28, ctx.sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const part of pcm) for (const s of part) { v.setInt16(o, Math.max(-1, Math.min(1, s)) * 32767, true); o += 2; }
  if (!LOCAL_SERVER) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
    a.href = url; a.download = `clocky-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.wav`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('sendInfo').textContent = `Datei ${a.download} erstellt.`;
    return;
  }
  $('sendInfo').textContent = 'Sende …';
  try {
    const r = await fetch('aufnahme', { method: 'POST', body: v.buffer });
    const t = await r.text();
    $('sendInfo').textContent = r.ok ? `Gespeichert als ${t}` : `Fehlgeschlagen: ${t}`;
  } catch { $('sendInfo').textContent = 'Fehlgeschlagen: PC nicht erreichbar.'; }
};

$('helpOpen').onclick = () => $('help').showModal();
$('helpClose').onclick = () => $('help').close();
$('help').onclick = (e) => { if (e.target === $('help')) $('help').close(); };

if (LOCAL_SERVER) {
  $('send').textContent = 'Tonprobe an PC senden';
  $('sendHelp').textContent = 'Schickt die letzten 30 Sekunden Ton an den Rechner, auf dem der Server läuft (Ordner „aufnahmen“). Sonst verlässt kein Ton dieses Gerät.';
}
renderRuns(); render();
