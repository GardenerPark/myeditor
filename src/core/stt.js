'use strict';

// On-device speech recognition with Whisper running through ONNX Runtime.
// The model is downloaded once into the app's data folder; after that,
// recognition works offline and audio never leaves the computer.

const MODELS = {
  fast: { id: 'onnx-community/whisper-base_timestamped', label: '빠르게' },
  accurate: { id: 'onnx-community/whisper-small_timestamped', label: '정확하게' },
};

let cached = { key: null, pipe: null };

async function getPipeline(modelKey, cacheDir, onProgress) {
  if (cached.key === modelKey && cached.pipe) return cached.pipe;
  const { pipeline, env } = await import('@huggingface/transformers');
  if (cacheDir) env.cacheDir = cacheDir;
  const model = (MODELS[modelKey] || MODELS.fast).id;
  const pipe = await pipeline('automatic-speech-recognition', model, {
    dtype: 'q8',
    progress_callback: (p) => {
      if (p.status === 'progress' && typeof p.progress === 'number') onProgress({ stage: 'download', value: p.progress / 100 });
    },
  });
  cached = { key: modelKey, pipe };
  return pipe;
}

const SR = 16000;

// Whisper reads at most 30 seconds at a time. Long audio is split at the
// quietest moment between 20 and 30 seconds so words are not cut in half.
function splitPoints(samples) {
  const points = [0];
  const frame = SR / 50;
  let pos = 0;
  while (samples.length - pos > 30 * SR) {
    let best = pos + 30 * SR;
    let bestEnergy = Infinity;
    for (let f = pos + 20 * SR; f + frame <= pos + 30 * SR; f += frame) {
      let e = 0;
      for (let j = f; j < f + frame; j++) e += samples[j] * samples[j];
      if (e < bestEnergy) { bestEnergy = e; best = f + frame / 2; }
    }
    pos = Math.round(best);
    points.push(pos);
  }
  points.push(samples.length);
  return points;
}

// samples: Float32Array, mono, 16 kHz. Returns words with times in seconds.
async function transcribe(samples, { model = 'fast', language = 'korean', cacheDir, onProgress = () => {} } = {}) {
  const pipe = await getPipeline(model, cacheDir, onProgress);
  onProgress({ stage: 'recognize', value: 0 });
  const points = splitPoints(samples);
  const words = [];
  for (let i = 0; i < points.length - 1; i++) {
    const piece = samples.subarray(points[i], points[i + 1]);
    const result = await pipe(piece, { language, task: 'transcribe', return_timestamps: 'word' });
    const base = points[i] / SR;
    const pieceEnd = piece.length / SR;
    for (const c of result.chunks || []) {
      const [s, e] = c.timestamp || [];
      if (s == null) continue;
      words.push({ text: c.text.trim(), start: base + s, end: base + Math.min(pieceEnd, e ?? s + 0.3) });
    }
    onProgress({ stage: 'recognize', value: (i + 1) / (points.length - 1) });
  }
  return words.filter((w) => w.text);
}

module.exports = { MODELS, transcribe, splitPoints };
