'use strict';

// Reading and writing CapCut desktop drafts.
// A draft is a folder holding draft_meta_info.json (name, cover) and the
// timeline in draft_content.json (draft_info.json on some Windows builds).
// Times inside the timeline are microseconds.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { keptParts, mapTime, mapRange } = require('./timeline');
const { hexToRgb01 } = require('./styles');

const US = 1_000_000;
const CONTENT_FILES = ['draft_content.json', 'draft_info.json'];

class EncryptedDraftError extends Error {
  constructor(file) {
    super('이 프로젝트 파일은 CapCut이 암호화해서 직접 고칠 수 없습니다. SRT로 내보내 CapCut에서 불러와 주세요.');
    this.code = 'ENCRYPTED_DRAFT';
    this.file = file;
  }
}

function defaultDraftRoots() {
  const home = os.homedir();
  const roots = [];
  if (process.platform === 'darwin') {
    roots.push(path.join(home, 'Movies', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft'));
  } else if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    roots.push(path.join(local, 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft'));
    roots.push(path.join(local, 'CapCut Drafts'));
  }
  return roots.filter((r) => fs.existsSync(r));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function contentFileOf(dir) {
  for (const f of CONTENT_FILES) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function listProjects(root) {
  if (!root || !fs.existsSync(root)) return [];
  const out = [];
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    const metaFile = path.join(dir, 'draft_meta_info.json');
    if (!fs.statSync(dir).isDirectory() || !fs.existsSync(metaFile)) continue;
    let meta = {};
    try { meta = readJson(metaFile); } catch { /* keep going with folder name */ }
    const cover = [meta.draft_cover, 'draft_cover.jpg']
      .filter(Boolean)
      .map((c) => (path.isAbsolute(c) ? c : path.join(dir, c)))
      .find((c) => fs.existsSync(c)) || null;
    out.push({
      dir,
      name: meta.draft_name || name,
      cover,
      durationSec: (meta.tm_duration || 0) / US,
      modified: meta.tm_draft_modified ? Math.floor(meta.tm_draft_modified / 1000) : fs.statSync(dir).mtimeMs,
      contentFile: contentFileOf(dir),
    });
  }
  return out.sort((a, b) => b.modified - a.modified);
}

function loadDraft(dir) {
  const file = contentFileOf(dir);
  if (!file) throw new Error('프로젝트 안에서 타임라인 파일을 찾지 못했습니다.');
  const raw = fs.readFileSync(file, 'utf8');
  try {
    return { file, draft: JSON.parse(raw) };
  } catch {
    throw new EncryptedDraftError(file);
  }
}

// CapCut stores media paths with a placeholder for the draft folder.
function resolveMediaPath(p, dir) {
  if (!p) return p;
  return p.replace(/##_draftpath_placeholder_[^#]*_##/, dir).replace(/\\/g, path.sep === '\\' ? '\\' : '/');
}

function mainVideoTrack(draft) {
  return (draft.tracks || []).find((t) => t.type === 'video' && (t.segments || []).length) || null;
}

// The clips on the main video track, in seconds, with their source files.
function mainClips(draft, dir) {
  const track = mainVideoTrack(draft);
  if (!track) return [];
  const videos = (draft.materials && draft.materials.videos) || [];
  return track.segments
    .map((seg) => {
      const mat = videos.find((v) => v.id === seg.material_id);
      if (!mat || mat.type === 'photo') return null;
      return {
        path: resolveMediaPath(mat.path, dir),
        targetStart: seg.target_timerange.start / US,
        targetDuration: seg.target_timerange.duration / US,
        sourceStart: (seg.source_timerange ? seg.source_timerange.start : 0) / US,
        sourceDuration: (seg.source_timerange ? seg.source_timerange.duration : seg.target_timerange.duration) / US,
        volume: seg.volume ?? 1,
      };
    })
    .filter(Boolean);
}

function draftDurationSec(draft) {
  if (draft.duration) return draft.duration / US;
  let end = 0;
  for (const t of draft.tracks || []) {
    for (const s of t.segments || []) end = Math.max(end, (s.target_timerange.start + s.target_timerange.duration) / US);
  }
  return end;
}

const uid = () => crypto.randomUUID().toUpperCase();

// Copies every material a segment refers to, so split pieces don't share them.
function cloneRefs(draft, refs) {
  const mats = draft.materials || {};
  return (refs || []).map((ref) => {
    for (const key of Object.keys(mats)) {
      const list = mats[key];
      if (!Array.isArray(list)) continue;
      const found = list.find((m) => m && m.id === ref);
      if (found) {
        const copy = JSON.parse(JSON.stringify(found));
        copy.id = uid();
        list.push(copy);
        return copy.id;
      }
    }
    return ref;
  });
}

// Removes the cut ranges (seconds) from every track and closes the gaps.
// Video and audio clips are split; other items move and shrink.
function applyCuts(draft, cuts) {
  if (!cuts.length) return draft;
  for (const track of draft.tracks || []) {
    const splittable = track.type === 'video' || track.type === 'audio';
    const next = [];
    for (const seg of track.segments || []) {
      const ts = seg.target_timerange.start / US;
      const td = seg.target_timerange.duration / US;
      if (splittable && seg.source_timerange) {
        const ratio = seg.source_timerange.duration / seg.target_timerange.duration || 1;
        const parts = keptParts(ts, ts + td, cuts);
        parts.forEach(([a, b], i) => {
          const piece = i === 0 ? seg : JSON.parse(JSON.stringify(seg));
          if (i > 0) {
            piece.id = uid();
            piece.extra_material_refs = cloneRefs(draft, seg.extra_material_refs);
          }
          const srcStart = seg.source_timerange.start;
          piece.source_timerange = {
            start: Math.round(srcStart + (a - ts) * US * ratio),
            duration: Math.round((b - a) * US * ratio),
          };
          piece.target_timerange = {
            start: Math.round(mapTime(a, cuts) * US),
            duration: Math.round((b - a) * US),
          };
          next.push(piece);
        });
      } else {
        const r = mapRange(ts, ts + td, cuts);
        if (!r) continue;
        seg.target_timerange = { start: Math.round(r[0] * US), duration: Math.round((r[1] - r[0]) * US) };
        next.push(seg);
      }
    }
    // Keep source ranges in order for the cloned pieces we appended.
    track.segments = next.sort((x, y) => x.target_timerange.start - y.target_timerange.start);
  }
  draft.duration = Math.round(mapTime(draftDurationSec(draft), cuts) * US);
  return draft;
}

function textContent(text, style) {
  const content = {
    text,
    styles: [{
      fill: { alpha: 1, content: { render_type: 'solid', solid: { alpha: 1, color: hexToRgb01(style.color) } } },
      range: [0, [...text].length],
      size: style.size,
      bold: !!style.bold,
      italic: false,
      underline: false,
      strokes: style.strokeColor
        ? [{ content: { render_type: 'solid', solid: { alpha: 1, color: hexToRgb01(style.strokeColor) } }, width: style.strokeWidth }]
        : [],
    }],
  };
  return JSON.stringify(content);
}

// Adds a text track holding one item per subtitle line (seconds, final timeline).
function addSubtitleTrack(draft, lines, style) {
  draft.materials = draft.materials || {};
  draft.materials.texts = draft.materials.texts || [];
  draft.materials.material_animations = draft.materials.material_animations || [];
  const segments = [];
  lines.forEach((line, i) => {
    const textId = uid();
    const animId = uid();
    draft.materials.texts.push({
      id: textId,
      type: 'text',
      content: textContent(line.text, style),
      alignment: 1,
      typesetting: 0,
      letter_spacing: 0,
      line_spacing: 0.02,
      line_feed: 1,
      line_max_width: 0.82,
      force_apply_line_max_width: false,
      check_flag: 7,
      font_size: style.size,
      text_color: style.color,
      border_color: style.strokeColor || '',
      border_width: style.strokeWidth || 0,
      background_color: style.bgColor || '',
      background_alpha: style.bgColor ? style.bgAlpha : 1,
      background_style: style.bgColor ? 1 : 0,
      background_round_radius: 0,
      name: '',
      group_id: 'myeditor',
    });
    draft.materials.material_animations.push({ id: animId, type: 'sticker_animation', animations: [], multi_language_current: 'none' });
    segments.push({
      id: uid(),
      material_id: textId,
      target_timerange: { start: Math.round(line.start * US), duration: Math.max(1, Math.round((line.end - line.start) * US)) },
      source_timerange: null,
      extra_material_refs: [animId],
      clip: { alpha: 1, flip: { horizontal: false, vertical: false }, rotation: 0, scale: { x: 1, y: 1 }, transform: { x: 0, y: style.positionY } },
      uniform_scale: { on: true, value: 1 },
      render_index: 14000 + i,
      track_render_index: 0,
      visible: true,
      volume: 1,
      speed: 1,
      common_keyframes: [],
      keyframe_refs: [],
      enable_adjust: true,
      enable_color_curves: true,
      enable_lut: true,
    });
  });
  draft.tracks = draft.tracks || [];
  draft.tracks.push({ id: uid(), type: 'text', attribute: 0, flag: 0, name: 'myeditor', is_default_name: false, segments });
  const end = lines.length ? lines[lines.length - 1].end * US : 0;
  draft.duration = Math.max(draft.duration || 0, Math.round(end));
  return draft;
}

// --- backup and restore -------------------------------------------------

const BACKUP_FILES = ['draft_meta_info.json', ...CONTENT_FILES, ...CONTENT_FILES.map((f) => f + '.bak')];

function backup(dir, backupRoot) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupRoot, path.basename(dir), stamp);
  fs.mkdirSync(dest, { recursive: true });
  const saved = [];
  for (const f of BACKUP_FILES) {
    const src = path.join(dir, f);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(dest, f)); saved.push(f); }
  }
  fs.writeFileSync(path.join(dest, 'myeditor-backup.json'), JSON.stringify({ dir, saved, at: Date.now() }, null, 2));
  return dest;
}

function listBackups(dir, backupRoot) {
  const base = path.join(backupRoot, path.basename(dir));
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).sort().reverse().map((s) => path.join(base, s));
}

function restore(backupDir, dir) {
  const info = readJson(path.join(backupDir, 'myeditor-backup.json'));
  for (const f of info.saved) fs.copyFileSync(path.join(backupDir, f), path.join(dir, f));
  return info.saved;
}

// Writes the edited timeline back. CapCut keeps a .bak copy next to the
// timeline and may prefer it, so that copy is updated too.
function saveDraft(file, draft) {
  const text = JSON.stringify(draft);
  fs.writeFileSync(file, text);
  if (fs.existsSync(file + '.bak')) fs.writeFileSync(file + '.bak', text);
  const metaFile = path.join(path.dirname(file), 'draft_meta_info.json');
  if (fs.existsSync(metaFile)) {
    try {
      const meta = readJson(metaFile);
      meta.tm_duration = draft.duration;
      meta.tm_draft_modified = Date.now() * 1000;
      fs.writeFileSync(metaFile, JSON.stringify(meta));
    } catch { /* meta is optional */ }
  }
}

module.exports = {
  US,
  EncryptedDraftError,
  defaultDraftRoots,
  listProjects,
  loadDraft,
  mainClips,
  draftDurationSec,
  applyCuts,
  addSubtitleTrack,
  backup,
  listBackups,
  restore,
  saveDraft,
  resolveMediaPath,
};
