// Умный парсер привычных строк из заметок (напр. «Жим лёжа 60кг 8, 8, 10», «Жим сидя 5бл 12, +1 10», «Бицепс 22,5кг 7, 7, 7», «Спина 25кг 10х4»)
import { EXERCISE_CATALOG, formatWeightCompact } from './catalog.js';

// Синонимы из заметок -> аккуратные названия (если совпало)
const ALIAS_MAP = new Map([
  ['жим лежа', 'Жим лёжа'],
  ['жим лёжа', 'Жим лёжа'],
  ['жим лежа гантели', 'Жим гантелей лёжа'],
  ['жим гантелей лежа', 'Жим гантелей лёжа'],
  ['жим гантелей лёжа', 'Жим гантелей лёжа'],
  ['жим ног сидя', 'Жим ногами сидя'],
  ['жим ногами сидя', 'Жим ногами сидя'],
  ['жим лежа ногами', 'Жим ногами лёжа'],
  ['жим ногами лежа', 'Жим ногами лёжа'],
  ['присед', 'Приседания'],
  ['приседания', 'Приседания'],
  ['разгибание ног лежа', 'Разгибание ног лёжа'],
  ['подтягивание на бицепс', 'Подтягивания на бицепс'],
  ['подтягивания на бицепс', 'Подтягивания на бицепс'],
  ['подтягивания на спину', 'Подтягивания'],
  ['жим сидя обр', 'Жим сидя обр. хват'],
  ['жим сидя обр.', 'Жим сидя обр. хват'],
  ['жим сидя обр хват', 'Жим сидя обр. хват'],
  ['жим сидя обр. хват', 'Жим сидя обр. хват'],
  ['жим обратным хватом', 'Жим сидя обр. хват'],
  ['жим грифа сидя', 'Жим сидя'],
  ['жим грифа сидя обр. хват', 'Жим сидя обр. хват'],
  ['жим сидя бицепс', 'Жим сидя обр. хват'],
  ['обр. тяга сидя', 'Жим сидя обр. хват'],
  ['спина', 'Тяга на спину'],
  ['перехват хвата', 'Перебор хвата'],
  ['смена хвата', 'Перебор хвата'],
  ['обр австралийские подтягивания', 'Австралийские подтягивания обр.'],
  ['негативные подтягивание', 'Негативные подтягивания'],
  ['подтягивание прямыми', 'Подтягивания прямыми'],
  ['обратные подтягивания', 'Подтягивания на бицепс'],
]);

function normalizeName(raw) {
  const clean = raw.replace(/\s+/g, ' ').replace(/[:—–-]+$/g, '').trim();
  if (!clean) return '';
  const low = clean.toLowerCase();
  if (ALIAS_MAP.has(low)) return ALIAS_MAP.get(low);
  const cat = EXERCISE_CATALOG.find(e => e.name.toLowerCase() === low);
  if (cat) return cat.name;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Парсит одну строку формата заметок в объект упражнения:
 * { name, unit: 'kg'|'bl'|'bw', sets: [{ weight, reps, done: true }] }
 */
export function parseExerciseLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('#')) return null;

  // Ищем начало числовой/весовой части (первое число или «+доп» после названия упражнения)
  // Важно не обрезать «на одной» — там нет цифр.
  const firstNumMatch = line.match(/(?:^|\s)(\d+(?:[.,]\d+)?\s*(?:кг|kg|блоков|блока|блок|локов|бл|блинов|блина)?|\+(?:1|доп))/i);
  if (!firstNumMatch) {
    // Только название без чисел
    const name = normalizeName(line);
    return name ? { name, unit: 'bw', sets: [] } : null;
  }

  const splitIdx = firstNumMatch.index;
  const rawName = line.slice(0, splitIdx).trim();
  const rest = line.slice(splitIdx).trim();
  const name = normalizeName(rawName);
  if (!name) return null;

  // Разбиваем остаток на токены: вес (кг / бл / +1 / +доп), повторения (10 или 10х4)
  // Нормализуем дробную запятую ТОЛЬКО когда вокруг неё нет пробелов и после неё вес-единица или .5 (напр. 22,5кг -> 22.5кг)
  let normalized = rest
    .replace(/(\d),(\d)\s*(кг|kg|бл|блок)/gi, '$1.$2$3')
    .replace(/(\d+(?:\.\d+)?)\s*(?:блоков|блока|блок|локов|блинов|блина|бл)\s*\+\s*(?:1|доп)/gi, (_, n) => `${Number(n) + 0.5}бл`)
    .replace(/(\d+)\s*\+\s*(?:1|доп)(?:\s*(?:блоков|блока|блок|локов|блинов|блина|бл))?/gi, '$1.5бл');

  // Токенизируем по запятым и пробелам, сохраняя склеенные единицы («60 кг» -> «60кг», «5 блоков» -> «5блоков»)
  normalized = normalized
    .replace(/(\d+(?:\.\d+)?)\s+(кг|kg|блоков|блока|блок|локов|блинов|блина|бл)(?=$|[\s,;+])/gi, '$1$2')
    .replace(/(\d+)\s*[xх×]\s*(\d+)/gi, '$1x$2');

  const rawTokens = normalized
    .split(/[\s,;]+/)
    .map(t => t.trim())
    .filter(Boolean);

  let unit = 'bw';
  let currentWeight = null;
  const sets = [];

  for (const tok of rawTokens) {
    // Вес в кг: 60кг, 22.5кг
    const kgM = tok.match(/^(\d+(?:\.\d+)?)(?:кг|kg)$/i);
    if (kgM) {
      unit = 'kg';
      currentWeight = Number(kgM[1]);
      continue;
    }

    // Вес в блоках: 5бл, 4.5бл, 6блоков
    const blM = tok.match(/^(\d+(?:\.\d+)?)(?:блоков|блока|блок|локов|блинов|блина|бл)$/i);
    if (blM) {
      unit = 'bl';
      currentWeight = Number(blM[1]);
      continue;
    }

    // Прибавка полблока: +1 или +доп (когда перед этим уже были блоки)
    if (/^\+(?:1|доп)$/i.test(tok)) {
      unit = 'bl';
      if (currentWeight !== null) {
        currentWeight = Math.floor(currentWeight) + 0.5;
      }
      continue;
    }

    // Формат «10x4» (10 повторений × 4 подхода)
    const multM = tok.match(/^(\d+)x(\d+)$/i);
    if (multM) {
      const reps = Number(multM[1]);
      const count = Math.min(20, Number(multM[2]));
      for (let i = 0; i < count; i++) {
        sets.push({ weight: unit === 'bw' ? null : currentWeight, reps, done: true });
      }
      continue;
    }

    // Просто число повторений (если сразу после веса в конце строки стоит «35кг», оно уже поймано выше)
    const repM = tok.match(/^(\d+)$/);
    if (repM) {
      const reps = Number(repM[1]);
      if (reps > 0) {
        sets.push({ weight: unit === 'bw' ? null : currentWeight, reps, done: true });
      }
    }
  }

  return {
    name,
    unit,
    sets,
  };
}

/**
 * Парсит многострочный текст (например, вставка целой тренировки из заметок)
 */
export function parseWorkoutText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const exercises = [];
  for (const line of lines) {
    const parsed = parseExerciseLine(line);
    if (parsed && parsed.name) {
      exercises.push(parsed);
    }
  }
  return exercises;
}

/**
 * Превращает структурированное упражнение обратно в короткую строку заметки
 * (для 1-тап редактирования и автоподстановки)
 */
export function exerciseToNoteLine(ex) {
  if (!ex) return '';
  if (!ex.sets || ex.sets.length === 0) return ex.name;
  if (ex.unit === 'bw') {
    return `${ex.name} ${ex.sets.map(s => s.reps).join(', ')}`;
  }
  const unitTxt = ex.unit === 'bl' ? 'бл' : 'кг';
  const chunks = [];
  let prevW = undefined;
  for (const st of ex.sets) {
    const wStr = st.weight !== null && st.weight !== undefined
      ? `${formatWeightCompact(st.weight, ex.unit)}${unitTxt}`
      : '';
    if (wStr !== prevW) {
      chunks.push(wStr ? `${wStr} ${st.reps}` : `${st.reps}`);
      prevW = wStr;
    } else {
      chunks[chunks.length - 1] += `, ${st.reps}`;
    }
  }
  return `${ex.name} ${chunks.join(', ')}`;
}
