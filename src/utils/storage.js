/**
 * Безопасная работа с localStorage: любые ошибки (приватный режим, переполнение,
 * повреждённые данные) не должны ронять приложение.
 * Глобальные настройки хранятся на сервере; локально — выбранный бланк,
 * черновики рисунков, кэш последнего состояния сервера и токен админ-панели.
 */

export const STORAGE = {
  SCHEDULE: 'exam.v4.schedule',
  SELECTED: 'exam.v3.selectedSample',
  STROKES_PREFIX: 'exam.v3.strokes.',
  STATE_CACHE: 'exam.v4.stateCache',
  ADMIN_TOKEN: 'exam.v4.adminToken',
  TIME_BOARD_AUTO: 'exam.v4.timeBoardAuto',
  LOCAL_EDITS: 'exam.v4.localEdits',
  CLIENT_ID: 'exam.v4.clientId',
  CLIENT_NAME: 'exam.v4.computerName',
  MONITOR_VIEW: 'exam.v4.monitorView',
  MONITOR_SORT: 'exam.v4.monitorSort',
};

// Ключи старых версий, которые больше не используются.
export const LEGACY_KEYS = [
  'exam_start_time', 'exam_end_time', 'exam_sample_image',
  'exam_start_time_v2', 'exam_end_time_v2', 'exam_sample_image_v2',
  'exam.v3.schedule', 'exam.v3.presets', 'exam.v3.hiddenBuiltins',
];

function getStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function safeGet(key) {
  const store = getStore();
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

export function safeSet(key, value) {
  const store = getStore();
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeRemove(key) {
  const store = getStore();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // ignore
  }
}

export function loadJSON(key, fallback = null) {
  const raw = safeGet(key);
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function saveJSON(key, value) {
  try {
    return safeSet(key, JSON.stringify(value));
  } catch {
    return false;
  }
}

const MAX_POINTS_PER_SAMPLE = 60000;

export function loadStrokes(sampleKey) {
  const data = loadJSON(STORAGE.STROKES_PREFIX + sampleKey, null);
  return Array.isArray(data) ? data : [];
}

export function saveStrokes(sampleKey, strokes) {
  const key = STORAGE.STROKES_PREFIX + sampleKey;
  if (!strokes || strokes.length === 0) {
    safeRemove(key);
    return true;
  }
  let points = 0;
  for (const s of strokes) points += Array.isArray(s?.points) ? s.points.length : 0;
  if (points > MAX_POINTS_PER_SAMPLE) return false;
  return saveJSON(key, strokes);
}

export function removeStrokes(sampleKey) {
  safeRemove(STORAGE.STROKES_PREFIX + sampleKey);
}

/** Удаляет черновики всех бланков (при сбросе). */
export function clearAllStrokes() {
  const store = getStore();
  if (!store) return;
  try {
    const keys = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && k.startsWith(STORAGE.STROKES_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => store.removeItem(k));
  } catch {
    // ignore
  }
}

export function clearLegacyKeys() {
  LEGACY_KEYS.forEach(safeRemove);
}

/** Локальные данные экзамена на этом устройстве: время, выбранный бланк и рисунки. */
export function clearLocalExamData() {
  safeRemove(STORAGE.SCHEDULE);
  safeRemove(STORAGE.SELECTED);
  safeRemove(STORAGE.TIME_BOARD_AUTO);
  clearAllStrokes();
}

export function loadLocalSchedule() {
  const data = loadJSON(STORAGE.SCHEDULE, null);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

export function saveLocalSchedule(schedule) {
  if (!schedule) {
    safeRemove(STORAGE.SCHEDULE);
    return true;
  }
  return saveJSON(STORAGE.SCHEDULE, schedule);
}

/** Полный сброс локальных данных (для аварийного экрана). */
export function clearRecoveryData() {
  clearLocalExamData();
  clearLegacyKeys();
  safeRemove(STORAGE.STATE_CACHE);
  clearAdminToken();
}

// ---------- Кэш глобального состояния для офлайна ----------

export function loadCachedState() {
  const data = loadJSON(STORAGE.STATE_CACHE, null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return data;
}

export function saveCachedState(state) {
  return saveJSON(STORAGE.STATE_CACHE, state);
}

// ---------- Токен администратора ----------

export function loadAdminToken() {
  const data = loadJSON(STORAGE.ADMIN_TOKEN, null);
  if (!data || typeof data.token !== 'string' || typeof data.expiresAt !== 'number') return null;
  if (data.expiresAt <= Date.now()) {
    safeRemove(STORAGE.ADMIN_TOKEN);
    return null;
  }
  return data;
}

export function saveAdminToken(token, expiresAt) {
  saveJSON(STORAGE.ADMIN_TOKEN, { token, expiresAt });
}

export function clearAdminToken() {
  safeRemove(STORAGE.ADMIN_TOKEN);
}

export function uid(prefix = 'id') {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    // ignore
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
