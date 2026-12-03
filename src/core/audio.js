'use strict';

// Builds one mono 16 kHz track that follows the project timeline, by
// decoding each clip of the main video track with ffmpeg.

const { spawn } = require('child_process');
const fs = require('fs');

const SAMPLE_RATE = 16000;

function ffmpegPath() {
  try {
    // In a packaged app the binary is unpacked next to the asar archive.
    const p = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(p)) return p;
  } catch { /* fall back to ffmpeg on PATH */ }
  return 'ffmpeg';
}

function atempoChain(ratio) {
  const parts = [];
  let r = ratio;
  while (r > 2) { parts.push('atempo=2'); r /= 2; }
  while (r < 0.5) { parts.push('atempo=0.5'); r /= 0.5; }
  parts.push(`atempo=${r.toFixed(5)}`);
  return parts.join(',');
}

function decodeClip(clip) {
  return new Promise((resolve, reject) => {
    const ratio = clip.sourceDuration && clip.targetDuration ? clip.sourceDuration / clip.targetDuration : 1;
    const args = ['-v', 'error', '-ss', String(clip.sourceStart || 0)];
    if (clip.sourceDuration) args.push('-t', String(clip.sourceDuration));
    args.push('-i', clip.path, '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE));
    if (Math.abs(ratio - 1) > 0.001) args.push('-af', atempoChain(ratio));
    args.push('-f', 'f32le', 'pipe:1');
    const proc = spawn(ffmpegPath(), args);
    const chunks = [];
    let err = '';
    proc.stdout.on('data', (c) => chunks.push(c));
    proc.stderr.on('data', (c) => { err += c; });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        // Clips without sound are fine: they just stay silent.
        if (/does not contain any stream|Output file .* does not contain/i.test(err)) return resolve(new Float32Array(0));
        return reject(new Error(`ffmpeg 오류: ${err.trim().split('\n').pop()}`));
      }
      const buf = Buffer.concat(chunks);
      resolve(new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)).slice());
    });
  });
}

async function timelineAudio(clips, durationSec, onProgress = () => {}) {
  const out = new Float32Array(Math.ceil(durationSec * SAMPLE_RATE));
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const pcm = await decodeClip(c);
    const offset = Math.round(c.targetStart * SAMPLE_RATE);
    const max = Math.min(pcm.length, Math.round(c.targetDuration * SAMPLE_RATE), out.length - offset);
    for (let j = 0; j < max; j++) out[offset + j] += pcm[j] * (c.volume ?? 1);
    onProgress((i + 1) / clips.length);
  }
  return out;
}

// 16-bit WAV so the review screen can play each line.
function writeWav(file, samples, sampleRate = SAMPLE_RATE) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

module.exports = { SAMPLE_RATE, timelineAudio, decodeClip, writeWav, atempoChain, ffmpegPath };
