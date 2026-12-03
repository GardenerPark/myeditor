'use strict';

// Maps times on the original timeline to the timeline after cuts are removed.
// cuts: sorted, non-overlapping [[start, end]] in seconds.

function mapTime(t, cuts) {
  let shift = 0;
  for (const [s, e] of cuts) {
    if (t >= e) shift += e - s;
    else if (t > s) return s - shift; // inside a cut: snap to where the cut was
    else break;
  }
  return t - shift;
}

// Maps a range; returns null when the whole range falls inside cuts.
function mapRange(start, end, cuts) {
  const a = mapTime(start, cuts);
  const b = mapTime(end, cuts);
  return b - a > 1e-6 ? [a, b] : null;
}

// Parts of [start, end] that survive the cuts, in original time.
function keptParts(start, end, cuts) {
  const parts = [];
  let cursor = start;
  for (const [s, e] of cuts) {
    if (e <= cursor) continue;
    if (s >= end) break;
    if (s > cursor) parts.push([cursor, Math.min(s, end)]);
    cursor = Math.max(cursor, e);
    if (cursor >= end) break;
  }
  if (cursor < end) parts.push([cursor, end]);
  return parts;
}

module.exports = { mapTime, mapRange, keptParts };
