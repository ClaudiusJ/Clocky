import { TickDetector, ClockTracker } from '../public/detector.js';
import { render } from './synth.mjs';

export function simulate(beats, opt) {
  const sr = opt.sr ?? 48000, audio = render(beats, opt);
  const tr = new ClockTracker(), ended = [];
  const det = new TickDetector(sr, (e) => tr.addTick(e));
  let next = 0.5;
  for (let i = 0; i < audio.length; i += 1024) {
    det.process(audio.subarray(i, i + 1024), i);
    const now = (i + 1024) / sr;
    if (now >= next) { next += 0.5; const e = tr.update(now); if (e) ended.push(e); opt.onUpdate?.(tr, now); }
  }
  return { tr, ended, now: audio.length / sr };
}

