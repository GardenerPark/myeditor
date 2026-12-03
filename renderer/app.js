'use strict';

const api = window.api;
const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const player = $('#player');

const state = {
  info: null,
  root: null,
  projects: [],
  project: null, // { dir, name, cover } or null for a plain video
  mode: null, // 'capcut' | 'video'
  wavPath: null,
  duration: 0,
  words: [],
  transcript: '',
  model: 'fast',
  cutOptions: {},
  preset: 'normal',
  splitMode: 'auto',
  wordsPerLine: 4,
  lines: [],
  history: [],
  punct: { keepMarks: true, keepCommas: true },
  styleId: 'clean',
  inserted: false,
};

// ---------- helpers ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fileUrl = (p) => (p ? 'file://' + (p.startsWith('/') ? '' : '/') + encodeURI(p.replace(/\\/g, '/')) : '');
const fmt = (sec) => {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};
const STAGE_LABEL = { audio: '영상에서 소리를 꺼내는 중', download: '음성 인식 모델 받는 중 (처음 한 번만)', recognize: '말을 글자로 바꾸는 중' };

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), isError ? 7000 : 3500);
}

async function busy(label, fn) {
  $('#busy-label').textContent = label;
  $('#busy-bar').style.width = '0%';
  $('#busy').classList.remove('hidden');
  try {
    return await fn();
  } catch (err) {
    toast(err.message, true);
    throw err;
  } finally {
    $('#busy').classList.add('hidden');
  }
}

api.onProgress(({ stage, value }) => {
  if (STAGE_LABEL[stage]) $('#busy-label').textContent = STAGE_LABEL[stage];
  $('#busy-bar').style.width = `${Math.round(value * 100)}%`;
});

function setStep(step) {
  const order = ['project', 'cut', 'subs', 'style'];
  const idx = order.indexOf(step);
  document.querySelectorAll('#steps li').forEach((li) => {
    const i = order.indexOf(li.dataset.step);
    li.className = i === idx ? 'active' : i < idx ? 'done' : '';
  });
}

function footer(buttons) {
  const f = document.createElement('div');
  f.className = 'footer';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.textContent = b.label;
    if (b.primary) el.className = 'primary';
    if (b.disabled) el.disabled = true;
    el.onclick = b.onClick;
    f.appendChild(el);
  }
  view.appendChild(f);
}

// ---------- step 1: project ----------

async function showProjects() {
  setStep('project');
  if (!state.root && state.info.roots.length) state.root = state.info.roots[0];
  state.projects = state.root ? await api.listProjects(state.root) : [];
  view.innerHTML = `
    <h1>어떤 프로젝트에 자막을 넣을까요?</h1>
    <p class="sub">CapCut에서 만든 프로젝트를 고르세요. 작업 전에 CapCut은 닫아 두는 게 안전합니다.</p>
    <div class="row" style="margin-bottom:16px">
      <span class="sub" style="margin:0">${esc(state.root || 'CapCut 프로젝트 폴더를 찾지 못했습니다')}</span>
      <span class="spacer"></span>
      <button id="pick-root">다른 폴더 고르기</button>
      <button id="open-video" class="ghost">영상 파일로 시작 (SRT만)</button>
    </div>
    <div class="grid" id="project-grid">
      ${state.projects.length ? state.projects.map((p, i) => `
        <div class="card" data-i="${i}">
          <div class="thumb" ${p.cover ? `style="background-image:url('${esc(fileUrl(p.cover))}')"` : ''}></div>
          <div class="title">${esc(p.name)}</div>
          <div class="meta">${fmt(p.durationSec)} · ${new Date(p.modified).toLocaleString()}</div>
        </div>`).join('') : '<div class="empty">프로젝트가 없습니다. 폴더를 직접 골라 주세요.</div>'}
    </div>`;
  $('#pick-root').onclick = async () => {
    const r = await api.pickRoot();
    if (r) { state.root = r; showProjects(); }
  };
  $('#open-video').onclick = async () => {
    const r = await busy('영상 여는 중', () => api.openVideo()).catch(() => null);
    if (!r) return;
    Object.assign(state, { project: { name: r.name, cover: null }, mode: 'video', wavPath: r.wavPath, duration: r.duration });
    showRecognize();
  };
  document.querySelectorAll('#project-grid .card').forEach((card) => {
    card.onclick = async () => {
      const p = state.projects[Number(card.dataset.i)];
      try {
        const r = await busy('프로젝트 여는 중', () => api.openProject(p.dir));
        Object.assign(state, { project: p, mode: 'capcut', wavPath: r.wavPath, duration: r.duration, inserted: false });
        showRecognize();
      } catch { /* toast already shown */ }
    };
  });
}

function showRecognize() {
  setStep('project');
  const models = state.info.models;
  view.innerHTML = `
    <h1>${esc(state.project.name)}</h1>
    <p class="sub">길이 ${fmt(state.duration)}. 음성 인식은 이 컴퓨터 안에서만 돌아가고 소리는 밖으로 나가지 않습니다.</p>
    <div class="grid" id="models">
      ${Object.entries(models).map(([k, m]) => `
        <div class="card ${k === state.model ? 'selected' : ''}" data-k="${k}">
          <div class="title">${esc(m.label)}</div>
          <div class="meta">${k === 'fast' ? '작은 모델, 금방 끝납니다' : '큰 모델, 시간이 더 걸리지만 더 정확합니다'}</div>
        </div>`).join('')}
    </div>`;
  document.querySelectorAll('#models .card').forEach((c) => {
    c.onclick = () => { state.model = c.dataset.k; showRecognize(); };
  });
  footer([
    { label: '처음으로', onClick: showProjects },
    { label: '음성 인식 시작', primary: true, onClick: async () => {
      try {
        const r = await busy('음성 인식 준비 중', () => api.transcribe(state.model));
        state.words = r.words;
        state.transcript = r.transcript;
        if (!state.words.length) return toast('말소리를 찾지 못했습니다.', true);
        showCut();
      } catch { /* toast shown */ }
    } },
  ]);
}

// ---------- step 2: cut ----------

async function showCut() {
  setStep('cut');
  for (const id of Object.keys(state.info.presets)) state.cutOptions[id] = await api.previewCuts(id);
  view.innerHTML = `
    <h1>말 없는 부분을 얼마나 자를까요?</h1>
    <p class="sub">말소리 앞뒤는 남기고 조용한 구간만 잘라 냅니다. 고르기 전에 몇 군데가 잘리는지 확인하세요.</p>
    <div class="grid" id="presets">
      ${Object.values(state.info.presets).map((p) => {
        const o = state.cutOptions[p.id];
        return `<div class="card ${p.id === state.preset ? 'selected' : ''}" data-id="${p.id}">
          <div class="title">${esc(p.label)}</div>
          <div class="big">${p.id === 'none' ? '0' : o.count}곳</div>
          <div class="meta">${p.id === 'none' ? '그대로 둡니다' : `${o.removed.toFixed(1)}초 줄어듦 → ${fmt(state.duration - o.removed)}`}</div>
        </div>`;
      }).join('')}
    </div>`;
  document.querySelectorAll('#presets .card').forEach((c) => {
    c.onclick = () => { state.preset = c.dataset.id; showCut(); };
  });
  footer([
    { label: '이전', onClick: showRecognize },
    { label: '다음: 자막', primary: true, onClick: showSplit },
  ]);
}

const currentCuts = () => (state.cutOptions[state.preset] || { cuts: [] }).cuts;

// ---------- step 3: subtitles ----------

function showSplit() {
  setStep('subs');
  view.innerHTML = `
    <h1>자막 줄을 어떻게 나눌까요?</h1>
    <p class="sub">빨리 끝내려면 자동, 말의 흐름대로 끊고 싶으면 직접 나누기를 고르세요.</p>
    <div class="grid" id="split">
      <div class="card ${state.splitMode === 'auto' ? 'selected' : ''}" data-m="auto">
        <div class="title">자동으로 나누기</div>
        <div class="meta">말한 시간에 맞춰 정해진 어절 수마다 줄을 바꿉니다.</div>
      </div>
      <div class="card ${state.splitMode === 'manual' ? 'selected' : ''}" data-m="manual">
        <div class="title">직접 나누기</div>
        <div class="meta">전체 글을 보며 Enter로 줄을 바꾸고 틀린 글자도 고칩니다.</div>
      </div>
    </div>
    <div style="margin-top:20px" id="split-body"></div>`;
  document.querySelectorAll('#split .card').forEach((c) => {
    c.onclick = () => { state.splitMode = c.dataset.m; showSplit(); };
  });
  const body = $('#split-body');
  if (state.splitMode === 'auto') {
    body.innerHTML = `<label class="row">한 줄에 <input id="wpl" type="number" min="1" max="12" value="${state.wordsPerLine}" style="width:70px"> 어절</label>`;
    $('#wpl').onchange = (e) => { state.wordsPerLine = Math.max(1, Math.min(12, Number(e.target.value) || 4)); };
  } else {
    body.innerHTML = `<textarea id="manual" rows="16" placeholder="줄을 바꿀 곳에서 Enter를 누르세요"></textarea>`;
    $('#manual').value = state.manualText ?? state.transcript;
    $('#manual').oninput = (e) => { state.manualText = e.target.value; };
  }
  footer([
    { label: '이전', onClick: showCut },
    { label: '다음: 자막 확인', primary: true, onClick: async () => {
      state.lines = state.splitMode === 'auto'
        ? await api.autoSubs(state.wordsPerLine)
        : await api.manualSubs(state.manualText ?? state.transcript);
      state.history = [];
      showReview();
    } },
  ]);
}

function pushHistory() {
  state.history.push(JSON.stringify(state.lines));
  if (state.history.length > 100) state.history.shift();
}

function playRange(start, end, row) {
  if (!state.wavPath) return;
  if (!player.src) player.src = fileUrl(state.wavPath);
  document.querySelectorAll('.line.playing').forEach((r) => r.classList.remove('playing'));
  row && row.classList.add('playing');
  player.currentTime = start;
  player.play();
  player.ontimeupdate = () => {
    if (player.currentTime >= end) { player.pause(); row && row.classList.remove('playing'); }
  };
}

function showReview() {
  setStep('subs');
  player.src = fileUrl(state.wavPath);
  view.innerHTML = `
    <h1>자막 확인</h1>
    <p class="sub">틀린 글자만 고치세요. ▶로 그 줄의 소리를 듣고, 필요 없는 줄은 지웁니다.</p>
    <div class="row" style="margin-bottom:14px">
      <label class="switch"><input type="checkbox" id="p-marks" ${state.punct.keepMarks ? 'checked' : ''}> ! ? 넣기</label>
      <label class="switch"><input type="checkbox" id="p-commas" ${state.punct.keepCommas ? 'checked' : ''}> , . 넣기</label>
      <span class="spacer"></span>
      <span class="sub" style="margin:0">${state.lines.length}줄</span>
      <button id="undo" ${state.history.length ? '' : 'disabled'}>되돌리기</button>
    </div>
    <div class="lines" id="lines">
      ${state.lines.map((l, i) => `
        <div class="line" data-i="${i}">
          <span class="time">${fmt(l.start)} – ${fmt(l.end)}</span>
          <input value="${esc(l.text)}" />
          <button class="ghost play" title="듣기">▶</button>
          <button class="ghost danger del" title="지우기">지우기</button>
        </div>`).join('')}
    </div>`;
  $('#p-marks').onchange = (e) => { state.punct.keepMarks = e.target.checked; };
  $('#p-commas').onchange = (e) => { state.punct.keepCommas = e.target.checked; };
  $('#undo').onclick = () => {
    const prev = state.history.pop();
    if (prev) { state.lines = JSON.parse(prev); showReview(); }
  };
  document.querySelectorAll('#lines .line').forEach((row) => {
    const i = Number(row.dataset.i);
    const input = row.querySelector('input');
    input.onfocus = () => { input.dataset.before = input.value; };
    input.onchange = () => {
      if (input.value === input.dataset.before) return;
      state.history.push(JSON.stringify(state.lines.map((l, j) => (j === i ? { ...l, text: input.dataset.before } : l))));
      state.lines[i].text = input.value;
      $('#undo').disabled = false;
    };
    row.querySelector('.play').onclick = () => playRange(state.lines[i].start, state.lines[i].end, row);
    row.querySelector('.del').onclick = () => { pushHistory(); state.lines.splice(i, 1); showReview(); };
  });
  footer([
    { label: '이전', onClick: showSplit },
    { label: '다음: 스타일', primary: true, onClick: showStyle },
  ]);
}

// ---------- step 4: style and insert ----------

function captionCss(s) {
  const bg = s.bgColor ? `background:${s.bgColor}${Math.round(s.bgAlpha * 255).toString(16).padStart(2, '0')};` : '';
  const stroke = s.strokeColor ? `-webkit-text-stroke:${Math.max(1, s.strokeWidth * 40)}px ${s.strokeColor};paint-order:stroke fill;` : '';
  const top = 50 - s.positionY * 45;
  return `top:${top}%;color:${s.color};font-size:${s.size * 0.55}cqw;font-weight:${s.bold ? 800 : 500};${bg}${stroke}`;
}

function showStyle() {
  setStep('style');
  const styles = state.info.styles;
  const current = styles.find((s) => s.id === state.styleId) || styles[0];
  const sample = (state.lines[0] && state.lines[0].text) || '자막 미리보기';
  const canInsert = state.mode === 'capcut';
  view.innerHTML = `
    <h1>자막 모양 고르기</h1>
    <p class="sub">${state.project.cover ? '배경은 이 프로젝트의 표지입니다.' : '미리보기입니다.'}</p>
    <div class="preview" ${state.project.cover ? `style="background-image:url('${esc(fileUrl(state.project.cover))}')"` : ''}>
      <div class="cap" style="${captionCss(current)}">${esc(sample)}</div>
    </div>
    <div class="grid" id="styles">
      ${styles.map((s) => `<div class="card ${s.id === state.styleId ? 'selected' : ''}" data-id="${s.id}"><div class="title">${esc(s.name)}</div></div>`).join('')}
    </div>
    ${state.inserted ? `<p class="sub" style="margin-top:20px;color:var(--ok)">CapCut 프로젝트에 넣었습니다. CapCut에서 프로젝트를 다시 열어 확인하세요.</p>` : ''}`;
  document.querySelectorAll('#styles .card').forEach((c) => {
    c.onclick = () => { state.styleId = c.dataset.id; showStyle(); };
  });
  const payload = () => ({ cuts: currentCuts(), lines: state.lines, styleId: state.styleId, punct: state.punct });
  const buttons = [
    { label: '이전', onClick: showReview },
    { label: 'SRT로 내보내기', onClick: async () => {
      const p = await api.exportSrt(payload()).catch((e) => toast(e.message, true));
      if (p) toast(`저장했습니다: ${p}`);
    } },
  ];
  if (canInsert && state.inserted) {
    buttons.push({ label: '넣기 전으로 되돌리기', onClick: async () => {
      try {
        await busy('되돌리는 중', () => api.restore());
        state.inserted = false;
        toast('넣기 전 상태로 돌아갔습니다.');
        showStyle();
      } catch { /* toast shown */ }
    } });
  }
  if (canInsert) {
    buttons.push({ label: state.inserted ? '다시 넣기' : 'CapCut에 넣기', primary: true, onClick: async () => {
      try {
        if (state.inserted) await api.restore();
        await busy('CapCut 프로젝트에 넣는 중', () => api.insert(payload()));
        state.inserted = true;
        toast('넣었습니다. 넣기 전 상태는 자동으로 백업해 두었습니다.');
        showStyle();
      } catch { /* toast shown */ }
    } });
  }
  footer(buttons);
}

// ---------- start ----------

(async () => {
  state.info = await api.info();
  showProjects();
})();
