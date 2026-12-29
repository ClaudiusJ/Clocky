import test from 'node:test';
import assert from 'node:assert/strict';
import { beatTimes } from './synth.mjs';
import { simulate } from './simulate.mjs';

for (const sr of [44100, 48000])
  for (const asym of [0, 0.8, 1.5, 5, -12, 30])
    test(`Symmetrie ${asym} % bei ${sr} Hz`, () => {
      const { tr } = simulate(beatTimes({ asym, seconds: 45, jitter: 0.001 }), { seconds: 45, sr });
      assert.ok(tr.run, 'Uhr nicht erkannt');
      assert.ok(Math.abs(tr.period - 2) < 0.01, `Periode ${tr.period}`);
      assert.ok(Math.abs(Math.abs(tr.symmetry().pct) - Math.abs(asym)) < 0.4, `pct ${tr.symmetry().pct}`);
    });

