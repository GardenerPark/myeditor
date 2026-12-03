'use strict';

// Finds quiet parts of a mono 16 kHz signal and turns them into cut ranges.
// All times are in seconds on the project timeline.

const PRESETS = {
  tight: { id: 'tight', label: '바짝', minSilence: 0.25, padBefore: 0.05, padAfter: 0.08 },
  normal: { id: 'normal', label: '보통', minSilence: 0.45, padBefore: 0.1, padAfter: 0.15 },
  loose: { id: 'loose', label: '여유', minSilence: 0.8, padBefore: 0.2, padAfter: 0.3 },
  none: { id: 'none', label: '자르지 않음', minSilence: Infinity, padBefore: 0, padAfter: 0 },
};

const FRAME_SEC = 0.02;

function frameLevels(samples, sampleRate) {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SEC));
  const n = Math.ceil(samples.length / frame);
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const end = Math.min(samples.length, (i + 1) * frame);
    for (let j = i * frame; j < end; j++) sum += samples[j] * samples[j];
    const rms = Math.sqrt(sum / Math.max(1, end - i * frame));
    db[i] = 20 * Math.log10(rms + 1e-9);
  }
  return db;
}

function percentile(arr, p) {
  const sorted = Array.from(arr).sort((a, b) => a - b);
  if (!sorted.length) return -90;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

// Returns [[start, end], ...] where sound is above the threshold.
function detectVoiced(samples, sampleRate, opts = {}) {
  const db = frameLevels(samples, sampleRate);
  const floor = percentile(db, 0.1);
  const peak = percentile(db, 0.98);
  // Threshold sits between the noise floor and speech level, never below -50 dB.
  const threshold = opts.thresholdDb ?? Math.max(-50, floor + Math.min(15, (peak - floor) * 0.35));
  const ranges = [];
  let start = -1;
  for (let i = 0; i < db.length; i++) {
    const on = db[i] > threshold;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { ranges.push([start * FRAME_SEC, i * FRAME_SEC]); start = -1; }
  }
  if (start >= 0) ranges.push([start * FRAME_SEC, db.length * FRAME_SEC]);
  return { ranges, threshold };
}

function mergeRanges(ranges) {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

// speech: [[s,e]] voiced ranges, words: [{start,end}] from speech recognition.
// Words are always kept whole, so the first and last sounds of a word are never cut.
function computeCuts({ duration, voiced = [], words = [], preset = 'normal' }) {
  const p = typeof preset === 'string' ? PRESETS[preset] : preset;
  if (!p || !Number.isFinite(p.minSilence)) return { cuts: [], removed: 0, count: 0 };
  const keep = mergeRanges([
    ...voiced.map(([s, e]) => [s - p.padBefore, e + p.padAfter]),
    ...words.map((w) => [w.start - p.padBefore, w.end + p.padAfter]),
  ].map(([s, e]) => [Math.max(0, s), Math.min(duration, e)]));

  const cuts = [];
  let cursor = 0;
  for (const [s, e] of keep) {
    if (s - cursor >= p.minSilence) cuts.push([round(cursor), round(s)]);
    cursor = Math.max(cursor, e);
  }
  if (duration - cursor >= p.minSilence) cuts.push([round(cursor), round(duration)]);
  const removed = round(cuts.reduce((acc, [s, e]) => acc + (e - s), 0));
  return { cuts, removed, count: cuts.length };
}

function round(x) { return Math.round(x * 1000) / 1000; }

module.exports = { PRESETS, detectVoiced, computeCuts, mergeRanges, frameLevels };
