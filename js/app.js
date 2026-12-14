// ПОДХОД — главный контроллер приложения
import {
  MUSCLE_GROUPS,
  MUSCLE_MAP,
  EXERCISE_CATALOG,
  UNITS,
  getExerciseMeta,
  formatWeight,
  formatWeightCompact,
  MOTIVATIONAL_PHRASES,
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
  getMonthlyRhythm,
  buildHomeInsights,
  checkLiveSetPR,
  getLastExerciseData,
} from './analytics.js';
import { renderLineChart, renderMonthlyChart, formatChartValue } from './charts.js';

// ==========================================================================
// СОСТОЯНИЕ ПРИЛОЖЕНИЯ
// ==========================================================================
const NAV_ORDER = ['home', 'log', 'history', 'progress'];

const state = {
  workouts: loadWorkouts(),
  customCatalog: loadCustomCatalog(),
  draft: loadDraft(),
  editingWorkoutId: null,
  syncConfig: loadSyncConfig(),

  tab: 'home',
  prevTab: 'home',
  heroMode: 0, // 0 = всего тренировок, 1 = всего подходов, 2 = рекордов
  insightIdx: 0,

  historyFilter: 'all', // 'all' | 'prs' | muscleId

  progressTab: 'exercises', // 'exercises' | 'muscles' | 'overview'
  selectedSeriesKey: null,
  chartMetric: 'auto', // 'auto' | 'weight' | 'volume' | 'reps'
  musclePeriod: 30, // 30 | 90 | 0

  restEndAt: 0,
  restDuration: 0,
  restTimerInterval: null,
};

let analysis = null;
let muscleBalance30 = null;

function recompute() {
  analysis = analyzeWorkouts(state.workouts, state.customCatalog);
  muscleBalance30 = analyzeMuscleBalance(state.workouts, 30, state.customCatalog);
}

recompute();

// ==========================================================================
// УТИЛИТЫ UI: ЭКРАНИРОВАНИЕ, ТАКТИЛЬНОСТЬ, ТОСТЫ, ТАЙМЕР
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

let toastTimeout = null;
function showToast(text, tone = 'default') {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast' + (tone === 'ok' ? ' is-ok' : '');
  requestAnimationFrame(() => el.classList.add('is-show'));
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.classList.remove('is-show');
  }, 2400);
}

function animateNumber(el, target, suffix = '') {
  const duration = 480;
  const start = performance.now();
  const from = Math.max(0, Math.floor(target * 0.65));
  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = Math.round(from + (target - from) * eased);
    el.textContent = val.toLocaleString('ru-RU') + suffix;
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function formatSetsCompact(ex) {
  if (!ex.sets || ex.sets.length === 0) return 'без повторений';
  if (ex.unit === 'bw') {
    return ex.sets.map(s => s.reps).join(', ');
  }
  const unitTxt = ex.unit === 'bl' ? ' бл' : ' кг';
  const groups = [];
  for (const st of ex.sets) {
    const wStr = st.weight !== null && st.weight !== undefined
      ? `${formatWeightCompact(st.weight, ex.unit)}${unitTxt}`
      : '';
    const last = groups[groups.length - 1];
    if (last && last.w === wStr) {
      last.reps.push(st.reps);
    } else {
      groups.push({ w: wStr, reps: [st.reps] });
    }
  }
  return groups.map(g => (g.w ? `${g.w} × ${g.reps.join(', ')}` : g.reps.join(', '))).join(' · ');
}

// ==========================================================================
// ТАЙМЕР ОТДЫХА МЕЖДУ ПОДХОДАМИ (НЕНАВЯЗЧИВАЯ ПОЛОСКА ВВЕРХУ)
// ==========================================================================
function startRestTimer(seconds) {
  haptic(12);
  clearInterval(state.restTimerInterval);
  if (state.restEndAt > Date.now() && state.restDuration === seconds) {
    stopRestTimer();
    return;
  }
  state.restDuration = seconds;
  state.restEndAt = Date.now() + seconds * 1000;
  $('#restBar').classList.add('is-visible');
  tickRestTimer();
  state.restTimerInterval = setInterval(tickRestTimer, 200);
}

function stopRestTimer() {
  clearInterval(state.restTimerInterval);
  state.restEndAt = 0;
  state.restDuration = 0;
  $('#restBar').classList.remove('is-visible');
  $('#restBarFill').style.transform = 'scaleX(0)';
  updateRestPillsDOM();
}

function tickRestTimer() {
  const leftMs = state.restEndAt - Date.now();
  if (leftMs <= 0) {
    stopRestTimer();
    haptic([20, 40, 20]);
    showToast('Отдых завершён — к подходу', 'ok');
    return;
  }
  const frac = leftMs / (state.restDuration * 1000);
  $('#restBarFill').style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(4)})`;
  updateRestPillsDOM();
}

function updateRestPillsDOM() {
  const leftSec = Math.max(0, Math.ceil((state.restEndAt - Date.now()) / 1000));
  $$('[data-rest-sec]').forEach(btn => {
    const sec = Number(btn.dataset.restSec);
    if (leftSec > 0 && state.restDuration === sec) {
      btn.classList.add('is-running');
      const m = Math.floor(leftSec / 60);
      const s = String(leftSec % 60).padStart(2, '0');
      btn.textContent = `${m}:${s}`;
    } else {
      btn.classList.remove('is-running');
      btn.textContent = `${sec}с`;
    }
  });
}

// ==========================================================================
// НАВИГАЦИЯ И ОБНОВЛЕНИЕ ИНДИКАТОРОВ
// ==========================================================================
function updateChrome() {
  const idx = NAV_ORDER.indexOf(state.tab);
  const indicator = $('#tabIndicator');
  if (indicator) {
    indicator.style.transform = `translateX(${idx * 100}%)`;
  }
  $$('[data-nav]').forEach(el => {
    el.classList.toggle('is-active', el.dataset.nav === state.tab);
  });
  const hasDraft = Boolean(state.draft && state.draft.exercises && state.draft.exercises.length > 0);
  const dot = $('#activeLogDot');
  if (dot) dot.hidden = !hasDraft;
  const brandDot = $('#brandDot');
  if (brandDot) brandDot.classList.toggle('is-active', hasDraft);
}

function navigate(nextTab, opts = {}) {
  if (state.tab === nextTab && !opts.force) return;
  haptic(6);
  const prevIdx = NAV_ORDER.indexOf(state.tab);
  const nextIdx = NAV_ORDER.indexOf(nextTab);
  state.prevTab = state.tab;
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
  else if (state.tab === 'log') renderLogger(view);
  else if (state.tab === 'history') renderHistory(view);
  else if (state.tab === 'progress') renderProgress(view);
}

// ==========================================================================
// ЭКРАН 1: СЕГОДНЯ (HOME — ТРЕУГОЛЬНИК 1-2-3 ПО CALTHY ЛОВА)
// ==========================================================================
const MUSCLE_ABBR = {
  back: 'Спн',
  chest: 'Грд',
  legs: 'Ног',
  shoulders: 'Плч',
  biceps: 'Бцп',
  triceps: 'Трц',
  core: 'Прс',
};

function renderHome(container) {
  const insights = buildHomeInsights(analysis, muscleBalance30);
  const currInsight = insights[state.insightIdx % Math.max(1, insights.length)] || {
    tone: 'ok',
    tag: 'готов к старту',
    text: 'Запиши первую тренировку — и прогресс построится сам.',
    motive: MOTIVATIONAL_PHRASES.steady[0],
  };

  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const daysAgo = lastW ? Math.max(0, daysBetween(lastW.date, todayISO())) : null;
  const thisMonthPrefix = todayISO().slice(0, 7);
  const thisMonthCount = analysis.sorted.filter(w => w.date.startsWith(thisMonthPrefix)).length;

  const heroVariants = [
    {
      kicker: 'тренировок записано',
      value: analysis.totals.workouts,
      tone: '',
      sub: lastW
        ? `<span class="delta-ok">+${thisMonthCount} в этом месяце</span> · последняя ${formatDaysAgo(daysAgo)}`
        : 'история пуста',
    },
    {
      kicker: 'подходов выполнено',
      value: analysis.totals.sets,
      tone: 'is-ok',
      sub: `${analysis.totals.reps.toLocaleString('ru-RU')} повторений · ${Math.round(analysis.totals.tonnageKg / 1000)} т тоннаж`,
    },
    {
      kicker: 'личных рекордов',
      value: analysis.prTimeline.length,
      tone: 'is-ok',
      sub: analysis.prTimeline[0]
        ? `последний ${formatDateShort(analysis.prTimeline[0].date)} — ${esc(analysis.prTimeline[0].exercise)}`
        : 'всё впереди',
    },
  ];
  const hero = heroVariants[state.heroMode % heroVariants.length];

  // Самая отстающая группа мышц для быстрого старта в 1 тап (по прямой нагрузке)
  const lagging = [...muscleBalance30]
    .filter(m => m.status === 'bad')
    .sort((a, b) => b.daysSincePrimary - a.daysSincePrimary);
  const topGap = lagging[0];

  const hasDraft = Boolean(state.draft && state.draft.exercises && state.draft.exercises.length > 0);

  container.innerHTML = `
    <div class="home-layout">
      <!-- 1. Верхняя полоска баланса мышц (вертикальные мини-индикаторы) -->
      <div class="muscle-strip" role="group" aria-label="Свежесть групп мышц">
        ${muscleBalance30.map((m, i) => `
          <button class="m-meter pressable pressable-sm ${m.status === 'bad' ? 'is-bad' : ''}" data-open-balance="${m.id}" type="button">
            <span class="m-meter-track">
              <span class="m-meter-fill is-${m.status}" style="height:${Math.round(m.freshness * 100)}%; animation-delay:${i * 45}ms"></span>
            </span>
            <span class="m-meter-label">
              <span class="full">${esc(m.short)}</span>
              <span class="abbr">${esc(MUSCLE_ABBR[m.id] || m.short)}</span>
            </span>
          </button>
        `).join('')}
      </div>

      <!-- 2. Гигантская цифра + пастельный инсайт-блок -->
      <div class="hero-center">
        <div class="hero-left-col">
          <div class="hero-kicker">${esc(hero.kicker)}</div>
          <button class="hero-number-btn pressable" id="heroCycleBtn" type="button" aria-label="Переключить показатель">
            <span class="hero-number tnum ${hero.tone}" id="heroNumber">${hero.value}</span>
          </button>
          <div class="hero-subline">${hero.sub}</div>
        </div>

        <button class="state-callout pressable ${currInsight.tone === 'bad' ? 'is-bad' : currInsight.tone === 'neutral' ? 'is-neutral' : ''}" id="insightBtn" type="button">
          <div class="state-callout-head">
            <span>${esc(currInsight.tag)}</span>
            <span class="tnum">${(state.insightIdx % insights.length) + 1}/${insights.length}</span>
          </div>
          <div class="state-callout-text">${esc(currInsight.text)}</div>
          <div class="state-callout-motive">${esc(currInsight.motive)}</div>
        </button>
      </div>

      <!-- 3. Зона большого пальца — единственное главное действие -->
      <div class="home-bottom">
        ${topGap && !hasDraft ? `
          <button class="quick-nudge pressable" id="gapNudgeBtn" type="button">
            <span><strong>${esc(topGap.name)}</strong> без прямой работы ${topGap.daysSincePrimary >= 900 ? 'давно' : `${topGap.daysSincePrimary} ${plural(topGap.daysSincePrimary, 'день', 'дня', 'дней')}`}</span>
            <span class="quick-nudge-meta">начать →</span>
          </button>
        ` : ''}

        <button class="btn-primary pressable ${hasDraft ? 'is-ok' : ''}" id="startWorkoutBtn" type="button">
          ${hasDraft
            ? `Продолжить тренировку (${state.draft.exercises.length}) →`
            : 'Записать тренировку →'}
        </button>
      </div>
    </div>
  `;

  // Плавная анимация числа при входе
  const numEl = $('#heroNumber', container);
  if (numEl) animateNumber(numEl, hero.value);

  // Обработчики
  $$('[data-open-balance]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      state.progressTab = 'muscles';
      navigate('progress');
    });
  });

  $('#heroCycleBtn', container).addEventListener('click', () => {
    haptic(8);
    state.heroMode = (state.heroMode + 1) % 3;
    renderHome(container);
  });

  $('#insightBtn', container).addEventListener('click', () => {
    haptic(8);
    state.insightIdx = (state.insightIdx + 1) % Math.max(1, insights.length);
    renderHome(container);
  });

  $('#startWorkoutBtn', container).addEventListener('click', () => {
    ensureDraft();
    navigate('log');
  });

  const gapBtn = $('#gapNudgeBtn', container);
  if (gapBtn && topGap) {
    gapBtn.addEventListener('click', () => {
      ensureDraft();
      const rec = EXERCISE_CATALOG.find(e => e.primary === topGap.id);
      if (rec) addExerciseToDraft(rec.name);
      navigate('log');
    });
  }
}

// ==========================================================================
// ЭКРАН 2: ЗАПИСЬ ТРЕНИРОВКИ (ACTIVE WORKOUT LOGGER)
// ==========================================================================
function ensureDraft() {
  if (!state.draft) {
    state.draft = {
      id: `w-${Date.now()}`,
      date: todayISO(),
      note: '',
      exercises: [],
    };
    saveDraft(state.draft);
  }
}

function addExerciseToDraft(name) {
  ensureDraft();
  const meta = getExerciseMeta(name, state.customCatalog);
  const last = getLastExerciseData(name, state.workouts);

  let unit = meta.defaultUnit || 'kg';
  let initialSets;

  if (last && last.exercise.sets && last.exercise.sets.length > 0) {
    unit = last.exercise.unit;
    // Предзаполняем первым подходом с весом и повторениями из прошлой тренировки!
    const first = last.exercise.sets[0];
    initialSets = [{
      weight: unit === 'bw' ? null : (first.weight ?? (unit === 'bl' ? 4 : 20)),
      reps: first.reps || 10,
      done: false,
    }];
  } else {
    initialSets = [{
      weight: unit === 'bw' ? null : (unit === 'bl' ? 4 : 20),
      reps: 10,
      done: false,
    }];
  }

  state.draft.exercises.push({
    name,
    unit,
    sets: initialSets,
  });
  saveDraft(state.draft);
  updateChrome();
}

function renderLogger(container) {
  ensureDraft();
  const draft = state.draft;
  const isEditing = Boolean(state.editingWorkoutId);
  const nextNum = isEditing
    ? (analysis.sorted.findIndex(w => w.id === state.editingWorkoutId) + 1)
    : (state.workouts.length + 1);

  // Считаем сколько подходов уже заполнено (для состояния главной кнопки по Лову)
  let totalValidSets = 0;
  let totalDoneSets = 0;
  for (const ex of draft.exercises) {
    for (const st of ex.sets) {
      if ((Number(st.reps) || 0) > 0) totalValidSets++;
      if (st.done && (Number(st.reps) || 0) > 0) totalDoneSets++;
    }
  }
  const canFinish = totalValidSets > 0;

  // Быстрые подсказки для пустой тренировки: топ частых + 2 отстающие группы
  const topFrequent = Array.from(analysis.seriesMap.values())
    .sort((a, b) => b.sessions.length - a.sessions.length)
    .slice(0, 6)
    .map(s => s.name);

  const laggingMuscles = muscleBalance30.filter(m => m.status === 'bad').map(m => m.id);
  const gapSuggestions = EXERCISE_CATALOG
    .filter(e => laggingMuscles.includes(e.primary))
    .slice(0, 4);

  container.innerHTML = `
    <div class="logger-screen">
      <div class="page-head">
        <h1 class="page-title">${isEditing ? `правка #${nextNum}` : `тренировка #${nextNum}`}</h1>
        ${draft.exercises.length > 0 ? `
          <button class="btn-text pressable" id="clearDraftBtn" type="button">${isEditing ? 'отмена' : 'сбросить'}</button>
        ` : ''}
      </div>

      <div class="logger-controls">
        <label class="date-chip pressable">
          <span id="draftDateLabel">${esc(formatDateLong(draft.date, true))}</span>
          <input type="date" id="draftDateInput" value="${esc(draft.date)}">
        </label>

        <div class="rest-pills" role="group" aria-label="Таймер отдыха">
          <button class="rest-pill pressable pressable-sm tnum" data-rest-sec="60" type="button">60с</button>
          <button class="rest-pill pressable pressable-sm tnum" data-rest-sec="90" type="button">90с</button>
          <button class="rest-pill pressable pressable-sm tnum" data-rest-sec="120" type="button">120с</button>
        </div>
      </div>

      ${draft.exercises.length === 0 ? `
        <div class="logger-empty">
          <div class="logger-empty-title">С чего начнём сегодня?</div>

          ${gapSuggestions.length > 0 ? `
            <div>
              <div class="page-meta" style="margin-bottom:10px">давно не делали — закрой пробел</div>
              <div class="suggested-chips">
                ${gapSuggestions.map(e => `
                  <button class="suggest-tile is-gap pressable" data-quick-add="${esc(e.name)}" type="button">
                    + ${esc(e.name)}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div>
            <div class="page-meta" style="margin-bottom:10px">твоя база</div>
            <div class="suggested-chips">
              ${topFrequent.map(name => `
                <button class="suggest-tile pressable" data-quick-add="${esc(name)}" type="button">
                  + ${esc(name)}
                </button>
              `).join('')}
            </div>
          </div>
        </div>
      ` : `
        <div id="exList">
          ${draft.exercises.map((ex, exIdx) => renderExerciseBlockHTML(ex, exIdx)).join('')}
        </div>
      `}
    </div>

    <div class="logger-sticky-cta">
      <div class="logger-sticky-inner">
        <button class="btn-secondary pressable" id="openPickerBtn" type="button">+ добавить</button>
        <button class="btn-primary pressable ${canFinish ? (totalDoneSets > 0 ? 'is-ok' : '') : 'is-muted'}" id="finishWorkoutBtn" type="button">
          ${isEditing ? 'Сохранить →' : `Завершить${totalValidSets ? ` (${totalValidSets})` : ''} →`}
        </button>
      </div>
    </div>
  `;

  updateRestPillsDOM();
  bindLoggerEvents(container);
}

function renderExerciseBlockHTML(ex, exIdx) {
  const last = getLastExerciseData(ex.name, state.workouts);
  const unitInfo = UNITS[ex.unit] || UNITS.kg;
  const isBW = ex.unit === 'bw';

  // Проверяем, есть ли в этом упражнении прямо сейчас подход, бьющий рекорд
  const hasLivePR = ex.sets.some(st => st.done && checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey));

  const lastStr = last
    ? `прошлый (${formatDateShort(last.date)}): ${formatSetsCompact(last.exercise)}`
    : 'новое упражнение';

  return `
    <div class="ex-block" data-ex-idx="${exIdx}">
      <div class="ex-head">
        <div class="ex-title-wrap">
          <div class="ex-name">${esc(ex.name)}</div>
          <div class="ex-last">
            ${hasLivePR ? '<span class="pr-hit">Новый рекорд · </span>' : ''}${esc(lastStr)}
          </div>
        </div>
        <button class="icon-btn pressable pressable-sm" data-remove-ex="${exIdx}" type="button" aria-label="Удалить упражнение">
          <svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
        </button>
      </div>

      <div class="unit-row" role="group" aria-label="Единицы измерения">
        ${['kg', 'bl', 'bw'].map(u => `
          <button class="unit-pill pressable pressable-sm ${ex.unit === u ? 'is-active' : ''}" data-set-unit="${exIdx}:${u}" type="button">
            ${UNITS[u].label}
          </button>
        `).join('')}
      </div>

      <div class="set-headers ${isBW ? 'is-bw' : ''}">
        <span>#</span>
        ${!isBW ? `<span>${unitInfo.label}</span>` : ''}
        <span>повторы</span>
        <span>ок</span>
      </div>

      <div class="sets-list">
        ${ex.sets.map((st, sIdx) => {
          const isPR = st.done && checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey);
          const wVal = st.weight !== null && st.weight !== undefined ? st.weight : '';
          return `
            <div class="set-row ${isBW ? 'is-bw' : ''} ${st.done ? 'is-done' : ''} ${isPR ? 'is-pr' : ''}" data-set-row="${exIdx}:${sIdx}">
              <span class="set-index tnum">${sIdx + 1}</span>
              ${!isBW ? `
                <div class="num-control">
                  <button class="num-step pressable pressable-sm" data-step="${exIdx}:${sIdx}:weight:-1" type="button" aria-label="Уменьшить вес">−</button>
                  <div class="num-input-wrap">
                    <input class="num-input tnum" type="number" inputmode="decimal" step="any" min="0"
                      value="${wVal}" placeholder="0" data-input="${exIdx}:${sIdx}:weight" aria-label="Вес">
                  </div>
                  <button class="num-step pressable pressable-sm" data-step="${exIdx}:${sIdx}:weight:1" type="button" aria-label="Увеличить вес">+</button>
                </div>
              ` : ''}
              <div class="num-control">
                <button class="num-step pressable pressable-sm" data-step="${exIdx}:${sIdx}:reps:-1" type="button" aria-label="Уменьшить повторения">−</button>
                <div class="num-input-wrap">
                  <input class="num-input tnum" type="number" inputmode="numeric" min="0"
                    value="${st.reps ?? ''}" placeholder="0" data-input="${exIdx}:${sIdx}:reps" aria-label="Повторения">
                </div>
                <button class="num-step pressable pressable-sm" data-step="${exIdx}:${sIdx}:reps:1" type="button" aria-label="Увеличить повторения">+</button>
              </div>
              <button class="set-done-btn pressable pressable-sm" data-toggle-done="${exIdx}:${sIdx}" type="button" aria-label="Отметить подход">
                ${st.done ? '✓' : '·'}
              </button>
            </div>
          `;
        }).join('')}
      </div>

      <div class="ex-actions">
        <button class="btn-secondary pressable" data-add-set="${exIdx}" type="button">+ подход</button>
        ${ex.sets.length > 1 ? `
          <button class="btn-text pressable" data-del-last-set="${exIdx}" type="button">убрать последний</button>
        ` : ''}
      </div>
    </div>
  `;
}

function bindLoggerEvents(container) {
  const dateInput = $('#draftDateInput', container);
  if (dateInput) {
    dateInput.addEventListener('change', (e) => {
      if (e.target.value) {
        state.draft.date = e.target.value;
        saveDraft(state.draft);
        $('#draftDateLabel', container).textContent = formatDateLong(state.draft.date, true);
      }
    });
  }

  $$('[data-rest-sec]', container).forEach(btn => {
    btn.addEventListener('click', () => startRestTimer(Number(btn.dataset.restSec)));
  });

  $$('[data-quick-add]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(10);
      addExerciseToDraft(btn.dataset.quickAdd);
      renderLogger(container);
    });
  });

  $('#openPickerBtn', container).addEventListener('click', () => {
    haptic(6);
    openExercisePicker(() => renderLogger(container));
  });

  const clearBtn = $('#clearDraftBtn', container);
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.draft = null;
      state.editingWorkoutId = null;
      clearDraft();
      stopRestTimer();
      updateChrome();
      if (state.tab === 'log') renderLogger(container);
    });
  }

  $$('[data-remove-ex]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      const idx = Number(btn.dataset.removeEx);
      state.draft.exercises.splice(idx, 1);
      saveDraft(state.draft);
      updateChrome();
      renderLogger(container);
    });
  });

  $$('[data-set-unit]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const [exIdx, unit] = btn.dataset.setUnit.split(':');
      const ex = state.draft.exercises[Number(exIdx)];
      ex.unit = unit;
      if (unit === 'bw') {
        ex.sets.forEach(s => { s.weight = null; });
      } else {
        ex.sets.forEach(s => {
          if (s.weight === null || s.weight === undefined) s.weight = unit === 'bl' ? 4 : 20;
        });
      }
      saveDraft(state.draft);
      renderLogger(container);
    });
  });

  function syncFinishButton() {
    const finishBtn = $('#finishWorkoutBtn', container);
    if (!finishBtn) return;
    let valid = 0;
    let done = 0;
    for (const ex of state.draft.exercises) {
      for (const st of ex.sets) {
        if ((Number(st.reps) || 0) > 0) valid++;
        if (st.done && (Number(st.reps) || 0) > 0) done++;
      }
    }
    finishBtn.classList.toggle('is-muted', valid === 0);
    finishBtn.classList.toggle('is-ok', valid > 0 && done > 0);
    if (!state.editingWorkoutId) {
      finishBtn.textContent = `Завершить${valid ? ` (${valid})` : ''} →`;
    }
  }

  $$('[data-step]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      const [exIdx, sIdx, field, dir] = btn.dataset.step.split(':');
      const ex = state.draft.exercises[Number(exIdx)];
      const st = ex.sets[Number(sIdx)];
      const step = field === 'reps' ? 1 : (UNITS[ex.unit]?.step || 2.5);
      const curr = Number(st[field]) || 0;
      const next = Math.max(0, Math.round((curr + Number(dir) * step) * 10) / 10);
      st[field] = next;
      saveDraft(state.draft);
      const inp = $(`[data-input="${exIdx}:${sIdx}:${field}"]`, container);
      if (inp) {
        inp.value = next;
        inp.classList.remove('is-tick');
        void inp.offsetWidth;
        inp.classList.add('is-tick');
      }
      syncFinishButton();
    });
  });

  $$('[data-input]', container).forEach(inp => {
    inp.addEventListener('input', () => {
      const [exIdx, sIdx, field] = inp.dataset.input.split(':');
      const ex = state.draft.exercises[Number(exIdx)];
      const st = ex.sets[Number(sIdx)];
      const val = inp.value === '' ? null : Number(inp.value.replace(',', '.'));
      st[field] = Number.isFinite(val) ? Math.max(0, val) : null;
      saveDraft(state.draft);
      syncFinishButton();
    });
  });

  $$('[data-toggle-done]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      const [exIdx, sIdx] = btn.dataset.toggleDone.split(':');
      const ex = state.draft.exercises[Number(exIdx)];
      const st = ex.sets[Number(sIdx)];
      st.done = !st.done;
      if (st.done) {
        const isPR = checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey);
        haptic(isPR ? [15, 30, 15] : 10);
        if (isPR) showToast(`Новый рекорд: ${ex.name}!`, 'ok');
      } else {
        haptic(5);
      }
      saveDraft(state.draft);
      renderLogger(container);
    });
  });

  $$('[data-add-set]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      const ex = state.draft.exercises[Number(btn.dataset.addSet)];
      const prev = ex.sets[ex.sets.length - 1] || { weight: ex.unit === 'bw' ? null : 20, reps: 10 };
      ex.sets.push({ weight: prev.weight, reps: prev.reps, done: false });
      saveDraft(state.draft);
      renderLogger(container);
    });
  });

  $$('[data-del-last-set]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const ex = state.draft.exercises[Number(btn.dataset.delLastSet)];
      if (ex.sets.length > 1) ex.sets.pop();
      saveDraft(state.draft);
      renderLogger(container);
    });
  });

  $('#finishWorkoutBtn', container).addEventListener('click', finishWorkout);
}

function finishWorkout() {
  const draft = state.draft;
  if (!draft) return;

  const cleanedExercises = draft.exercises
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

  if (cleanedExercises.length === 0) {
    showToast('Добавь хотя бы один подход');
    return;
  }

  const finalWorkout = {
    id: state.editingWorkoutId || `w-${draft.date}-${Date.now().toString(36)}`,
    date: draft.date,
    note: draft.note || '',
    exercises: cleanedExercises,
  };

  if (state.editingWorkoutId) {
    const idx = state.workouts.findIndex(w => w.id === state.editingWorkoutId);
    if (idx >= 0) state.workouts[idx] = finalWorkout;
    else state.workouts.push(finalWorkout);
  } else {
    state.workouts.push(finalWorkout);
  }

  state.workouts = saveWorkouts(state.workouts);
  const wasEditing = Boolean(state.editingWorkoutId);
  state.draft = null;
  state.editingWorkoutId = null;
  clearDraft();
  stopRestTimer();
  recompute();
  updateChrome();

  // Тихая фоновая синхронизация с Gist если настроена
  if (state.syncConfig.token) {
    pushToGist(state.workouts, state.syncConfig)
      .then(cfg => { state.syncConfig = cfg; })
      .catch(() => {});
  }

  haptic([15, 35, 25]);

  if (wasEditing) {
    showToast('Тренировка обновлена', 'ok');
    navigate('history', { force: true });
    return;
  }

  // Праздничное окно итогов тренировки с реальными рекордами
  const newPrs = analysis.workoutPrMap.get(finalWorkout.id) || [];
  const totalSets = cleanedExercises.reduce((acc, e) => acc + e.sets.length, 0);
  const totalReps = cleanedExercises.reduce((acc, e) => acc + e.sets.reduce((a, s) => a + s.reps, 0), 0);
  const motive = newPrs.length > 0
    ? MOTIVATIONAL_PHRASES.pr[state.workouts.length % MOTIVATIONAL_PHRASES.pr.length]
    : MOTIVATIONAL_PHRASES.steady[state.workouts.length % MOTIVATIONAL_PHRASES.steady.length];

  openSheet('Тренировка записана', `
    <div class="celebrate">
      <div class="celebrate-num tnum">#${state.workouts.length}</div>
      <div class="page-meta">${totalSets} ${plural(totalSets, 'подход', 'подхода', 'подходов')} · ${totalReps} ${plural(totalReps, 'повторение', 'повторения', 'повторений')}</div>
      ${newPrs.length > 0 ? `
        <div class="celebrate-prs">
          ${newPrs.map(pr => `
            <div class="celebrate-pr-item">
              Рекорд · ${esc(pr.exercise)} — ${esc(pr.valueLabel)} (${esc(pr.reason)})
            </div>
          `).join('')}
        </div>
      ` : ''}
      <div class="settings-hint">${esc(motive)}</div>
      <button class="btn-primary pressable" id="celebrateDoneBtn" type="button">Готово →</button>
    </div>
  `, (body) => {
    $('#celebrateDoneBtn', body).addEventListener('click', () => {
      closeSheet();
      navigate('home', { force: true });
    });
  });
}

// Выдвижная панель выбора / создания упражнения
function openExercisePicker(onAdded) {
  let query = '';
  let filterMuscle = 'all';

  const freqMap = new Map();
  for (const s of analysis.seriesMap.values()) {
    freqMap.set(s.name.toLowerCase(), (freqMap.get(s.name.toLowerCase()) || 0) + s.sessions.length);
  }
  const laggingIds = new Set(muscleBalance30.filter(m => m.status === 'bad').map(m => m.id));

  // Объединяем встроенный каталог + пользовательские упражнения + всё из истории
  const allMap = new Map();
  for (const e of [...EXERCISE_CATALOG, ...state.customCatalog]) {
    allMap.set(e.name.toLowerCase(), e);
  }
  for (const s of analysis.seriesMap.values()) {
    if (!allMap.has(s.name.toLowerCase())) {
      allMap.set(s.name.toLowerCase(), s.meta);
    }
  }
  const allExercises = Array.from(allMap.values());

  function renderList(listEl) {
    const q = query.trim().toLowerCase();
    const filtered = allExercises
      .filter(e => (filterMuscle === 'all' || e.primary === filterMuscle))
      .filter(e => !q || e.name.toLowerCase().includes(q) || (MUSCLE_MAP[e.primary]?.name.toLowerCase().includes(q)))
      .sort((a, b) => {
        const fa = freqMap.get(a.name.toLowerCase()) || 0;
        const fb = freqMap.get(b.name.toLowerCase()) || 0;
        if (fb !== fa) return fb - fa;
        return a.name.localeCompare(b.name, 'ru');
      });

    const exactExists = allExercises.some(e => e.name.toLowerCase() === q);

    listEl.innerHTML = `
      ${q && !exactExists ? `
        <button class="picker-item pressable" data-create-custom="${esc(query.trim())}" type="button">
          <span class="picker-name">+ Создать «${esc(query.trim())}»</span>
          <span class="picker-meta">новое</span>
        </button>
      ` : ''}
      ${filtered.map(e => {
        const isLag = laggingIds.has(e.primary);
        const mName = MUSCLE_MAP[e.primary]?.short || '';
        const count = freqMap.get(e.name.toLowerCase()) || 0;
        return `
          <button class="picker-item pressable" data-pick-ex="${esc(e.name)}" type="button">
            <span class="picker-name">${esc(e.name)}</span>
            <span class="picker-meta ${isLag ? 'is-gap' : ''}">${esc(mName)}${count ? ` · ${count}×` : ''}</span>
          </button>
        `;
      }).join('')}
    `;

    $$('[data-pick-ex]', listEl).forEach(btn => {
      btn.addEventListener('click', () => {
        haptic(10);
        addExerciseToDraft(btn.dataset.pickEx);
        closeSheet();
        if (onAdded) onAdded();
      });
    });

    const customBtn = $('[data-create-custom]', listEl);
    if (customBtn) {
      customBtn.addEventListener('click', () => {
        haptic(10);
        const name = customBtn.dataset.createCustom;
        const meta = getExerciseMeta(name, state.customCatalog);
        if (filterMuscle !== 'all') meta.primary = filterMuscle;
        state.customCatalog = saveCustomExercise(meta);
        addExerciseToDraft(name);
        closeSheet();
        if (onAdded) onAdded();
      });
    }
  }

  openSheet('Добавить упражнение', `
    <div class="field">
      <input class="field-input" id="pickerSearch" type="search" placeholder="Поиск или своё название…" autocomplete="off">
    </div>
    <div class="filter-strip" id="pickerMuscles" style="margin:0;padding:0 0 4px">
      <button class="filter-pill is-active pressable" data-pm="all" type="button">все</button>
      ${MUSCLE_GROUPS.map(m => `
        <button class="filter-pill pressable" data-pm="${m.id}" type="button">${esc(m.short.toLowerCase())}</button>
      `).join('')}
    </div>
    <div id="pickerList"></div>
  `, (body) => {
    const search = $('#pickerSearch', body);
    const listEl = $('#pickerList', body);
    renderList(listEl);

    search.addEventListener('input', () => {
      query = search.value;
      renderList(listEl);
    });

    $$('[data-pm]', body).forEach(btn => {
      btn.addEventListener('click', () => {
        haptic(5);
        filterMuscle = btn.dataset.pm;
        $$('[data-pm]', body).forEach(b => b.classList.toggle('is-active', b === btn));
        renderList(listEl);
      });
    });

    setTimeout(() => search.focus(), 220);
  });
}

// ==========================================================================
// ЭКРАН 3: ИСТОРИЯ ТРЕНИРОВОК (БЕСКАРКАСНЫЙ СПИСОК)
// ==========================================================================
function renderHistory(container) {
  const numMap = new Map();
  analysis.sorted.forEach((w, idx) => numMap.set(w.id, idx + 1));

  const reversed = [...analysis.sorted].reverse();
  const filtered = reversed.filter(w => {
    if (state.historyFilter === 'all') return true;
    if (state.historyFilter === 'prs') {
      return (analysis.workoutPrMap.get(w.id) || []).length > 0;
    }
    return w.exercises.some(ex => {
      const m = getExerciseMeta(ex.name, state.customCatalog);
      return m.primary === state.historyFilter;
    });
  });

  // Группировка по месяцам (без повтора года в каждой строке!)
  const groups = [];
  for (const w of filtered) {
    const heading = formatMonthHeading(w.date);
    let grp = groups[groups.length - 1];
    if (!grp || grp.heading !== heading) {
      grp = { heading, items: [] };
      groups.push(grp);
    }
    grp.items.push(w);
  }

  container.innerHTML = `
    <div class="history-screen">
      <div class="page-head">
        <h1 class="page-title">история</h1>
        <span class="page-meta tnum">${filtered.length} из ${analysis.sorted.length}</span>
      </div>

      <div class="filter-strip" role="group" aria-label="Фильтр тренировок">
        <button class="filter-pill pressable ${state.historyFilter === 'all' ? 'is-active' : ''}" data-hfilter="all" type="button">все</button>
        <button class="filter-pill pressable ${state.historyFilter === 'prs' ? 'is-active' : ''}" data-hfilter="prs" type="button">рекорды</button>
        ${MUSCLE_GROUPS.map(m => `
          <button class="filter-pill pressable ${state.historyFilter === m.id ? 'is-active' : ''}" data-hfilter="${m.id}" type="button">
            ${esc(m.short.toLowerCase())}
          </button>
        `).join('')}
      </div>

      ${groups.length === 0 ? `
        <div class="page-meta" style="padding:32px 0">По этому фильтру тренировок пока нет.</div>
      ` : groups.map(g => `
        <div class="month-group">
          <div class="month-title">${esc(g.heading)}</div>
          ${g.items.map(w => {
            const num = numMap.get(w.id);
            const prs = analysis.workoutPrMap.get(w.id) || [];
            const setsCount = w.exercises.reduce((a, e) => a + (e.sets?.length || 0), 0);
            const summary = w.exercises.map(e => {
              const firstW = e.sets?.find(s => s.weight)?.weight;
              return firstW && e.unit !== 'bw' ? `${e.name} ${formatWeight(firstW, e.unit)}` : e.name;
            }).join(' · ');
            return `
              <button class="workout-row pressable" data-open-workout="${esc(w.id)}" type="button">
                <div class="workout-row-top">
                  <span class="workout-date">${esc(formatDateLong(w.date))}</span>
                  <span class="workout-num tnum">#${num}</span>
                  ${prs.length > 0 ? `<span class="workout-pr-tag">рекорд${prs.length > 1 ? ` ×${prs.length}` : ''}</span>` : ''}
                </div>
                <div class="workout-summary">${esc(summary)}</div>
                <div class="workout-right">
                  <span class="tnum">${setsCount} ${plural(setsCount, 'подх.', 'подх.', 'подх.')}</span>
                  <span class="workout-arrow">→</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      `).join('')}
    </div>
  `;

  $$('[data-hfilter]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.historyFilter = btn.dataset.hfilter;
      renderHistory(container);
    });
  });

  $$('[data-open-workout]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      const w = state.workouts.find(item => item.id === btn.dataset.openWorkout);
      if (w) openWorkoutDetail(w, numMap.get(w.id));
    });
  });
}

function openWorkoutDetail(workout, num) {
  const prs = analysis.workoutPrMap.get(workout.id) || [];
  const prByEx = new Map(prs.map(p => [p.exercise, p]));

  openSheet(`${formatDateLong(workout.date, true)} · #${num}`, `
    ${workout.note ? `<div class="page-meta">${esc(workout.note)}</div>` : ''}
    ${prs.length > 0 ? `
      <div class="celebrate-prs">
        ${prs.map(pr => `
          <div class="celebrate-pr-item">Рекорд · ${esc(pr.exercise)} — ${esc(pr.valueLabel)} (${esc(pr.reason)})</div>
        `).join('')}
      </div>
    ` : ''}

    <div>
      ${workout.exercises.map(ex => {
        const pr = prByEx.get(ex.name);
        return `
          <div class="detail-ex">
            <div class="detail-ex-head">
              <span class="detail-ex-name">${esc(ex.name)}</span>
              ${pr ? `<span class="delta-ok">рекорд</span>` : `<span class="page-meta">${ex.note ? esc(ex.note) : ''}</span>`}
            </div>
            <div class="detail-ex-sets">
              ${(ex.sets && ex.sets.length > 0) ? ex.sets.map(st => {
                const label = ex.unit === 'bw'
                  ? `${st.reps}`
                  : (st.weight ? `${formatWeight(st.weight, ex.unit)} × ${st.reps}` : `${st.reps}`);
                return `<span class="detail-set-chip tnum">${esc(label)}</span>`;
              }).join('') : '<span class="page-meta">без повторений</span>'}
            </div>
          </div>
        `;
      }).join('')}
    </div>

    <div class="settings-row" style="margin-top:12px">
      <button class="btn-primary pressable" id="repeatWorkoutBtn" type="button" style="flex:1">Повторить сегодня →</button>
    </div>
    <div class="settings-row">
      <button class="btn-secondary pressable" id="editWorkoutBtn" type="button" style="flex:1">Редактировать</button>
      <button class="btn-secondary is-bad pressable" id="deleteWorkoutBtn" type="button">Удалить</button>
    </div>
  `, (body) => {
    $('#repeatWorkoutBtn', body).addEventListener('click', () => {
      haptic(10);
      state.editingWorkoutId = null;
      state.draft = {
        id: `w-${Date.now()}`,
        date: todayISO(),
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
      closeSheet();
      updateChrome();
      navigate('log');
      showToast('Шаблон загружен на сегодня', 'ok');
    });

    $('#editWorkoutBtn', body).addEventListener('click', () => {
      haptic(8);
      state.editingWorkoutId = workout.id;
      state.draft = JSON.parse(JSON.stringify(workout));
      saveDraft(state.draft);
      closeSheet();
      updateChrome();
      navigate('log');
    });

    let confirmDel = false;
    const delBtn = $('#deleteWorkoutBtn', body);
    delBtn.addEventListener('click', () => {
      if (!confirmDel) {
        confirmDel = true;
        delBtn.textContent = 'Точно удалить?';
        haptic(10);
        return;
      }
      state.workouts = saveWorkouts(state.workouts.filter(w => w.id !== workout.id));
      recompute();
      closeSheet();
      showToast('Тренировка удалена');
      renderCurrentView();
    });
  });
}

// ==========================================================================
// ЭКРАН 4: ПРОГРЕСС И БАЛАНС (ДАШБОРД ПО GOOD-11 + ИНТЕРАКТИВНЫЕ ГРАФИКИ)
// ==========================================================================
function renderProgress(container) {
  container.innerHTML = `
    <div class="progress-screen">
      <div class="page-head">
        <h1 class="page-title">прогресс</h1>
        <div class="seg-switch" role="tablist">
          <button class="seg-btn pressable ${state.progressTab === 'exercises' ? 'is-active' : ''}" data-ptab="exercises" type="button">упражнения</button>
          <button class="seg-btn pressable ${state.progressTab === 'muscles' ? 'is-active' : ''}" data-ptab="muscles" type="button">мышцы</button>
          <button class="seg-btn pressable ${state.progressTab === 'overview' ? 'is-active' : ''}" data-ptab="overview" type="button">общая</button>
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
  if (state.progressTab === 'exercises') renderExerciseProgress(body);
  else if (state.progressTab === 'muscles') renderMuscleBalanceView(body);
  else renderOverviewProgress(body);
}

function renderExerciseProgress(container) {
  // Сортируем серии с ≥2 тренировками первыми (чтобы графики сразу были показательными!)
  const seriesList = Array.from(analysis.seriesMap.values())
    .filter(s => s.sessions.length >= 1)
    .sort((a, b) => {
      const aMulti = a.sessions.length >= 2 ? 1 : 0;
      const bMulti = b.sessions.length >= 2 ? 1 : 0;
      if (bMulti !== aMulti) return bMulti - aMulti;
      return b.sessions.length - a.sessions.length;
    });

  if (seriesList.length === 0) {
    container.innerHTML = '<div class="page-meta">Пока нет данных для графиков.</div>';
    return;
  }

  if (!state.selectedSeriesKey || !analysis.seriesMap.has(state.selectedSeriesKey)) {
    // По умолчанию выбираем самое частое упражнение (первый чип слева, сразу на виду!)
    state.selectedSeriesKey = seriesList[0].key;
  }

  const series = analysis.seriesMap.get(state.selectedSeriesKey);
  const isBW = series.unit === 'bw';

  // Подходящая метрика по умолчанию
  let metric = state.chartMetric;
  if (metric === 'auto') metric = isBW ? 'reps' : 'weight';
  if (isBW && metric === 'weight') metric = 'reps';

  const points = series.sessions
    .map(sess => {
      let value = 0;
      if (metric === 'weight') value = sess.bestWeight || 0;
      else if (metric === 'volume') value = isBW ? sess.totalReps : Math.round(sess.totalVolume);
      else value = sess.bestReps;
      return {
        date: sess.date,
        value,
        sess,
      };
    })
    .filter(p => p.value > 0);

  const firstP = points[0];
  const lastP = points[points.length - 1];
  const maxP = points.reduce((best, p) => (p.value > best.value ? p : best), points[0]);
  let deltaText = '';
  let deltaClass = 'delta-neutral';
  if (points.length >= 2 && firstP.value > 0) {
    const diff = Math.round((lastP.value - firstP.value) * 10) / 10;
    const pct = Math.round(((lastP.value - firstP.value) / firstP.value) * 100);
    if (diff > 0) {
      deltaText = `+${pct}% от старта`;
      deltaClass = 'delta-ok';
    } else if (diff < 0) {
      deltaText = `${pct}% от старта`;
      deltaClass = 'delta-bad';
    } else {
      deltaText = 'стабильно';
    }
  }

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:28px">
      <!-- Выбор упражнения — горизонтальный ряд плиток (без выпадающего списка!) -->
      <div class="filter-strip">
        ${seriesList.map(s => {
          const sameNameMultiUnit = seriesList.filter(x => x.name === s.name).length > 1;
          const suffix = sameNameMultiUnit ? ` (${UNITS[s.unit].label})` : '';
          return `
            <button class="filter-pill pressable ${s.key === series.key ? 'is-active' : ''}" data-series="${esc(s.key)}" type="button">
              ${esc(s.name + suffix)}
            </button>
          `;
        }).join('')}
      </div>

      <!-- Ответ первым: одно крупное число + дельта + переключатель метрики -->
      <div class="chart-hero">
        <div class="chart-readout">
          <div class="chart-meta-col">
            <div class="chart-big-val tnum" id="chartBigVal">${esc(formatChartValue(lastP, series.unit, metric))}</div>
            <div class="chart-date-label" id="chartDateLabel">
              ${lastP ? `${formatDateLong(lastP.date, true)} · ${formatSetsCompact(lastP.sess)}` : ''}
            </div>
          </div>

          <div class="chart-meta-col is-right">
            ${deltaText ? `<span class="${deltaClass}">${esc(deltaText)}</span>` : ''}
            ${maxP ? `<span class="page-meta">макс: ${esc(formatChartValue(maxP, series.unit, metric))} (${formatDateShort(maxP.date)})</span>` : ''}
          </div>
        </div>

        ${!isBW ? `
          <div class="unit-row">
            <button class="unit-pill pressable pressable-sm ${metric === 'weight' ? 'is-active' : ''}" data-metric="weight" type="button">макс. вес</button>
            <button class="unit-pill pressable pressable-sm ${metric === 'volume' ? 'is-active' : ''}" data-metric="volume" type="button">объём</button>
            <button class="unit-pill pressable pressable-sm ${metric === 'reps' ? 'is-active' : ''}" data-metric="reps" type="button">повторы</button>
          </div>
        ` : `
          <div class="unit-row">
            <button class="unit-pill pressable pressable-sm ${metric === 'reps' ? 'is-active' : ''}" data-metric="reps" type="button">макс. в подходе</button>
            <button class="unit-pill pressable pressable-sm ${metric === 'volume' ? 'is-active' : ''}" data-metric="volume" type="button">всего за тренировку</button>
          </div>
        `}

        <div class="chart-wrap" id="exChartWrap"></div>
      </div>

      <!-- История подходов упражнения — чистая типографика -->
      <div>
        <div class="month-title" style="padding-left:0">история (${series.sessions.length})</div>
        <div class="session-table">
          ${[...series.sessions].reverse().map(sess => `
            <div class="session-tr">
              <span class="session-date">${esc(formatDateShort(sess.date))}</span>
              <span class="session-sets tnum">${esc(formatSetsCompact(sess))}</span>
              <span class="session-delta tnum ${sess.isPR ? 'delta-ok' : sess.deltaVsPrev?.startsWith('+') ? 'delta-ok' : sess.deltaVsPrev?.startsWith('-') ? 'delta-bad' : 'delta-neutral'}">
                ${sess.isPR ? 'рекорд' : esc(sess.deltaVsPrev || '—')}
              </span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  // Рендерим интерактивный SVG-график с живым обновлением заголовка при скраббинге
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

  // Автопрокрутка активного чипа упражнения в видимую область
  const activeSeriesPill = $('.filter-pill.is-active', container);
  if (activeSeriesPill) {
    activeSeriesPill.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
  }

  $$('[data-series]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      state.selectedSeriesKey = btn.dataset.series;
      state.chartMetric = 'auto';
      renderExerciseProgress(container);
    });
  });

  $$('[data-metric]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.chartMetric = btn.dataset.metric;
      renderExerciseProgress(container);
    });
  });
}

function renderMuscleBalanceView(container) {
  const balance = analyzeMuscleBalance(state.workouts, state.musclePeriod, state.customCatalog);
  const lagging = balance.filter(m => m.status === 'bad').sort((a, b) => b.daysSincePrimary - a.daysSincePrimary);
  const mid = balance.filter(m => m.status === 'mid').sort((a, b) => a.sets - b.sets);
  const ok = balance.filter(m => m.status === 'ok').sort((a, b) => b.sets - a.sets);

  const renderCard = (m, idx) => {
    const daysTxt = m.daysSincePrimary >= 900 ? 'ещё не было' : formatDaysAgo(m.daysSincePrimary);
    const setsTxt = Number.isInteger(m.sets) ? String(m.sets) : String(m.sets).replace('.', ',');
    return `
      <div class="muscle-stat is-${m.status}">
        <div class="muscle-stat-top">
          <span class="muscle-stat-name">${esc(m.name)}</span>
          <span class="muscle-stat-days">${esc(daysTxt)}</span>
        </div>
        <div class="muscle-stat-val tnum">${setsTxt} <span style="font-size:16px;font-weight:400;color:var(--text-2)">подх.</span></div>
        <div class="muscle-bar-track">
          <div class="muscle-bar-fill" style="width:${m.barPct}%; animation-delay:${idx * 55}ms"></div>
        </div>
        ${m.status === 'bad' ? `
          <button class="muscle-action-link pressable" data-train-muscle="${m.id}" type="button">
            добавить в тренировку →
          </button>
        ` : ''}
      </div>
    `;
  };

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:32px">
      <div class="unit-row">
        <button class="unit-pill pressable ${state.musclePeriod === 30 ? 'is-active' : ''}" data-mperiod="30" type="button">30 дней</button>
        <button class="unit-pill pressable ${state.musclePeriod === 90 ? 'is-active' : ''}" data-mperiod="90" type="button">90 дней</button>
        <button class="unit-pill pressable ${state.musclePeriod === 0 ? 'is-active' : ''}" data-mperiod="0" type="button">всё время</button>
      </div>

      ${lagging.length > 0 ? `
        <div class="balance-section">
          <div class="balance-group-head is-bad">не хватает нагрузки (${lagging.length})</div>
          <div class="balance-grid">
            ${lagging.map((m, i) => renderCard(m, i)).join('')}
          </div>
        </div>
      ` : ''}

      ${mid.length > 0 ? `
        <div class="balance-section">
          <div class="balance-group-head">можно добавить (${mid.length})</div>
          <div class="balance-grid">
            ${mid.map((m, i) => renderCard(m, i)).join('')}
          </div>
        </div>
      ` : ''}

      ${ok.length > 0 ? `
        <div class="balance-section">
          <div class="balance-group-head is-ok">в тонусе (${ok.length})</div>
          <div class="balance-grid">
            ${ok.map((m, i) => renderCard(m, i)).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `;

  $$('[data-mperiod]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.musclePeriod = Number(btn.dataset.mperiod);
      renderMuscleBalanceView(container);
    });
  });

  $$('[data-train-muscle]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      const mId = btn.dataset.trainMuscle;
      const m = MUSCLE_MAP[mId];
      const recs = EXERCISE_CATALOG.filter(e => e.primary === mId);
      openSheet(`Упражнения: ${m.name}`, `
        <div class="page-meta">Выбери упражнение — оно сразу добавится в сегодняшнюю тренировку.</div>
        <div>
          ${recs.map(e => `
            <button class="picker-item pressable" data-add-muscle-ex="${esc(e.name)}" type="button">
              <span class="picker-name">${esc(e.name)}</span>
              <span class="picker-meta">+ добавить →</span>
            </button>
          `).join('')}
        </div>
      `, (body) => {
        $$('[data-add-muscle-ex]', body).forEach(item => {
          item.addEventListener('click', () => {
            haptic(10);
            addExerciseToDraft(item.dataset.addMuscleEx);
            closeSheet();
            navigate('log');
            showToast(`Добавлено: ${item.dataset.addMuscleEx}`, 'ok');
          });
        });
      });
    });
  });
}

function renderOverviewProgress(container) {
  const months = getMonthlyRhythm(state.workouts);
  const tonnageTons = (analysis.totals.tonnageKg / 1000).toFixed(1).replace('.', ',');
  const avgSets = analysis.totals.workouts
    ? Math.round(analysis.totals.sets / analysis.totals.workouts)
    : 0;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:40px">
      <!-- Метрики в линию (good-11, без карточек и рамок) -->
      <div class="kpi-line">
        <div class="kpi-item">
          <span class="kpi-label">тренировок</span>
          <span class="kpi-num tnum">${analysis.totals.workouts}</span>
          <span class="kpi-sub">с ${formatDateShort(analysis.sorted[0]?.date || todayISO())}</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">подходов</span>
          <span class="kpi-num tnum">${analysis.totals.sets}</span>
          <span class="kpi-sub">~${avgSets} за тренировку</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">повторений</span>
          <span class="kpi-num tnum">${analysis.totals.reps.toLocaleString('ru-RU')}</span>
          <span class="kpi-sub">всего выполнено</span>
        </div>
        <div class="kpi-item">
          <span class="kpi-label">тоннаж</span>
          <span class="kpi-num tnum" style="color:var(--ok)">${tonnageTons} т</span>
          <span class="kpi-sub">с весами в кг</span>
        </div>
      </div>

      <!-- Ритм по месяцам -->
      <div>
        <div class="month-title" style="padding-left:0">ритм по месяцам</div>
        <div class="chart-wrap" id="monthlyChartWrap"></div>
      </div>

      <!-- Лента личных рекордов -->
      <div>
        <div class="month-title" style="padding-left:0">лента рекордов (${analysis.prTimeline.length})</div>
        <div class="pr-list">
          ${analysis.prTimeline.slice(0, 15).map(pr => `
            <div class="pr-row">
              <span class="pr-date">${esc(formatDateShort(pr.date))}</span>
              <span class="pr-ex">${esc(pr.exercise)}</span>
              <span class="pr-val tnum">${esc(pr.valueLabel)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  renderMonthlyChart($('#monthlyChartWrap', container), months);
}

// ==========================================================================
// BOTTOM SHEET С ПЛАВНЫМ DRAG-TO-DISMISS
// ==========================================================================
const sheetEl = $('#sheet');
const backdropEl = $('#sheetBackdrop');
const sheetTitleEl = $('#sheetTitle');
const sheetBodyEl = $('#sheetBody');
let isSheetOpen = false;

function openSheet(title, html, onMount) {
  sheetTitleEl.textContent = title;
  sheetBodyEl.innerHTML = html;
  sheetEl.style.transform = '';
  sheetEl.setAttribute('aria-hidden', 'false');
  backdropEl.classList.add('is-open');
  sheetEl.classList.add('is-open');
  isSheetOpen = true;
  if (onMount) onMount(sheetBodyEl);
}

function closeSheet() {
  if (!isSheetOpen) return;
  sheetEl.classList.remove('is-open', 'is-dragging');
  sheetEl.style.transform = '';
  backdropEl.classList.remove('is-open');
  sheetEl.setAttribute('aria-hidden', 'true');
  isSheetOpen = false;
}

// Drag-to-dismiss за верхнюю ручку Bottom Sheet
(function initSheetDrag() {
  const handle = $('#sheetHandle');
  let startY = 0;
  let currentDy = 0;
  let dragging = false;

  handle.addEventListener('pointerdown', (e) => {
    if (!isSheetOpen) return;
    dragging = true;
    startY = e.clientY;
    currentDy = 0;
    sheetEl.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    currentDy = Math.max(0, e.clientY - startY);
    const isDesktop = window.innerWidth >= 760;
    sheetEl.style.transform = isDesktop
      ? `translate(-50%, ${currentDy}px)`
      : `translateY(${currentDy}px)`;
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    sheetEl.classList.remove('is-dragging');
    if (currentDy > 90) {
      haptic(6);
      closeSheet();
    } else {
      sheetEl.style.transform = '';
    }
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
})();

backdropEl.addEventListener('click', closeSheet);
$('#sheetCloseBtn').addEventListener('click', closeSheet);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSheetOpen) closeSheet();
});

// ==========================================================================
// НАСТРОЙКИ, РЕЗЕРВНОЕ КОПИРОВАНИЕ И СИНХРОНИЗАЦИЯ IPHONE <-> MACBOOK
// ==========================================================================
function openSettingsSheet() {
  const cfg = state.syncConfig;
  const lastSyncStr = cfg.lastSyncedAt
    ? `Синхронизировано: ${new Date(cfg.lastSyncedAt).toLocaleString('ru-RU')}`
    : 'Облачная синхронизация не подключена';

  openSheet('Данные и синхронизация', `
    <div class="settings-group">
      <div class="settings-label">установка на iphone как приложение</div>
      <div class="settings-hint">
        Открой сайт в Safari → нажми «Поделиться» → «На экран „Домой“». Приложение будет открываться на весь экран и работать даже в зале без интернета.
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-label">экспорт и перенос</div>
      <div class="settings-row">
        <button class="btn-secondary pressable" id="exportJsonBtn" type="button">Скачать JSON</button>
        <button class="btn-secondary pressable" id="exportMdBtn" type="button">Заметка .md</button>
        <label class="btn-secondary pressable" style="cursor:pointer">
          Импорт JSON
          <input type="file" id="importJsonInput" accept=".json,application/json" hidden>
        </label>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-label">синхронизация iphone ↔ macbook (github gist)</div>
      <div class="settings-hint" id="syncStatusText">${esc(lastSyncStr)}</div>
      <div class="field">
        <span class="field-label">GitHub Personal Token (право gist)</span>
        <input class="field-input" id="syncTokenInput" type="password" value="${esc(cfg.token || '')}" placeholder="ghp_… или github_pat_…">
      </div>
      <div class="field">
        <span class="field-label">Gist ID (создастся автоматически при первой отправке)</span>
        <input class="field-input" id="syncGistInput" type="text" value="${esc(cfg.gistId || '')}" placeholder="оставь пустым при первом запуске">
      </div>
      <div class="settings-row">
        <button class="btn-secondary pressable" id="syncPushBtn" type="button">Отправить в облако</button>
        <button class="btn-secondary pressable" id="syncPullBtn" type="button">Загрузить из облака</button>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-label">исходная история</div>
      <div class="settings-row">
        <button class="btn-secondary is-bad pressable" id="resetSeedBtn" type="button">Сбросить к 37 тренировкам из заметки</button>
      </div>
    </div>
  `, (body) => {
    function downloadFile(filename, content, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    $('#exportJsonBtn', body).addEventListener('click', () => {
      downloadFile(`podhod-backup-${todayISO()}.json`, exportToJSON(state.workouts), 'application/json');
      showToast('JSON-бэкап скачан', 'ok');
    });

    $('#exportMdBtn', body).addEventListener('click', () => {
      downloadFile(`Тренировки-${todayISO()}.md`, exportToMarkdown(state.workouts), 'text/markdown;charset=utf-8');
      showToast('Заметка .md скачана', 'ok');
    });

    $('#importJsonInput', body).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const imported = parseImportedJSON(text);
        state.workouts = saveWorkouts(imported);
        recompute();
        closeSheet();
        renderCurrentView();
        showToast(`Загружено ${imported.length} тренировок`, 'ok');
      } catch (err) {
        showToast(err.message || 'Ошибка импорта');
      }
    });

    const tokenInput = $('#syncTokenInput', body);
    const gistInput = $('#syncGistInput', body);
    const statusText = $('#syncStatusText', body);

    $('#syncPushBtn', body).addEventListener('click', async () => {
      const nextCfg = {
        token: tokenInput.value.trim(),
        gistId: gistInput.value.trim(),
        lastSyncedAt: state.syncConfig.lastSyncedAt,
      };
      statusText.textContent = 'Отправка…';
      try {
        state.syncConfig = await pushToGist(state.workouts, nextCfg);
        gistInput.value = state.syncConfig.gistId;
        statusText.textContent = `Отправлено · Gist ID: ${state.syncConfig.gistId}`;
        showToast('Сохранено в приватный Gist', 'ok');
      } catch (err) {
        statusText.textContent = err.message;
        showToast('Не удалось отправить');
      }
    });

    $('#syncPullBtn', body).addEventListener('click', async () => {
      const nextCfg = {
        token: tokenInput.value.trim(),
        gistId: gistInput.value.trim(),
        lastSyncedAt: state.syncConfig.lastSyncedAt,
      };
      saveSyncConfig(nextCfg);
      statusText.textContent = 'Загрузка…';
      try {
        const { workouts, config } = await pullFromGist(nextCfg);
        state.syncConfig = config;
        state.workouts = saveWorkouts(workouts);
        recompute();
        closeSheet();
        renderCurrentView();
        showToast(`Синхронизировано: ${workouts.length} тренировок`, 'ok');
      } catch (err) {
        statusText.textContent = err.message;
        showToast('Не удалось загрузить');
      }
    });

    let confirmReset = false;
    const resetBtn = $('#resetSeedBtn', body);
    resetBtn.addEventListener('click', () => {
      if (!confirmReset) {
        confirmReset = true;
        resetBtn.textContent = 'Нажми ещё раз для сброса';
        haptic(10);
        return;
      }
      state.workouts = resetToSeed();
      state.draft = null;
      state.editingWorkoutId = null;
      recompute();
      closeSheet();
      updateChrome();
      navigate('home', { force: true });
      showToast('История восстановлена (37 тренировок)', 'ok');
    });
  });
}

// ==========================================================================
// ИНИЦИАЛИЗАЦИЯ, SPLASH-ЭКРАН И SERVICE WORKER
// ==========================================================================
$$('[data-nav]').forEach(btn => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

$('#brandBtn').addEventListener('click', () => navigate('home'));
$('#settingsBtn').addEventListener('click', () => {
  haptic(6);
  openSettingsSheet();
});

// Первичный рендер под загрузочным экраном
updateChrome();
renderCurrentView();

// Плавное снятие загрузочного экрана (можно ускорить тапом)
const splash = $('#splash');
let splashDismissed = false;
function dismissSplash() {
  if (splashDismissed || !splash) return;
  splashDismissed = true;
  splash.classList.add('is-leaving');
  setTimeout(() => splash.classList.add('is-gone'), 460);
}
splash?.addEventListener('click', dismissSplash);
window.addEventListener('load', () => {
  setTimeout(dismissSplash, 720);
});
setTimeout(dismissSplash, 1400);

// Регистрация Service Worker для 100% офлайн-работы в зале
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
