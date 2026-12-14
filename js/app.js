// ПОДХОД v3 — Топовый фитнес-UX (Hevy + Strong + Apple Health) + Лаконичность
import {
  MUSCLE_GROUPS,
  MUSCLE_MAP,
  EXERCISE_CATALOG,
  UNITS,
  getExerciseMeta,
  formatWeight,
  formatWeightCompact,
} from './catalog.js';
import {
  loadWorkouts,
  saveWorkouts,
  resetToSeed,
  loadDraft,
  saveDraft,
  clearDraft,
  loadCustomCatalog,
  saveCustomExercise,
  loadPrefs,
  savePrefs,
  exportToJSON,
  exportToMarkdown,
  parseImportedJSON,
  loadSyncConfig,
  saveSyncConfig,
  pushToGist,
  pullFromGist,
} from './storage.js';
import {
  todayISO,
  parseDateISO,
  daysBetween,
  formatDateLong,
  formatDateShort,
  formatMonthHeading,
  formatDaysAgo,
  plural,
  analyzeWorkouts,
  analyzeMuscleBalance,
  buildHomeInsights,
  checkLiveSetPR,
  getLastExerciseData,
} from './analytics.js';
import { parseWorkoutText } from './parser.js';
import { buildBodySVG } from './bodymap.js';
import { renderLineChart, formatChartValue } from './charts.js';

const NAV_ORDER = ['home', 'history', 'progress'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

const state = {
  workouts: loadWorkouts(),
  customCatalog: loadCustomCatalog(),
  draft: loadDraft(),
  editingWorkoutId: null,
  workoutOpen: false,
  prefs: loadPrefs(),
  syncConfig: loadSyncConfig(),

  tab: 'home',
  historyFilter: 'all',
  historyQuery: '',

  progressTab: 'body', // 'body' | 'charts'
  musclePeriod: 30,
  selectedMuscleId: 'back',
  selectedSeriesKey: null,
  chartMetric: 'auto',

  restEndAt: 0,
  timerInterval: null,
};

let analysis = null;
let muscleBalance30 = null;

function recompute() {
  analysis = analyzeWorkouts(state.workouts, state.customCatalog);
  muscleBalance30 = analyzeMuscleBalance(state.workouts, 30, state.customCatalog);
}
recompute();

// ==========================================================================
// УТИЛИТЫ
// ==========================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function haptic(pattern = 8) {
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    try { navigator.vibrate(pattern); } catch {}
  }
}

let toastTimer = null;
let toastActionHandler = null;
function showToast(text, { tone = 'default', actionLabel = '', onAction = null, duration = 2600 } = {}) {
  const el = $('#toast');
  $('#toastText').textContent = text;
  const actEl = $('#toastAction');
  toastActionHandler = onAction;
  if (actionLabel && onAction) {
    actEl.textContent = actionLabel;
    actEl.hidden = false;
  } else {
    actEl.hidden = true;
  }
  el.className = 'toast' + (tone === 'ok' ? ' is-ok' : '');
  requestAnimationFrame(() => el.classList.add('is-show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-show'), duration);
}

$('#toastAction').addEventListener('click', () => {
  if (toastActionHandler) toastActionHandler();
  $('#toast').classList.remove('is-show');
});

function formatSetsCompact(ex) {
  if (!ex.sets || ex.sets.length === 0) return '—';
  if (ex.unit === 'bw') return ex.sets.map(s => s.reps).join(', ');
  const unitTxt = ex.unit === 'bl' ? ' бл' : ' кг';
  const groups = [];
  for (const st of ex.sets) {
    const wStr = st.weight !== null && st.weight !== undefined
      ? `${formatWeightCompact(st.weight, ex.unit)}${unitTxt}`
      : '';
    const last = groups[groups.length - 1];
    if (last && last.w === wStr) last.reps.push(st.reps);
    else groups.push({ w: wStr, reps: [st.reps] });
  }
  return groups.map(g => (g.w ? `${g.w} × ${g.reps.join(', ')}` : g.reps.join(', '))).join(' · ');
}

function dateISOOffset(baseISO, deltaDays) {
  const d = parseDateISO(baseISO);
  d.setDate(d.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatClock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

// ==========================================================================
// ТАЙМЕР ТРЕНИРОВКИ И МЯГКИЙ ТАЙМЕР ОТДЫХА
// ==========================================================================
function ensureTimerLoop() {
  if (state.timerInterval) return;
  state.timerInterval = setInterval(updateLiveTimers, 500);
}

function stopTimerLoopIfIdle() {
  if (!state.draft && state.restEndAt <= Date.now()) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function startRest(seconds = 90) {
  state.restEndAt = Date.now() + seconds * 1000;
  ensureTimerLoop();
  updateLiveTimers();
}

function updateLiveTimers() {
  const draft = state.draft;
  if (draft && draft.startedAt) {
    const elapsed = formatClock(Date.now() - draft.startedAt);
    const woTimer = $('#woTimer');
    if (woTimer) woTimer.textContent = elapsed;
    const doneSets = draft.exercises.reduce((a, e) => a + e.sets.filter(s => s.done && s.reps > 0).length, 0);
    const liveMeta = $('#liveBarMeta');
    if (liveMeta) liveMeta.textContent = `${elapsed} · ${doneSets} подх.`;
  }

  const restPill = $('#woRestPill');
  if (restPill) {
    const left = state.restEndAt - Date.now();
    if (left > 0) {
      const sec = Math.ceil(left / 1000);
      const m = Math.floor(sec / 60);
      const s = String(sec % 60).padStart(2, '0');
      restPill.textContent = `${m}:${s}`;
      restPill.hidden = false;
    } else if (!restPill.hidden) {
      restPill.hidden = true;
      state.restEndAt = 0;
      haptic([15, 30, 15]);
    }
  }
  stopTimerLoopIfIdle();
}

$('#woRestPill').addEventListener('click', () => {
  haptic(6);
  state.restEndAt = 0;
  $('#woRestPill').hidden = true;
});

// ==========================================================================
// НАВИГАЦИЯ И ЖИВАЯ ПОЛОСКА АКТИВНОЙ ТРЕНИРОВКИ
// ==========================================================================
function updateChrome() {
  const idx = NAV_ORDER.indexOf(state.tab);
  const indicator = $('#tabIndicator');
  if (indicator) indicator.style.transform = `translateX(${idx * 100}%)`;
  $$('[data-nav]').forEach(el => el.classList.toggle('is-active', el.dataset.nav === state.tab));

  const hasLive = Boolean(state.draft && !state.workoutOpen);
  $('#liveBar').hidden = !hasLive;
  $('.app').classList.toggle('has-live-bar', hasLive);
  if (state.draft) {
    ensureTimerLoop();
    updateLiveTimers();
  }
}

function navigate(nextTab, opts = {}) {
  if (state.tab === nextTab && !opts.force) return;
  haptic(6);
  const prevIdx = NAV_ORDER.indexOf(state.tab);
  const nextIdx = NAV_ORDER.indexOf(nextTab);
  state.tab = nextTab;
  const dir = nextIdx > prevIdx ? 'enter-right' : nextIdx < prevIdx ? 'enter-left' : '';
  updateChrome();
  renderCurrentView(dir);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderCurrentView(dirClass = '') {
  const stage = $('#stage');
  stage.innerHTML = '';
  const view = document.createElement('section');
  view.className = `view ${dirClass}`;
  stage.appendChild(view);

  if (state.tab === 'home') renderHome(view);
  else if (state.tab === 'history') renderHistory(view);
  else if (state.tab === 'progress') renderProgress(view);
}

// ==========================================================================
// ЭКРАН 1: СЕГОДНЯ (РИТМ НЕДЕЛИ + КАРТА ТЕЛА + СВАЙП-КАРТОЧКА + СТАРТ)
// ==========================================================================
function dismissHomeCard(card, direction = 'left', container) {
  haptic(10);
  const prev = [...state.prefs.dismissedCards];
  if (!state.prefs.dismissedCards.includes(card.id)) {
    state.prefs.dismissedCards.push(card.id);
    savePrefs(state.prefs);
  }
  const el = $('#tipCard', container);
  if (el) {
    el.classList.remove('is-dragging');
    el.style.transform = '';
    el.style.opacity = '';
    el.classList.add(direction === 'right' ? 'is-leaving-right' : 'is-leaving-left');
    setTimeout(() => renderHome(container), 220);
  } else {
    renderHome(container);
  }

  showToast('Скрыто', {
    actionLabel: 'Вернуть',
    duration: 3600,
    onAction: () => {
      state.prefs.dismissedCards = prev;
      savePrefs(state.prefs);
      if (state.tab === 'home') renderHome(container);
    },
  });
}

function renderHome(container) {
  const today = todayISO();
  const trainedSet = new Set(state.workouts.map(w => w.date));

  // Скользящая полоска последних 7 дней (всегда живая и актуальная!)
  const days7 = [];
  for (let i = -6; i <= 0; i++) {
    const iso = dateISOOffset(today, i);
    const dt = parseDateISO(iso);
    days7.push({
      iso,
      wd: WEEKDAYS[dt.getDay()],
      num: dt.getDate(),
      trained: trainedSet.has(iso),
      isToday: i === 0,
    });
  }

  const mMap = new Map(muscleBalance30.map(m => [m.id, m]));
  const mutedSet = new Set(state.prefs.mutedMuscles || []);
  const cards = buildHomeInsights(analysis, muscleBalance30, state.prefs);
  const activeCard = cards[0] || null;
  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const tonnageTons = (analysis.totals.tonnageKg / 1000).toFixed(1).replace('.', ',');
  const hasDraft = Boolean(state.draft);

  container.innerHTML = `
    <div class="home-stack">
      <div class="home-top-group">
        <!-- 1. Ритм последних 7 дней -->
        <div class="week-strip" aria-label="Последние 7 дней">
          ${days7.map(d => `
            <div class="day-cell ${d.trained ? 'is-trained' : ''} ${d.isToday ? 'is-today' : ''}">
              <span class="day-wd">${d.wd}</span>
              <span class="day-num tnum">${d.num}</span>
            </div>
          `).join('')}
        </div>

        <!-- 2. Главная карточка: цифры + живая мини-карта тела -->
        <button class="hero-card pressable" id="heroBodyCard" type="button">
          <div class="hero-metrics">
            <div class="hero-big-row">
              <span class="hero-big-num tnum">${analysis.totals.workouts}</span>
              <span class="hero-big-lbl">${plural(analysis.totals.workouts, 'тренировка', 'тренировки', 'тренировок')}</span>
            </div>
            <div class="hero-mini-stats">
              <div class="hero-mini-item">
                <span class="hero-mini-val tnum">${analysis.prTimeline.length}</span>
                <span class="hero-mini-lbl">рекордов</span>
              </div>
              <div class="hero-mini-item">
                <span class="hero-mini-val tnum">${tonnageTons} т</span>
                <span class="hero-mini-lbl">тоннаж</span>
              </div>
            </div>
          </div>
          <div class="hero-body-preview" aria-hidden="true">
            ${buildBodySVG({ side: 'front', muscleMap: mMap, mutedSet, mini: true })}
          </div>
        </button>

        <!-- 3. Свайпаемая карточка похвалы / совета -->
        ${activeCard ? `
          <div class="swipe-zone">
            <div class="tip-card ${activeCard.tone === 'ok' ? 'is-ok' : ''}" id="tipCard">
              <div class="tip-top">
                <span class="tip-label">${esc(activeCard.label)}</span>
                <button class="tip-close pressable pressable-sm" id="tipCloseBtn" type="button" aria-label="Скрыть">×</button>
              </div>
              <div class="tip-text">${esc(activeCard.text)}</div>
              <div class="tip-sub">${esc(activeCard.sub)}</div>
            </div>
          </div>
        ` : ''}
      </div>

      <!-- 4. Действие в зоне большого пальца (когда тренировка свёрнута, живая полоска внизу сама служит входом без дубля!) -->
      ${!hasDraft ? `
        <div class="home-actions">
          <button class="btn-primary pressable" id="startBtn" type="button">Начать тренировку</button>
          ${lastW ? `
            <button class="repeat-last-btn pressable" id="repeatLastHomeBtn" type="button">
              <span>Повторить прошлую</span>
              <span class="repeat-last-meta">${esc(formatDateShort(lastW.date))} · ${lastW.exercises.length} упр.</span>
            </button>
          ` : ''}
        </div>
      ` : ''}
    </div>
  `;

  $('#heroBodyCard', container).addEventListener('click', () => {
    state.progressTab = 'body';
    navigate('progress');
  });

  $('#startBtn', container)?.addEventListener('click', () => {
    if (!state.draft) startNewWorkout();
    else openWorkoutOverlay();
  });

  const repBtn = $('#repeatLastHomeBtn', container);
  if (repBtn && lastW) {
    repBtn.addEventListener('click', () => startWorkoutFromTemplate(lastW));
  }

  // Свайп влево/вправо и закрытие карточки совета
  if (activeCard) {
    const cardEl = $('#tipCard', container);
    $('#tipCloseBtn', container).addEventListener('click', (e) => {
      e.stopPropagation();
      dismissHomeCard(activeCard, 'left', container);
    });

    let startX = 0, startY = 0, dx = 0, swiping = false, axis = null;
    cardEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#tipCloseBtn')) return;
      startX = e.clientX; startY = e.clientY; dx = 0; swiping = true; axis = null;
      cardEl.setPointerCapture(e.pointerId);
    });
    cardEl.addEventListener('pointermove', (e) => {
      if (!swiping) return;
      const mx = e.clientX - startX;
      const my = e.clientY - startY;
      if (!axis && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
        axis = Math.abs(mx) >= Math.abs(my) ? 'x' : 'y';
      }
      if (axis !== 'x') return;
      dx = mx;
      cardEl.classList.add('is-dragging');
      cardEl.style.transform = `translateX(${dx}px) rotate(${(dx * 0.022).toFixed(2)}deg)`;
      cardEl.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 280));
    });
    const endSwipe = () => {
      if (!swiping) return;
      swiping = false;
      cardEl.classList.remove('is-dragging');
      if (axis === 'x' && Math.abs(dx) > 70) {
        dismissHomeCard(activeCard, dx > 0 ? 'right' : 'left', container);
      } else {
        cardEl.style.transform = '';
        cardEl.style.opacity = '';
      }
    };
    cardEl.addEventListener('pointerup', endSwipe);
    cardEl.addEventListener('pointercancel', endSwipe);
  }
}

// ==========================================================================
// АКТИВНАЯ ТРЕНИРОВКА (FULLSCREEN OVERLAY — 1-TAP STRONG/HEVY + ТЕКСТ ИЗ ЗАМЕТОК)
// ==========================================================================
function startNewWorkout() {
  haptic(10);
  state.editingWorkoutId = null;
  state.draft = {
    id: `w-${Date.now()}`,
    date: todayISO(),
    startedAt: Date.now(),
    note: '',
    exercises: [],
  };
  saveDraft(state.draft);
  openWorkoutOverlay();
}

function startWorkoutFromTemplate(workout) {
  haptic(10);
  state.editingWorkoutId = null;
  state.draft = {
    id: `w-${Date.now()}`,
    date: todayISO(),
    startedAt: Date.now(),
    note: '',
    exercises: workout.exercises.map(ex => ({
      name: ex.name,
      unit: ex.unit,
      sets: (ex.sets && ex.sets.length > 0 ? ex.sets : [{ weight: ex.unit === 'bw' ? null : 20, reps: 10 }]).map(s => ({
        weight: s.weight,
        reps: s.reps,
        done: false,
      })),
    })),
  };
  saveDraft(state.draft);
  openWorkoutOverlay();
}

function openWorkoutOverlay() {
  state.workoutOpen = true;
  const overlay = $('#workoutOverlay');
  overlay.classList.add('is-open');
  overlay.setAttribute('aria-hidden', 'false');
  renderWorkoutOverlay();
  updateChrome();
}

function minimizeWorkoutOverlay() {
  haptic(6);
  state.workoutOpen = false;
  const overlay = $('#workoutOverlay');
  overlay.classList.remove('is-open');
  overlay.setAttribute('aria-hidden', 'true');
  updateChrome();
  if (state.tab === 'home') renderCurrentView();
}

$('#woMinimizeBtn').addEventListener('click', minimizeWorkoutOverlay);
$('#liveBar').addEventListener('click', () => { haptic(8); openWorkoutOverlay(); });
$('#woFinishBtn').addEventListener('click', finishActiveWorkout);

function addExercisePreFilled(name) {
  if (!state.draft) return;
  const meta = getExerciseMeta(name, state.customCatalog);
  const last = getLastExerciseData(name, state.workouts);
  let unit = meta.defaultUnit || 'kg';
  let sets;

  // Ключевая фишка Strong/Hevy: сразу подставляем ВСЕ подходы с прошлой тренировки!
  if (last && last.exercise.sets && last.exercise.sets.length > 0) {
    unit = last.exercise.unit;
    sets = last.exercise.sets.map(s => ({
      weight: unit === 'bw' ? null : (s.weight ?? (unit === 'bl' ? 4 : 20)),
      reps: s.reps || 10,
      done: false,
    }));
  } else {
    const defW = unit === 'bw' ? null : (unit === 'bl' ? 4 : 20);
    sets = [
      { weight: defW, reps: 10, done: false },
      { weight: defW, reps: 10, done: false },
      { weight: defW, reps: 10, done: false },
    ];
  }

  state.draft.exercises.push({ name, unit, sets });
  saveDraft(state.draft);
}

function renderWorkoutOverlay() {
  const body = $('#woBody');
  const draft = state.draft;
  if (!draft) {
    body.innerHTML = '';
    return;
  }

  const doneCount = draft.exercises.reduce((acc, ex) => acc + ex.sets.filter(s => s.done && (Number(s.reps) || 0) > 0).length, 0);
  const anyReps = draft.exercises.reduce((acc, ex) => acc + ex.sets.filter(s => (Number(s.reps) || 0) > 0).length, 0);
  const finishBtn = $('#woFinishBtn');
  finishBtn.classList.toggle('is-muted', anyReps === 0);
  finishBtn.textContent = state.editingWorkoutId ? 'Сохранить' : (doneCount > 0 ? `Готово (${doneCount})` : 'Готово');

  const recent2 = [...analysis.sorted].slice(-2).reverse();

  body.innerHTML = `
    <div class="wo-inner">
      <div class="wo-meta-row">
        <label class="date-pill pressable">
          <span id="woDateLbl">${esc(formatDateLong(draft.date))}</span>
          <input type="date" id="woDateInput" value="${esc(draft.date)}">
        </label>

        <div style="display:flex;gap:14px;align-items:center">
          <button class="btn-text pressable" id="woPasteBtn" type="button">из заметок</button>
          <button class="btn-text pressable" id="woDiscardBtn" type="button" style="color:var(--bad-text)">отменить</button>
        </div>
      </div>

      ${draft.exercises.length === 0 ? `
        <div class="wo-empty">
          <button class="btn-primary pressable" id="woAddExPrimary" type="button">+ Добавить упражнение</button>

          ${recent2.length > 0 ? `
            <div class="month-title" style="margin-top:8px">или повторить прошлую</div>
            ${recent2.map((w, i) => `
              <button class="template-card pressable" data-load-tpl="${esc(w.id)}" type="button">
                <span class="template-title">${esc(formatDateLong(w.date))} · ${w.exercises.length} упр.</span>
                <span class="template-sub">${esc(w.exercises.map(e => e.name).join(' · '))}</span>
              </button>
            `).join('')}
          ` : ''}
        </div>
      ` : `
        ${draft.exercises.map((ex, exIdx) => renderExerciseCardHTML(ex, exIdx)).join('')}

        <button class="btn-secondary pressable" id="woAddExBtn" type="button" style="width:100%">+ Добавить упражнение</button>
      `}
    </div>
  `;

  bindWorkoutEvents(body);
}

function renderExerciseCardHTML(ex, exIdx) {
  const last = getLastExerciseData(ex.name, state.workouts);
  const isBW = ex.unit === 'bw';
  const unitLabel = UNITS[ex.unit]?.label || 'кг';
  const hasLivePR = ex.sets.some(st => st.done && checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey));
  const lastStr = last ? `прошлый (${formatDateShort(last.date)}): ${formatSetsCompact(last.exercise)}` : 'первый раз';

  return `
    <div class="ex-card">
      <div class="ex-card-head">
        <div class="ex-card-title-col">
          <div class="ex-card-title-row">
            <span class="ex-card-name">${esc(ex.name)}</span>
            <button class="unit-cycle-btn pressable pressable-sm" data-cycle-unit="${exIdx}" type="button" title="Сменить единицу">${unitLabel}</button>
            ${hasLivePR ? '<span class="ex-pr-pill">рекорд</span>' : ''}
          </div>
          <span class="ex-card-ghost">${esc(lastStr)}</span>
        </div>
        <button class="icon-btn pressable pressable-sm" data-rm-ex="${exIdx}" type="button" aria-label="Убрать упражнение">
          <svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
        </button>
      </div>

      <div class="set-list">
        ${ex.sets.map((st, sIdx) => `
          <div class="set-row ${isBW ? 'is-bw' : ''} ${st.done ? 'is-done' : ''}">
            <button class="set-num-btn tnum" data-rm-set="${exIdx}:${sIdx}" type="button" title="Удалить подход">${sIdx + 1}</button>
            ${!isBW ? `
              <label class="set-field">
                <input class="set-input tnum" type="number" inputmode="decimal" step="any" min="0"
                  value="${st.weight ?? ''}" placeholder="0" data-in="${exIdx}:${sIdx}:weight" aria-label="Вес">
                <span class="set-unit-suffix">${unitLabel}</span>
              </label>
              <span class="set-x">×</span>
            ` : ''}
            <label class="set-field">
              <input class="set-input tnum" type="number" inputmode="numeric" min="0"
                value="${st.reps ?? ''}" placeholder="0" data-in="${exIdx}:${sIdx}:reps" aria-label="Повторения">
              <span class="set-unit-suffix">повт</span>
            </label>
            <button class="check-circle pressable pressable-sm" data-chk="${exIdx}:${sIdx}" type="button" aria-label="Отметить подход">
              ${st.done ? '✓' : ''}
            </button>
          </div>
        `).join('')}
      </div>

      <button class="add-set-btn pressable" data-add-set="${exIdx}" type="button">+ подход</button>
    </div>
  `;
}

function bindWorkoutEvents(body) {
  const draft = state.draft;

  $('#woDateInput', body)?.addEventListener('change', (e) => {
    if (e.target.value) {
      draft.date = e.target.value;
      saveDraft(draft);
      $('#woDateLbl', body).textContent = formatDateLong(draft.date);
    }
  });

  $('#woAddExPrimary', body)?.addEventListener('click', () => openExercisePicker());
  $('#woAddExBtn', body)?.addEventListener('click', () => openExercisePicker());
  $('#woPasteBtn', body)?.addEventListener('click', () => openPasteNoteSheet());

  let discardArmed = false;
  const discBtn = $('#woDiscardBtn', body);
  discBtn?.addEventListener('click', () => {
    if (draft.exercises.length > 0 && !discardArmed) {
      discardArmed = true;
      discBtn.textContent = 'удалить?';
      return;
    }
    state.draft = null;
    state.editingWorkoutId = null;
    state.restEndAt = 0;
    clearDraft();
    minimizeWorkoutOverlay();
    renderCurrentView();
  });

  $$('[data-load-tpl]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      const w = state.workouts.find(x => x.id === btn.dataset.loadTpl);
      if (!w) return;
      haptic(8);
      draft.exercises = w.exercises.map(ex => ({
        name: ex.name,
        unit: ex.unit,
        sets: (ex.sets?.length ? ex.sets : [{ weight: ex.unit === 'bw' ? null : 20, reps: 10 }]).map(s => ({
          weight: s.weight,
          reps: s.reps,
          done: false,
        })),
      }));
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });

  $$('[data-rm-ex]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      draft.exercises.splice(Number(btn.dataset.rmEx), 1);
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });

  // 1-тап переключение единицы измерения (кг -> бл -> свой вес) прямо на названии упражнения
  $$('[data-cycle-unit]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const ex = draft.exercises[Number(btn.dataset.cycleUnit)];
      const order = ['kg', 'bl', 'bw'];
      const next = order[(order.indexOf(ex.unit) + 1) % order.length];
      ex.unit = next;
      ex.sets.forEach(s => {
        if (next === 'bw') s.weight = null;
        else if (s.weight === null || s.weight === undefined) s.weight = next === 'bl' ? 4 : 20;
      });
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });

  $$('[data-in]', body).forEach(inp => {
    inp.addEventListener('focus', () => { try { inp.select(); } catch {} });
    inp.addEventListener('input', () => {
      const [eIdx, sIdx, field] = inp.dataset.in.split(':');
      const st = draft.exercises[Number(eIdx)].sets[Number(sIdx)];
      const v = inp.value === '' ? null : Number(inp.value.replace(',', '.'));
      st[field] = Number.isFinite(v) ? Math.max(0, v) : null;
      saveDraft(draft);
    });
  });

  // 1-тап выполнение подхода (Strong / Hevy) + тихий автостарт таймера отдыха
  $$('[data-chk]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      const [eIdx, sIdx] = btn.dataset.chk.split(':');
      const ex = draft.exercises[Number(eIdx)];
      const st = ex.sets[Number(sIdx)];
      st.done = !st.done;
      if (st.done) {
        const isPR = checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey);
        haptic(isPR ? [15, 25, 15] : 10);
        if (isPR) showToast(`Новый рекорд: ${ex.name}`, { tone: 'ok' });
        startRest(90);
      } else {
        haptic(5);
      }
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });

  $$('[data-add-set]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const ex = draft.exercises[Number(btn.dataset.addSet)];
      const prev = ex.sets[ex.sets.length - 1] || { weight: ex.unit === 'bw' ? null : 20, reps: 10 };
      ex.sets.push({ weight: prev.weight, reps: prev.reps, done: false });
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });

  $$('[data-rm-set]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      const [eIdx, sIdx] = btn.dataset.rmSet.split(':').map(Number);
      const ex = draft.exercises[eIdx];
      if (ex.sets.length <= 1) return;
      haptic(6);
      ex.sets.splice(sIdx, 1);
      saveDraft(draft);
      renderWorkoutOverlay();
    });
  });
}

function finishActiveWorkout() {
  const draft = state.draft;
  if (!draft) return;

  // Если пользователь отметил часть галочками — сохраняем отмеченные; если не ставил галочки, сохраняем все заполненные
  const hasAnyChecked = draft.exercises.some(ex => ex.sets.some(s => s.done && (Number(s.reps) || 0) > 0));
  const cleaned = draft.exercises
    .map(ex => ({
      name: ex.name.trim(),
      unit: ex.unit,
      sets: ex.sets
        .filter(s => (Number(s.reps) || 0) > 0 && (!hasAnyChecked || s.done))
        .map(s => ({
          weight: ex.unit === 'bw' ? null : (s.weight === '' || s.weight === null ? null : Number(s.weight)),
          reps: Number(s.reps),
          done: true,
        })),
    }))
    .filter(ex => ex.sets.length > 0);

  if (cleaned.length === 0) {
    showToast('Отметь хотя бы один подход');
    return;
  }

  const workout = {
    id: state.editingWorkoutId || `w-${draft.date}-${Date.now().toString(36)}`,
    date: draft.date,
    note: draft.note || '',
    exercises: cleaned,
  };

  if (state.editingWorkoutId) {
    const idx = state.workouts.findIndex(w => w.id === state.editingWorkoutId);
    if (idx >= 0) state.workouts[idx] = workout;
    else state.workouts.push(workout);
  } else {
    state.workouts.push(workout);
  }

  const wasEditing = Boolean(state.editingWorkoutId);
  state.workouts = saveWorkouts(state.workouts);
  state.draft = null;
  state.editingWorkoutId = null;
  state.restEndAt = 0;
  clearDraft();
  recompute();
  minimizeWorkoutOverlay();
  renderCurrentView();

  if (state.syncConfig.token) {
    pushToGist(state.workouts, state.syncConfig).then(c => { state.syncConfig = c; }).catch(() => {});
  }

  haptic([12, 30, 18]);

  if (wasEditing) {
    showToast('Изменения сохранены', { tone: 'ok' });
    return;
  }

  const newPrs = analysis.workoutPrMap.get(workout.id) || [];
  const setsTotal = cleaned.reduce((a, e) => a + e.sets.length, 0);

  openSheet('Тренировка сохранена', `
    <div class="celebrate">
      <div class="celebrate-num tnum">#${state.workouts.length}</div>
      <div class="page-meta">${cleaned.length} ${plural(cleaned.length, 'упражнение', 'упражнения', 'упражнений')} · ${setsTotal} ${plural(setsTotal, 'подход', 'подхода', 'подходов')}</div>
      ${newPrs.map(pr => `
        <div class="celebrate-pr">Рекорд: ${esc(pr.exercise)} — ${esc(pr.valueLabel)} (${esc(pr.reason)})</div>
      `).join('')}
      <button class="btn-primary pressable" id="doneCelebrateBtn" type="button">Отлично</button>
    </div>
  `, (b) => {
    $('#doneCelebrateBtn', b).addEventListener('click', () => {
      closeSheet();
      navigate('home', { force: true });
    });
  });
}

// Панель быстрого выбора упражнения (отсортировано по частоте использования)
function openExercisePicker() {
  let query = '';
  const freq = new Map();
  for (const s of analysis.seriesMap.values()) {
    freq.set(s.name.toLowerCase(), (freq.get(s.name.toLowerCase()) || 0) + s.sessions.length);
  }
  const allMap = new Map();
  for (const e of [...EXERCISE_CATALOG, ...state.customCatalog]) allMap.set(e.name.toLowerCase(), e);
  for (const s of analysis.seriesMap.values()) {
    if (!allMap.has(s.name.toLowerCase())) allMap.set(s.name.toLowerCase(), s.meta);
  }
  const all = Array.from(allMap.values());

  function renderList(listEl) {
    const q = query.trim().toLowerCase();
    const items = all
      .filter(e => !q || e.name.toLowerCase().includes(q) || (MUSCLE_MAP[e.primary]?.name.toLowerCase().includes(q)))
      .sort((a, b) => (freq.get(b.name.toLowerCase()) || 0) - (freq.get(a.name.toLowerCase()) || 0) || a.name.localeCompare(b.name, 'ru'));

    const exact = all.some(e => e.name.toLowerCase() === q);
    listEl.innerHTML = `
      ${q && !exact ? `
        <button class="picker-item pressable" data-create-ex="${esc(query.trim())}" type="button">
          <span class="picker-name">+ Создать «${esc(query.trim())}»</span>
          <span class="picker-meta">новое</span>
        </button>
      ` : ''}
      ${items.map(e => {
        const last = getLastExerciseData(e.name, state.workouts);
        const lastMeta = last ? formatSetsCompact(last.exercise) : (MUSCLE_MAP[e.primary]?.short || '');
        return `
          <button class="picker-item pressable" data-pick-ex="${esc(e.name)}" type="button">
            <span class="picker-name">${esc(e.name)}</span>
            <span class="picker-meta tnum">${esc(lastMeta)}</span>
          </button>
        `;
      }).join('')}
    `;

    $$('[data-pick-ex]', listEl).forEach(btn => {
      btn.addEventListener('click', () => {
        haptic(8);
        addExercisePreFilled(btn.dataset.pickEx);
        closeSheet();
        renderWorkoutOverlay();
      });
    });

    const createBtn = $('[data-create-ex]', listEl);
    if (createBtn) {
      createBtn.addEventListener('click', () => {
        haptic(8);
        const name = createBtn.dataset.createEx;
        state.customCatalog = saveCustomExercise(getExerciseMeta(name, state.customCatalog));
        addExercisePreFilled(name);
        closeSheet();
        renderWorkoutOverlay();
      });
    }
  }

  openSheet('Выбрать упражнение', `
    <div class="field">
      <input class="field-input" id="pickerSearch" type="search" placeholder="Поиск или своё название…" autocomplete="off">
    </div>
    <div id="pickerList"></div>
  `, (b) => {
    const inp = $('#pickerSearch', b);
    const listEl = $('#pickerList', b);
    renderList(listEl);
    inp.addEventListener('input', () => { query = inp.value; renderList(listEl); });
    setTimeout(() => inp.focus(), 200);
  });
}

// Опциональная вставка/ввод текстом как из Заметок iPhone
function openPasteNoteSheet() {
  openSheet('Вставить из заметок', `
    <div class="page-meta">Пиши или вставляй строки привычно — приложение само разберёт веса и подходы.</div>
    <div class="field">
      <textarea class="field-textarea" id="pasteTextarea" rows="5" placeholder="Жим лёжа 60кг 8, 8, 10&#10;Жим сидя 5бл 12, +1 10&#10;Подтягивания 10, 10, 8"></textarea>
    </div>
    <button class="btn-primary pressable" id="pasteApplyBtn" type="button">Добавить в тренировку</button>
  `, (b) => {
    const ta = $('#pasteTextarea', b);
    setTimeout(() => ta.focus(), 200);
    $('#pasteApplyBtn', b).addEventListener('click', () => {
      const parsed = parseWorkoutText(ta.value).filter(e => e.sets.length > 0);
      if (parsed.length === 0) {
        showToast('Не найдено подходов');
        return;
      }
      haptic(10);
      state.draft.exercises.push(...parsed);
      saveDraft(state.draft);
      closeSheet();
      renderWorkoutOverlay();
      showToast(`Добавлено: ${parsed.length}`, { tone: 'ok' });
    });
  });
}

// ==========================================================================
// ЭКРАН 2: ИСТОРИЯ (КАЛЕНДАРЬ АКТИВНОСТИ + КАРТОЧКИ)
// ==========================================================================
function renderHistory(container) {
  const numMap = new Map();
  analysis.sorted.forEach((w, idx) => numMap.set(w.id, idx + 1));

  // Сетка последних 112 дней (16×7)
  const today = todayISO();
  const byDate = new Map();
  for (const w of state.workouts) byDate.set(w.date, w);
  const cells = [];
  for (let i = -111; i <= 0; i++) {
    const iso = dateISOOffset(today, i);
    const w = byDate.get(iso);
    let cls = '';
    if (w) {
      const hasPR = (analysis.workoutPrMap.get(w.id) || []).length > 0;
      cls = hasPR ? 'is-pr' : (w.exercises.length >= 4 ? 'is-2' : 'is-1');
    }
    cells.push({ iso, cls });
  }

  const q = state.historyQuery.trim().toLowerCase();
  const filtered = [...analysis.sorted].reverse().filter(w => {
    if (state.historyFilter === 'prs' && (analysis.workoutPrMap.get(w.id) || []).length === 0) return false;
    if (q) return w.exercises.some(ex => ex.name.toLowerCase().includes(q));
    return true;
  });

  const groups = [];
  for (const w of filtered) {
    const heading = formatMonthHeading(w.date);
    let grp = groups[groups.length - 1];
    if (!grp || grp.heading !== heading) { grp = { heading, items: [] }; groups.push(grp); }
    grp.items.push(w);
  }

  container.innerHTML = `
    <div class="history-stack">
      <div class="page-head">
        <h1 class="page-title">история</h1>
        <div class="seg-switch">
          <button class="seg-btn pressable ${state.historyFilter === 'all' ? 'is-active' : ''}" data-hf="all" type="button">все (${analysis.sorted.length})</button>
          <button class="seg-btn pressable ${state.historyFilter === 'prs' ? 'is-active' : ''}" data-hf="prs" type="button">рекорды</button>
        </div>
      </div>

      <!-- Компактная карта активности за 16 недель -->
      <div class="activity-card">
        <div class="activity-head">
          <span class="page-meta">активность за 16 недель</span>
          <span class="page-meta tnum">${cells.filter(c => c.cls).length} ${plural(cells.filter(c => c.cls).length, 'день', 'дня', 'дней')}</span>
        </div>
        <div class="activity-grid" aria-hidden="true">
          ${cells.map(c => `<span class="act-dot ${c.cls}" title="${c.iso}"></span>`).join('')}
        </div>
      </div>

      <div class="field">
        <input class="field-input" id="historySearch" type="search" value="${esc(state.historyQuery)}" placeholder="Поиск по упражнению…">
      </div>

      ${groups.length === 0 ? `
        <div class="page-meta" style="padding:16px 0">Ничего не нашлось.</div>
      ` : groups.map(g => `
        <div class="month-group">
          <div class="month-title">${esc(g.heading)}</div>
          ${g.items.map(w => {
            const prs = analysis.workoutPrMap.get(w.id) || [];
            const setsCount = w.exercises.reduce((a, e) => a + (e.sets?.length || 0), 0);
            return `
              <button class="workout-card pressable" data-open-w="${esc(w.id)}" type="button">
                <div class="wc-top">
                  <div class="wc-date-row">
                    <span class="wc-date">${esc(formatDateLong(w.date))}</span>
                    ${prs.length > 0 ? '<span class="wc-pr">рекорд</span>' : ''}
                  </div>
                  <span class="wc-meta tnum">${setsCount} подх.</span>
                </div>
                <div class="wc-lines">
                  ${w.exercises.slice(0, 4).map(ex => `
                    <div class="wc-line">
                      <span class="wc-ex-name">${esc(ex.name)}</span>
                      <span class="wc-ex-val tnum">${esc(formatSetsCompact(ex))}</span>
                    </div>
                  `).join('')}
                  ${w.exercises.length > 4 ? `<span class="page-meta">+ ещё ${w.exercises.length - 4}</span>` : ''}
                </div>
              </button>
            `;
          }).join('')}
        </div>
      `).join('')}
    </div>
  `;

  $$('[data-hf]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.historyFilter = btn.dataset.hf;
      renderHistory(container);
    });
  });

  const searchEl = $('#historySearch', container);
  searchEl.addEventListener('input', () => {
    state.historyQuery = searchEl.value;
    const pos = searchEl.selectionStart;
    renderHistory(container);
    const nextInp = $('#historySearch', container);
    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
  });

  $$('[data-open-w]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      const w = state.workouts.find(item => item.id === btn.dataset.openW);
      if (w) openWorkoutDetail(w, numMap.get(w.id));
    });
  });
}

function openWorkoutDetail(workout, num) {
  const prs = analysis.workoutPrMap.get(workout.id) || [];
  const prNames = new Set(prs.map(p => p.exercise));

  openSheet(`${formatDateLong(workout.date, true)} · #${num}`, `
    <div>
      ${workout.exercises.map(ex => `
        <div class="detail-line">
          <span class="detail-name">
            ${esc(ex.name)}
            ${prNames.has(ex.name) ? '<span class="wc-pr" style="margin-left:8px">рекорд</span>' : ''}
          </span>
          <span class="detail-sets tnum">${esc(formatSetsCompact(ex))}</span>
        </div>
      `).join('')}
    </div>

    <div class="settings-row" style="margin-top:8px">
      <button class="btn-primary pressable" id="repeatBtn" type="button" style="flex:1">Повторить сегодня</button>
    </div>
    <div class="settings-row">
      <button class="btn-secondary pressable" id="editBtn" type="button" style="flex:1">Изменить</button>
      <button class="btn-secondary is-bad pressable" id="delBtn" type="button">Удалить</button>
    </div>
  `, (b) => {
    $('#repeatBtn', b).addEventListener('click', () => {
      closeSheet();
      startWorkoutFromTemplate(workout);
    });

    $('#editBtn', b).addEventListener('click', () => {
      haptic(8);
      state.editingWorkoutId = workout.id;
      state.draft = {
        ...JSON.parse(JSON.stringify(workout)),
        startedAt: Date.now(),
      };
      saveDraft(state.draft);
      closeSheet();
      openWorkoutOverlay();
    });

    let armed = false;
    const delBtn = $('#delBtn', b);
    delBtn.addEventListener('click', () => {
      if (!armed) { armed = true; delBtn.textContent = 'Точно удалить?'; return; }
      state.workouts = saveWorkouts(state.workouts.filter(w => w.id !== workout.id));
      recompute();
      closeSheet();
      renderCurrentView();
      showToast('Удалено');
    });
  });
}

// ==========================================================================
// ЭКРАН 3: ПРОГРЕСС (ИНТЕРАКТИВНОЕ ТЕЛО + ГРАФИКИ APPLE HEALTH)
// ==========================================================================
function renderProgress(container) {
  container.innerHTML = `
    <div class="progress-stack">
      <div class="page-head">
        <h1 class="page-title">прогресс</h1>
        <div class="seg-switch" role="tablist">
          <button class="seg-btn pressable ${state.progressTab === 'body' ? 'is-active' : ''}" data-ptab="body" type="button">тело</button>
          <button class="seg-btn pressable ${state.progressTab === 'charts' ? 'is-active' : ''}" data-ptab="charts" type="button">графики</button>
        </div>
      </div>
      <div id="progressBody"></div>
    </div>
  `;

  $$('[data-ptab]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.progressTab = btn.dataset.ptab;
      renderProgress(container);
    });
  });

  const body = $('#progressBody', container);
  if (state.progressTab === 'body') renderBodyHeatmapView(body);
  else renderChartsView(body);
}

function renderBodyHeatmapView(container) {
  const balance = analyzeMuscleBalance(state.workouts, state.musclePeriod, state.customCatalog);
  const mMap = new Map(balance.map(m => [m.id, m]));
  const mutedSet = new Set(state.prefs.mutedMuscles || []);
  const selected = mMap.get(state.selectedMuscleId) || balance[0];
  const isMuted = mutedSet.has(selected.id);
  const setsTxt = Number.isInteger(selected.sets) ? String(selected.sets) : String(selected.sets).replace('.', ',');
  const daysTxt = selected.daysSincePrimary >= 900 ? 'ещё не было в записях' : `последняя прямая работа ${formatDaysAgo(selected.daysSincePrimary)}`;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px">
      <div class="unit-row">
        <button class="unit-pill on-white pressable ${state.musclePeriod === 30 ? 'is-active' : ''}" data-mp="30" type="button">30 дней</button>
        <button class="unit-pill on-white pressable ${state.musclePeriod === 90 ? 'is-active' : ''}" data-mp="90" type="button">90 дней</button>
        <button class="unit-pill on-white pressable ${state.musclePeriod === 0 ? 'is-active' : ''}" data-mp="0" type="button">всё время</button>
      </div>

      <!-- Спереди и Сзади рядом: сразу видно всё тело! -->
      <div class="body-stage">
        <div class="body-col">
          ${buildBodySVG({ side: 'front', muscleMap: mMap, mutedSet, selectedId: state.selectedMuscleId })}
          <span class="body-side-lbl">спереди</span>
        </div>
        <div class="body-col">
          ${buildBodySVG({ side: 'back', muscleMap: mMap, mutedSet, selectedId: state.selectedMuscleId })}
          <span class="body-side-lbl">сзади</span>
        </div>
      </div>

      <!-- Детали выбранной группы мышц + скрытие из советов -->
      <div class="muscle-detail-card">
        <div class="md-info">
          <div class="md-title">
            <span>${esc(selected.name)}</span>
            <span class="md-sets tnum">${setsTxt} подх.</span>
          </div>
          <span class="md-sub">${esc(daysTxt)}</span>
        </div>
        <button class="btn-secondary pressable" id="toggleMuteSelected" type="button" style="background:var(--bg)">
          ${isMuted ? 'показать в советах' : 'скрыть из советов'}
        </button>
      </div>

      <!-- Чипы всех групп мышц -->
      <div class="muscle-chips-grid">
        ${balance.map(m => {
          const muted = mutedSet.has(m.id);
          const dotCls = muted ? '' : (m.status === 'ok' ? 'is-ok' : m.status === 'mid' ? 'is-mid' : '');
          return `
            <button class="m-chip pressable pressable-sm ${m.id === selected.id ? 'is-selected' : ''} ${muted ? 'is-muted' : ''}" data-sel-muscle="${m.id}" type="button">
              <span class="m-chip-dot ${dotCls}"></span>
              <span>${esc(m.name)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;

  $$('[data-mp]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.musclePeriod = Number(btn.dataset.mp);
      renderBodyHeatmapView(container);
    });
  });

  // Тап по мышце прямо на SVG-теле или по чипу
  $$('[data-muscle], [data-sel-muscle]', container).forEach(el => {
    el.addEventListener('click', () => {
      haptic(6);
      const id = el.dataset.muscle || el.dataset.selMuscle;
      state.selectedMuscleId = id;
      renderBodyHeatmapView(container);
    });
  });

  $('#toggleMuteSelected', container).addEventListener('click', () => {
    haptic(6);
    const set = new Set(state.prefs.mutedMuscles || []);
    if (set.has(selected.id)) set.delete(selected.id);
    else set.add(selected.id);
    state.prefs.mutedMuscles = Array.from(set);
    savePrefs(state.prefs);
    renderBodyHeatmapView(container);
    showToast(set.has(selected.id) ? `${selected.name}: скрыто из советов` : `${selected.name}: возвращено`);
  });
}

function renderChartsView(container) {
  const seriesList = Array.from(analysis.seriesMap.values())
    .filter(s => s.sessions.length >= 1)
    .sort((a, b) => b.sessions.length - a.sessions.length);

  if (seriesList.length === 0) {
    container.innerHTML = '<div class="page-meta">Пока нет данных.</div>';
    return;
  }

  if (!state.selectedSeriesKey || !analysis.seriesMap.has(state.selectedSeriesKey)) {
    state.selectedSeriesKey = seriesList[0].key;
  }

  const series = analysis.seriesMap.get(state.selectedSeriesKey);
  const isBW = series.unit === 'bw';

  let metric = state.chartMetric;
  if (metric === 'auto') metric = isBW ? 'reps' : 'weight';
  if (isBW && metric === 'weight') metric = 'reps';

  const points = series.sessions
    .map(sess => {
      let value = 0;
      if (metric === 'weight') value = sess.bestWeight || 0;
      else if (metric === 'volume') value = isBW ? sess.totalReps : Math.round(sess.totalVolume);
      else value = sess.bestReps;
      return { date: sess.date, value, sess };
    })
    .filter(p => p.value > 0);

  const lastP = points[points.length - 1];
  const maxP = points.reduce((best, p) => (p.value > best.value ? p : best), points[0]);

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:18px">
      <div class="filter-strip">
        ${seriesList.map(s => {
          const dup = seriesList.filter(x => x.name === s.name).length > 1;
          const label = dup ? `${s.name} (${UNITS[s.unit].label})` : s.name;
          return `
            <button class="filter-pill pressable ${s.key === series.key ? 'is-active' : ''}" data-series="${esc(s.key)}" type="button">
              ${esc(label)}
            </button>
          `;
        }).join('')}
      </div>

      <div class="chart-card">
        <div class="chart-readout">
          <div class="chart-readout-top">
            <div class="chart-big-val tnum" id="chartBigVal">${esc(formatChartValue(lastP, series.unit, metric))}</div>
            ${maxP ? `<span class="page-meta tnum">макс: ${esc(formatChartValue(maxP, series.unit, metric))}</span>` : ''}
          </div>
          <div class="chart-date-label tnum" id="chartDateLabel">
            ${lastP ? `${formatDateLong(lastP.date, true)} · ${formatSetsCompact(lastP.sess)}` : ''}
          </div>
        </div>

        <div class="unit-row">
          ${!isBW ? `
            <button class="unit-pill pressable pressable-sm ${metric === 'weight' ? 'is-active' : ''}" data-metric="weight" type="button">вес</button>
            <button class="unit-pill pressable pressable-sm ${metric === 'volume' ? 'is-active' : ''}" data-metric="volume" type="button">объём</button>
          ` : `
            <button class="unit-pill pressable pressable-sm ${metric === 'reps' ? 'is-active' : ''}" data-metric="reps" type="button">в подходе</button>
            <button class="unit-pill pressable pressable-sm ${metric === 'volume' ? 'is-active' : ''}" data-metric="volume" type="button">за тренировку</button>
          `}
        </div>

        <div id="exChartWrap"></div>
      </div>

      <div>
        <div class="month-title" style="padding-left:0">история (${series.sessions.length})</div>
        <div class="session-table">
          ${[...series.sessions].reverse().map(sess => `
            <div class="session-tr">
              <span class="session-date">${esc(formatDateShort(sess.date))}</span>
              <span class="session-sets tnum">${esc(formatSetsCompact(sess))}</span>
              <span class="session-delta tnum ${sess.isPR ? 'delta-ok' : 'delta-neutral'}">
                ${sess.isPR ? 'рекорд' : esc(sess.deltaVsPrev || '')}
              </span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  const chartWrap = $('#exChartWrap', container);
  const bigValEl = $('#chartBigVal', container);
  const dateLblEl = $('#chartDateLabel', container);

  renderLineChart(chartWrap, points, {
    unit: series.unit,
    metric,
    onSelect: (pt) => {
      if (!pt) return;
      bigValEl.textContent = formatChartValue(pt, series.unit, metric);
      dateLblEl.textContent = `${formatDateLong(pt.date, true)} · ${formatSetsCompact(pt.sess)}`;
    },
  });

  const activePill = $('.filter-pill.is-active', container);
  if (activePill) activePill.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });

  $$('[data-series]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.selectedSeriesKey = btn.dataset.series;
      state.chartMetric = 'auto';
      renderChartsView(container);
    });
  });

  $$('[data-metric]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.chartMetric = btn.dataset.metric;
      renderChartsView(container);
    });
  });
}

// ==========================================================================
// BOTTOM SHEET (DRAG-TO-DISMISS)
// ==========================================================================
const sheetEl = $('#sheet');
const backdropEl = $('#sheetBackdrop');
let isSheetOpen = false;

function openSheet(title, html, onMount) {
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.innerHTML = html;
  sheetEl.style.transform = '';
  sheetEl.setAttribute('aria-hidden', 'false');
  backdropEl.classList.add('is-open');
  sheetEl.classList.add('is-open');
  isSheetOpen = true;
  if (onMount) onMount(body);
}

function closeSheet() {
  if (!isSheetOpen) return;
  sheetEl.classList.remove('is-open', 'is-dragging');
  sheetEl.style.transform = '';
  backdropEl.classList.remove('is-open');
  sheetEl.setAttribute('aria-hidden', 'true');
  isSheetOpen = false;
}

(function initSheetDrag() {
  const handle = $('#sheetHandle');
  let startY = 0, dy = 0, dragging = false;
  handle.addEventListener('pointerdown', (e) => {
    if (!isSheetOpen) return;
    dragging = true; startY = e.clientY; dy = 0;
    sheetEl.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.clientY - startY);
    sheetEl.style.transform = window.innerWidth >= 760
      ? `translate(-50%, ${dy}px)`
      : `translateY(${dy}px)`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    sheetEl.classList.remove('is-dragging');
    if (dy > 85) { haptic(6); closeSheet(); } else { sheetEl.style.transform = ''; }
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
})();

backdropEl.addEventListener('click', closeSheet);
$('#sheetCloseBtn').addEventListener('click', closeSheet);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isSheetOpen) closeSheet(); });

// ==========================================================================
// НАСТРОЙКИ И СИНХРОНИЗАЦИЯ
// ==========================================================================
function openSettingsSheet() {
  const cfg = state.syncConfig;
  const hiddenCount = (state.prefs.dismissedCards?.length || 0) + (state.prefs.mutedMuscles?.length || 0);

  openSheet('Данные и настройки', `
    <div class="settings-group">
      <div class="settings-label">установка на iphone</div>
      <div class="settings-hint">Safari → «Поделиться» → «На экран „Домой“». Работает на весь экран и без интернета.</div>
    </div>

    ${hiddenCount > 0 ? `
      <div class="settings-group">
        <div class="settings-label">скрытые советы</div>
        <div class="settings-row">
          <button class="btn-secondary pressable" id="resetTipsBtn" type="button">Показать все советы снова</button>
        </div>
      </div>
    ` : ''}

    <div class="settings-group">
      <div class="settings-label">экспорт и перенос</div>
      <div class="settings-row">
        <button class="btn-secondary pressable" id="exportMdBtn" type="button">Заметка .md</button>
        <button class="btn-secondary pressable" id="exportJsonBtn" type="button">JSON</button>
        <label class="btn-secondary pressable" style="cursor:pointer">
          Импорт JSON
          <input type="file" id="importJsonInput" accept=".json,application/json" hidden>
        </label>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-label">синхронизация iphone ↔ macbook (github gist)</div>
      <div class="settings-hint" id="syncStatusText">
        ${cfg.lastSyncedAt ? `Синхронизировано: ${new Date(cfg.lastSyncedAt).toLocaleString('ru-RU')}` : 'Не подключено'}
      </div>
      <div class="field">
        <span class="field-label">GitHub Token (право gist)</span>
        <input class="field-input" id="syncTokenInput" type="password" value="${esc(cfg.token || '')}" placeholder="ghp_…">
      </div>
      <div class="field">
        <span class="field-label">Gist ID</span>
        <input class="field-input" id="syncGistInput" type="text" value="${esc(cfg.gistId || '')}" placeholder="создастся автоматически">
      </div>
      <div class="settings-row">
        <button class="btn-secondary pressable" id="syncPushBtn" type="button">Отправить</button>
        <button class="btn-secondary pressable" id="syncPullBtn" type="button">Загрузить</button>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-row">
        <button class="btn-secondary is-bad pressable" id="resetSeedBtn" type="button">Сбросить к 37 тренировкам</button>
      </div>
    </div>
  `, (b) => {
    function dl(name, content, mime) {
      const url = URL.createObjectURL(new Blob([content], { type: mime }));
      const a = document.createElement('a'); a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    $('#resetTipsBtn', b)?.addEventListener('click', () => {
      state.prefs = savePrefs({ dismissedCards: [], mutedMuscles: [] });
      closeSheet(); renderCurrentView(); showToast('Советы возвращены', { tone: 'ok' });
    });
    $('#exportJsonBtn', b).addEventListener('click', () => { dl(`podhod-${todayISO()}.json`, exportToJSON(state.workouts), 'application/json'); showToast('JSON скачан', { tone: 'ok' }); });
    $('#exportMdBtn', b).addEventListener('click', () => { dl(`Тренировки-${todayISO()}.md`, exportToMarkdown(state.workouts), 'text/markdown;charset=utf-8'); showToast('Заметка .md скачана', { tone: 'ok' }); });
    $('#importJsonInput', b).addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try {
        const imported = parseImportedJSON(await f.text());
        state.workouts = saveWorkouts(imported);
        recompute(); closeSheet(); renderCurrentView();
        showToast(`Загружено: ${imported.length}`, { tone: 'ok' });
      } catch (err) { showToast(err.message || 'Ошибка'); }
    });
    const tIn = $('#syncTokenInput', b), gIn = $('#syncGistInput', b), st = $('#syncStatusText', b);
    $('#syncPushBtn', b).addEventListener('click', async () => {
      st.textContent = 'Отправка…';
      try {
        state.syncConfig = await pushToGist(state.workouts, { token: tIn.value.trim(), gistId: gIn.value.trim() });
        gIn.value = state.syncConfig.gistId;
        st.textContent = `Сохранено · ID: ${state.syncConfig.gistId}`;
        showToast('Синхронизировано', { tone: 'ok' });
      } catch (err) { st.textContent = err.message; }
    });
    $('#syncPullBtn', b).addEventListener('click', async () => {
      const cfg2 = { token: tIn.value.trim(), gistId: gIn.value.trim() };
      saveSyncConfig(cfg2); st.textContent = 'Загрузка…';
      try {
        const { workouts, config } = await pullFromGist(cfg2);
        state.syncConfig = config; state.workouts = saveWorkouts(workouts);
        recompute(); closeSheet(); renderCurrentView();
        showToast(`Загружено: ${workouts.length}`, { tone: 'ok' });
      } catch (err) { st.textContent = err.message; }
    });
    let armed = false;
    const rb = $('#resetSeedBtn', b);
    rb.addEventListener('click', () => {
      if (!armed) { armed = true; rb.textContent = 'Нажми ещё раз'; return; }
      state.workouts = resetToSeed(); state.draft = null; state.editingWorkoutId = null; state.restEndAt = 0; state.workoutOpen = false;
      $('#workoutOverlay').classList.remove('is-open');
      recompute(); closeSheet(); updateChrome(); navigate('home', { force: true });
      showToast('История восстановлена', { tone: 'ok' });
    });
  });
}

// ==========================================================================
// СТАРТ
// ==========================================================================
$$('[data-nav]').forEach(btn => btn.addEventListener('click', () => navigate(btn.dataset.nav)));
$('#brandBtn').addEventListener('click', () => navigate('home'));
$('#settingsBtn').addEventListener('click', () => { haptic(6); openSettingsSheet(); });

updateChrome();
renderCurrentView();

const splash = $('#splash');
let splashDone = false;
function dismissSplash() {
  if (splashDone || !splash) return;
  splashDone = true;
  splash.classList.add('is-leaving');
  setTimeout(() => splash.classList.add('is-gone'), 420);
}
splash?.addEventListener('click', dismissSplash);
window.addEventListener('load', () => setTimeout(dismissSplash, 600));
setTimeout(dismissSplash, 1200);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
