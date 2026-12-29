import test from 'node:test';
import assert from 'node:assert/strict';
import { beatTimes } from './synth.mjs';
import { simulate } from './simulate.mjs';

export const tempoTests = (period) => {
  for (const spd of [-60, 0, 15])
    test(`Tempo ${spd} s/Tag, Periode ${period}`, () => {
      const p = period / (1 + spd / 86400);
      const { tr, now } = simulate(beatTimes({ period: p, asym: 4, seconds: 180, jitter: 0.0007 }), { seconds: 180 });
      const got = (tr.rate(now).bph / (7200 / period) - 1) * 86400;
      assert.ok(Math.abs(got - spd) < 1.5, `gemessen ${got.toFixed(2)}`);
    });
};
