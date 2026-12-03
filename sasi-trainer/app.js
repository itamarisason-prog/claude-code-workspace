'use strict';

/* ================= Storage ================= */
const STORE_KEY = 'sasi-trainer-v1';
const uid = () => Math.random().toString(36).slice(2, 10);

function buildProgram() {
  return DEFAULT_PROGRAM.map((w) => ({
    id: uid(),
    name: w.name,
    exercises: w.exercises.map(([name, range, rest, sets, note]) => ({
      id: uid(),
      name,
      range,
      rest,
      note: note || '',
      comment: '',
      video: defaultVideo(name, w.name),
      sets: sets.map(([reps, weight]) => ({ id: uid(), reps, weight })),
    })),
  }));
}

// video: { type: 'youtube', id } | { type: 'bundled', src } | { type: 'file', key, name } | null
// `def: true` marks a video that came from DEFAULT_VIDEOS (not chosen by the user).
// A key 'workout / exercise' in DEFAULT_VIDEOS wins over the plain exercise name,
// so the same exercise can have a different video in a specific workout.
function defaultVideo(name, workoutName) {
  const d = DEFAULT_VIDEOS[`${workoutName} / ${name}`] || DEFAULT_VIDEOS[name];
  if (!d) return null;
  return d.startsWith('videos/') ? { type: 'bundled', src: d, def: true } : { type: 'youtube', id: d, def: true };
}

// Was this exercise's video set by the app rather than by the user?
// (Installs from before the `def` flag: a YouTube video from the original list counts as default.)
function hasDefaultVideo(e) {
  if (e.video === undefined) return true;
  if (!e.video) return false;
  return e.video.def === true || (e.video.type === 'youtube' && ORIGINAL_YOUTUBE_IDS.includes(e.video.id));
}

function freshState() {
  const workouts = buildProgram();
  return {
    version: 1,
    workouts,
    selected: workouts[0].id,
    tab: 'workout',
    mealTab: 'breakfast',
    active: null, // { workoutId, startedAt, pausedAt, pausedMs, done: { setId: true } }
    history: [],
    meals: {}, // { 'YYYY-MM-DD': { breakfast: true, ... } }
  };
}

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.version === 1 && Array.isArray(s.workouts)) return s;
  } catch (e) { /* ignore */ }
  return freshState();
}

let S = loadState();
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(S));

// When the built-in video list changes, refresh every exercise that still uses
// a default video. Videos the user picked or uploaded are left alone.
if (S.videoDefaultsVersion !== VIDEO_DEFAULTS_VERSION) {
  // Exercises that had no built-in video before version 4 were saved with
  // video: null, so "no video" there was the app's choice, not the user's.
  const hadNoDefault = (S.videoDefaultsVersion || 0) < 4 ? ['סטטי על הישבן עם פלטה מעל הראש'] : [];
  S.workouts.forEach((w) => w.exercises.forEach((e) => {
    if (hasDefaultVideo(e) || (e.video === null && hadNoDefault.includes(e.name))) e.video = defaultVideo(e.name, w.name);
  }));
  S.videoDefaultsVersion = VIDEO_DEFAULTS_VERSION;
  delete S.videosSeeded;
  save();
}

/* ================= Uploaded video storage (IndexedDB) ================= */
const VideoDB = {
  _db: null,
  open() {
    if (this._db) return this._db;
    this._db = new Promise((resolve, reject) => {
      const req = indexedDB.open('sasi-trainer-videos', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('videos');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._db;
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('videos', mode);
      const req = fn(tx.objectStore('videos'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
  put(key, blob) { return this.run('readwrite', (s) => s.put(blob, key)); },
  get(key) { return this.run('readonly', (s) => s.get(key)); },
  keys() { return this.run('readonly', (s) => s.getAllKeys()); },
  del(key) { return this.run('readwrite', (s) => s.delete(key)); },
};

// Delete uploaded clips that no exercise uses anymore.
async function cleanupVideos() {
  try {
    const used = new Set();
    S.workouts.forEach((w) => w.exercises.forEach((e) => { if (e.video && e.video.type === 'file') used.add(e.video.key); }));
    const keys = await VideoDB.keys();
    await Promise.all(keys.filter((k) => !used.has(k)).map((k) => VideoDB.del(k)));
  } catch (e) { /* ignore */ }
}

function parseYouTubeId(text) {
  const t = String(text || '').trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  const m = t.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : null;
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ================= Helpers ================= */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const fmtRest = (sec) => `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
const fmtClock = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
};
const fmtDuration = (ms) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} דק׳`;
  return `${Math.floor(m / 60)}:${pad(m % 60)} שע׳`;
};
const fmtNum = (n) => (n == null || n === '' ? '' : String(Math.round(n * 100) / 100));
const fmtWeight = (w) => (w == null || w === '' ? '—' : fmtNum(w));
const todayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const VIDEO_LABEL = { youtube: 'סרטון מיוטיוב', bundled: 'סרטון מובנה באפליקציה', file: 'סרטון מהטלפון' };
const workoutById = (id) => S.workouts.find((w) => w.id === id);
const findExercise = (exId) => {
  for (const w of S.workouts) {
    const ex = w.exercises.find((e) => e.id === exId);
    if (ex) return { w, ex };
  }
  return {};
};
const vibrate = (ms = 15) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { /* ignore */ } };

const ICON = {
  play: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 8.2v7.6l6-3.8z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="3.8" height="14" rx="1" fill="currentColor"/><rect x="13.7" y="5" width="3.8" height="14" rx="1" fill="currentColor"/></svg>',
  resume: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M4.5 12.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dumbbell: '<svg viewBox="0 0 24 24"><path d="M3 9v6M6 6.5v11M18 6.5v11M21 9v6M6 12h12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  food: '<svg viewBox="0 0 24 24"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 21V3c-2.2 1.2-3.2 3.6-3.2 6.5V13H16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4v4h4M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M5 4h14v11l-5 5H5zM14 20v-5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4h11l-2 4 2 4H5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
};

/* ================= Active workout timer ================= */
const elapsedMs = () => {
  const a = S.active;
  if (!a) return 0;
  return (a.pausedAt || Date.now()) - a.startedAt - a.pausedMs;
};

setInterval(() => {
  const el = $('#clock');
  if (el && S.active && !S.active.pausedAt) el.textContent = fmtClock(elapsedMs());
}, 500);

let wakeLock = null;
async function syncWakeLock() {
  try {
    if (S.active && !S.active.pausedAt && document.visibilityState === 'visible' && 'wakeLock' in navigator) {
      if (!wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } else if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { syncWakeLock(); render(); });

/* ================= Rendering ================= */
let editMode = false;
const expandedHistory = new Set();

function render() {
  $('#main').innerHTML = S.tab === 'nutrition' ? renderNutrition() : S.tab === 'history' ? renderHistory() : renderWorkout();
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  const dot = $('#nav-active-dot');
  if (dot) dot.hidden = !S.active;
}

function lastSessionFor(exName) {
  for (let i = S.history.length - 1; i >= 0; i--) {
    const ex = S.history[i].exercises.find((e) => e.name === exName);
    if (ex) {
      const done = ex.sets.filter((s) => s.done);
      if (done.length) return { date: S.history[i].date, sets: done };
    }
  }
  return null;
}

function renderWorkout() {
  if (!workoutById(S.selected)) S.selected = S.workouts[0] && S.workouts[0].id;
  const w = workoutById(S.selected);
  const active = S.active;
  const isActiveHere = active && active.workoutId === S.selected;

  const tabs = S.workouts.map((x) => `
    <button class="seg-btn ${x.id === S.selected ? 'on' : ''}" data-act="select-workout" data-id="${x.id}">
      ${esc(x.name)}${active && active.workoutId === x.id ? '<span class="live-dot"></span>' : ''}
    </button>`).join('');

  let top = '';
  if (!w) {
    return `<div class="seg-row"><div class="seg">${tabs}</div></div>
      <div class="empty">אין אימונים. <button class="link" data-act="add-workout">הוסף אימון</button></div>`;
  }

  const totalSets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  if (isActiveHere) {
    const doneCount = w.exercises.reduce((n, e) => n + e.sets.filter((s) => active.done[s.id]).length, 0);
    const pct = totalSets ? Math.round((doneCount / totalSets) * 100) : 0;
    top = `
      <div class="timer-bar">
        <button class="timer-pause" data-act="toggle-pause" aria-label="${active.pausedAt ? 'המשך' : 'השהה'}">${active.pausedAt ? ICON.resume : ICON.pause}</button>
        <div class="timer-clock ${active.pausedAt ? 'paused' : ''}" id="clock">${fmtClock(elapsedMs())}</div>
        <button class="timer-finish" data-act="finish">${ICON.flag}<span>סיום</span></button>
      </div>
      <div class="progress"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="progress-label">${doneCount}/${totalSets} סטים הושלמו${active.pausedAt ? ' · מושהה' : ''}</div>`;
  } else if (active) {
    const aw = workoutById(active.workoutId);
    top = `<button class="start-btn ghost" data-act="select-workout" data-id="${active.workoutId}">
      יש אימון פעיל (${esc(aw ? aw.name : '')}) · ${fmtClock(elapsedMs())} — חזור אליו</button>`;
  } else if (!editMode) {
    top = `<button class="start-btn" data-act="start">התחלת אימון</button>`;
  }

  const cards = w.exercises.map((ex, i) => (editMode ? renderExerciseEdit(ex, i, w.exercises.length) : renderExercise(ex, isActiveHere))).join('');

  const editHeader = editMode ? `
    <div class="edit-panel">
      <label class="field"><span>שם האימון</span>
        <input type="text" value="${esc(w.name)}" data-act="rename-workout" data-id="${w.id}"></label>
      <div class="edit-panel-actions">
        <button class="btn small" data-act="add-workout">${ICON.plus} אימון חדש</button>
        <button class="btn small" data-act="duplicate-workout">שכפל אימון</button>
        <button class="btn small danger" data-act="delete-workout">${ICON.trash} מחק אימון</button>
      </div>
    </div>` : '';

  const editFooter = editMode ? `
    <button class="add-ex" data-act="add-exercise">${ICON.plus} הוסף תרגיל</button>
    <button class="link muted reset-link" data-act="reset-program">שחזור התוכנית המקורית</button>` : '';

  return `
    <div class="seg-row">
      <div class="seg">${tabs}</div>
      <button class="icon-btn ${editMode ? 'on' : ''}" data-act="toggle-edit" aria-label="עריכת תוכנית">${ICON.edit}</button>
    </div>
    ${editMode ? '<div class="edit-banner">מצב עריכה — שינויים נשמרים אוטומטית <button class="btn tiny" data-act="toggle-edit">סיום עריכה</button></div>' : ''}
    ${top}
    ${editHeader}
    <div class="ex-list">${cards || '<div class="empty">אין תרגילים באימון הזה עדיין.</div>'}</div>
    ${editFooter}`;
}

function renderExercise(ex, isActive) {
  const done = isActive ? S.active.done : {};
  const allDone = isActive && ex.sets.length > 0 && ex.sets.every((s) => done[s.id]);
  const last = lastSessionFor(ex.name);
  const lastTxt = last ? last.sets.map((s) => `${s.reps}×${fmtWeight(s.weight)}`).join(' · ') : '';

  const rows = ex.sets.map((s, i) => `
    <div class="set-row ${done[s.id] ? 'done' : ''}">
      <span class="set-idx">${i + 1}</span>
      <button class="pill" data-act="edit-value" data-ex="${ex.id}" data-set="${s.id}" data-field="weight">
        <b>${fmtWeight(s.weight)}</b> <u>קילו</u></button>
      <button class="pill" data-act="edit-value" data-ex="${ex.id}" data-set="${s.id}" data-field="reps">
        <b>${s.reps ?? '—'}</b> <u>חזרות</u></button>
      ${isActive ? `<button class="check ${done[s.id] ? 'on' : ''}" data-act="toggle-set" data-set="${s.id}" aria-label="סמן סט">${ICON.check}</button>` : ''}
    </div>`).join('');

  return `
    <article class="card ${allDone ? 'complete' : ''}">
      <header class="card-head">
        <div class="card-title">
          <h3>${esc(ex.name)}</h3>
          <div class="meta">${ex.sets.length} סטים, ${esc(ex.range)} חזרות</div>
          <div class="meta">מנוחה: ${fmtRest(ex.rest)}</div>
          ${ex.note ? `<div class="meta note">${esc(ex.note)}</div>` : ''}
          ${lastTxt ? `<div class="meta last">פעם קודמת: ${lastTxt}</div>` : ''}
        </div>
        <button class="video-btn ${ex.video ? '' : 'empty'}" data-act="play-video" data-ex="${ex.id}" aria-label="סרטון הדגמה">${ICON.play}</button>
      </header>
      ${ex.comment
        ? `<button class="comment" data-act="comment" data-ex="${ex.id}">${ICON.note}<span>${esc(ex.comment)}</span></button>`
        : `<button class="link comment-link" data-act="comment" data-ex="${ex.id}">הערה לתרגיל</button>`}
      <div class="sets">${rows}</div>
    </article>`;
}

function renderExerciseEdit(ex, i, n) {
  const restOpts = [30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300];
  if (!restOpts.includes(ex.rest)) restOpts.push(ex.rest);
  restOpts.sort((a, b) => a - b);
  return `
    <article class="card edit">
      <div class="edit-row">
        <span class="badge">${i + 1}</span>
        <input class="name-input" type="text" value="${esc(ex.name)}" placeholder="שם התרגיל" data-act="ex-field" data-ex="${ex.id}" data-field="name">
      </div>
      <div class="edit-grid">
        <label class="field"><span>טווח חזרות</span>
          <input type="text" value="${esc(ex.range)}" placeholder="8-12" data-act="ex-field" data-ex="${ex.id}" data-field="range"></label>
        <label class="field"><span>מנוחה</span>
          <select data-act="ex-field" data-ex="${ex.id}" data-field="rest">
            ${restOpts.map((r) => `<option value="${r}" ${r === ex.rest ? 'selected' : ''}>${fmtRest(r)}</option>`).join('')}
          </select></label>
      </div>
      <label class="field"><span>הנחיה קבועה (לא חובה)</span>
        <input type="text" value="${esc(ex.note)}" placeholder="למשל: סטטי בין 20-30 שניות" data-act="ex-field" data-ex="${ex.id}" data-field="note"></label>
      <div class="edit-sets">
        <span>סטים: <b>${ex.sets.length}</b></span>
        <button class="round" data-act="remove-set" data-ex="${ex.id}" aria-label="הסר סט">−</button>
        <button class="round" data-act="add-set" data-ex="${ex.id}" aria-label="הוסף סט">+</button>
      </div>
      <button class="btn small video-edit-btn" data-act="edit-video" data-ex="${ex.id}">
        ${ICON.play}<span>${ex.video ? `${VIDEO_LABEL[ex.video.type]} · שנה` : 'הוסף סרטון הדגמה'}</span></button>
      <div class="edit-actions">
        <button class="icon-btn" data-act="move-ex" data-ex="${ex.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="הזז למעלה">${ICON.up}</button>
        <button class="icon-btn" data-act="move-ex" data-ex="${ex.id}" data-dir="1" ${i === n - 1 ? 'disabled' : ''} aria-label="הזז למטה">${ICON.down}</button>
        <button class="icon-btn danger" data-act="delete-ex" data-ex="${ex.id}" aria-label="מחק תרגיל">${ICON.trash}</button>
      </div>
    </article>`;
}

function renderHistory() {
  if (!S.history.length) {
    return `<h2 class="page-title">היסטוריית אימונים</h2>
      <div class="empty">עדיין אין אימונים שמורים.<br>התחל אימון ולחץ "סיום" כדי לשמור אותו כאן.</div>`;
  }
  const weekAgo = Date.now() - 7 * 864e5;
  const thisWeek = S.history.filter((h) => h.date >= weekAgo).length;
  const totalMs = S.history.reduce((n, h) => n + h.durationMs, 0);

  const items = [...S.history].reverse().map((h) => {
    const d = new Date(h.date);
    const sets = h.exercises.flatMap((e) => e.sets);
    const doneSets = sets.filter((s) => s.done);
    const volume = doneSets.reduce((n, s) => n + (Number(s.weight) || 0) * (Number(s.reps) || 0), 0);
    const open = expandedHistory.has(h.id);
    const details = open ? `
      <div class="hist-details">
        ${h.exercises.map((e) => `
          <div class="hist-ex">
            <div class="hist-ex-name">${esc(e.name)}</div>
            <div class="hist-sets">${e.sets.map((s) => `<span class="hist-set ${s.done ? '' : 'skipped'}">${s.reps}×${fmtWeight(s.weight)}</span>`).join('')}</div>
            ${e.comment ? `<div class="hist-comment">${ICON.note}${esc(e.comment)}</div>` : ''}
          </div>`).join('')}
        <button class="link danger" data-act="delete-history" data-id="${h.id}">מחק אימון זה מההיסטוריה</button>
      </div>` : '';
    return `
      <article class="card hist ${open ? 'open' : ''}">
        <button class="hist-head" data-act="toggle-history" data-id="${h.id}">
          <div>
            <h3>${esc(h.workoutName)}</h3>
            <div class="meta">${d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', year: '2-digit' })} · ${d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</div>
          </div>
          <div class="hist-stats">
            <span><b>${fmtDuration(h.durationMs)}</b>משך</span>
            <span><b>${doneSets.length}/${sets.length}</b>סטים</span>
            <span><b>${Math.round(volume).toLocaleString('he-IL')}</b>ק״ג נפח</span>
          </div>
        </button>
        ${details}
      </article>`;
  }).join('');

  return `
    <h2 class="page-title">היסטוריית אימונים</h2>
    <div class="stat-row">
      <div class="stat"><b>${S.history.length}</b><span>אימונים</span></div>
      <div class="stat"><b>${thisWeek}</b><span>ב-7 ימים אחרונים</span></div>
      <div class="stat"><b>${Math.round(totalMs / 3600000)}</b><span>שעות אימון</span></div>
    </div>
    ${items}`;
}

function renderNutrition() {
  const today = todayKey();
  const eaten = S.meals[today] || {};
  const doneCount = NUTRITION.filter((m) => eaten[m.id]).length;
  const meal = NUTRITION.find((m) => m.id === S.mealTab) || NUTRITION[0];

  // last 7 days strip
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const k = todayKey(d);
    const c = NUTRITION.filter((m) => (S.meals[k] || {})[m.id]).length;
    days.push(`<div class="day ${i === 0 ? 'today' : ''}">
      <span>${d.toLocaleDateString('he-IL', { weekday: 'narrow' })}</span>
      <i class="ring" style="--p:${(c / NUTRITION.length) * 100}">${c}</i></div>`);
  }

  const checklist = NUTRITION.map((m) => `
    <button class="meal-chip ${eaten[m.id] ? 'on' : ''}" data-act="toggle-meal" data-id="${m.id}">
      <span class="meal-box">${eaten[m.id] ? ICON.check : ''}</span>${m.name}</button>`).join('');

  const columns = meal.columns ? `
    <div class="cols">
      ${Object.keys(COLUMN_TITLES).map((k) => `
        <section class="col">
          <h4>${COLUMN_TITLES[k]}</h4>
          <ul>${meal.columns[k].map((it) => `<li>${esc(it)}</li>`).join('')}</ul>
        </section>`).join('')}
    </div>` : '';

  const options = meal.options ? `
    <h4 class="section-bar">${meal.optionsTitle}</h4>
    <ol class="options">${meal.options.map((o, i) => `<li><span class="opt-num">${i + 1}</span><span>${esc(o)}</span></li>`).join('')}</ol>` : '';

  const notes = meal.notes ? `
    <div class="notes">
      <h4>${meal.notesTitle} -</h4>
      <ul>${meal.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    </div>` : '';

  return `
    <h2 class="page-title">תוכנית תזונה</h2>
    <section class="card today-card">
      <div class="today-head"><h3>היום</h3><span class="today-count">${doneCount}/${NUTRITION.length} ארוחות</span></div>
      <div class="meal-chips">${checklist}</div>
      <div class="week">${days.join('')}</div>
    </section>
    <div class="seg-row"><div class="seg wide">
      ${NUTRITION.map((m) => `<button class="seg-btn ${m.id === meal.id ? 'on' : ''}" data-act="meal-tab" data-id="${m.id}">${m.name}</button>`).join('')}
    </div></div>
    <div class="cal-line"><u>סך קלורי לארוחה</u> - <b>${meal.calories}</b> קלוריות</div>
    <h3 class="meal-bar">${meal.name}</h3>
    ${columns}
    ${options}
    ${notes}
    <button class="start-btn ${eaten[meal.id] ? 'ghost' : ''}" data-act="toggle-meal" data-id="${meal.id}">
      ${eaten[meal.id] ? `✓ ארוחת ${meal.name} סומנה להיום (לחץ לביטול)` : `סמן שאכלתי ארוחת ${meal.name}`}</button>`;
}

/* ================= Bottom sheet ================= */
function openSheet(html, onMount) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="sheet-backdrop" data-act="close-sheet"></div><div class="sheet" role="dialog">${html}</div>`;
  root.hidden = false;
  requestAnimationFrame(() => root.classList.add('open'));
  if (onMount) onMount($('.sheet', root));
}
function closeSheet() {
  const root = $('#sheet-root');
  root.classList.remove('open');
  setTimeout(() => { root.hidden = true; root.innerHTML = ''; }, 200);
}

function openValueEditor(exId, setId, field) {
  const { ex } = findExercise(exId);
  if (!ex) return;
  const idx = ex.sets.findIndex((s) => s.id === setId);
  const set = ex.sets[idx];
  const isWeight = field === 'weight';
  let value = set[field];
  const steps = isWeight ? [-2.5, -1, 1, 2.5] : [-1, 1];

  openSheet(`
    <div class="sheet-title">${isWeight ? 'משקל (קילו)' : 'חזרות'} · סט ${idx + 1}</div>
    <div class="sheet-sub">${esc(ex.name)}</div>
    <div class="stepper">
      ${steps.filter((s) => s < 0).map((s) => `<button class="step" data-step="${s}">−${-s}</button>`).join('')}
      <input class="big-input" id="val-input" inputmode="decimal" type="text" value="${esc(value == null ? '' : fmtNum(value))}" placeholder="${isWeight ? 'ללא' : '0'}">
      ${steps.filter((s) => s > 0).map((s) => `<button class="step" data-step="${s}">+${s}</button>`).join('')}
    </div>
    ${ex.sets.length - idx > 1 ? `<label class="apply-all"><input type="checkbox" id="apply-rest"> החל גם על הסטים הבאים (${ex.sets.length - idx - 1})</label>` : ''}
    <div class="sheet-actions">
      <button class="btn primary" id="val-save">שמור</button>
      ${isWeight ? '<button class="btn" id="val-none">ללא משקל</button>' : ''}
      <button class="btn" data-act="close-sheet">ביטול</button>
    </div>`, (sheet) => {
    const input = $('#val-input', sheet);
    const parse = () => {
      const t = input.value.trim().replace(',', '.');
      if (t === '') return null;
      const n = parseFloat(t);
      return Number.isFinite(n) ? n : null;
    };
    sheet.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => {
      const cur = parse() ?? 0;
      value = Math.max(0, Math.round((cur + parseFloat(b.dataset.step)) * 100) / 100);
      input.value = fmtNum(value);
      vibrate(8);
    }));
    const commit = (v) => {
      const targets = $('#apply-rest', sheet) && $('#apply-rest', sheet).checked ? ex.sets.slice(idx) : [set];
      targets.forEach((s) => { s[field] = isWeight ? v : (v == null ? null : Math.round(v)); });
      save();
      closeSheet();
      render();
    };
    $('#val-save', sheet).addEventListener('click', () => commit(parse()));
    const none = $('#val-none', sheet);
    if (none) none.addEventListener('click', () => commit(null));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(parse()); });
    input.addEventListener('focus', () => input.select());
  });
}

function openCommentEditor(exId) {
  const { ex } = findExercise(exId);
  if (!ex) return;
  openSheet(`
    <div class="sheet-title">הערה לתרגיל</div>
    <div class="sheet-sub">${esc(ex.name)}</div>
    <textarea id="comment-input" rows="4" placeholder="למשל: באימון הבא לעלות ל-10 קילו">${esc(ex.comment)}</textarea>
    <div class="quick">
      ${['באימון הבא להעלות משקל', 'להוריד משקל', 'לשמור על אותו משקל', 'לשפר טכניקה'].map((q) => `<button class="chip" data-q="${q}">${q}</button>`).join('')}
    </div>
    <div class="sheet-actions">
      <button class="btn primary" id="c-save">שמור</button>
      ${ex.comment ? '<button class="btn danger" id="c-del">מחק הערה</button>' : ''}
      <button class="btn" data-act="close-sheet">ביטול</button>
    </div>`, (sheet) => {
    const ta = $('#comment-input', sheet);
    sheet.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
      ta.value = ta.value.trim() ? `${ta.value.trim()}. ${c.dataset.q}` : c.dataset.q;
      ta.focus();
    }));
    $('#c-save', sheet).addEventListener('click', () => { ex.comment = ta.value.trim(); save(); closeSheet(); render(); });
    const del = $('#c-del', sheet);
    if (del) del.addEventListener('click', () => { ex.comment = ''; save(); closeSheet(); render(); });
  });
}

function confirmSheet(title, text, buttons) {
  openSheet(`
    <div class="sheet-title">${title}</div>
    ${text ? `<div class="sheet-text">${text}</div>` : ''}
    <div class="sheet-actions stack">
      ${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${b.label}</button>`).join('')}
    </div>`, (sheet) => {
    sheet.querySelectorAll('[data-i]').forEach((el) => el.addEventListener('click', () => {
      const b = buttons[+el.dataset.i];
      closeSheet();
      if (b.run) b.run();
    }));
  });
}

/* ================= Video player ================= */
let playerUrl = null;

async function openVideoPlayer(exId) {
  const { ex } = findExercise(exId);
  if (!ex) return;
  if (!ex.video) { openVideoEditor(exId); return; }
  const v = ex.video;
  const root = $('#player-root');
  let frame;
  let vertical = false;
  if (v.type === 'youtube') {
    frame = navigator.onLine === false
      ? '<div class="player-msg">אין חיבור לאינטרנט.<br>סרטוני יוטיוב צריכים אינטרנט.</div>'
      : `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&playsinline=1&rel=0&modestbranding=1"
          title="${esc(ex.name)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  } else if (v.type === 'bundled') {
    frame = `<video src="${esc(v.src)}" controls autoplay playsinline loop preload="auto"
      onerror="this.outerHTML='<div class=&quot;player-msg&quot;>לא הצלחתי לטעון את הסרטון.<br>בדוק את החיבור לאינטרנט.</div>'"></video>`;
    vertical = true;
  } else {
    let blob = null;
    try { blob = await VideoDB.get(v.key); } catch (e) { /* ignore */ }
    if (blob) {
      playerUrl = URL.createObjectURL(blob);
      frame = `<video src="${playerUrl}" controls autoplay playsinline loop></video>`;
      vertical = true;
    } else {
      frame = '<div class="player-msg">הסרטון לא נמצא בטלפון.<br>אפשר להעלות אותו שוב.</div>';
    }
  }
  root.innerHTML = `
    <div class="player-backdrop" data-act="close-player"></div>
    <div class="player" role="dialog" aria-label="סרטון הדגמה">
      <div class="player-head">
        <h3>${esc(ex.name)}</h3>
        <button class="player-close" data-act="close-player" aria-label="סגור">${ICON.close}</button>
      </div>
      <div class="player-frame ${vertical ? 'vertical' : ''}">${frame}</div>
      <div class="player-actions">
        ${v.type === 'youtube' ? `<a class="btn small" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}" target="_blank" rel="noopener">לא מתנגן? פתח ביוטיוב</a>` : ''}
        <button class="btn small" data-act="edit-video" data-ex="${ex.id}">החלף סרטון</button>
      </div>
    </div>`;
  root.hidden = false;
  requestAnimationFrame(() => root.classList.add('open'));
}

function closeVideoPlayer() {
  const root = $('#player-root');
  root.classList.remove('open');
  root.innerHTML = ''; // removing the iframe/video stops playback
  root.hidden = true;
  if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = null; }
}

function openVideoEditor(exId) {
  closeVideoPlayer();
  const { w, ex } = findExercise(exId);
  if (!ex) return;
  const v = ex.video;
  const current = !v ? 'אין עדיין סרטון לתרגיל הזה.'
    : `כרגע: ${VIDEO_LABEL[v.type]}${v.type === 'file' && v.name ? ` (${esc(v.name)})` : ''}.`;
  const dflt = defaultVideo(ex.name, w.name);
  const canRestore = dflt && !hasDefaultVideo(ex);
  const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(ex.name + ' תרגיל')}`;
  openSheet(`
    <div class="sheet-title">סרטון הדגמה</div>
    <div class="sheet-sub">${esc(ex.name)}</div>
    <div class="sheet-text">${current}</div>
    <label class="field video-field"><span>קישור מיוטיוב</span>
      <input type="text" id="yt-input" dir="ltr" placeholder="https://youtube.com/..." value="${v && v.type === 'youtube' ? `https://youtu.be/${esc(v.id)}` : ''}"></label>
    <div class="field-error" id="yt-error" hidden>הקישור לא נראה כמו סרטון יוטיוב.</div>
    <button class="btn primary full" id="yt-save">שמור קישור</button>
    <div class="or"><span>או</span></div>
    <label class="btn full upload-btn">
      <input type="file" accept="video/*" id="file-input" hidden>
      <span id="upload-label">העלה סרטון מהטלפון</span>
    </label>
    <div class="sheet-actions stack">
      <a class="btn" href="${search}" target="_blank" rel="noopener">חפש סרטון ביוטיוב (ואז העתק את הקישור)</a>
      ${canRestore ? `<button class="btn" id="video-restore">חזור לסרטון המקורי (${VIDEO_LABEL[dflt.type]})</button>` : ''}
      ${v ? '<button class="btn danger-text" id="video-remove">הסר סרטון</button>' : ''}
      <button class="btn" data-act="close-sheet">סגור</button>
    </div>`, (sheet) => {
    const done = () => { save(); render(); cleanupVideos(); };
    $('#yt-save', sheet).addEventListener('click', () => {
      const id = parseYouTubeId($('#yt-input', sheet).value);
      if (!id) { $('#yt-error', sheet).hidden = false; return; }
      ex.video = { type: 'youtube', id };
      done(); closeSheet(); setTimeout(() => openVideoPlayer(ex.id), 220);
    });
    $('#file-input', sheet).addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      $('#upload-label', sheet).textContent = 'שומר את הסרטון...';
      try {
        const key = uid();
        await VideoDB.put(key, file);
        ex.video = { type: 'file', key, name: file.name };
        done(); closeSheet(); setTimeout(() => openVideoPlayer(ex.id), 220);
      } catch (err) {
        $('#upload-label', sheet).textContent = 'העלה סרטון מהטלפון';
        toast('לא הצלחתי לשמור. אולי אין מספיק מקום בטלפון');
      }
    });
    const restore = $('#video-restore', sheet);
    if (restore) restore.addEventListener('click', () => { ex.video = defaultVideo(ex.name, w.name); done(); closeSheet(); setTimeout(() => openVideoPlayer(ex.id), 220); });
    const rm = $('#video-remove', sheet);
    if (rm) rm.addEventListener('click', () => { ex.video = null; done(); closeSheet(); });
  });
}

/* ================= Workout session ================= */
function startWorkout() {
  S.active = { workoutId: S.selected, startedAt: Date.now(), pausedAt: null, pausedMs: 0, done: {} };
  editMode = false;
  save();
  syncWakeLock();
  render();
  vibrate(30);
}

function finishWorkout() {
  const a = S.active;
  const w = workoutById(a.workoutId);
  const all = w ? w.exercises.flatMap((e) => e.sets) : [];
  const doneCount = all.filter((s) => a.done[s.id]).length;
  confirmSheet('סיום אימון', `${fmtClock(elapsedMs())} · ${doneCount}/${all.length} סטים הושלמו`, [
    { label: 'שמור וסיים', cls: 'primary', run: () => endWorkout(true) },
    { label: 'המשך להתאמן', cls: '' },
    { label: 'בטל אימון בלי לשמור', cls: 'danger-text', run: () => confirmSheet('לבטל את האימון?', 'האימון לא יישמר בהיסטוריה.', [
      { label: 'כן, בטל', cls: 'danger', run: () => endWorkout(false) },
      { label: 'חזרה', cls: '' },
    ]) },
  ]);
}

function endWorkout(keep) {
  const a = S.active;
  const w = workoutById(a.workoutId);
  if (keep && w) {
    S.history.push({
      id: uid(),
      workoutId: w.id,
      workoutName: w.name,
      date: a.startedAt,
      durationMs: elapsedMs(),
      exercises: w.exercises.map((e) => ({
        name: e.name,
        comment: e.comment,
        sets: e.sets.map((s) => ({ reps: s.reps, weight: s.weight, done: !!a.done[s.id] })),
      })),
    });
  }
  S.active = null;
  save();
  syncWakeLock();
  render();
  if (keep) {
    vibrate([40, 60, 40]);
    toast('האימון נשמר בהיסטוריה 💪');
  }
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ================= Events ================= */
const actions = {
  'nav': (el) => { S.tab = el.dataset.tab; save(); render(); window.scrollTo(0, 0); },
  'select-workout': (el) => { S.selected = el.dataset.id; S.tab = 'workout'; save(); render(); },
  'start': startWorkout,
  'toggle-pause': () => {
    const a = S.active;
    if (a.pausedAt) { a.pausedMs += Date.now() - a.pausedAt; a.pausedAt = null; } else { a.pausedAt = Date.now(); }
    save(); syncWakeLock(); render();
  },
  'finish': finishWorkout,
  'toggle-set': (el) => {
    const id = el.dataset.set;
    if (S.active.done[id]) delete S.active.done[id]; else { S.active.done[id] = true; vibrate(20); }
    save(); render();
  },
  'edit-value': (el) => openValueEditor(el.dataset.ex, el.dataset.set, el.dataset.field),
  'comment': (el) => openCommentEditor(el.dataset.ex),
  'close-sheet': closeSheet,
  'play-video': (el) => openVideoPlayer(el.dataset.ex),
  'edit-video': (el) => openVideoEditor(el.dataset.ex),
  'close-player': closeVideoPlayer,
  'toggle-edit': () => { editMode = !editMode; render(); },
  'add-workout': () => {
    const w = { id: uid(), name: `אימון ${S.workouts.length + 1}`, exercises: [] };
    S.workouts.push(w); S.selected = w.id; save(); render();
  },
  'duplicate-workout': () => {
    const src = workoutById(S.selected);
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = uid(); copy.name = `${src.name} (עותק)`;
    copy.exercises.forEach((e) => { e.id = uid(); e.sets.forEach((s) => { s.id = uid(); }); });
    S.workouts.push(copy); S.selected = copy.id; save(); render();
  },
  'delete-workout': () => {
    const w = workoutById(S.selected);
    confirmSheet(`למחוק את "${esc(w.name)}"?`, 'כל התרגילים באימון יימחקו. ההיסטוריה נשמרת.', [
      { label: 'מחק', cls: 'danger', run: () => {
        if (S.active && S.active.workoutId === w.id) S.active = null;
        S.workouts = S.workouts.filter((x) => x.id !== w.id);
        S.selected = S.workouts[0] && S.workouts[0].id;
        save(); render(); cleanupVideos();
      } },
      { label: 'ביטול' },
    ]);
  },
  'add-exercise': () => {
    const w = workoutById(S.selected);
    w.exercises.push({ id: uid(), name: 'תרגיל חדש', range: '10-12', rest: 90, note: '', comment: '', video: null,
      sets: [0, 1, 2].map(() => ({ id: uid(), reps: 10, weight: null })) });
    save(); render();
    const inputs = document.querySelectorAll('.name-input');
    const last = inputs[inputs.length - 1];
    if (last) { last.scrollIntoView({ behavior: 'smooth', block: 'center' }); last.select(); }
  },
  'delete-ex': (el) => {
    const { w, ex } = findExercise(el.dataset.ex);
    confirmSheet(`למחוק את "${esc(ex.name)}"?`, '', [
      { label: 'מחק', cls: 'danger', run: () => { w.exercises = w.exercises.filter((e) => e.id !== ex.id); save(); render(); cleanupVideos(); } },
      { label: 'ביטול' },
    ]);
  },
  'move-ex': (el) => {
    const { w, ex } = findExercise(el.dataset.ex);
    const i = w.exercises.indexOf(ex);
    const j = i + Number(el.dataset.dir);
    if (j < 0 || j >= w.exercises.length) return;
    [w.exercises[i], w.exercises[j]] = [w.exercises[j], w.exercises[i]];
    save(); render();
  },
  'add-set': (el) => {
    const { ex } = findExercise(el.dataset.ex);
    const last = ex.sets[ex.sets.length - 1];
    ex.sets.push({ id: uid(), reps: last ? last.reps : 10, weight: last ? last.weight : null });
    save(); render();
  },
  'remove-set': (el) => {
    const { ex } = findExercise(el.dataset.ex);
    if (ex.sets.length > 1) { ex.sets.pop(); save(); render(); }
  },
  'reset-program': () => confirmSheet('לשחזר את התוכנית המקורית?', 'כל השינויים בתרגילים, במשקלים ובהערות יימחקו. ההיסטוריה ותזונה נשמרות.', [
    { label: 'שחזר', cls: 'danger', run: () => {
      S.workouts = buildProgram(); S.selected = S.workouts[0].id; S.active = null; save(); render(); cleanupVideos();
    } },
    { label: 'ביטול' },
  ]),
  'toggle-history': (el) => {
    const id = el.dataset.id;
    if (expandedHistory.has(id)) expandedHistory.delete(id); else expandedHistory.add(id);
    render();
  },
  'delete-history': (el) => confirmSheet('למחוק את האימון מההיסטוריה?', '', [
    { label: 'מחק', cls: 'danger', run: () => { S.history = S.history.filter((h) => h.id !== el.dataset.id); save(); render(); } },
    { label: 'ביטול' },
  ]),
  'meal-tab': (el) => { S.mealTab = el.dataset.id; save(); render(); },
  'toggle-meal': (el) => {
    const k = todayKey();
    const day = S.meals[k] || (S.meals[k] = {});
    if (day[el.dataset.id]) delete day[el.dataset.id]; else { day[el.dataset.id] = true; vibrate(20); }
    // keep ~60 days of meal log
    Object.keys(S.meals).sort().slice(0, -60).forEach((old) => delete S.meals[old]);
    save(); render();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el); }
});

// Inline edits in edit mode (save without re-render so focus stays)
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.act === 'rename-workout') {
    const w = workoutById(el.dataset.id);
    w.name = el.value;
    save();
    const btn = document.querySelector(`.seg-btn[data-id="${w.id}"]`);
    if (btn) btn.firstChild.textContent = w.name || ' ';
  } else if (el.dataset.act === 'ex-field') {
    const { ex } = findExercise(el.dataset.ex);
    const f = el.dataset.field;
    ex[f] = f === 'rest' ? Number(el.value) : el.value;
    save();
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.act === 'ex-field' && el.dataset.field === 'name' && !el.value.trim()) {
    const { ex } = findExercise(el.dataset.ex);
    ex.name = 'תרגיל ללא שם'; save(); render();
  }
});

/* ================= Boot ================= */
render();
syncWakeLock();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#player-root').hidden) closeVideoPlayer();
});
