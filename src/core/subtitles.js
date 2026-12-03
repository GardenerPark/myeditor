'use strict';

// Builds subtitle lines from recognized words.
// word: { text, start, end } in seconds on the original timeline.

let nextId = 1;
const newId = () => `sub_${Date.now().toString(36)}_${nextId++}`;

const SENTENCE_END = /[.!?。？！]$/;

function cleanWords(words) {
  return words
    .map((w) => ({ text: String(w.text).trim(), start: w.start, end: w.end }))
    .filter((w) => w.text.length > 0);
}

// Automatic split: a fixed number of words per line, breaking early at the end
// of a sentence or at a long pause.
function autoSplit(words, { wordsPerLine = 4, maxGap = 0.8 } = {}) {
  const ws = cleanWords(words);
  const lines = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push(makeLine(cur));
    cur = [];
  };
  ws.forEach((w, i) => {
    const prev = ws[i - 1];
    if (cur.length && prev && w.start - prev.end > maxGap) flush();
    cur.push(w);
    if (cur.length >= wordsPerLine || SENTENCE_END.test(w.text)) flush();
  });
  flush();
  return lines;
}

function makeLine(ws) {
  return {
    id: newId(),
    text: ws.map((w) => w.text).join(' '),
    start: ws[0].start,
    end: ws[ws.length - 1].end,
  };
}

// The full transcript, one space between words, used for manual splitting.
function transcript(words) {
  return cleanWords(words).map((w) => w.text).join(' ');
}

// Manual split: the user breaks the transcript into lines with Enter and may
// fix misheard words. Each line is matched to the recognized words in order;
// when the word count changed, positions are scaled so timing stays close.
function manualSplit(words, editedText) {
  const ws = cleanWords(words);
  const lines = editedText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!ws.length || !lines.length) return [];
  const tokenCounts = lines.map((l) => l.split(/\s+/).length);
  const totalTokens = tokenCounts.reduce((a, b) => a + b, 0);
  const scale = ws.length / totalTokens;
  const out = [];
  let tokenPos = 0;
  for (let i = 0; i < lines.length; i++) {
    const from = Math.min(ws.length - 1, Math.round(tokenPos * scale));
    tokenPos += tokenCounts[i];
    const to = Math.max(from, Math.min(ws.length - 1, Math.round(tokenPos * scale) - 1));
    out.push({ id: newId(), text: lines[i], start: ws[from].start, end: ws[to].end });
  }
  // Keep lines from overlapping.
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].end) out[i].start = out[i - 1].end;
    if (out[i].end < out[i].start) out[i].end = out[i].start + 0.3;
  }
  return out;
}

// Punctuation switches: keep or drop "! ?" and ", ." in the shown text.
function applyPunctuation(text, { keepMarks = true, keepCommas = true } = {}) {
  let t = text;
  if (!keepMarks) t = t.replace(/[!?！？]/g, '');
  if (!keepCommas) t = t.replace(/[,.，。]/g, '');
  return t.replace(/\s{2,}/g, ' ').trim();
}

module.exports = { autoSplit, manualSplit, transcript, applyPunctuation, cleanWords };
