// Хранилище: тренировки + черновик + скрытые рекомендации/мышцы + экспорт + GitHub Gist Sync
import { SEED_WORKOUTS } from './seedData.js';
import { exerciseToNoteLine } from './parser.js';

const KEY_DATA = 'podhod_workouts_v1';
const KEY_DRAFT = 'podhod_draft_v2';
const KEY_SYNC = 'podhod_sync_v1';
const KEY_CUSTOM = 'podhod_custom_ex_v1';
const KEY_PREFS = 'podhod_prefs_v1';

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
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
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
  if (!draft) localStorage.removeItem(KEY_DRAFT);
  else localStorage.setItem(KEY_DRAFT, JSON.stringify(draft));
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

// Настройки скрытых рекомендаций и скрытых групп мышц
export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY_PREFS);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        dismissedCards: Array.isArray(p.dismissedCards) ? p.dismissedCards : [],
        mutedMuscles: Array.isArray(p.mutedMuscles) ? p.mutedMuscles : [],
      };
    }
  } catch {}
  return { dismissedCards: [], mutedMuscles: [] };
}

export function savePrefs(prefs) {
  localStorage.setItem(KEY_PREFS, JSON.stringify(prefs));
  return prefs;
}

// Экспорт в JSON и в привычный формат заметки .md
export function exportToJSON(workouts) {
  return JSON.stringify({
    app: 'podhod',
    version: 2,
    exportedAt: new Date().toISOString(),
    workouts,
  }, null, 2);
}

export function exportToMarkdown(workouts) {
  const sorted = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map(w => {
    const [y, m, d] = w.date.split('-');
    const header = `# Тренировка ${Number(d)}.${m}.${y.slice(2)}`;
    const lines = w.exercises.map(ex => exerciseToNoteLine(ex));
    return [header, ...lines].join('\n');
  }).join('\n\n');
}

export function parseImportedJSON(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data.workouts;
  if (!Array.isArray(list)) throw new Error('Неверный формат файла');
  const valid = list.filter(w => w && typeof w.date === 'string' && Array.isArray(w.exercises));
  if (valid.length === 0) throw new Error('В файле нет тренировок');
  return valid;
}

// Облачная синхронизация через приватный GitHub Gist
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
    files: { 'podhod-workouts.json': { content: exportToJSON(workouts) } },
  };
  const url = gistId ? `https://api.github.com/gists/${gistId}` : 'https://api.github.com/gists';
  const res = await fetch(url, {
    method: gistId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Ошибка GitHub (${res.status})`);
  const json = await res.json();
  const nextCfg = { token, gistId: json.id, lastSyncedAt: new Date().toISOString() };
  saveSyncConfig(nextCfg);
  return nextCfg;
}

export async function pullFromGist(config) {
  const { token, gistId } = config;
  if (!token || !gistId) throw new Error('Укажите Token и Gist ID');
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`Ошибка GitHub (${res.status})`);
  const json = await res.json();
  const file = json.files && json.files['podhod-workouts.json'];
  if (!file || !file.content) throw new Error('Файл не найден в Gist');
  const workouts = parseImportedJSON(file.content);
  const nextCfg = { ...config, lastSyncedAt: new Date().toISOString() };
  saveSyncConfig(nextCfg);
  return { workouts, config: nextCfg };
}
