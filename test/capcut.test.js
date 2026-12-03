'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const capcut = require('../src/core/capcut');
const { STYLES } = require('../src/core/styles');

const US = 1e6;

function makeProject(root, name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'draft_meta_info.json'), JSON.stringify({ draft_name: name, tm_duration: 10 * US }));
  const draft = {
    duration: 10 * US,
    canvas_config: { width: 1920, height: 1080 },
    materials: {
      videos: [{ id: 'V1', type: 'video', path: '##_draftpath_placeholder_ABC_##/clip.mp4', duration: 20 * US }],
      speeds: [{ id: 'S1', type: 'speed', speed: 1 }],
      texts: [],
    },
    tracks: [
      { id: 'T1', type: 'video', segments: [
        { id: 'A', material_id: 'V1', source_timerange: { start: 2 * US, duration: 6 * US }, target_timerange: { start: 0, duration: 6 * US }, extra_material_refs: ['S1'] },
        { id: 'B', material_id: 'V1', source_timerange: { start: 10 * US, duration: 8 * US }, target_timerange: { start: 6 * US, duration: 4 * US }, extra_material_refs: [] },
      ] },
      { id: 'T2', type: 'sticker', segments: [
        { id: 'K', material_id: 'X', target_timerange: { start: 3 * US, duration: 2 * US } },
      ] },
    ],
  };
  fs.writeFileSync(path.join(dir, 'draft_content.json'), JSON.stringify(draft));
  return dir;
}

test('lists projects and resolves media paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const dir = makeProject(root, 'My Vlog');
  const list = capcut.listProjects(root);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'My Vlog');
  const { draft } = capcut.loadDraft(dir);
  const clips = capcut.mainClips(draft, dir);
  assert.equal(clips.length, 2);
  assert.equal(clips[0].path, path.join(dir, 'clip.mp4'));
  assert.equal(clips[1].sourceDuration / clips[1].targetDuration, 2);
});

test('applyCuts splits video clips, keeps speed, and closes gaps', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const dir = makeProject(root, 'p');
  const { draft } = capcut.loadDraft(dir);
  capcut.applyCuts(draft, [[1, 2], [7, 8]]);
  const segs = draft.tracks[0].segments;
  assert.deepEqual(segs.map((s) => [s.target_timerange.start / US, s.target_timerange.duration / US]), [[0, 1], [1, 4], [5, 1], [6, 2]]);
  assert.deepEqual(segs.map((s) => [s.source_timerange.start / US, s.source_timerange.duration / US]), [[2, 1], [4, 4], [10, 2], [14, 4]]);
  // Split pieces get their own copy of shared materials.
  assert.notEqual(segs[1].extra_material_refs[0], 'S1');
  assert.equal(draft.materials.speeds.length, 2);
  // The sticker 3..5 moves left by the first cut.
  const k = draft.tracks[1].segments[0].target_timerange;
  assert.deepEqual([k.start / US, k.duration / US], [2, 2]);
  assert.equal(draft.duration / US, 8);
});

test('adds subtitle track, backs up and restores', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const backups = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
  const dir = makeProject(root, 'p');
  const before = fs.readFileSync(path.join(dir, 'draft_content.json'), 'utf8');
  const b = capcut.backup(dir, backups);
  const { file, draft } = capcut.loadDraft(dir);
  capcut.addSubtitleTrack(draft, [{ text: '안녕하세요', start: 0.5, end: 1.5 }], STYLES[0]);
  capcut.saveDraft(file, draft);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const track = saved.tracks.find((t) => t.type === 'text');
  assert.equal(track.segments.length, 1);
  const mat = saved.materials.texts.find((t) => t.id === track.segments[0].material_id);
  assert.equal(JSON.parse(mat.content).text, '안녕하세요');
  assert.equal(capcut.listBackups(dir, backups)[0], b);
  capcut.restore(b, dir);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('reports encrypted drafts clearly', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const dir = makeProject(root, 'enc');
  fs.writeFileSync(path.join(dir, 'draft_content.json'), 'x9f0a$%binary');
  assert.throws(() => capcut.loadDraft(dir), (e) => e.code === 'ENCRYPTED_DRAFT');
});
