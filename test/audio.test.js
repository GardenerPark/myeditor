'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const audio = require('../src/core/audio');
const { detectVoiced, computeCuts } = require('../src/core/silence');

test('atempoChain stays inside ffmpeg limits', () => {
  assert.equal(audio.atempoChain(4), 'atempo=2,atempo=2.00000');
  assert.equal(audio.atempoChain(0.25), 'atempo=0.5,atempo=0.50000');
});

test('decodes a clip and finds the silent middle', async (t) => {
  let ff;
  try { ff = audio.ffmpegPath(); execFileSync(ff, ['-version']); } catch { return t.skip('ffmpeg not available'); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-'));
  const file = path.join(dir, 'tone.wav');
  execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1',
    '-filter_complex', '[0][1][2]concat=n=3:v=0:a=1', file]);
  const samples = await audio.timelineAudio([{ path: file, targetStart: 0, targetDuration: 3.5, sourceStart: 0, sourceDuration: 3.5 }], 3.5);
  const { ranges } = detectVoiced(samples, audio.SAMPLE_RATE);
  const r = computeCuts({ duration: 3.5, voiced: ranges, preset: 'tight' });
  assert.equal(r.count, 1);
  assert.ok(Math.abs(r.removed - 1.37) < 0.1, `removed ${r.removed}`);
  audio.writeWav(path.join(dir, 'out.wav'), samples);
  assert.equal(fs.statSync(path.join(dir, 'out.wav')).size, 44 + samples.length * 2);
});
