// ПОДХОД — упрощённый, быстрый и спокойный дневник тренировок
import {
  UNITS,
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
  checkLiveSetPR,
  getLastExerciseData,
} from './analytics.js';
import { parseExerciseLine, parseWorkoutText, exerciseToNoteLine } from './parser.js';
import { renderLineChart, formatChartValue } from './charts.js';

const NAV_ORDER = ['home', 'log', 'history', 'progress'];

const state = {
  workouts: loadWorkouts(),
  customCatalog: loadCustomCatalog(),
  draft: loadDraft(),
  editingWorkoutId: null,
  editingExIdx: null, // индекс редактируемой строки внутри текущей записи
  prefs: loadPrefs(),
  syncConfig: loadSyncConfig(),

  tab: 'home',
  heroMode: 0,

  historyFilter: 'all', // 'all' | 'prs'
  historyQuery: '',

  progressTab: 'exercises', // 'exercises' | 'muscles'
  selectedSeriesKey: null,
  chartMetric: 'auto',
  musclePeriod: 30,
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
  const txtEl = $('#toastText');
  const actEl = $('#toastAction');
  txtEl.textContent = text;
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
  toastTimer = setTimeout(() => {
    el.classList.remove('is-show');
  }, duration);
}

$('#toastAction').addEventListener('click', () => {
  if (toastActionHandler) toastActionHandler();
  $('#toast').classList.remove('is-show');
});

function animateNumber(el, target) {
  const duration = 420;
  const start = performance.now();
  const from = Math.max(0, Math.floor(target * 0.72));
  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(from + (target - from) * eased).toLocaleString('ru-RU');
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function formatSetsCompact(ex) {
  if (!ex.sets || ex.sets.length === 0) return 'без повторений';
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
// НАВИГАЦИЯ
// ==========================================================================
function updateChrome() {
  const idx = NAV_ORDER.indexOf(state.tab);
  const indicator = $('#tabIndicator');
  if (indicator) indicator.style.transform = `translateX(${idx * 100}%)`;
  $$('[data-nav]').forEach(el => {
    el.classList.toggle('is-active', el.dataset.nav === state.tab);
  });
  const hasDraft = Boolean(state.draft && state.draft.exercises && state.draft.exercises.length > 0);
  const dot = $('#activeLogDot');
  if (dot) dot.hidden = !hasDraft;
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
  else if (state.tab === 'log') renderLogger(view);
  else if (state.tab === 'history') renderHistory(view);
  else if (state.tab === 'progress') renderProgress(view);
}

// ==========================================================================
// ЭКРАН 1: СЕГОДНЯ (ТРЕУГОЛЬНИК 1-2-3 + СВАЙПАЕМАЯ КАРТОЧКА)
// ==========================================================================
function dismissHomeCard(card, direction = 'left', container) {
  haptic(10);
  const prevDismissed = [...state.prefs.dismissedCards];
  if (!state.prefs.dismissedCards.includes(card.id)) {
    state.prefs.dismissedCards.push(card.id);
    savePrefs(state.prefs);
  }

  const cardEl = $('#tipCard', container);
  if (cardEl) {
    cardEl.classList.remove('is-dragging');
    cardEl.style.transform = '';
    cardEl.style.opacity = '';
    cardEl.classList.add(direction === 'right' ? 'is-leaving-right' : 'is-leaving-left');
    setTimeout(() => renderHome(container, false), 220);
  } else {
    renderHome(container, false);
  }

  showToast('Скрыто', {
    actionLabel: 'Вернуть',
    duration: 3600,
    onAction: () => {
      state.prefs.dismissedCards = prevDismissed;
      savePrefs(state.prefs);
      if (state.tab === 'home') renderHome(container, false);
    },
  });
}

function renderHome(container, shouldAnimateNum = true) {
  const cards = buildHomeInsights(analysis, muscleBalance30, state.prefs);
  const activeCard = cards[0] || null;
  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const daysAgo = lastW ? Math.max(0, daysBetween(lastW.date, todayISO())) : null;
  const hasDraft = Boolean(state.draft && state.draft.exercises && state.draft.exercises.length > 0);

  const heroVariants = [
    {
      kicker: 'тренировок',
      value: analysis.totals.workouts,
      sub: lastW ? `последняя ${formatDateLong(lastW.date)} (${formatDaysAgo(daysAgo)})` : 'история пуста',
    },
    {
      kicker: 'подходов всего',
      value: analysis.totals.sets,
      sub: `${analysis.totals.reps.toLocaleString('ru-RU')} повторений`,
    },
    {
      kicker: 'личных рекордов',
      value: analysis.prTimeline.length,
      sub: analysis.prTimeline[0]
        ? `свежий: ${analysis.prTimeline[0].exercise} (${formatDateShort(analysis.prTimeline[0].date)})`
        : 'всё впереди',
    },
  ];
  const hero = heroVariants[state.heroMode % heroVariants.length];

  container.innerHTML = `
    <div class="home-layout">
      <div class="home-center">
        <!-- 1. Главное число -->
        <div class="hero-stat">
          <span class="hero-kicker">${esc(hero.kicker)}</span>
          <button class="hero-num-btn pressable" id="heroCycleBtn" type="button" aria-label="Показать другой показатель">
            <span class="hero-number tnum" id="heroNumber">${hero.value}</span>
          </button>
          <span class="hero-sub">${esc(hero.sub)}</span>
        </div>

        <!-- 2. Одна свайпаемая карточка похвалы / рекомендации -->
        <div class="swipe-zone">
          ${activeCard ? `
            <div class="tip-card ${activeCard.tone === 'ok' ? 'is-ok' : ''}" id="tipCard">
              <div class="tip-top">
                <span class="tip-label">${esc(activeCard.label)}</span>
                <button class="tip-close pressable pressable-sm" id="tipCloseBtn" type="button" aria-label="Скрыть">×</button>
              </div>
              <div class="tip-text">${esc(activeCard.text)}</div>
              <div class="tip-sub">${esc(activeCard.sub)}</div>
            </div>
          ` : `
            <div class="tip-empty">
              <span>На сегодня всё спокойно</span>
              ${state.prefs.dismissedCards.length > 0 ? `
                <button class="btn-text pressable" id="restoreTipsBtn" type="button">вернуть</button>
              ` : ''}
            </div>
          `}
        </div>
      </div>

      <!-- 3. Единственное главное действие внизу -->
      <div class="home-cta-wrap">
        <button class="btn-primary pressable ${hasDraft ? 'is-ok' : ''}" id="startWorkoutBtn" type="button">
          ${hasDraft ? `Продолжить запись (${state.draft.exercises.length}) →` : 'Записать тренировку →'}
        </button>
      </div>
    </div>
  `;

  const numEl = $('#heroNumber', container);
  if (numEl && shouldAnimateNum) animateNumber(numEl, hero.value);

  $('#heroCycleBtn', container).addEventListener('click', () => {
    haptic(6);
    state.heroMode = (state.heroMode + 1) % 3;
    renderHome(container, false);
  });

  $('#startWorkoutBtn', container).addEventListener('click', () => {
    ensureDraft();
    navigate('log');
  });

  const restoreBtn = $('#restoreTipsBtn', container);
  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      haptic(6);
      state.prefs.dismissedCards = [];
      savePrefs(state.prefs);
      renderHome(container, false);
    });
  }

  // Свайп влево/вправо и кнопка × на карточке рекомендации
  if (activeCard) {
    const cardEl = $('#tipCard', container);
    const closeBtn = $('#tipCloseBtn', container);

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissHomeCard(activeCard, 'left', container);
    });

    let startX = 0;
    let startY = 0;
    let dx = 0;
    let swiping = false;
    let lockedAxis = null;

    cardEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#tipCloseBtn')) return;
      startX = e.clientX;
      startY = e.clientY;
      dx = 0;
      swiping = true;
      lockedAxis = null;
      cardEl.setPointerCapture(e.pointerId);
    });

    cardEl.addEventListener('pointermove', (e) => {
      if (!swiping) return;
      const moveX = e.clientX - startX;
      const moveY = e.clientY - startY;
      if (!lockedAxis && (Math.abs(moveX) > 8 || Math.abs(moveY) > 8)) {
        lockedAxis = Math.abs(moveX) >= Math.abs(moveY) ? 'x' : 'y';
      }
      if (lockedAxis !== 'x') return;
      dx = moveX;
      cardEl.classList.add('is-dragging');
      const rot = (dx * 0.025).toFixed(2);
      const op = Math.max(0.35, 1 - Math.abs(dx) / 280);
      cardEl.style.transform = `translateX(${dx}px) rotate(${rot}deg)`;
      cardEl.style.opacity = String(op);
    });

    const endSwipe = () => {
      if (!swiping) return;
      swiping = false;
      cardEl.classList.remove('is-dragging');
      if (lockedAxis === 'x' && Math.abs(dx) > 72) {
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
// ЭКРАН 2: ЗАПИСЬ КАК В ЗАМЕТКАХ (ОДНА УМНАЯ СТРОКА ВВОДА)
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

function renderLogger(container) {
  ensureDraft();
  const draft = state.draft;
  const isEditing = Boolean(state.editingWorkoutId);
  const canSave = draft.exercises.some(ex => ex.sets && ex.sets.length > 0);

  // Топ частых упражнений пользователя для мгновенной подстановки в 1 тап
  const topExercises = Array.from(analysis.seriesMap.values())
    .sort((a, b) => b.sessions.length - a.sessions.length)
    .reduce((acc, s) => {
      if (!acc.some(x => x.toLowerCase() === s.name.toLowerCase())) acc.push(s.name);
      return acc;
    }, [])
    .slice(0, 12);

  container.innerHTML = `
    <div class="note-logger">
      <div class="note-head">
        <label class="date-chip pressable">
          <span id="draftDateLabel">${esc(formatDateLong(draft.date))}</span>
          <input type="date" id="draftDateInput" value="${esc(draft.date)}">
        </label>

        <div style="display:flex;align-items:center;gap:8px">
          ${draft.exercises.length > 0 ? `
            <button class="btn-text pressable" id="clearDraftBtn" type="button">${isEditing ? 'отмена' : 'очистить'}</button>
          ` : ''}
          <button class="save-pill pressable ${canSave ? '' : 'is-muted'}" id="saveWorkoutBtn" type="button">
            ${isEditing ? 'Сохранить' : 'Готово →'}
          </button>
        </div>
      </div>

      ${draft.exercises.length === 0 ? `
        <div class="note-empty">
          <div class="note-empty-title">
            Записывай внизу как в заметках — или нажми на упражнение, чтобы подставить прошлый вес.
          </div>
          <div class="note-examples">
            <button class="example-line pressable" data-fill-example="Жим лёжа 60кг 8, 8, 8" type="button">Жим лёжа 60кг 8, 8, 8</button>
            <button class="example-line pressable" data-fill-example="Жим сидя 5бл 10, 10, 10" type="button">Жим сидя 5бл 10, 10, 10</button>
            <button class="example-line pressable" data-fill-example="Подтягивания 10, 10, 8" type="button">Подтягивания 10, 10, 8</button>
          </div>
        </div>
      ` : `
        <div class="note-list">
          ${draft.exercises.map((ex, idx) => {
            const hasPR = (ex.sets || []).some(st => checkLiveSetPR(ex.name, ex.unit, st, analysis.bestByKey));
            const lastSet = ex.sets && ex.sets.length > 0 ? ex.sets[ex.sets.length - 1] : null;
            return `
              <div class="note-row ${state.editingExIdx === idx ? 'is-editing' : ''}">
                <button class="note-row-main pressable" data-edit-line="${idx}" type="button">
                  <div class="note-row-name">
                    <span>${esc(ex.name)}</span>
                    ${hasPR ? '<span class="workout-pr-tag">рекорд</span>' : ''}
                  </div>
                  <div class="note-row-sets tnum">${esc(formatSetsCompact(ex))}</div>
                </button>
                <div class="note-row-actions">
                  ${lastSet ? `
                    <button class="repeat-set-btn pressable pressable-sm tnum" data-repeat-set="${idx}" type="button" title="Ещё такой же подход">
                      +${lastSet.reps}
                    </button>
                  ` : ''}
                  <button class="icon-btn pressable pressable-sm" data-del-line="${idx}" type="button" aria-label="Удалить строку">
                    <svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>

    <!-- Умная одна строка ввода внизу (стиль заметок) -->
    <div class="input-dock">
      <div class="input-dock-inner">
        <div class="quick-chips" role="group" aria-label="Быстрая подстановка упражнения">
          ${topExercises.map(name => `
            <button class="quick-chip pressable pressable-sm" data-chip-ex="${esc(name)}" type="button">${esc(name)}</button>
          `).join('')}
        </div>

        <div class="parse-preview" id="parsePreview"></div>

        <form class="input-bar" id="noteForm" autocomplete="off">
          <input
            class="note-input"
            id="noteInput"
            type="text"
            placeholder="Жим лёжа 60кг 8, 8, 10"
            enterkeyhint="done"
          >
          <button class="send-btn is-muted pressable pressable-sm" id="noteSendBtn" type="submit" aria-label="Добавить">→</button>
        </form>
      </div>
    </div>
  `;

  const input = $('#noteInput', container);
  const preview = $('#parsePreview', container);
  const sendBtn = $('#noteSendBtn', container);

  // Если редактируем существующую строку — подставляем её в поле
  if (state.editingExIdx !== null && draft.exercises[state.editingExIdx]) {
    input.value = exerciseToNoteLine(draft.exercises[state.editingExIdx]);
  }

  function updatePreview() {
    const val = input.value.trim();
    if (!val) {
      preview.textContent = state.editingExIdx !== null ? 'Редактирование строки · нажми → чтобы сохранить' : '';
      preview.className = 'parse-preview';
      sendBtn.classList.add('is-muted');
      return;
    }
    const parsed = parseExerciseLine(val);
    if (!parsed || !parsed.name) {
      preview.textContent = '';
      preview.className = 'parse-preview';
      sendBtn.classList.add('is-muted');
      return;
    }
    const hasPR = parsed.sets.some(st => checkLiveSetPR(parsed.name, parsed.unit, st, analysis.bestByKey));
    const setsTxt = parsed.sets.length > 0 ? formatSetsCompact(parsed) : 'добавь повторения через пробел или запятую';
    preview.textContent = `${parsed.name} · ${setsTxt}${hasPR ? ' · новый рекорд' : ''}`;
    preview.className = 'parse-preview' + (hasPR ? ' is-pr' : '');
    sendBtn.classList.toggle('is-muted', parsed.sets.length === 0);
  }

  updatePreview();

  input.addEventListener('input', updatePreview);

  // Поддержка вставки нескольких строк сразу (прямо из Заметок iPhone!)
  input.addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    if (text.includes('\n')) {
      e.preventDefault();
      const multi = parseWorkoutText(text).filter(ex => ex.sets.length > 0);
      if (multi.length > 0) {
        haptic(12);
        draft.exercises.push(...multi);
        saveDraft(draft);
        updateChrome();
        renderLogger(container);
        showToast(`Добавлено: ${multi.length} ${plural(multi.length, 'упражнение', 'упражнения', 'упражнений')}`, { tone: 'ok' });
      }
    }
  });

  $('#noteForm', container).addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseExerciseLine(input.value);
    if (!parsed || !parsed.name) return;
    if (parsed.sets.length === 0) {
      showToast('Укажи повторения, например: 10, 10, 8');
      input.focus();
      return;
    }
    haptic(10);
    const isPR = parsed.sets.some(st => checkLiveSetPR(parsed.name, parsed.unit, st, analysis.bestByKey));

    if (state.editingExIdx !== null) {
      draft.exercises[state.editingExIdx] = parsed;
      state.editingExIdx = null;
    } else {
      draft.exercises.push(parsed);
    }
    saveDraft(draft);
    updateChrome();
    if (isPR) showToast(`Рекорд: ${parsed.name}`, { tone: 'ok' });
    renderLogger(container);
    // Оставляем фокус в поле для быстрой записи следующего упражнения на десктопе
    if (window.innerWidth >= 820) $('#noteInput', container)?.focus();
  });

  // 1-тап подстановка упражнения с последним весом!
  $$('[data-chip-ex]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const name = btn.dataset.chipEx;
      state.editingExIdx = null;
      const last = getLastExerciseData(name, state.workouts);
      let prefix = `${name} `;
      if (last && last.exercise.unit !== 'bw') {
        const w = last.exercise.sets?.find(s => s.weight)?.weight;
        if (w) {
          const u = last.exercise.unit === 'bl' ? 'бл' : 'кг';
          prefix = `${name} ${formatWeightCompact(w, last.exercise.unit)}${u} `;
        }
      }
      input.value = prefix;
      input.focus();
      input.setSelectionRange(prefix.length, prefix.length);
      updatePreview();
      if (last) {
        preview.textContent = `прошлый (${formatDateShort(last.date)}): ${formatSetsCompact(last.exercise)}`;
      }
    });
  });

  $$('[data-fill-example]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      input.value = btn.dataset.fillExample;
      input.focus();
      updatePreview();
    });
  });

  $$('[data-edit-line]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const idx = Number(btn.dataset.editLine);
      state.editingExIdx = state.editingExIdx === idx ? null : idx;
      renderLogger(container);
      const inp = $('#noteInput', container);
      if (inp && state.editingExIdx !== null) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });
  });

  // 1-тап добавить ещё один такой же подход прямо в строку
  $$('[data-repeat-set]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(8);
      const idx = Number(btn.dataset.repeatSet);
      const ex = draft.exercises[idx];
      if (!ex || !ex.sets.length) return;
      const prev = ex.sets[ex.sets.length - 1];
      ex.sets.push({ weight: prev.weight, reps: prev.reps, done: true });
      saveDraft(draft);
      renderLogger(container);
    });
  });

  $$('[data-del-line]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const idx = Number(btn.dataset.delLine);
      draft.exercises.splice(idx, 1);
      if (state.editingExIdx === idx) state.editingExIdx = null;
      saveDraft(draft);
      updateChrome();
      renderLogger(container);
    });
  });

  $('#draftDateInput', container).addEventListener('change', (e) => {
    if (e.target.value) {
      draft.date = e.target.value;
      saveDraft(draft);
      $('#draftDateLabel', container).textContent = formatDateLong(draft.date);
    }
  });

  const clearBtn = $('#clearDraftBtn', container);
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.draft = null;
      state.editingWorkoutId = null;
      state.editingExIdx = null;
      clearDraft();
      updateChrome();
      renderLogger(container);
    });
  }

  $('#saveWorkoutBtn', container).addEventListener('click', saveCurrentWorkout);
}

function saveCurrentWorkout() {
  const draft = state.draft;
  // Если пользователь что-то написал в поле ввода, но не нажал → — аккуратно подхватываем!
  const pendingInput = $('#noteInput');
  if (pendingInput && pendingInput.value.trim()) {
    const parsed = parseExerciseLine(pendingInput.value);
    if (parsed && parsed.name && parsed.sets.length > 0) {
      if (state.editingExIdx !== null) {
        draft.exercises[state.editingExIdx] = parsed;
      } else {
        draft.exercises.push(parsed);
      }
      state.editingExIdx = null;
    }
  }

  const validEx = (draft?.exercises || []).filter(ex => ex.sets && ex.sets.length > 0);
  if (validEx.length === 0) {
    showToast('Добавь хотя бы одно упражнение');
    $('#noteInput')?.focus();
    return;
  }

  const workout = {
    id: state.editingWorkoutId || `w-${draft.date}-${Date.now().toString(36)}`,
    date: draft.date,
    note: draft.note || '',
    exercises: validEx,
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
  state.editingExIdx = null;
  clearDraft();
  recompute();
  updateChrome();

  if (state.syncConfig.token) {
    pushToGist(state.workouts, state.syncConfig).then(c => { state.syncConfig = c; }).catch(() => {});
  }

  haptic([12, 30, 18]);

  if (wasEditing) {
    showToast('Сохранено', { tone: 'ok' });
    navigate('history', { force: true });
    return;
  }

  const newPrs = analysis.workoutPrMap.get(workout.id) || [];
  const setsTotal = validEx.reduce((a, e) => a + e.sets.length, 0);

  openSheet('Готово', `
    <div class="celebrate">
      <div class="celebrate-num tnum">#${state.workouts.length}</div>
      <div class="page-meta">${validEx.length} ${plural(validEx.length, 'упражнение', 'упражнения', 'упражнений')} · ${setsTotal} ${plural(setsTotal, 'подход', 'подхода', 'подходов')}</div>
      ${newPrs.map(pr => `
        <div class="celebrate-pr">Рекорд: ${esc(pr.exercise)} — ${esc(pr.valueLabel)} (${esc(pr.reason)})</div>
      `).join('')}
      <button class="btn-primary pressable" id="doneCelebrateBtn" type="button">На главную →</button>
    </div>
  `, (body) => {
    $('#doneCelebrateBtn', body).addEventListener('click', () => {
      closeSheet();
      navigate('home', { force: true });
    });
  });
}

// ==========================================================================
// ЭКРАН 3: ИСТОРИЯ
// ==========================================================================
function renderHistory(container) {
  const numMap = new Map();
  analysis.sorted.forEach((w, idx) => numMap.set(w.id, idx + 1));

  const q = state.historyQuery.trim().toLowerCase();
  const filtered = [...analysis.sorted].reverse().filter(w => {
    if (state.historyFilter === 'prs' && (analysis.workoutPrMap.get(w.id) || []).length === 0) return false;
    if (q) {
      return w.exercises.some(ex => ex.name.toLowerCase().includes(q));
    }
    return true;
  });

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
        <div class="seg-switch">
          <button class="seg-btn pressable ${state.historyFilter === 'all' ? 'is-active' : ''}" data-hfilter="all" type="button">все (${analysis.sorted.length})</button>
          <button class="seg-btn pressable ${state.historyFilter === 'prs' ? 'is-active' : ''}" data-hfilter="prs" type="button">рекорды</button>
        </div>
      </div>

      <div class="field">
        <input class="field-input" id="historySearch" type="search" value="${esc(state.historyQuery)}" placeholder="Поиск по упражнению…">
      </div>

      ${groups.length === 0 ? `
        <div class="page-meta" style="padding:24px 0">Ничего не нашлось.</div>
      ` : groups.map(g => `
        <div class="month-group">
          <div class="month-title">${esc(g.heading)}</div>
          ${g.items.map(w => {
            const prs = analysis.workoutPrMap.get(w.id) || [];
            const summary = w.exercises.map(e => {
              const firstW = e.sets?.find(s => s.weight)?.weight;
              return firstW && e.unit !== 'bw' ? `${e.name} ${formatWeight(firstW, e.unit)}` : e.name;
            }).join(' · ');
            return `
              <button class="workout-row pressable" data-open-w="${esc(w.id)}" type="button">
                <div class="workout-row-top">
                  <span class="workout-date">${esc(formatDateLong(w.date))}</span>
                  ${prs.length > 0 ? '<span class="workout-pr-tag">рекорд</span>' : ''}
                </div>
                <div class="workout-summary">${esc(summary)}</div>
                <span class="workout-arrow">→</span>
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

  const searchEl = $('#historySearch', container);
  searchEl.addEventListener('input', () => {
    state.historyQuery = searchEl.value;
    const pos = searchEl.selectionStart;
    renderHistory(container);
    const nextInp = $('#historySearch', container);
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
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
            ${prNames.has(ex.name) ? '<span class="workout-pr-tag" style="margin-left:8px">рекорд</span>' : ''}
          </span>
          <span class="detail-sets tnum">${esc(formatSetsCompact(ex))}</span>
        </div>
      `).join('')}
    </div>

    <div class="settings-row" style="margin-top:8px">
      <button class="btn-primary pressable" id="repeatBtn" type="button" style="flex:1">Повторить сегодня →</button>
    </div>
    <div class="settings-row">
      <button class="btn-secondary pressable" id="editBtn" type="button" style="flex:1">Изменить</button>
      <button class="btn-secondary is-bad pressable" id="delBtn" type="button">Удалить</button>
    </div>
  `, (body) => {
    $('#repeatBtn', body).addEventListener('click', () => {
      haptic(8);
      state.editingWorkoutId = null;
      state.editingExIdx = null;
      state.draft = {
        id: `w-${Date.now()}`,
        date: todayISO(),
        note: '',
        exercises: JSON.parse(JSON.stringify(workout.exercises)),
      };
      saveDraft(state.draft);
      closeSheet();
      updateChrome();
      navigate('log');
    });

    $('#editBtn', body).addEventListener('click', () => {
      haptic(8);
      state.editingWorkoutId = workout.id;
      state.editingExIdx = null;
      state.draft = JSON.parse(JSON.stringify(workout));
      saveDraft(state.draft);
      closeSheet();
      updateChrome();
      navigate('log');
    });

    let armed = false;
    const delBtn = $('#delBtn', body);
    delBtn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        delBtn.textContent = 'Точно удалить?';
        return;
      }
      state.workouts = saveWorkouts(state.workouts.filter(w => w.id !== workout.id));
      recompute();
      closeSheet();
      renderCurrentView();
      showToast('Удалено');
    });
  });
}

// ==========================================================================
// ЭКРАН 4: ПРОГРЕСС (УПРАЖНЕНИЯ И МЫШЦЫ — ЧИСТО И БЕЗ БАГОВ)
// ==========================================================================
function renderProgress(container) {
  container.innerHTML = `
    <div class="progress-screen">
      <div class="page-head">
        <h1 class="page-title">прогресс</h1>
        <div class="seg-switch" role="tablist">
          <button class="seg-btn pressable ${state.progressTab === 'exercises' ? 'is-active' : ''}" data-ptab="exercises" type="button">упражнения</button>
          <button class="seg-btn pressable ${state.progressTab === 'muscles' ? 'is-active' : ''}" data-ptab="muscles" type="button">мышцы</button>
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
  else renderMusclesProgress(body);
}

function renderExerciseProgress(container) {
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
    <div style="display:flex;flex-direction:column;gap:22px">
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

      <!-- Фиксированная высота шапки — график не прыгает при выборе точек! -->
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

      <div class="chart-wrap" id="exChartWrap"></div>

      <div>
        <div class="month-title">записи (${series.sessions.length})</div>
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

function renderMusclesProgress(container) {
  const balance = analyzeMuscleBalance(state.workouts, state.musclePeriod, state.customCatalog);
  const mutedSet = new Set(state.prefs.mutedMuscles || []);
  const tonnageTons = (analysis.totals.tonnageKg / 1000).toFixed(1).replace('.', ',');

  // Сначала активные (по объёму/давности), скрытые — спокойно внизу
  const sorted = [...balance].sort((a, b) => {
    const am = mutedSet.has(a.id) ? 1 : 0;
    const bm = mutedSet.has(b.id) ? 1 : 0;
    if (am !== bm) return am - bm;
    return b.sets - a.sets;
  });

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:26px">
      <div class="summary-strip">
        <div class="summary-pair">
          <span class="summary-val tnum">${analysis.totals.workouts}</span>
          <span class="summary-lbl">тренировок</span>
        </div>
        <div class="summary-pair">
          <span class="summary-val tnum">${analysis.prTimeline.length}</span>
          <span class="summary-lbl">рекордов</span>
        </div>
        <div class="summary-pair">
          <span class="summary-val tnum">${tonnageTons} т</span>
          <span class="summary-lbl">тоннаж</span>
        </div>
      </div>

      <div class="unit-row">
        <button class="unit-pill pressable ${state.musclePeriod === 30 ? 'is-active' : ''}" data-mperiod="30" type="button">30 дней</button>
        <button class="unit-pill pressable ${state.musclePeriod === 0 ? 'is-active' : ''}" data-mperiod="0" type="button">всё время</button>
      </div>

      <div class="muscle-list">
        ${sorted.map((m, idx) => {
          const isMuted = mutedSet.has(m.id);
          const setsTxt = Number.isInteger(m.sets) ? String(m.sets) : String(m.sets).replace('.', ',');
          const daysTxt = m.daysSincePrimary >= 900 ? 'не было' : formatDaysAgo(m.daysSincePrimary);
          const barClass = m.status === 'ok' ? 'is-ok' : m.sets === 0 ? 'is-low' : '';
          return `
            <div class="muscle-row ${isMuted ? 'is-muted' : ''}">
              <div class="muscle-row-top">
                <div class="muscle-row-left">
                  <span class="muscle-row-name">${esc(m.name)}</span>
                  <span class="muscle-row-sets tnum">${setsTxt} подх.</span>
                </div>
                <div class="muscle-row-right">
                  <span class="muscle-row-days">${esc(daysTxt)}</span>
                  <button class="muscle-mute-btn pressable pressable-sm" data-toggle-mute="${m.id}" type="button">
                    ${isMuted ? 'показать' : 'скрыть'}
                  </button>
                </div>
              </div>
              <div class="muscle-bar-track">
                <div class="muscle-bar-fill ${barClass}" style="width:${m.barPct}%; animation-delay:${idx * 40}ms"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  $$('[data-mperiod]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(5);
      state.musclePeriod = Number(btn.dataset.mperiod);
      renderMusclesProgress(container);
    });
  });

  $$('[data-toggle-mute]', container).forEach(btn => {
    btn.addEventListener('click', () => {
      haptic(6);
      const id = btn.dataset.toggleMute;
      const list = new Set(state.prefs.mutedMuscles || []);
      if (list.has(id)) list.delete(id);
      else list.add(id);
      state.prefs.mutedMuscles = Array.from(list);
      savePrefs(state.prefs);
      renderMusclesProgress(container);
      showToast(list.has(id) ? 'Скрыто из рекомендаций' : 'Возвращено в рекомендации');
    });
  });
}

// ==========================================================================
// BOTTOM SHEET (DRAG-TO-DISMISS)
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
    if (currentDy > 85) {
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
// НАСТРОЙКИ И СИНХРОНИЗАЦИЯ
// ==========================================================================
function openSettingsSheet() {
  const cfg = state.syncConfig;
  const hiddenCount = (state.prefs.dismissedCards?.length || 0) + (state.prefs.mutedMuscles?.length || 0);

  openSheet('Данные и настройки', `
    <div class="settings-group">
      <div class="settings-label">установка на iphone</div>
      <div class="settings-hint">
        Safari → «Поделиться» → «На экран „Домой“». Работает на весь экран и без интернета.
      </div>
    </div>

    ${hiddenCount > 0 ? `
      <div class="settings-group">
        <div class="settings-label">скрытые рекомендации</div>
        <div class="settings-row">
          <button class="btn-secondary pressable" id="resetTipsBtn" type="button">Показать все рекомендации снова</button>
        </div>
      </div>
    ` : ''}

    <div class="settings-group">
      <div class="settings-label">экспорт и резервная копия</div>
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

    const resetTipsBtn = $('#resetTipsBtn', body);
    if (resetTipsBtn) {
      resetTipsBtn.addEventListener('click', () => {
        state.prefs = savePrefs({ dismissedCards: [], mutedMuscles: [] });
        closeSheet();
        renderCurrentView();
        showToast('Рекомендации возвращены', { tone: 'ok' });
      });
    }

    $('#exportJsonBtn', body).addEventListener('click', () => {
      downloadFile(`podhod-${todayISO()}.json`, exportToJSON(state.workouts), 'application/json');
      showToast('JSON скачан', { tone: 'ok' });
    });

    $('#exportMdBtn', body).addEventListener('click', () => {
      downloadFile(`Тренировки-${todayISO()}.md`, exportToMarkdown(state.workouts), 'text/markdown;charset=utf-8');
      showToast('Заметка .md скачана', { tone: 'ok' });
    });

    $('#importJsonInput', body).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const imported = parseImportedJSON(await file.text());
        state.workouts = saveWorkouts(imported);
        recompute();
        closeSheet();
        renderCurrentView();
        showToast(`Загружено: ${imported.length}`, { tone: 'ok' });
      } catch (err) {
        showToast(err.message || 'Ошибка файла');
      }
    });

    const tokenInput = $('#syncTokenInput', body);
    const gistInput = $('#syncGistInput', body);
    const statusText = $('#syncStatusText', body);

    $('#syncPushBtn', body).addEventListener('click', async () => {
      statusText.textContent = 'Отправка…';
      try {
        state.syncConfig = await pushToGist(state.workouts, {
          token: tokenInput.value.trim(),
          gistId: gistInput.value.trim(),
        });
        gistInput.value = state.syncConfig.gistId;
        statusText.textContent = `Сохранено · ID: ${state.syncConfig.gistId}`;
        showToast('Синхронизировано', { tone: 'ok' });
      } catch (err) {
        statusText.textContent = err.message;
      }
    });

    $('#syncPullBtn', body).addEventListener('click', async () => {
      const nextCfg = { token: tokenInput.value.trim(), gistId: gistInput.value.trim() };
      saveSyncConfig(nextCfg);
      statusText.textContent = 'Загрузка…';
      try {
        const { workouts, config } = await pullFromGist(nextCfg);
        state.syncConfig = config;
        state.workouts = saveWorkouts(workouts);
        recompute();
        closeSheet();
        renderCurrentView();
        showToast(`Загружено: ${workouts.length}`, { tone: 'ok' });
      } catch (err) {
        statusText.textContent = err.message;
      }
    });

    let armed = false;
    const resetBtn = $('#resetSeedBtn', body);
    resetBtn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        resetBtn.textContent = 'Нажми ещё раз';
        return;
      }
      state.workouts = resetToSeed();
      state.draft = null;
      state.editingWorkoutId = null;
      state.editingExIdx = null;
      recompute();
      closeSheet();
      updateChrome();
      navigate('home', { force: true });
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
  setTimeout(() => splash.classList.add('is-gone'), 440);
}
splash?.addEventListener('click', dismissSplash);
window.addEventListener('load', () => setTimeout(dismissSplash, 650));
setTimeout(dismissSplash, 1300);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
