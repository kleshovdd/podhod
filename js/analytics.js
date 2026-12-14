// Аналитика тренировок: рекорды (PR), прогрессия, баланс мышц, мотивационные инсайты
import { MUSCLE_GROUPS, getExerciseMeta, formatWeight, MOTIVATIONAL_PHRASES } from './catalog.js';

const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
const MONTHS_NOM = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];
const MONTHS_SHORT = [
  'янв', 'фев', 'мар', 'апр', 'май', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек',
];

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function daysBetween(isoA, isoB) {
  const a = parseDateISO(isoA);
  const b = parseDateISO(isoB);
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function formatDateLong(iso, includeYear = false) {
  const [y, m, d] = iso.split('-').map(Number);
  const base = `${d} ${MONTHS_GEN[m - 1]}`;
  return includeYear ? `${base} ${y}` : base;
}

export function formatDateShort(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

export function formatMonthHeading(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `${MONTHS_NOM[m - 1]} ${y}`;
}

export function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}

export function formatDaysAgo(days) {
  if (days <= 0) return 'сегодня';
  if (days === 1) return 'вчера';
  return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`;
}

// Вспомогательная метрика для одного подхода (для сравнения рекордов)
// Разделяем серии по единицам (kg, bl, bw), чтобы «Приседания 60 кг» и «Приседания свой вес 100» не смешивались!
export function exerciseSeriesKey(name, unit) {
  return `${name.trim().toLowerCase()}__${unit}`;
}

// Сравнение сета для определения PR:
// - для kg/bl: сначала макс вес, при равном весе — больше повторений; также учитываем расчётный 1ПМ (Epley)
// - для bw: максимум повторений в одном подходе (или суммарно при одиночном челлендж-подходе)
function scoreSet(set, unit) {
  if (set.totalOnly) return null;
  const reps = Number(set.reps) || 0;
  if (reps <= 0) return null;
  if (unit === 'bw') {
    return { primary: reps, secondary: reps, weight: null, reps };
  }
  const weight = Number(set.weight);
  if (!weight || weight <= 0) return null;
  const e1rm = weight * (1 + Math.min(reps, 20) / 30);
  return { primary: weight, secondary: reps, e1rm, weight, reps };
}

function isBetterScore(curr, best, unit) {
  if (!curr) return false;
  if (!best) return true;
  if (unit === 'bw') {
    return curr.primary > best.primary;
  }
  if (curr.primary > best.primary) return true;
  if (curr.primary === best.primary && curr.secondary > best.secondary) return true;
  return false;
}

// Главный хронологический проход: вычисляет ВСЕ рекорды (PR), улучшения по повторениям и историю по каждому упражнению
export function analyzeWorkouts(workouts, customCatalog = []) {
  const sorted = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  const bestByKey = new Map();
  const prevByKey = new Map();
  const seriesMap = new Map();
  const workoutPrMap = new Map(); // workoutId -> array of PR/progress badges
  const prTimeline = [];

  sorted.forEach((w, idx) => {
    const workoutNum = idx + 1;
    const prs = [];

    for (const ex of w.exercises) {
      const validSets = (ex.sets || []).filter(s => (Number(s.reps) || 0) > 0);
      if (validSets.length === 0) continue;

      const key = exerciseSeriesKey(ex.name, ex.unit);
      const prevBest = bestByKey.get(key) || null;
      const prevSession = prevByKey.get(key) || null;

      // Находим лучший подход в этой тренировке
      let sessionBest = null;
      let totalReps = 0;
      let totalVolume = 0;
      for (const st of validSets) {
        const reps = Number(st.reps) || 0;
        const wt = Number(st.weight) || 0;
        totalReps += reps;
        if (ex.unit !== 'bw' && wt > 0) totalVolume += wt * reps;
        const sc = scoreSet(st, ex.unit);
        if (isBetterScore(sc, sessionBest, ex.unit)) {
          sessionBest = sc;
        }
      }

      const sessionObj = {
        workoutId: w.id,
        workoutNum,
        date: w.date,
        name: ex.name,
        unit: ex.unit,
        sets: validSets,
        totalReps,
        totalVolume,
        bestWeight: sessionBest ? sessionBest.weight : null,
        bestReps: sessionBest ? sessionBest.reps : 0,
        e1rm: sessionBest && sessionBest.e1rm ? Math.round(sessionBest.e1rm * 10) / 10 : null,
        isPR: false,
        prReason: '',
        deltaVsPrev: null,
      };

      // Сравнение с предыдущей тренировкой этого же упражнения
      if (prevSession && sessionBest) {
        if (ex.unit === 'bw') {
          const diffReps = totalReps - prevSession.totalReps;
          const diffMax = sessionBest.reps - prevSession.bestReps;
          if (diffMax > 0) sessionObj.deltaVsPrev = `+${diffMax} повт`;
          else if (diffReps > 0) sessionObj.deltaVsPrev = `+${diffReps} всего`;
          else if (diffMax < 0) sessionObj.deltaVsPrev = `${diffMax} повт`;
        } else if (sessionBest.weight && prevSession.bestWeight) {
          const diffW = Math.round((sessionBest.weight - prevSession.bestWeight) * 10) / 10;
          if (diffW > 0) {
            sessionObj.deltaVsPrev = `+${String(diffW).replace('.', ',')} ${ex.unit === 'bl' ? 'бл' : 'кг'}`;
          } else if (diffW === 0) {
            const diffR = totalReps - prevSession.totalReps;
            if (diffR !== 0) sessionObj.deltaVsPrev = `${diffR > 0 ? '+' : ''}${diffR} повт`;
          } else {
            sessionObj.deltaVsPrev = `${String(diffW).replace('.', ',')} ${ex.unit === 'bl' ? 'бл' : 'кг'}`;
          }
        }
      }

      // Проверка на абсолютный личный рекорд (только если упражнение уже встречалось раньше!)
      if (prevBest && sessionBest && isBetterScore(sessionBest, prevBest, ex.unit)) {
        sessionObj.isPR = true;
        let reason = '';
        let valueLabel = '';
        if (ex.unit === 'bw') {
          const diff = sessionBest.reps - prevBest.reps;
          reason = `+${diff} ${plural(diff, 'повторение', 'повторения', 'повторений')} к рекорду`;
          valueLabel = `${sessionBest.reps} повт`;
        } else {
          const wDiff = Math.round((sessionBest.weight - prevBest.weight) * 10) / 10;
          valueLabel = `${formatWeight(sessionBest.weight, ex.unit)} × ${sessionBest.reps}`;
          if (wDiff > 0) {
            reason = `+${String(wDiff).replace('.', ',')} ${ex.unit === 'bl' ? 'бл' : 'кг'} к максимуму`;
          } else {
            const rDiff = sessionBest.reps - prevBest.reps;
            reason = `+${rDiff} ${plural(rDiff, 'повторение', 'повторения', 'повторений')} на ${formatWeight(sessionBest.weight, ex.unit)}`;
          }
        }
        sessionObj.prReason = reason;
        const prEvent = {
          workoutId: w.id,
          workoutNum,
          date: w.date,
          exercise: ex.name,
          unit: ex.unit,
          valueLabel,
          reason,
        };
        prs.push(prEvent);
        prTimeline.push(prEvent);
      }

      if (sessionBest && isBetterScore(sessionBest, prevBest, ex.unit)) {
        bestByKey.set(key, { ...sessionBest, date: w.date, workoutNum });
      }
      prevByKey.set(key, sessionObj);

      if (!seriesMap.has(key)) {
        seriesMap.set(key, {
          key,
          name: ex.name,
          unit: ex.unit,
          meta: getExerciseMeta(ex.name, customCatalog),
          sessions: [],
        });
      }
      seriesMap.get(key).sessions.push(sessionObj);
    }

    workoutPrMap.set(w.id, prs);
  });

  // Общие KPI
  let totalSets = 0;
  let totalRepsAll = 0;
  let totalTonnageKg = 0;
  for (const w of sorted) {
    for (const ex of w.exercises) {
      for (const st of ex.sets || []) {
        const reps = Number(st.reps) || 0;
        if (reps <= 0) continue;
        totalSets += 1;
        totalRepsAll += reps;
        if (ex.unit === 'kg' && st.weight) {
          totalTonnageKg += st.weight * reps;
        }
      }
    }
  }

  return {
    sorted,
    bestByKey,
    prevByKey,
    seriesMap,
    workoutPrMap,
    prTimeline: prTimeline.reverse(),
    totals: {
      workouts: sorted.length,
      sets: totalSets,
      reps: totalRepsAll,
      tonnageKg: Math.round(totalTonnageKg),
    },
  };
}

// ==========================================================================
// Анализ баланса групп мышц («какие группы мышц мне не хватает делать»)
// ==========================================================================
export function analyzeMuscleBalance(workouts, periodDays = 30, customCatalog = []) {
  const refDate = todayISO();
  const sorted = [...workouts].sort((a, b) => a.date.localeCompare(b.date));

  const stats = {};
  for (const m of MUSCLE_GROUPS) {
    stats[m.id] = {
      ...m,
      sets: 0,
      primarySets: 0,
      secondarySets: 0,
      lastDate: null,
      lastPrimaryDate: null,
      daysSince: 999,
      daysSincePrimary: 999,
      exercises: new Set(),
    };
  }

  for (const w of sorted) {
    const age = daysBetween(w.date, refDate);
    const inPeriod = periodDays === 0 || (age >= 0 && age <= periodDays);

    for (const ex of w.exercises) {
      const setCount = (ex.sets || []).filter(s => (Number(s.reps) || 0) > 0).length;
      if (setCount === 0) continue;
      const meta = getExerciseMeta(ex.name, customCatalog);

      if (stats[meta.primary]) {
        const st = stats[meta.primary];
        if (!st.lastDate || w.date > st.lastDate) st.lastDate = w.date;
        if (!st.lastPrimaryDate || w.date > st.lastPrimaryDate) st.lastPrimaryDate = w.date;
        if (inPeriod) {
          st.primarySets += setCount;
          st.sets += setCount;
          st.exercises.add(ex.name);
        }
      }
      for (const sec of meta.secondary || []) {
        if (stats[sec]) {
          const st = stats[sec];
          // Вторичная нагрузка учитывается как 0.5 подхода (научный стандарт расчёта объёма)
          if (!st.lastDate || w.date > st.lastDate) st.lastDate = w.date;
          if (inPeriod) {
            st.secondarySets += setCount * 0.5;
            st.sets += setCount * 0.5;
          }
        }
      }
    }
  }

  const list = Object.values(stats).map(st => {
    const daysSince = st.lastDate ? Math.max(0, daysBetween(st.lastDate, refDate)) : 999;
    const daysSincePrimary = st.lastPrimaryDate ? Math.max(0, daysBetween(st.lastPrimaryDate, refDate)) : 999;
    const roundedSets = Math.round(st.sets * 10) / 10;
    // Целевой объём на выбранный период (неделя * недель в периоде, мягкая норма для любителя)
    const weeks = periodDays === 0 ? 12 : Math.max(1, periodDays / 7);
    const target = Math.max(4, Math.round(st.targetSetsPerWeek * weeks * 0.55));
    const ratio = Math.min(1, roundedSets / target);

    // Статус: 'bad' (не хватает), 'mid' (можно добавить), 'ok' (в тонусе)
    let status = 'ok';
    if (periodDays === 0) {
      if (st.primarySets < 8 || daysSincePrimary > 45) status = 'bad';
      else if (daysSincePrimary > 14) status = 'mid';
    } else {
      if (roundedSets === 0 || (st.primarySets === 0 && daysSincePrimary > 21) || ratio < 0.25) {
        status = 'bad';
      } else if (ratio < 0.6 || daysSincePrimary > 14) {
        status = 'mid';
      }
    }

    // Свежесть для верхних мини-индикаторов на главном экране (по прямой нагрузке!)
    const freshness = daysSincePrimary <= 4 ? 1
      : daysSincePrimary <= 8 ? 0.8
      : daysSincePrimary <= 14 ? 0.6
      : daysSincePrimary <= 30 ? 0.38
      : 0.16;

    return {
      ...st,
      sets: roundedSets,
      daysSince,
      daysSincePrimary,
      target,
      ratio,
      freshness,
      status,
      exercises: Array.from(st.exercises),
    };
  });

  // Максимум сетов для пропорциональной шкалы полосок
  const maxSets = Math.max(1, ...list.map(x => x.sets));
  list.forEach(item => {
    item.barPct = item.sets === 0 ? 4 : Math.max(10, Math.round((item.sets / maxSets) * 100));
  });

  return list;
}

// ==========================================================================
// Месячная активность для графика ритма
// ==========================================================================
export function getMonthlyRhythm(workouts) {
  const counts = new Map();
  for (const w of workouts) {
    const ym = w.date.slice(0, 7); // YYYY-MM
    counts.set(ym, (counts.get(ym) || 0) + 1);
  }
  if (counts.size === 0) return [];
  const keys = Array.from(counts.keys()).sort();
  const [startY, startM] = keys[0].split('-').map(Number);
  const [endY, endM] = keys[keys.length - 1].split('-').map(Number);

  const months = [];
  let y = startY;
  let m = startM;
  while (y < endY || (y === endY && m <= endM)) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    months.push({
      ym,
      label: MONTHS_SHORT[m - 1],
      year: y,
      count: counts.get(ym) || 0,
    });
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return months.slice(-12); // Последние 12 месяцев для читаемости без перегруза
}

// ==========================================================================
// Генератор спокойных карточек для Главной (похвала + лёгкие рекомендации,
// любую карточку можно смахнуть и скрыть)
// ==========================================================================
export function buildHomeInsights(analysis, muscleBalance, prefs = { dismissedCards: [], mutedMuscles: [] }) {
  const dismissed = new Set(prefs.dismissedCards || []);
  const muted = new Set(prefs.mutedMuscles || []);
  const cards = [];
  const today = todayISO();
  const lastW = analysis.sorted[analysis.sorted.length - 1];
  const daysAgo = lastW ? Math.max(0, daysBetween(lastW.date, today)) : null;

  // 1. Свежий личный рекорд (живая короткая похвала, без повторов слов)
  if (analysis.prTimeline.length > 0) {
    const pr = analysis.prTimeline[0];
    const shortReason = pr.reason.replace(/ к (максимуму|рекорду)$/, '');
    cards.push({
      id: `pr:${pr.workoutId}:${pr.exercise}`,
      tone: 'ok',
      label: formatDateLong(pr.date),
      text: `${pr.exercise} — ${pr.valueLabel}. Новый рекорд (${shortReason}).`,
      sub: 'Хороший прогресс.',
    });
  }

  // 2. Мягкие индивидуальные рекомендации по группам мышц (каждую можно скрыть отдельно!)
  const lagging = muscleBalance
    .filter(m => m.status === 'bad' && !muted.has(m.id))
    .sort((a, b) => b.daysSincePrimary - a.daysSincePrimary);

  for (const m of lagging) {
    const daysText = m.daysSincePrimary >= 900
      ? 'ещё не попадали в запись'
      : `не было в записях ${m.daysSincePrimary} ${plural(m.daysSincePrimary, 'день', 'дня', 'дней')}`;
    cards.push({
      id: `muscle:${m.id}`,
      muscleId: m.id,
      tone: 'neutral',
      label: 'на заметку',
      text: `${m.name} — ${daysText}.`,
      sub: 'Если сейчас не в фокусе — просто смахни.',
    });
  }

  // 3. Предыдущий заметный рекорд
  if (analysis.prTimeline.length > 1) {
    const pr2 = analysis.prTimeline[1];
    cards.push({
      id: `pr:${pr2.workoutId}:${pr2.exercise}`,
      tone: 'ok',
      label: formatDateLong(pr2.date),
      text: `${pr2.exercise} — ${pr2.valueLabel} (${pr2.reason}).`,
      sub: `Тренировка #${pr2.workoutNum}.`,
    });
  }

  // 4. Спокойный статус ритма
  if (daysAgo !== null) {
    const thisMonthPrefix = today.slice(0, 7);
    const monthCount = analysis.sorted.filter(w => w.date.startsWith(thisMonthPrefix)).length;
    cards.push({
      id: `rhythm:${lastW.id}`,
      tone: 'neutral',
      label: 'ритм',
      text: monthCount > 0
        ? `В этом месяце уже ${monthCount} ${plural(monthCount, 'тренировка', 'тренировки', 'тренировок')}, последняя — ${formatDaysAgo(daysAgo)}.`
        : `Последняя тренировка была ${formatDateLong(lastW.date)}.`,
      sub: daysAgo >= 3 ? 'Мышцы уже восстановились.' : 'Отличный темп.',
    });
  }

  return cards.filter(c => !dismissed.has(c.id));
}

// Проверка в реальном времени во время тренировки: бьёт ли подход текущий рекорд?
export function checkLiveSetPR(exerciseName, unit, set, bestByKey) {
  const key = exerciseSeriesKey(exerciseName, unit);
  const prevBest = bestByKey.get(key);
  if (!prevBest) return false;
  const sc = scoreSet(set, unit);
  return isBetterScore(sc, prevBest, unit);
}

// Получить последний результат упражнения (для мгновенного автозаполнения при добавлении в тренировку!)
export function getLastExerciseData(exerciseName, workouts) {
  const target = exerciseName.trim().toLowerCase();
  const sorted = [...workouts].sort((a, b) => b.date.localeCompare(a.date));
  for (const w of sorted) {
    const found = w.exercises.find(e => e.name.trim().toLowerCase() === target && e.sets && e.sets.length > 0);
    if (found) {
      return { date: w.date, exercise: found };
    }
  }
  return null;
}
