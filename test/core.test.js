'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapTime, mapRange, keptParts } = require('../src/core/timeline');
const { computeCuts, detectVoiced } = require('../src/core/silence');
const subs = require('../src/core/subtitles');
const { toSrt, stamp } = require('../src/core/srt');

test('mapTime shifts times after cuts and snaps times inside a cut', () => {
  const cuts = [[2, 3], [5, 7]];
  assert.equal(mapTime(1, cuts), 1);
  assert.equal(mapTime(2.5, cuts), 2);
  assert.equal(mapTime(4, cuts), 3);
  assert.equal(mapTime(8, cuts), 5);
  assert.equal(mapRange(2.2, 2.8, cuts), null);
  assert.deepEqual(keptParts(0, 10, cuts), [[0, 2], [3, 5], [7, 10]]);
  assert.deepEqual(keptParts(2.5, 6, cuts), [[3, 5]]);
});

test('computeCuts keeps words whole and respects presets', () => {
  const words = [{ start: 0.5, end: 1.0 }, { start: 3.0, end: 3.5 }];
  const r = computeCuts({ duration: 5, words, preset: 'normal' });
  assert.equal(r.count, 2); // 0..0.4 is shorter than the minimum silence
  for (const [s, e] of r.cuts) for (const w of words) assert.ok(e <= w.start || s >= w.end);
  assert.equal(computeCuts({ duration: 5, words, preset: 'none' }).count, 0);
  assert.ok(computeCuts({ duration: 5, words, preset: 'tight' }).removed > computeCuts({ duration: 5, words, preset: 'loose' }).removed);
});

test('detectVoiced finds a tone between silences', () => {
  const sr = 16000;
  const s = new Float32Array(sr * 3);
  for (let i = sr; i < sr * 2; i++) s[i] = 0.3 * Math.sin(i / 5);
  const { ranges } = detectVoiced(s, sr);
  assert.equal(ranges.length, 1);
  assert.ok(Math.abs(ranges[0][0] - 1) < 0.05 && Math.abs(ranges[0][1] - 2) < 0.05);
});

const words = '안녕하세요 오늘은 영상 편집을 쉽게 하는 방법을 알려 드릴게요. 시작해 볼까요?'
  .split(' ').map((t, i) => ({ text: t, start: i, end: i + 0.8 }));

test('autoSplit groups words and breaks at sentence ends', () => {
  const lines = subs.autoSplit(words, { wordsPerLine: 4 });
  assert.deepEqual(lines.map((l) => l.text), ['안녕하세요 오늘은 영상 편집을', '쉽게 하는 방법을 알려', '드릴게요.', '시작해 볼까요?']);
  assert.equal(lines[0].start, 0);
  assert.equal(lines[0].end, 3.8);
});

test('manualSplit follows user line breaks and fixed words', () => {
  const lines = subs.manualSplit(words, '안녕하세요\n오늘은 영상편집을 쉽게 하는\n방법을 알려 드릴게요.\n시작해 볼까요?');
  assert.equal(lines.length, 4);
  assert.equal(lines[0].start, 0);
  assert.equal(lines[3].end, words[words.length - 1].end);
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i].start >= lines[i - 1].end);
});

test('applyPunctuation switches', () => {
  assert.equal(subs.applyPunctuation('네, 좋아요! 그렇죠?', { keepMarks: false, keepCommas: true }), '네, 좋아요 그렇죠');
  assert.equal(subs.applyPunctuation('네, 좋아요. 정말!', { keepMarks: true, keepCommas: false }), '네 좋아요 정말!');
});

test('toSrt formats cues', () => {
  assert.equal(stamp(3661.5), '01:01:01,500');
  assert.equal(toSrt([{ text: 'a', start: 0, end: 1.25 }]), '1\n00:00:00,000 --> 00:00:01,250\na\n');
});

test('speech is fed to the recognizer in pieces of at most 30 seconds, split at quiet spots', () => {
  const { splitPoints } = require('../src/core/stt');
  const sr = 16000;
  const s = new Float32Array(sr * 70).map((_, i) => 0.2 * Math.sin(i / 7));
  s.fill(0, sr * 25, sr * 25.5); // a pause at 25 s
  const p = splitPoints(s);
  for (let i = 1; i < p.length; i++) assert.ok(p[i] - p[i - 1] <= 30 * sr);
  assert.ok(Math.abs(p[1] / sr - 25.25) < 0.3, `split at ${p[1] / sr}`);
  assert.equal(p[p.length - 1], s.length);
});
