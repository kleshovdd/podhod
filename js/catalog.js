// Каталог групп мышц и упражнений для приложения «ПОДХОД»

export const MUSCLE_GROUPS = [
  { id: 'back', name: 'Спина', short: 'Спина', targetSetsPerWeek: 10 },
  { id: 'chest', name: 'Грудь', short: 'Грудь', targetSetsPerWeek: 10 },
  { id: 'legs', name: 'Ноги', short: 'Ноги', targetSetsPerWeek: 10 },
  { id: 'shoulders', name: 'Плечи', short: 'Плечи', targetSetsPerWeek: 8 },
  { id: 'biceps', name: 'Бицепс', short: 'Бицепс', targetSetsPerWeek: 6 },
  { id: 'triceps', name: 'Трицепс', short: 'Трицепс', targetSetsPerWeek: 6 },
  { id: 'core', name: 'Пресс', short: 'Пресс', targetSetsPerWeek: 6 },
];

export const MUSCLE_MAP = Object.fromEntries(MUSCLE_GROUPS.map(m => [m.id, m]));

// Единицы измерения:
// 'kg' — килограммы (шаг 2.5)
// 'bl' — блоки тренажёра (шаг 0.5, отображается как «4+1» для .5)
// 'bw' — свой вес (без отягощения)
export const UNITS = {
  kg: { id: 'kg', label: 'кг', step: 2.5 },
  bl: { id: 'bl', label: 'бл', step: 0.5 },
  bw: { id: 'bw', label: 'свой вес', step: 0 },
};

export const EXERCISE_CATALOG = [
  // Спина
  { id: 'pullups', name: 'Подтягивания', defaultUnit: 'bw', primary: 'back', secondary: ['biceps'] },
  { id: 'seated-pulldown', name: 'Жим сидя', defaultUnit: 'bl', primary: 'back', secondary: ['biceps'] },
  { id: 'seated-pulldown-rev', name: 'Жим сидя обр. хват', defaultUnit: 'bl', primary: 'back', secondary: ['biceps'] },
  { id: 'back-row', name: 'Тяга на спину', defaultUnit: 'kg', primary: 'back', secondary: ['biceps'] },
  { id: 'hyperextension', name: 'Гиперэкстензия', defaultUnit: 'kg', primary: 'back', secondary: ['legs'] },
  { id: 'aus-pullups-rev', name: 'Австралийские подтягивания обр.', defaultUnit: 'bw', primary: 'back', secondary: ['biceps'] },
  { id: 'neg-pullups', name: 'Негативные подтягивания', defaultUnit: 'bw', primary: 'back', secondary: ['biceps'] },
  { id: 'grip-switch', name: 'Перебор хвата', defaultUnit: 'bw', primary: 'back', secondary: ['biceps'] },
  { id: 'archer-pullups', name: 'Подтягивания к руке', defaultUnit: 'bw', primary: 'back', secondary: ['biceps'] },
  { id: 'straight-pullups', name: 'Подтягивания прямыми', defaultUnit: 'bw', primary: 'back', secondary: ['core'] },

  // Грудь
  { id: 'bench-press', name: 'Жим лёжа', defaultUnit: 'kg', primary: 'chest', secondary: ['triceps', 'shoulders'] },
  { id: 'db-bench', name: 'Жим гантелей лёжа', defaultUnit: 'kg', primary: 'chest', secondary: ['triceps', 'shoulders'] },
  { id: 'db-incline', name: 'Жим гантелей на наклоне', defaultUnit: 'kg', primary: 'chest', secondary: ['shoulders', 'triceps'] },
  { id: 'dips', name: 'Брусья', defaultUnit: 'bw', primary: 'chest', secondary: ['triceps', 'shoulders'] },
  { id: 'pushups', name: 'Отжимания', defaultUnit: 'bw', primary: 'chest', secondary: ['triceps', 'shoulders'] },

  // Ноги
  { id: 'squats', name: 'Приседания', defaultUnit: 'kg', primary: 'legs', secondary: ['core'] },
  { id: 'pistol-squats', name: 'Приседания на одной', defaultUnit: 'bw', primary: 'legs', secondary: ['core'] },
  { id: 'leg-press-seated', name: 'Жим ногами сидя', defaultUnit: 'kg', primary: 'legs', secondary: [] },
  { id: 'leg-press-lying', name: 'Жим ногами лёжа', defaultUnit: 'kg', primary: 'legs', secondary: [] },
  { id: 'leg-ext-lying', name: 'Разгибание ног лёжа', defaultUnit: 'kg', primary: 'legs', secondary: [] },
  { id: 'rdl', name: 'Румынская тяга', defaultUnit: 'kg', primary: 'legs', secondary: ['back'], suggested: true },
  { id: 'leg-curl', name: 'Сгибание ног лёжа', defaultUnit: 'kg', primary: 'legs', secondary: [], suggested: true },
  { id: 'calf-raise', name: 'Подъём на носки', defaultUnit: 'kg', primary: 'legs', secondary: [], suggested: true },

  // Плечи
  { id: 'db-ohp', name: 'Жим гантелей над головой', defaultUnit: 'kg', primary: 'shoulders', secondary: ['triceps'] },
  { id: 'lat-raise', name: 'Махи гантелями в стороны', defaultUnit: 'kg', primary: 'shoulders', secondary: [], suggested: true },
  { id: 'face-pull', name: 'Тяга к лицу в блоке', defaultUnit: 'bl', primary: 'shoulders', secondary: ['back'], suggested: true },
  { id: 'rear-delt', name: 'Разведение на заднюю дельту', defaultUnit: 'kg', primary: 'shoulders', secondary: ['back'], suggested: true },

  // Бицепс
  { id: 'biceps', name: 'Бицепс', defaultUnit: 'kg', primary: 'biceps', secondary: [] },
  { id: 'chinups-biceps', name: 'Подтягивания на бицепс', defaultUnit: 'bw', primary: 'biceps', secondary: ['back'] },
  { id: 'hammer-curls', name: 'Молотки с гантелями', defaultUnit: 'kg', primary: 'biceps', secondary: [], suggested: true },

  // Трицепс
  { id: 'triceps', name: 'Трицепс', defaultUnit: 'kg', primary: 'triceps', secondary: [] },
  { id: 'oh-tricep-ext', name: 'Разгибание гантели из-за головы', defaultUnit: 'kg', primary: 'triceps', secondary: [] },
  { id: 'bench-dips', name: 'Обратные отжимания', defaultUnit: 'bw', primary: 'triceps', secondary: ['shoulders'] },
  { id: 'cable-pushdown', name: 'Разгибание на трицепс в блоке', defaultUnit: 'bl', primary: 'triceps', secondary: [], suggested: true },

  // Пресс
  { id: 'abs', name: 'Пресс', defaultUnit: 'bw', primary: 'core', secondary: [] },
  { id: 'hanging-leg-raise', name: 'Подъём ног в висе', defaultUnit: 'bw', primary: 'core', secondary: [], suggested: true },
  { id: 'cable-crunch', name: 'Скручивания в блоке', defaultUnit: 'bl', primary: 'core', secondary: [], suggested: true },
];

export const CATALOG_BY_NAME = Object.fromEntries(
  EXERCISE_CATALOG.map(e => [e.name.toLowerCase(), e])
);

export function getExerciseMeta(name, customCatalog = []) {
  const key = (name || '').trim().toLowerCase();
  const custom = customCatalog.find(e => e.name.toLowerCase() === key);
  if (custom) return custom;
  if (CATALOG_BY_NAME[key]) return CATALOG_BY_NAME[key];
  // Эвристика для новых пользовательских упражнений
  if (/плеч|дельт|мах|армейск|над голов/.test(key)) return { name, defaultUnit: 'kg', primary: 'shoulders', secondary: [] };
  if (/пресс|скруч|планк|ролик/.test(key)) return { name, defaultUnit: 'bw', primary: 'core', secondary: [] };
  if (/ног|присед|выпад|икр|бедр|ягодиц/.test(key)) return { name, defaultUnit: 'kg', primary: 'legs', secondary: [] };
  if (/бицепс|молот/.test(key)) return { name, defaultUnit: 'kg', primary: 'biceps', secondary: [] };
  if (/трицепс|француз/.test(key)) return { name, defaultUnit: 'kg', primary: 'triceps', secondary: [] };
  if (/жим|груд|брусь|отжим|развод|кроссовер/.test(key)) return { name, defaultUnit: 'kg', primary: 'chest', secondary: ['triceps'] };
  if (/тяг|спин|подтяг|гиперэкст|широч/.test(key)) return { name, defaultUnit: 'kg', primary: 'back', secondary: ['biceps'] };
  return { name, defaultUnit: 'kg', primary: 'back', secondary: [] };
}

export function formatWeight(weight, unit) {
  if (unit === 'bw' || weight === null || weight === undefined || weight === 0) {
    return unit === 'bw' ? 'свой вес' : '—';
  }
  if (unit === 'bl') {
    const whole = Math.floor(weight);
    const hasHalf = Math.abs(weight - whole - 0.5) < 0.01;
    return hasHalf ? `${whole}+1 бл` : `${weight} бл`;
  }
  const formatted = Number.isInteger(weight) ? String(weight) : String(weight).replace('.', ',');
  return `${formatted} кг`;
}

export function formatWeightCompact(weight, unit) {
  if (unit === 'bw' || weight === null || weight === undefined || weight === 0) {
    return '';
  }
  if (unit === 'bl') {
    const whole = Math.floor(weight);
    const hasHalf = Math.abs(weight - whole - 0.5) < 0.01;
    return hasHalf ? `${whole}+1` : `${weight}`;
  }
  return Number.isInteger(weight) ? String(weight) : String(weight).replace('.', ',');
}

export const MOTIVATIONAL_PHRASES = {
  pr: [
    'Цифры не врут — форма растёт.',
    'Планка сдвинулась вверх. Так и работает система.',
    'Ещё один шаг выше прошлой версии себя.',
    'Стабильность превращается в силу.',
    'Чистая работа. Рекорд зафиксирован.',
  ],
  comeback: [
    'Главное — войти в зал и сделать первый подход.',
    'Один честный подход запускает всю серию.',
    'Возвращение в ритм важнее идеального веса.',
    'Начни с базы — тело всё помнит.',
  ],
  steady: [
    'Ритм держится. Каждый подход складывается в результат.',
    'Без лишнего шума — просто системный прогресс.',
    'Дисциплина выигрывает там, где мотивация устаёт.',
    'Хороший темп. Закрой слабую группу — и баланс идеален.',
  ],
  gap: [
    'Слабое звено держит весь прогресс. Самое время закрыть пробел.',
    'Сбалансированное тело растёт быстрее и без травм.',
    'Добавь 3 подхода на отстающую группу — этого уже достаточно.',
  ],
};
