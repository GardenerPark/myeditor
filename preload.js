'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) {
    const err = new Error(r.error);
    err.code = r.code;
    throw err;
  }
  return r.data;
}

contextBridge.exposeInMainWorld('api', {
  info: () => call('app:info'),
  pickRoot: () => call('projects:pickRoot'),
  listProjects: (root) => call('projects:list', root),
  openProject: (dir) => call('project:open', dir),
  openVideo: () => call('video:open'),
  transcribe: (model) => call('stt:run', model),
  previewCuts: (preset) => call('cuts:preview', preset),
  autoSubs: (n) => call('subs:auto', n),
  manualSubs: (text) => call('subs:manual', text),
  insert: (payload) => call('capcut:insert', payload),
  restore: () => call('capcut:restore'),
  exportSrt: (payload) => call('srt:export', payload),
  openBackups: () => call('backups:open'),
  onProgress: (fn) => ipcRenderer.on('progress', (_e, p) => fn(p)),
});
