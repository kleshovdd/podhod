// ПОДХОД — максимально простой, быстрый и лаконичный дневник тренировок
// 2 вкладки (Тренировки · Статистика) + кнопка «+». Без таймеров, галочек и лишнего шума.
import {
  MUSCLE_MAP,
  EXERCISE_CATALOG,
  UNITS,
  getExerciseMeta,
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
  daysBetween,
  formatDateLong,
  formatDateShort,
  formatMonthHeading,
  formatDaysAgo,
  plural,
  analyzeWorkouts,
  analyzeMuscleBalance,
  buildHomeInsights,
  getLastExerciseData,
} from './analytics.js';
import { parseWorkoutText } from './parser.js';
import { renderLineChart, formatChartValue } from './charts.js';

const state = {
  workouts: loadWorkouts(),
  customCatalog: loadCustomCatalog(),
  draft: loadDraft(),
  editingWorkoutId: null,
  editorOpen: false,
  prefs: loadPrefs(),
  syncConfig: loadSyncConfig(),

  tab: 'logbook', // 'logbook' | 'stats'
  searchQuery: '',

  selectedSeriesKey: null,
  chartMetric: 'auto',
  showAllSessions: false,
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
function showToast(text, { tone = 'default', actionLabel = '', onAction = null, duration = 2800 } = {}) {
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

// ==========================================================================
// НАВИГАЦИЯ (2 ЧИСТЫЕ ВКЛАДКИ: ТРЕНИРОВКИ | СТАТИСТИКА)
// ==========================================================================
function updateChrome() {
  const isStats = state.tab === 'stats';
  const thumb = $('#dockThumb');
  if (thumb) thumb.style.transform = `translateX(${isStats ? '100%' : '0%'})`;

  $$('[data-tab]').forEach(el => {
    el.classList.toggle('is-active', el.dataset.tab === state.tab);
  });
}

function switchTab(nextTab, opts = {}) {
  if (state.tab === nextTab && !opts.force) return;
  haptic(6);
  const dir = nextTab === 'stats' ? 'enter-right' : 'enter-left';
  state.tab = nextTab;
  updateChrome();
  renderView(opts.force ? '' : dir);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderView(dirClass = '') {
  const stage = $('#stage');
  stage.innerHTML = '';
  const view = document.createElement('section');
  view.className = `view ${dirClass}`;
  stage.appendChild(view);

  if (state.tab === 'logbook') renderLogbook(view);
  else renderStats(view);
}

// ==========================================================================
// ЭКРАН 1: ТРЕНИРОВКИ (ИСТОРИЯ + 1 СМАХИВАЕМАЯ КАРТОЧКА ПОХВАЛЫ/ЗАМЕТКИ)
// ==========================================================================
function dismissTip(card, direction, container) {
  haptic(8);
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
    setTimeout(() => renderLogbook(container), 220);
  } else {
    renderLogbook(container);
  }

  showToast('Скрыто', {
    actionLabel: 'Вернуть',
    duration: 3600,
    onAction: () => {
      state.prefs.dismissedCards = prev;
      savePrefs(state.prefs);
      if (state.tab === 'logbook') renderLogbook(container);
    },
  });
}

function renderLogbook(container) {
  const numMap = new Map();
  analysis.sorted.forEach((w, idx) => numMap.set(w.id, idx + 1));

  const cards = buildHomeInsights(analysis, muscleBalance30, state.prefs);
  const activeCard = cards[0] || null;

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = [...analysis.sorted].reverse().filter(w => {
    if (!q) return true;
    return w.exercises.some(ex => ex.name.toLowerCase().includes(q));
  });

  const groups = [];
  for (const w of filtered) {
    const heading = formatMonthHeading(w.date);
    let grp = groups[groups.length - 1];
    if (!grp || grp.heading !== heading) { grp = { heading, items: [] }; groups.push(grp); }
    grp.items.push(w);
  }

  container.innerHTML = `
    <div class="page-head">
      <h1 class="page-title">тренировки</h1>
      <span class="page-meta tnum">${analysis.sorted.length}</span>
    </div>

    ${activeCard && !q ? `
      <div class="tip-card ${activeCard.tone === 'ok' ? 'is-ok' : ''}" id="tipCard">
        <div class="tip-content">
          <span class="tip-label">${esc(activeCard.label)}</span>
          <span class="tip-text">${esc(activeCard.text)}</span>
        </div>
        <button class="tip-close pressable pressable-sm" id="tipCloseBtn" type="button" aria-label="Скрыть">×</button>
      </div>
    ` : ''}

    <div class="search-field">
      <input class="search-input" id="logSearch" type="search" value="${esc(state.searchQuery)}" placeholder="Поиск по упражнению…">
    </div>

    ${groups.length === 0 ? `
      <div class="page-meta">Ничего не нашлось.</div>
    ` : groups.map(g => `
      <div class="month-group">
        <div class="month-title">${esc(g.heading)}</div>
        ${g.items.map(w => {
          const prs = analysis.workoutPrMap.get(w.id) || [];
          return `
            <button class="workout-card pressable" data-open-w="${esc(w.id)}" type="button">
              <div class="wc-top">
                <span class="wc-date">${esc(formatDateLong(w.date))}</span>
                ${prs.length > 0 ? '<span class="wc-pr">рекорд</span>' : ''}
              </div>
              <div class="wc-lines">
                ${w.exercises.map(ex => `
                  <div class="wc-line">
                    <span class="wc-ex">${esc(ex.name)}</span>
                    <span class="wc-sets tnum">${esc(formatSetsCompact(ex))}</span>
                  </div>
                `).join('')}
              </div>
            </button>
          `;
        }).join('')}
      </div>
    `).join('')}
  `;

  // Поиск без потери фокуса
  const searchEl = $('#logSearch', container);
  searchEl.addEventListener('input', () => {
    state.searchQuery = searchEl.value;
    const pos = searchEl.selectionStart;
    renderLogbook(container);
    const nextInp = $('#logSearch', container);
    if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
  });

  // Открытие деталей тренировки
  $$('[data-open-w]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const w = state.workouts.find(item => item.id === btn.dataset.openW);
      if (w) openWorkoutDetail(w, numMap.get(w.id));
    });
  });

  // Свайп влево/вправо и закрытие карточки
  if (activeCard && !q) {
    const cardEl = $('#tipCard', container);
    $('#tipCloseBtn', container).addEventListener('click', (e) => {
      e.stopPropagation();
      dismissTip(activeCard, 'left', container);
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
      cardEl.style.transform = `translateX(${dx}px) rotate(${(dx * 0.02).toFixed(2)}deg)`;
      cardEl.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 260));
    });
    const endSwipe = () => {
      if (!swiping) return;
      swiping = false;
      cardEl.classList.remove('is-dragging');
      if (axis === 'x' && Math.abs(dx) > 68) {
        dismissTip(activeCard, dx > 0 ? 'right' : 'left', container);
      } else {
        cardEl.style.transform = '';
        cardEl.style.opacity = '';
      }
    };
    cardEl.addEventListener('pointerup', endSwipe);
    cardEl.addEventListener('pointercancel', endSwipe);
  }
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
      openEditorWithTemplate(workout);
    });
    $('#editBtn', b).addEventListener('click', () => {
      closeSheet();
      openEditorForEdit(workout);
    });
    let armed = false;
    const delBtn = $('#delBtn', b);
    delBtn.addEventListener('click', () => {
      if (!armed) { armed = true; delBtn.textContent = 'Точно удалить?'; return; }
      state.workouts = saveWorkouts(state.workouts.filter(w => w.id !== workout.id));
      recompute();
      closeSheet();
      renderView();
      showToast('Удалено');
    });
  });
}

// ==========================================================================
// ЭКРАН 2: СТАТИСТИКА (3 ЦИФРЫ + ГРАФИК + РЕКОРДЫ + СПОКОЙНЫЕ МЫШЦЫ)
// ==========================================================================
function renderStats(container) {
  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const daysAgo = lastW ? Math.max(0, daysBetween(lastW.date, todayISO())) : null;

  const seriesList = Array.from(analysis.seriesMap.values())
    .filter(s => s.sessions.length >= 1)
    .sort((a, b) => b.sessions.length - a.sessions.length);

  if (!state.selectedSeriesKey || !analysis.seriesMap.has(state.selectedSeriesKey)) {
    state.selectedSeriesKey = seriesList[0]?.key || null;
  }

  const series = state.selectedSeriesKey ? analysis.seriesMap.get(state.selectedSeriesKey) : null;
  const isBW = series ? series.unit === 'bw' : true;

  let metric = state.chartMetric;
  if (metric === 'auto') metric = isBW ? 'reps' : 'weight';
  if (isBW && metric === 'weight') metric = 'reps';

  const points = series
    ? series.sessions
        .map(sess => {
          let value = 0;
          if (metric === 'weight') value = sess.bestWeight || 0;
          else if (metric === 'volume') value = isBW ? sess.totalReps : Math.round(sess.totalVolume);
          else value = sess.bestReps;
          return { date: sess.date, value, sess };
        })
        .filter(p => p.value > 0)
    : [];

  const lastP = points[points.length - 1];
  const maxP = points.length ? points.reduce((best, p) => (p.value > best.value ? p : best), points[0]) : null;
  const mutedSet = new Set(state.prefs.mutedMuscles || []);
  const sessionsRev = series ? [...series.sessions].reverse() : [];
  const visibleSessions = state.showAllSessions ? sessionsRev : sessionsRev.slice(0, 5);

  container.innerHTML = `
    <div class="page-head">
      <h1 class="page-title">статистика</h1>
    </div>

    <!-- 3 простые цифры -->
    <div class="kpi-strip">
      <div class="kpi-box">
        <span class="kpi-val tnum">${analysis.totals.workouts}</span>
        <span class="kpi-lbl">${plural(analysis.totals.workouts, 'тренировка', 'тренировки', 'тренировок')}</span>
      </div>
      <div class="kpi-box">
        <span class="kpi-val tnum">${analysis.prTimeline.length}</span>
        <span class="kpi-lbl">рекордов</span>
      </div>
      <div class="kpi-box">
        <span class="kpi-val tnum">${daysAgo !== null ? daysAgo : '—'}</span>
        <span class="kpi-lbl">${daysAgo === 1 ? 'день назад' : plural(daysAgo || 0, 'день назад', 'дня назад', 'дней назад')}</span>
      </div>
    </div>

    <!-- График по упражнению -->
    ${series ? `
      <div class="section-block">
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
              <button class="unit-pill pressable pressable-sm ${metric === 'volume' ? 'is-active' : ''}" data-metric="volume" type="button">всего</button>
            `}
          </div>

          <div id="exChartWrap"></div>
        </div>

        <div class="simple-table">
          ${visibleSessions.map(sess => `
            <div class="simple-row">
              <span class="sr-muted">${esc(formatDateShort(sess.date))}</span>
              <span class="sr-main tnum">${esc(formatSetsCompact(sess))}</span>
              <span class="${sess.isPR ? 'sr-ok' : 'sr-muted'} tnum">${sess.isPR ? 'рекорд' : esc(sess.deltaVsPrev || '')}</span>
            </div>
          `).join('')}
        </div>
        ${sessionsRev.length > 5 ? `
          <button class="btn-text pressable" id="toggleAllSessBtn" type="button" style="align-self:flex-start">
            ${state.showAllSessions ? 'свернуть' : `показать все (${sessionsRev.length})`}
          </button>
        ` : ''}
      </div>
    ` : ''}

    <!-- Последние рекорды -->
    ${analysis.prTimeline.length > 0 ? `
      <div class="section-block">
        <div class="section-label">последние рекорды</div>
        <div class="simple-table">
          ${analysis.prTimeline.slice(0, 5).map(pr => `
            <div class="simple-row">
              <span class="sr-muted">${esc(formatDateShort(pr.date))}</span>
              <span class="sr-main">${esc(pr.exercise)}</span>
              <span class="sr-ok tnum">${esc(pr.valueLabel)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <!-- Спокойная сводка по группам мышц за 30 дней -->
    <div class="section-block">
      <div class="section-label">мышцы за 30 дней</div>
      <div>
        ${[...muscleBalance30]
          .sort((a, b) => (mutedSet.has(a.id) ? 1 : 0) - (mutedSet.has(b.id) ? 1 : 0) || b.sets - a.sets)
          .map(m => {
            const isMuted = mutedSet.has(m.id);
            const setsTxt = Number.isInteger(m.sets) ? String(m.sets) : String(m.sets).replace('.', ',');
            const daysTxt = m.daysSincePrimary >= 900 ? 'не было' : formatDaysAgo(m.daysSincePrimary);
            return `
              <div class="muscle-row ${isMuted ? 'is-muted' : ''}">
                <div class="mr-left">
                  <span class="mr-name">${esc(m.name)}</span>
                  <span class="mr-sets tnum">${setsTxt} подх.</span>
                </div>
                <div class="mr-right">
                  <span class="mr-days">${esc(daysTxt)}</span>
                  <button class="mr-hide pressable pressable-sm" data-mute="${m.id}" type="button">
                    ${isMuted ? 'вернуть' : 'скрыть'}
                  </button>
                </div>
              </div>
            `;
          }).join('')}
      </div>
    </div>
  `;

  if (series) {
    const bigValEl = $('#chartBigVal', container);
    const dateLblEl = $('#chartDateLabel', container);
    renderLineChart($('#exChartWrap', container), points, {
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
  }

  $$('[data-series]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.selectedSeriesKey = btn.dataset.series;
      state.chartMetric = 'auto';
      state.showAllSessions = false;
      renderStats(container);
    });
  });

  $$('[data-metric]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.chartMetric = btn.dataset.metric;
      renderStats(container);
    });
  });

  $('#toggleAllSessBtn', container)?.addEventListener('click', () => {
    state.showAllSessions = !state.showAllSessions;
    renderStats(container);
  });

  $$('[data-mute]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const id = btn.dataset.mute;
      const set = new Set(state.prefs.mutedMuscles || []);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      state.prefs.mutedMuscles = Array.from(set);
      savePrefs(state.prefs);
      renderStats(container);
      showToast(set.has(id) ? 'Скрыто из заметок' : 'Возвращено');
    });
  });
}

// ==========================================================================
// ПРОСТОЙ РЕДАКТОР ТРЕНИРОВКИ (БЕЗ ТАЙМЕРОВ, БЕЗ ГАЛОЧЕК, МИНИМУМ КЛИКОВ)
// ==========================================================================
function openNewWorkoutEditor() {
  haptic(8);
  if (!state.draft || state.editingWorkoutId) {
    state.editingWorkoutId = null;
    state.draft = { id: `w-${Date.now()}`, date: todayISO(), note: '', exercises: [] };
    saveDraft(state.draft);
  }
  openEditor();
}

function openEditorWithTemplate(workout) {
  haptic(8);
  state.editingWorkoutId = null;
  state.draft = {
    id: `w-${Date.now()}`,
    date: todayISO(),
    note: '',
    exercises: workout.exercises.map(ex => ({
      name: ex.name,
      unit: ex.unit,
      sets: (ex.sets?.length ? ex.sets : [{ weight: ex.unit === 'bw' ? null : 20, reps: 10 }]).map(s => ({
        weight: s.weight,
        reps: s.reps,
        done: true,
      })),
    })),
  };
  saveDraft(state.draft);
  openEditor();
}

function openEditorForEdit(workout) {
  haptic(8);
  state.editingWorkoutId = workout.id;
  state.draft = JSON.parse(JSON.stringify(workout));
  saveDraft(state.draft);
  openEditor();
}

function openEditor() {
  $('#toast').classList.remove('is-show');
  state.editorOpen = true;
  const ov = $('#editorOverlay');
  ov.classList.add('is-open');
  ov.setAttribute('aria-hidden', 'false');
  renderEditor();
}

function closeEditor() {
  haptic(6);
  state.editorOpen = false;
  const ov = $('#editorOverlay');
  ov.classList.remove('is-open');
  ov.setAttribute('aria-hidden', 'true');
  if (state.editingWorkoutId) {
    state.editingWorkoutId = null;
    state.draft = null;
    clearDraft();
  }
}

$('#edCancelBtn').addEventListener('click', closeEditor);
$('#edSaveBtn').addEventListener('click', saveWorkoutFromEditor);
$('#edDateInput').addEventListener('change', (e) => {
  if (state.draft && e.target.value) {
    state.draft.date = e.target.value;
    saveDraft(state.draft);
    $('#edDateLabel').textContent = formatDateLong(state.draft.date);
  }
});

function addExerciseToEditor(name) {
  if (!state.draft) return;
  const meta = getExerciseMeta(name, state.customCatalog);
  const last = getLastExerciseData(name, state.workouts);
  let unit = meta.defaultUnit || 'kg';
  let firstWeight = unit === 'bw' ? null : (unit === 'bl' ? 4 : 20);
  let firstReps = 10;

  // Начинаем с 1 чистой строки с прошлым весом (без лишних 4 пустых строк и галочек)
  if (last && last.exercise.sets && last.exercise.sets.length > 0) {
    unit = last.exercise.unit;
    const s0 = last.exercise.sets[0];
    firstWeight = unit === 'bw' ? null : (s0.weight ?? firstWeight);
    firstReps = s0.reps || 10;
  }

  state.draft.exercises.push({
    name,
    unit,
    sets: [{ weight: firstWeight, reps: firstReps, done: true }],
  });
  saveDraft(state.draft);
}

function renderEditor() {
  const draft = state.draft;
  if (!draft) return;

  $('#edDateLabel').textContent = formatDateLong(draft.date);
  $('#edDateInput').value = draft.date;

  const hasValid = draft.exercises.some(ex => ex.sets.some(s => (Number(s.reps) || 0) > 0));
  $('#edSaveBtn').classList.toggle('is-muted', !hasValid);

  const topFrequent = Array.from(analysis.seriesMap.values())
    .sort((a, b) => b.sessions.length - a.sessions.length)
    .reduce((acc, s) => {
      if (!acc.some(x => x.toLowerCase() === s.name.toLowerCase())) acc.push(s.name);
      return acc;
    }, [])
    .slice(0, 8);

  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const body = $('#edBody');

  body.innerHTML = `
    <div class="ed-inner">
      ${draft.exercises.map((ex, exIdx) => {
        const last = getLastExerciseData(ex.name, state.workouts);
        const isBW = ex.unit === 'bw';
        const uLabel = UNITS[ex.unit]?.label || 'кг';
        return `
          <div class="ed-ex">
            <div class="ed-ex-top">
              <div class="ed-ex-title-wrap">
                <div class="ed-ex-title-row">
                  <span class="ed-ex-name">${esc(ex.name)}</span>
                  <button class="unit-cycle-btn pressable pressable-sm" data-cycle="${exIdx}" type="button">${uLabel}</button>
                </div>
                ${last ? `<span class="ed-ex-last">прошлый: ${esc(formatSetsCompact(last.exercise))}</span>` : ''}
              </div>
              <button class="icon-btn pressable pressable-sm" data-rm-ex="${exIdx}" type="button" aria-label="Убрать">
                <svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
              </button>
            </div>

            <div class="ed-sets">
              ${ex.sets.map((st, sIdx) => `
                <div class="ed-set-row ${isBW ? 'is-bw' : ''}">
                  <span class="ed-set-num tnum">${sIdx + 1}</span>
                  ${!isBW ? `
                    <label class="ed-input-box">
                      <input class="ed-input tnum" type="number" inputmode="decimal" step="any" min="0"
                        value="${st.weight ?? ''}" placeholder="0" data-in="${exIdx}:${sIdx}:weight" aria-label="Вес">
                      <span class="ed-suffix">${uLabel}</span>
                    </label>
                    <span class="ed-set-x">×</span>
                  ` : ''}
                  <label class="ed-input-box">
                    <input class="ed-input tnum" type="number" inputmode="numeric" min="0"
                      value="${st.reps ?? ''}" placeholder="0" data-in="${exIdx}:${sIdx}:reps" aria-label="Повторы">
                    <span class="ed-suffix">повт</span>
                  </label>
                  <button class="ed-del-set pressable pressable-sm" data-rm-set="${exIdx}:${sIdx}" type="button" aria-label="Удалить подход">
                    ${ex.sets.length > 1 ? '×' : ''}
                  </button>
                </div>
              `).join('')}
            </div>

            <button class="ed-add-set pressable" data-add-set="${exIdx}" type="button">+ подход</button>
          </div>
        `;
      }).join('')}

      <!-- Быстрое добавление упражнения -->
      <div class="quick-add-box">
        <div class="section-label">${draft.exercises.length === 0 ? 'выбери упражнение' : 'добавить ещё'}</div>
        <div class="chips-wrap">
          ${topFrequent.map(name => `
            <button class="ex-chip pressable" data-quick-ex="${esc(name)}" type="button">+ ${esc(name)}</button>
          `).join('')}
        </div>
      </div>

      <div class="ed-footer-actions">
        <button class="btn-secondary pressable" id="openAllPickerBtn" type="button" style="width:100%">Все упражнения или своё…</button>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 2px">
          ${draft.exercises.length === 0 && lastW ? `
            <button class="btn-text pressable" id="edRepeatLastBtn" type="button">повторить ${esc(formatDateShort(lastW.date))}</button>
          ` : `
            <button class="btn-text pressable" id="edPasteBtn" type="button">вставить текстом</button>
          `}
          ${draft.exercises.length > 0 ? `
            <button class="btn-text pressable" id="edClearBtn" type="button" style="color:var(--bad-text)">очистить</button>
          ` : `
            <button class="btn-text pressable" id="edPasteBtn2" type="button">вставить текстом</button>
          `}
        </div>
      </div>
    </div>
  `;

  $$('[data-quick-ex]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      addExerciseToEditor(btn.dataset.quickEx);
      renderEditor();
    });
  });

  $('#openAllPickerBtn', body)?.addEventListener('click', openExercisePicker);
  $('#edPasteBtn', body)?.addEventListener('click', openPasteNoteSheet);
  $('#edPasteBtn2', body)?.addEventListener('click', openPasteNoteSheet);

  $('#edRepeatLastBtn', body)?.addEventListener('click', () => {
    if (!lastW) return;
    haptic(8);
    draft.exercises = lastW.exercises.map(ex => ({
      name: ex.name,
      unit: ex.unit,
      sets: (ex.sets?.length ? ex.sets : [{ weight: ex.unit === 'bw' ? null : 20, reps: 10 }]).map(s => ({
        weight: s.weight,
        reps: s.reps,
        done: true,
      })),
    }));
    saveDraft(draft);
    renderEditor();
  });

  $('#edClearBtn', body)?.addEventListener('click', () => {
    haptic(6);
    draft.exercises = [];
    saveDraft(draft);
    renderEditor();
  });

  $$('[data-rm-ex]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      draft.exercises.splice(Number(btn.dataset.rmEx), 1);
      saveDraft(draft);
      renderEditor();
    });
  });

  $$('[data-cycle]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const ex = draft.exercises[Number(btn.dataset.cycle)];
      const order = ['kg', 'bl', 'bw'];
      const next = order[(order.indexOf(ex.unit) + 1) % order.length];
      ex.unit = next;
      ex.sets.forEach(s => {
        if (next === 'bw') s.weight = null;
        else if (s.weight === null || s.weight === undefined) s.weight = next === 'bl' ? 4 : 20;
      });
      saveDraft(draft);
      renderEditor();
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
      const ok = draft.exercises.some(ex => ex.sets.some(s => (Number(s.reps) || 0) > 0));
      $('#edSaveBtn').classList.toggle('is-muted', !ok);
    });
  });

  $$('[data-add-set]', body).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const ex = draft.exercises[Number(btn.dataset.addSet)];
      const prev = ex.sets[ex.sets.length - 1] || { weight: ex.unit === 'bw' ? null : 20, reps: 10 };
      ex.sets.push({ weight: prev.weight, reps: prev.reps, done: true });
      saveDraft(draft);
      renderEditor();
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
      renderEditor();
    });
  });
}

function saveWorkoutFromEditor() {
  const draft = state.draft;
  if (!draft) return;

  const cleaned = draft.exercises
    .map(ex => ({
      name: ex.name.trim(),
      unit: ex.unit,
      sets: ex.sets
        .filter(s => (Number(s.reps) || 0) > 0)
        .map(s => ({
          weight: ex.unit === 'bw' ? null : (s.weight === '' || s.weight === null ? null : Number(s.weight)),
          reps: Number(s.reps),
          done: true,
        })),
    }))
    .filter(ex => ex.sets.length > 0);

  if (cleaned.length === 0) {
    showToast('Добавь хотя бы один подход');
    return;
  }

  const workout = {
    id: state.editingWorkoutId || `w-${draft.date}-${Date.now().toString(36)}`,
    date: draft.date,
    note: draft.note || '',
    exercises: cleaned,
  };

  const wasEditing = Boolean(state.editingWorkoutId);
  if (wasEditing) {
    const idx = state.workouts.findIndex(w => w.id === state.editingWorkoutId);
    if (idx >= 0) state.workouts[idx] = workout;
    else state.workouts.push(workout);
  } else {
    state.workouts.push(workout);
  }

  state.workouts = saveWorkouts(state.workouts);
  state.draft = null;
  state.editingWorkoutId = null;
  clearDraft();
  recompute();
  closeEditor();
  switchTab('logbook', { force: true });

  if (state.syncConfig.token) {
    pushToGist(state.workouts, state.syncConfig).then(c => { state.syncConfig = c; }).catch(() => {});
  }

  haptic([12, 25, 16]);
  const newPrs = analysis.workoutPrMap.get(workout.id) || [];
  if (!wasEditing && newPrs.length > 0) {
    showToast(`Записано · рекорд: ${newPrs[0].exercise} (${newPrs[0].valueLabel})`, { tone: 'ok', duration: 3600 });
  } else {
    showToast(wasEditing ? 'Сохранено' : 'Тренировка записана', { tone: 'ok' });
  }
}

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
        const meta = last ? formatSetsCompact(last.exercise) : (MUSCLE_MAP[e.primary]?.short || '');
        return `
          <button class="picker-item pressable" data-pick-ex="${esc(e.name)}" type="button">
            <span class="picker-name">${esc(e.name)}</span>
            <span class="picker-meta tnum">${esc(meta)}</span>
          </button>
        `;
      }).join('')}
    `;

    $$('[data-pick-ex]', listEl).forEach(btn => {
      btn.addEventListener('click', () => {
        haptic(8);
        addExerciseToEditor(btn.dataset.pickEx);
        closeSheet();
        renderEditor();
      });
    });

    const createBtn = $('[data-create-ex]', listEl);
    if (createBtn) {
      createBtn.addEventListener('click', () => {
        haptic(8);
        const name = createBtn.dataset.createEx;
        state.customCatalog = saveCustomExercise(getExerciseMeta(name, state.customCatalog));
        addExerciseToEditor(name);
        closeSheet();
        renderEditor();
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

function openPasteNoteSheet() {
  openSheet('Вставить из заметок', `
    <div class="page-meta">Вставь или напиши строки как в заметках — веса и повторы разберутся сами.</div>
    <div class="field">
      <textarea class="field-textarea" id="pasteTextarea" rows="5" placeholder="Жим лёжа 60кг 8, 8, 10&#10;Жим сидя 5бл 12, +1 10&#10;Подтягивания 10, 10, 8"></textarea>
    </div>
    <button class="btn-primary pressable" id="pasteApplyBtn" type="button">Добавить</button>
  `, (b) => {
    const ta = $('#pasteTextarea', b);
    setTimeout(() => ta.focus(), 200);
    $('#pasteApplyBtn', b).addEventListener('click', () => {
      const parsed = parseWorkoutText(ta.value).filter(e => e.sets.length > 0);
      if (parsed.length === 0) { showToast('Не найдено подходов'); return; }
      haptic(8);
      state.draft.exercises.push(...parsed);
      saveDraft(state.draft);
      closeSheet();
      renderEditor();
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
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (isSheetOpen) closeSheet();
    else if (state.editorOpen) closeEditor();
  }
});

// ==========================================================================
// НАСТРОЙКИ И СИНХРОНИЗАЦИЯ
// ==========================================================================
function openSettingsSheet() {
  const cfg = state.syncConfig;
  const hiddenCount = (state.prefs.dismissedCards?.length || 0) + (state.prefs.mutedMuscles?.length || 0);

  openSheet('Данные и настройки', `
    <div class="settings-group">
      <div class="settings-label">на экран «домой» (iphone)</div>
      <div class="settings-hint">Safari → «Поделиться» → «На экран „Домой“». Работает на весь экран и без интернета.</div>
    </div>

    ${hiddenCount > 0 ? `
      <div class="settings-group">
        <div class="settings-row">
          <button class="btn-secondary pressable" id="resetTipsBtn" type="button">Показать скрытые заметки снова</button>
        </div>
      </div>
    ` : ''}

    <div class="settings-group">
      <div class="settings-label">экспорт</div>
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
      closeSheet(); renderView(); showToast('Заметки возвращены', { tone: 'ok' });
    });
    $('#exportJsonBtn', b).addEventListener('click', () => { dl(`podhod-${todayISO()}.json`, exportToJSON(state.workouts), 'application/json'); showToast('JSON скачан', { tone: 'ok' }); });
    $('#exportMdBtn', b).addEventListener('click', () => { dl(`Тренировки-${todayISO()}.md`, exportToMarkdown(state.workouts), 'text/markdown;charset=utf-8'); showToast('Заметка .md скачана', { tone: 'ok' }); });
    $('#importJsonInput', b).addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try {
        const imported = parseImportedJSON(await f.text());
        state.workouts = saveWorkouts(imported);
        recompute(); closeSheet(); renderView();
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
        recompute(); closeSheet(); renderView();
        showToast(`Загружено: ${workouts.length}`, { tone: 'ok' });
      } catch (err) { st.textContent = err.message; }
    });
    let armed = false;
    const rb = $('#resetSeedBtn', b);
    rb.addEventListener('click', () => {
      if (!armed) { armed = true; rb.textContent = 'Нажми ещё раз'; return; }
      state.workouts = resetToSeed(); state.draft = null; state.editingWorkoutId = null;
      recompute(); closeSheet(); switchTab('logbook', { force: true });
      showToast('История восстановлена', { tone: 'ok' });
    });
  });
}

// ==========================================================================
// СТАРТ
// ==========================================================================
$$('[data-tab]').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
$('#brandBtn').addEventListener('click', () => switchTab('logbook'));
$('#fabAddBtn').addEventListener('click', openNewWorkoutEditor);
$('#desktopAddBtn').addEventListener('click', openNewWorkoutEditor);
$('#settingsBtn').addEventListener('click', () => { haptic(6); openSettingsSheet(); });

updateChrome();
renderView();

const splash = $('#splash');
let splashDone = false;
function dismissSplash() {
  if (splashDone || !splash) return;
  splashDone = true;
  splash.classList.add('is-leaving');
  setTimeout(() => splash.classList.add('is-gone'), 400);
}
splash?.addEventListener('click', dismissSplash);
window.addEventListener('load', () => setTimeout(dismissSplash, 580));
setTimeout(dismissSplash, 1150);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
