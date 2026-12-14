// Хранилище данных: localStorage + черновик активной тренировки + экспорт/импорт + GitHub Gist Sync
import { SEED_WORKOUTS } from './seedData.js';
import { formatWeightCompact } from './catalog.js';

const KEY_DATA = 'podhod_workouts_v1';
const KEY_DRAFT = 'podhod_draft_v1';
const KEY_SYNC = 'podhod_sync_v1';
const KEY_CUSTOM = 'podhod_custom_ex_v1';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function loadWorkouts() {
  try {
    const raw = localStorage.getItem(KEY_DATA);
    if (!raw) {
      const seeded = clone(SEED_WORKOUTS);
      saveWorkouts(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch (e) {
    console.warn('loadWorkouts fallback to seed:', e);
  }
  const seeded = clone(SEED_WORKOUTS);
  saveWorkouts(seeded);
  return seeded;
}

export function saveWorkouts(workouts) {
  const sorted = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  localStorage.setItem(KEY_DATA, JSON.stringify(sorted));
  return sorted;
}

export function resetToSeed() {
  const seeded = clone(SEED_WORKOUTS);
  saveWorkouts(seeded);
  clearDraft();
  return seeded;
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(KEY_DRAFT);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveDraft(draft) {
  if (!draft) {
    localStorage.removeItem(KEY_DRAFT);
  } else {
    localStorage.setItem(KEY_DRAFT, JSON.stringify(draft));
  }
}

export function clearDraft() {
  localStorage.removeItem(KEY_DRAFT);
}

export function loadCustomCatalog() {
  try {
    const raw = localStorage.getItem(KEY_CUSTOM);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCustomExercise(ex) {
  const list = loadCustomCatalog();
  if (!list.some(item => item.name.toLowerCase() === ex.name.toLowerCase())) {
    list.push(ex);
    localStorage.setItem(KEY_CUSTOM, JSON.stringify(list));
  }
  return list;
}

// ==========================================================================
// Экспорт в JSON и в привычный Markdown-формат заметки
// ==========================================================================
export function exportToJSON(workouts) {
  return JSON.stringify({
    app: 'podhod',
    version: 1,
    exportedAt: new Date().toISOString(),
    workouts,
  }, null, 2);
}

export function exportToMarkdown(workouts) {
  const sorted = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map(w => {
    const [y, m, d] = w.date.split('-');
    const header = `# Тренировка ${Number(d)}.${m}.${y.slice(2)}`;
    const lines = w.exercises.map(ex => {
      if (!ex.sets || ex.sets.length === 0) return ex.name;
      if (ex.unit === 'bw') {
        return `${ex.name} ${ex.sets.map(s => s.reps).join(', ')}`;
      }
      const unitTxt = ex.unit === 'bl' ? 'бл' : 'кг';
      // Группируем идущие подряд сеты с одинаковым весом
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
    });
    return [header, ...lines].join('\n');
  }).join('\n\n');
}

export function parseImportedJSON(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data.workouts;
  if (!Array.isArray(list)) throw new Error('Неверный формат файла');
  const valid = list.filter(w => w && typeof w.date === 'string' && Array.isArray(w.exercises));
  if (valid.length === 0) throw new Error('В файле не найдено тренировок');
  return valid;
}

// ==========================================================================
// Опциональная облачная синхронизация iPhone <-> MacBook через приватный GitHub Gist
// ==========================================================================
export function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(KEY_SYNC);
    return raw ? JSON.parse(raw) : { token: '', gistId: '', lastSyncedAt: null };
  } catch {
    return { token: '', gistId: '', lastSyncedAt: null };
  }
}

export function saveSyncConfig(cfg) {
  localStorage.setItem(KEY_SYNC, JSON.stringify(cfg));
}

export async function pushToGist(workouts, config) {
  const { token, gistId } = config;
  if (!token) throw new Error('Укажите GitHub Token');
  const payload = {
    description: 'ПОДХОД — синхронизация тренировок',
    public: false,
    files: {
      'podhod-workouts.json': {
        content: exportToJSON(workouts),
      },
    },
  };

  const url = gistId
    ? `https://api.github.com/gists/${gistId}`
    : 'https://api.github.com/gists';
  const method = gistId ? 'PATCH' : 'POST';

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Ошибка GitHub (${res.status}): ${errText.slice(0, 80)}`);
  }

  const json = await res.json();
  const nextCfg = {
    token,
    gistId: json.id,
    lastSyncedAt: new Date().toISOString(),
  };
  saveSyncConfig(nextCfg);
  return nextCfg;
}

export async function pullFromGist(config) {
  const { token, gistId } = config;
  if (!token || !gistId) throw new Error('Укажите Token и Gist ID');

  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
    },
  });

  if (!res.ok) throw new Error(`Ошибка GitHub (${res.status})`);
  const json = await res.json();
  const file = json.files && json.files['podhod-workouts.json'];
  if (!file || !file.content) throw new Error('Файл podhod-workouts.json не найден в Gist');
  const workouts = parseImportedJSON(file.content);
  const nextCfg = { ...config, lastSyncedAt: new Date().toISOString() };
  saveSyncConfig(nextCfg);
  return { workouts, config: nextCfg };
}
