'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const capcut = require('./src/core/capcut');
const audio = require('./src/core/audio');
const silence = require('./src/core/silence');
const subs = require('./src/core/subtitles');
const { STYLES, getStyle } = require('./src/core/styles');
const { mapRange } = require('./src/core/timeline');
const { toSrt } = require('./src/core/srt');
const stt = require('./src/core/stt');

let win;
// What the user is working on right now.
let session = null;

const dataDir = () => app.getPath('userData');
const backupRoot = () => path.join(dataDir(), 'backups');

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'myeditor',
    backgroundColor: '#14161a',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

const progress = (stage, value) => win && win.webContents.send('progress', { stage, value });

// Wraps a handler so errors reach the screen as a message instead of a crash.
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });
}

handle('app:info', () => ({ platform: process.platform, roots: capcut.defaultDraftRoots(), styles: STYLES, presets: silence.PRESETS, models: stt.MODELS }));

handle('projects:pickRoot', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'CapCut 프로젝트 폴더 고르기', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

handle('projects:list', (root) => capcut.listProjects(root));

async function prepareAudio(clips, duration) {
  const samples = await audio.timelineAudio(clips, duration, (v) => progress('audio', v));
  const wavPath = path.join(app.getPath('temp'), `myeditor-${Date.now()}.wav`);
  audio.writeWav(wavPath, samples);
  const { ranges } = silence.detectVoiced(samples, audio.SAMPLE_RATE);
  return { samples, wavPath, voiced: ranges };
}

handle('project:open', async (dir) => {
  const { file, draft } = capcut.loadDraft(dir);
  const clips = capcut.mainClips(draft, dir);
  if (!clips.length) throw new Error('메인 영상 트랙에 영상이 없습니다. CapCut에서 영상을 먼저 넣어 주세요.');
  const missing = clips.find((c) => !fs.existsSync(c.path));
  if (missing) throw new Error(`영상 파일을 찾을 수 없습니다: ${missing.path}`);
  const duration = capcut.draftDurationSec(draft);
  const a = await prepareAudio(clips, duration);
  session = { mode: 'capcut', dir, file, duration, ...a, words: [] };
  return { mode: 'capcut', duration, wavPath: a.wavPath };
});

// Without a readable CapCut project, a plain video can still be transcribed
// and exported as SRT.
handle('video:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: '영상 파일 고르기', properties: ['openFile'], filters: [{ name: '영상', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mp3', 'wav', 'm4a'] }] });
  if (r.canceled) return null;
  const file = r.filePaths[0];
  const samples = await audio.decodeClip({ path: file, sourceStart: 0 });
  const duration = samples.length / audio.SAMPLE_RATE;
  const a = await prepareAudio([{ path: file, targetStart: 0, targetDuration: duration, sourceStart: 0, sourceDuration: duration }], duration);
  session = { mode: 'video', videoPath: file, duration, ...a, words: [] };
  return { mode: 'video', duration, wavPath: a.wavPath, name: path.basename(file) };
});

handle('stt:run', async (modelKey) => {
  if (!session) throw new Error('프로젝트를 먼저 골라 주세요.');
  session.words = await stt.transcribe(session.samples, {
    model: modelKey,
    cacheDir: path.join(dataDir(), 'models'),
    onProgress: ({ stage, value }) => progress(stage, value),
  });
  return { words: session.words, transcript: subs.transcript(session.words) };
});

handle('cuts:preview', (presetId) => {
  return silence.computeCuts({ duration: session.duration, voiced: session.voiced, words: session.words, preset: presetId });
});

handle('subs:auto', (wordsPerLine) => subs.autoSplit(session.words, { wordsPerLine }));
handle('subs:manual', (text) => subs.manualSplit(session.words, text));

// Lines move to the cut timeline; lines that were fully cut are dropped.
function finalLines(lines, cuts, punct) {
  return lines
    .map((l) => {
      const r = mapRange(l.start, l.end, cuts);
      const text = subs.applyPunctuation(l.text, punct);
      return r && text ? { text, start: r[0], end: r[1] } : null;
    })
    .filter(Boolean);
}

handle('capcut:insert', ({ cuts, lines, styleId, punct }) => {
  if (!session || session.mode !== 'capcut') throw new Error('CapCut 프로젝트가 열려 있지 않습니다.');
  const backupDir = capcut.backup(session.dir, backupRoot());
  const { file, draft } = capcut.loadDraft(session.dir);
  capcut.applyCuts(draft, cuts);
  capcut.addSubtitleTrack(draft, finalLines(lines, cuts, punct), getStyle(styleId));
  capcut.saveDraft(file, draft);
  return { backupDir };
});

handle('capcut:restore', () => {
  if (!session || session.mode !== 'capcut') throw new Error('CapCut 프로젝트가 열려 있지 않습니다.');
  const [latest] = capcut.listBackups(session.dir, backupRoot());
  if (!latest) throw new Error('되돌릴 백업이 없습니다.');
  capcut.restore(latest, session.dir);
  return { restoredFrom: latest };
});

handle('srt:export', async ({ cuts, lines, punct }) => {
  const r = await dialog.showSaveDialog(win, { title: '자막 파일 저장', defaultPath: 'subtitles.srt', filters: [{ name: 'SRT', extensions: ['srt'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, toSrt(finalLines(lines, cuts, punct)), 'utf8');
  return r.filePath;
});

handle('backups:open', () => shell.openPath(backupRoot()));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
