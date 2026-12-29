import test from 'node:test';
import assert from 'node:assert/strict';
import { beatTimes, rng } from './synth.mjs';
import { simulate } from './simulate.mjs';

test('Stillstand: Laufzeit wird erfasst', () => {
  const { ended, tr } = simulate(beatTimes({ asym: 10, seconds: 50, jitter: 0.001 }), { seconds: 70 });
  assert.equal(ended.length, 1);
  assert.equal(tr.run, null);
  assert.ok(Math.abs(ended[0].duration - 48) < 2.5, `Dauer ${ended[0].duration}`);
});

test('Störgeräusche und fehlende Schläge', () => {
  const r = rng(5);
  const beats = beatTimes({ asym: 6, seconds: 90, jitter: 0.002 }).filter(() => r() > 0.07);
  const clicks = Array.from({ length: 14 }, () => 5 + r() * 80);
  const { tr, ended } = simulate(beats, { seconds: 90, clicks, noise: 0.006 });
  assert.equal(ended.length, 0);
  assert.ok(tr.run && tr.run.start < 5);
  assert.ok(Math.abs(Math.abs(tr.symmetry().pct) - 6) < 0.6, `pct ${tr.symmetry().pct}`);
});

test('Nur Rauschen oder Zufallsklicks: keine Uhr', () => {
  for (const seed of [3, 11, 29, 40, 57]) {
    const r = rng(seed), clicks = Array.from({ length: 50 }, () => 1 + r() * 58);
    let locked = 0;
    simulate([], { seconds: 60, clicks, onUpdate: (tr) => { if (tr.run) locked++; } });
    assert.equal(locked, 0, `seed ${seed}: ${locked}`);
  }
});

test('Nur eine Schlagseite hörbar wird gemeldet', () => {
  const { tr } = simulate(beatTimes({ seconds: 40 }).filter((b) => b.side === 'A'), { seconds: 40 });
  assert.equal(tr.run, null);
  assert.equal(tr.single, true);
});

test('Neustart nach Anpassen, Seiten bleiben stabil', () => {
  const a = beatTimes({ asym: 20, seconds: 40 });
  const { tr } = simulate(a, { seconds: 40, onUpdate: (t, now) => { if (now === 25) t.markAdjustment(now); } });
  const sides = tr.run.beats.map((e) => e.side).join('');
  assert.ok(!/AA|BB/.test(sides), sides);
});

test('Ratschlag stimmt mit Pendelphysik überein', () => {
  // x(t) = sin(wt), rechts positiv. Schlag rechts bei x=+b (auswärts), links bei x=-a.
  // Rechter Schlag weiter außen (b > a) bedeutet: Werk ist nach rechts verdreht -> linke Seite anheben.
  for (const [a, b, want] of [[0.3, 0.6, 'links'], [0.6, 0.3, 'rechts']]) {
    const beats = [];
    for (let k = 0; k < 20; k++) {
      beats.push({ t: 1 + 2 * k + Math.asin(b) / Math.PI, side: 'A' });
      beats.push({ t: 2 + 2 * k + Math.asin(a) / Math.PI, side: 'B' });
    }
    const { tr } = simulate(beats, { seconds: 40 });
    assert.ok(tr.setLeft(1 + 2 * 18 + 1.5 + 0.1)); // x = -1, etwas verspätet getippt
    assert.equal(tr.advice(), want);
  }
});

for (const jump of [0.3, 0.7, 1.0])
  test(`Taktsprung um ${jump} s beendet den Lauf nicht`, () => {
    const beats = beatTimes({ asym: 8, seconds: 80, jitter: 0.001 }).map((b) => (b.t > 40 ? { ...b, t: b.t + jump } : b));
    const { tr, ended, now } = simulate(beats, { seconds: 80 });
    assert.equal(ended.length, 0);
    assert.ok(tr.run.start < 4);
    assert.ok(Math.abs(Math.abs(tr.symmetry().pct) - 8) < 0.5);
    assert.ok(Math.abs(tr.rate(now).bph - 3600) < 1, `bph ${tr.rate(now).bph}`);
  });
