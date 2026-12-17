import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  BUILTIN_SAMPLES, DEFAULT_PRESETS, DEFAULT_TIME_BOARD, LIMITS, TIME_BOARD_LIMITS,
} from '../src/config.js';
import { defaultComputerName, normalizeComputerName } from '../src/utils/clientName.js';
import { UpdateManager } from './updater.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'server-data'));
const uploadsDir = path.join(dataDir, 'uploads');
const stateFile = path.join(dataDir, 'state.json');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '0.0.0.0';

function normalizeBasePath(raw) {
  let value = String(raw || '').trim();
  if (!value || value === '/') return '';
  if (!value.startsWith('/')) value = `/${value}`;
  value = value.replace(/\/+$/, '');
  if (!/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(value)) {
    console.warn(`Некорректный BASE_PATH "${raw}", используется корень "/".`);
    return '';
  }
  return value;
}

const basePath = normalizeBasePath(process.env.BASE_PATH);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'exam-admin';
if (!process.env.ADMIN_PASSWORD) {
  console.warn('Внимание: переменная ADMIN_PASSWORD не задана, используется пароль по умолчанию «exam-admin».');
}

const BUILTIN_IDS = new Set(BUILTIN_SAMPLES.map((s) => s.id));
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;

const tokenSecret = crypto.createHash('sha256')
  .update(`exam-admin-token:${ADMIN_PASSWORD}:${process.env.SESSION_SECRET || ''}`)
  .digest();

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('Папка dist не собрана. Сначала выполните: npm run build');
  process.exit(1);
}
fs.mkdirSync(uploadsDir, { recursive: true });

// ---------- Состояние ----------

function defaultState() {
  return {
    version: 1,
    updatedAt: Date.now(),
    presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
    timeBoard: { ...DEFAULT_TIME_BOARD },
    hiddenBuiltins: [],
    builtinLabels: {},
    builtinEdits: {},
    customEdits: {},
    customSamples: [],
  };
}

const BUILTIN_DEFAULT_LABELS = new Map(BUILTIN_SAMPLES.map((s) => [s.id, s.label]));

function sanitizeBuiltinLabels(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, label] of Object.entries(raw)) {
    if (!BUILTIN_IDS.has(id) || typeof label !== 'string') continue;
    const clean = label.trim().slice(0, 200);
    if (!clean || clean === BUILTIN_DEFAULT_LABELS.get(id)) continue;
    out[id] = clean;
  }
  return out;
}

function roundCropValue(value) {
  return Math.round(value * 10000) / 10000;
}

function sanitizeBuiltinEdit(raw, { strict = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cropRaw = raw.crop;
  if (!cropRaw || typeof cropRaw !== 'object' || Array.isArray(cropRaw)) return null;
  const x = Number(cropRaw.x);
  const y = Number(cropRaw.y);
  const width = Number(cropRaw.width);
  const height = Number(cropRaw.height);
  const validCrop = [x, y, width, height].every(Number.isFinite)
    && x >= 0 && y >= 0 && width > 0 && height > 0
    && width <= 1 && height <= 1
    && x + width <= 1.0001 && y + height <= 1.0001;
  if (!validCrop) return null;
  const scaleNum = raw.scale === undefined ? 1 : Number(raw.scale);
  const validScale = Number.isFinite(scaleNum) && scaleNum >= 0.25 && scaleNum <= 4;
  if (!validScale) {
    if (strict) return null;
  }
  const scale = validScale ? Math.round(scaleNum * 100) / 100 : 1;
  return {
    crop: {
      x: roundCropValue(Math.min(x, 1)),
      y: roundCropValue(Math.min(y, 1)),
      width: roundCropValue(Math.min(width, 1 - Math.min(x, 1))),
      height: roundCropValue(Math.min(height, 1 - Math.min(y, 1))),
    },
    scale,
  };
}

function sanitizeBuiltinEdits(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, edit] of Object.entries(raw)) {
    if (!BUILTIN_IDS.has(id)) continue;
    const clean = sanitizeBuiltinEdit(edit);
    if (clean) out[id] = clean;
  }
  return out;
}

function sanitizeTimeBoard(raw, { strict = false } = {}) {
  const base = { ...DEFAULT_TIME_BOARD };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return strict ? null : base;
  }
  const readBool = (key) => {
    if (typeof raw[key] === 'boolean') return raw[key];
    return strict ? null : base[key];
  };
  const autoOpen = readBool('autoOpen');
  const showCurrentTime = readBool('showCurrentTime');
  const showSchedule = readBool('showSchedule');
  const showProgress = readBool('showProgress');
  const delayNum = Number(raw.delayMinutes);
  const delayOk = Number.isInteger(delayNum)
    && delayNum >= TIME_BOARD_LIMITS.MIN_DELAY_MINUTES
    && delayNum <= TIME_BOARD_LIMITS.MAX_DELAY_MINUTES;
  const delayMinutes = delayOk ? delayNum : (strict ? null : base.delayMinutes);
  const theme = raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : (strict ? null : base.theme);
  if ([autoOpen, showCurrentTime, showSchedule, showProgress, delayMinutes, theme].some((v) => v === null)) {
    return null;
  }
  return { autoOpen, delayMinutes, theme, showCurrentTime, showSchedule, showProgress };
}

function sanitizePresets(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  const usedIds = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : `preset-${crypto.randomUUID()}`;
    while (usedIds.has(id)) id = `${id}-${Math.floor(Math.random() * 1000)}`;
    usedIds.add(id);
    const name = typeof item.name === 'string' && item.name.trim()
      ? item.name.trim().slice(0, 100)
      : 'Без названия';
    const n = Math.round(Number(item.minutes));
    if (!Number.isFinite(n)) return null;
    if (n < LIMITS.MIN_PRESET_MINUTES || n > LIMITS.MAX_PRESET_MINUTES) return null;
    out.push({ id, name, minutes: n });
  }
  if (out.length > 100) return null;
  return out;
}

function sanitizeStoredState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  // Время экзамена хранится локально в каждом браузере и на сервер не попадает.
  const presets = sanitizePresets(raw.presets) ?? base.presets;
  const timeBoard = sanitizeTimeBoard(raw.timeBoard) ?? base.timeBoard;
  const builtinLabels = sanitizeBuiltinLabels(raw.builtinLabels);
  const builtinEdits = sanitizeBuiltinEdits(raw.builtinEdits);
  const hiddenBuiltins = Array.isArray(raw.hiddenBuiltins)
    ? [...new Set(raw.hiddenBuiltins.filter((id) => BUILTIN_IDS.has(id)))]
    : [];
  const customSamples = Array.isArray(raw.customSamples)
    ? raw.customSamples
      .filter((s) => s && typeof s.id === 'string' && /^[a-z0-9-]+$/i.test(s.id))
      .filter((s) => fs.existsSync(path.join(uploadsDir, s.id)))
      .map((s) => ({
        id: s.id,
        label: typeof s.label === 'string' && s.label.trim() ? s.label.trim().slice(0, 200) : 'Без названия',
        width: Number.isFinite(Number(s.width)) ? Number(s.width) : null,
        height: Number.isFinite(Number(s.height)) ? Number(s.height) : null,
        size: Number.isFinite(Number(s.size)) ? Number(s.size) : 0,
        mime: typeof s.mime === 'string' ? s.mime : 'image/jpeg',
        createdAt: Number.isFinite(Number(s.createdAt)) ? Number(s.createdAt) : Date.now(),
      }))
    : [];
  const customIds = new Set(customSamples.map((s) => s.id));
  const customEdits = {};
  if (raw.customEdits && typeof raw.customEdits === 'object' && !Array.isArray(raw.customEdits)) {
    for (const [id, edit] of Object.entries(raw.customEdits)) {
      if (!customIds.has(id)) continue;
      const clean = sanitizeBuiltinEdit(edit);
      if (clean) customEdits[id] = clean;
    }
  }
  return {
    version: Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 1,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
    presets,
    timeBoard,
    hiddenBuiltins,
    builtinLabels,
    builtinEdits,
    customEdits,
    customSamples,
  };
}

let state;
if (fs.existsSync(stateFile)) {
  try {
    state = sanitizeStoredState(JSON.parse(fs.readFileSync(stateFile, 'utf8')));
  } catch (err) {
    const backup = `${stateFile}.corrupt-${Date.now()}`;
    fs.renameSync(stateFile, backup);
    console.error(`Файл состояния повреждён (${err.message}), сохранён в ${path.basename(backup)}. Используются настройки по умолчанию.`);
    state = defaultState();
  }
} else {
  state = defaultState();
}

async function saveState(next) {
  const tmp = `${stateFile}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
  await fsp.rename(tmp, stateFile);
}

function publicState() {
  return {
    version: state.version,
    updatedAt: state.updatedAt,
    presets: state.presets,
    timeBoard: state.timeBoard,
    hiddenBuiltins: state.hiddenBuiltins,
    builtinLabels: state.builtinLabels || {},
    builtinEdits: state.builtinEdits || {},
    customEdits: state.customEdits || {},
    customSamples: state.customSamples.map((s) => ({
      id: s.id,
      label: s.label,
      width: s.width,
      height: s.height,
      size: s.size,
      mime: s.mime || 'image/jpeg',
      createdAt: s.createdAt,
      url: `api/uploads/${s.id}`,
    })),
  };
}

// Очередь изменений, чтобы параллельные запросы не перетирали друг друга.
let mutationQueue = Promise.resolve();

function mutate(mutator) {
  const run = mutationQueue.then(async () => {
    const draft = structuredClone(state);
    const shouldCommit = await mutator(draft);
    if (shouldCommit !== false) {
      draft.version = state.version + 1;
      draft.updatedAt = Date.now();
      await saveState(draft);
      state = draft;
      broadcast();
    }
    return publicState();
  });
  mutationQueue = run.catch(() => {});
  return run;
}

// ---------- SSE ----------

const sseClients = new Set();

function broadcast() {
  if (sseClients.size === 0) return;
  const payload = `event: state\ndata: ${JSON.stringify(publicState())}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch { sseClients.delete(res); }
  }
}

setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
  }
}, 25000).unref();

// ---------- Обновления из GitHub ----------

let restartScheduled = false;

function scheduleRestart() {
  if (restartScheduled) return;
  restartScheduled = true;
  // Даём клиенту увидеть статус завершения, затем перезапускаем сервер.
  setTimeout(() => {
    for (const res of sseClients) {
      try { res.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      // При запуске через npm start (scripts/start.mjs) супервизор поднимет сервер заново.
      if (process.env.EXAM_SUPERVISED === '1') {
        process.exit(75);
      }
      // Резервный вариант при прямом запуске `node scripts/server.mjs`.
      try {
        const child = spawn(process.execPath, [path.join(root, 'scripts', 'server.mjs')], {
          cwd: root,
          env: { ...process.env },
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
      } catch (err) {
        console.error('Не удалось перезапустить сервер:', err);
      }
      setTimeout(() => process.exit(0), 250);
    };
    server.close(finish);
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    setTimeout(finish, 2500).unref();
  }, 1200);
}

const updateManager = new UpdateManager({ root, dataDir, restart: scheduleRestart });

// ---------- Мониторинг компьютеров (локальные таймеры и выбранные бланки) ----------

const CLIENT_ONLINE_TIMEOUT_MS = 15000; // клиент шлёт heartbeat каждые 5 секунд
const CLIENT_RETENTION_MS = 2 * 60 * 60 * 1000; // офлайн-записи храним 2 часа
const CLIENT_CLOCK_MAX_SKEW_MS = 24 * 60 * 60 * 1000;
const MAX_MONITOR_CLIENTS = 500; // защита памяти от массы случайных clientId
const monitorClients = new Map();

// Заметки/названия компьютеров, которые администратор пишет в карточках мониторинга.
// Хранятся в server-data/monitor-notes.json, чтобы переживать перезапуск сервера и обновления.
const MONITOR_NOTES_FILE = path.join(dataDir, 'monitor-notes.json');
const MAX_MONITOR_NOTE_LENGTH = 200;
const MAX_MONITOR_NOTES = 1000;
const monitorNotes = new Map();
let monitorNotesQueue = Promise.resolve();
let monitorNotesTmpSeq = 0;

function sanitizeMonitorNote(input) {
  if (typeof input !== 'string') return null;
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return Array.from(clean).slice(0, MAX_MONITOR_NOTE_LENGTH).join('').trim();
}

(function loadMonitorNotes() {
  try {
    if (!fs.existsSync(MONITOR_NOTES_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(MONITOR_NOTES_FILE, 'utf8'));
    const notes = raw && typeof raw === 'object' && raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes)
      ? raw.notes
      : null;
    if (!notes) return;
    for (const [id, entry] of Object.entries(notes)) {
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) continue;
      const text = sanitizeMonitorNote(entry && typeof entry === 'object' ? entry.text : '');
      if (!text) continue;
      const updatedAt = entry && Number.isFinite(Number(entry.updatedAt))
        ? Number(entry.updatedAt)
        : Date.now();
      monitorNotes.set(id, { text, updatedAt });
    }
  } catch (err) {
    console.error('Не удалось прочитать заметки мониторинга:', err.message);
  }
}());

async function writeMonitorNotes(notes) {
  const payload = {
    version: 1,
    updatedAt: Date.now(),
    notes: Object.fromEntries(notes),
  };
  const tmp = `${MONITOR_NOTES_FILE}.tmp-${process.pid}-${++monitorNotesTmpSeq}`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fsp.rename(tmp, MONITOR_NOTES_FILE);
  } catch (err) {
    fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

function setMonitorNote(clientId, text) {
  const run = monitorNotesQueue.then(async () => {
    const next = new Map(monitorNotes);
    if (text) next.set(clientId, { text, updatedAt: Date.now() });
    else next.delete(clientId);
    if (next.size > MAX_MONITOR_NOTES) {
      const oldest = [...next.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
      for (let i = 0; i < next.size - MAX_MONITOR_NOTES; i += 1) {
        next.delete(oldest[i][0]);
      }
    }
    await writeMonitorNotes(next);
    monitorNotes.clear();
    for (const [id, entry] of next) monitorNotes.set(id, entry);
    return monitorNotes.get(clientId) || null;
  });
  monitorNotesQueue = run.catch(() => {});
  return run;
}

setInterval(() => {
  const cutoff = Date.now() - CLIENT_RETENTION_MS;
  for (const [id, client] of monitorClients) {
    if (client.lastSeen < cutoff) monitorClients.delete(id);
  }
}, 60 * 1000).unref();

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.startsWith('[')) {
    const end = ip.indexOf(']');
    if (end !== -1) ip = ip.slice(1, end);
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, '');
  }
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return isIP(ip) ? ip : '';
}

const trustProxy = (() => {
  const raw = String(process.env.TRUST_PROXY ?? '').trim().toLowerCase();
  if (!raw || raw === 'loopback' || raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes') {
    return { mode: 'loopback' };
  }
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') return { mode: 'none' };
  if (raw === 'all' || raw === 'any' || raw === '*') return { mode: 'all' };
  const ips = new Set(
    raw.split(',').map((part) => normalizeIp(part)).filter(Boolean),
  );
  return ips.size ? { mode: 'list', ips } : { mode: 'none' };
})();

function isTrustedProxy(ip) {
  if (trustProxy.mode === 'none' || !ip) return false;
  if (trustProxy.mode === 'loopback') return ip === '127.0.0.1';
  if (trustProxy.mode === 'all') return true;
  return trustProxy.ips.has(ip);
}

// Реальный IP клиента. За обратным прокси (IIS/ARR, nginx) берём адрес из
// X-Forwarded-For (последний валидный — его дописывает ближайший прокси)
// или X-Real-IP, но только если прямой сокет принадлежит доверенному прокси.
function getClientIp(req) {
  const direct = normalizeIp(req.socket && req.socket.remoteAddress) || 'unknown';
  if (!isTrustedProxy(direct)) return direct;
  const headers = req.headers || {};
  const xff = headers['x-forwarded-for'];
  if (xff) {
    const raw = Array.isArray(xff) ? xff.join(',') : String(xff);
    const parts = raw.split(',');
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = normalizeIp(parts[i]);
      if (candidate) return candidate;
    }
  }
  const realIp = normalizeIp(headers['x-real-ip']);
  if (realIp) return realIp;
  return direct;
}

function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  let os = 'Неизвестная ОС';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = 'Браузер';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return `${os} · ${browser}`;
}

function sanitizeHeartbeatSchedule(input) {
  if (input == null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const { startMinutes, endMinutes } = input;
  if (!Number.isInteger(startMinutes) || !Number.isInteger(endMinutes)) return undefined;
  if (startMinutes < 0 || startMinutes >= 1440 || endMinutes < 0 || endMinutes >= 1440) return undefined;
  if (startMinutes === endMinutes) return undefined;
  return { startMinutes, endMinutes };
}

function sanitizeHeartbeatSelected(input) {
  if (input == null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  if (typeof input.key !== 'string' || typeof input.label !== 'string') return undefined;
  const type = input.type === 'builtin' || input.type === 'custom' || input.type === 'local' ? input.type : 'builtin';
  const label = input.label.trim().slice(0, 200) || 'Без названия';
  const key = input.key.slice(0, 120);
  return { key, label, type };
}

function sanitizeHeartbeatName(input, clientId) {
  if (input == null) return defaultComputerName(clientId);
  if (typeof input !== 'string') return undefined;
  return normalizeComputerName(input) || defaultComputerName(clientId);
}

function handleEvents(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
}

// ---------- Авторизация ----------

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function signExp(exp) {
  return crypto.createHmac('sha256', tokenSecret).update(String(exp)).digest('hex');
}

function passwordMatches(input) {
  const a = crypto.createHash('sha256').update(String(input)).digest('hex');
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest('hex');
  return safeEqual(a, b);
}

function isAuthorized(req) {
  const header = req.headers.authorization || '';
  const m = /^Bearer (\d{10,})\.([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const exp = Number(m[1]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  return safeEqual(m[2], signExp(exp));
}

const loginAttempts = new Map();

function checkLoginRate(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 10;
}

// ---------- HTTP-утилиты ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(new HttpError(400, 'Ошибка чтения запроса')));
  });
}

async function readJson(req) {
  const raw = await readBody(req, 512 * 1024);
  if (raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed;
  } catch {
    throw new HttpError(400, 'Некорректный JSON');
  }
}

function detectFileMime(buf) {
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) return 'image/gif';
  return null;
}

function requireAdmin(req, res) {
  if (isAuthorized(req)) return true;
  sendJson(res, 401, { error: 'Требуется пароль администратора' });
  return false;
}

function decodeHeader(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded ? decoded.slice(0, 200) : fallback;
  } catch {
    return fallback;
  }
}

function parseIntParam(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= min && r <= max ? r : null;
}

// ---------- API ----------

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || 'GET';

  if (pathname === '/api/state' && method === 'GET') {
    sendJson(res, 200, publicState());
    return;
  }

  if (pathname === '/api/client/heartbeat' && method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.clientId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(body.clientId)) {
      throw new HttpError(400, 'Некорректный идентификатор клиента');
    }
    const schedule = sanitizeHeartbeatSchedule(body.schedule);
    if (schedule === undefined) throw new HttpError(400, 'Некорректное расписание клиента');
    const selected = sanitizeHeartbeatSelected(body.selected);
    if (selected === undefined) throw new HttpError(400, 'Некорректный выбранный бланк');
    const name = sanitizeHeartbeatName(body.name, body.clientId);
    if (name === undefined) throw new HttpError(400, 'Некорректное имя компьютера');
    const now = Date.now();
    const prev = monitorClients.get(body.clientId);
    if (!prev && monitorClients.size >= MAX_MONITOR_CLIENTS) {
      let oldestId = null;
      let oldestSeen = Infinity;
      for (const [id, c] of monitorClients) {
        if (c.lastSeen < oldestSeen) { oldestSeen = c.lastSeen; oldestId = id; }
      }
      if (oldestId) monitorClients.delete(oldestId);
    }
    const clientNow = Number(body.now);
    const clockOffsetMs = Number.isFinite(clientNow)
      ? Math.max(-CLIENT_CLOCK_MAX_SKEW_MS, Math.min(CLIENT_CLOCK_MAX_SKEW_MS, clientNow - now))
      : (prev?.clockOffsetMs || 0);
    monitorClients.set(body.clientId, {
      clientId: body.clientId,
      name,
      firstSeen: prev?.firstSeen || now,
      lastSeen: now,
      clockOffsetMs,
      schedule,
      selected,
      ip: getClientIp(req),
      device: describeDevice(req.headers['user-agent']),
    });
    sendJson(res, 200, { ok: true, now, onlineTimeoutMs: CLIENT_ONLINE_TIMEOUT_MS });
    return;
  }

  if (pathname === '/api/admin/clients' && method === 'GET') {
    if (!requireAdmin(req, res)) return;
    const now = Date.now();
    const clients = [...monitorClients.values()]
      .map((c) => ({
        ...c,
        note: monitorNotes.get(c.clientId)?.text || '',
        online: now - c.lastSeen <= CLIENT_ONLINE_TIMEOUT_MS,
      }))
      .sort((a, b) => (Number(b.online) - Number(a.online))
        || String(a.name || '').localeCompare(String(b.name || ''), 'ru')
        || String(a.selected?.label || 'яяя').localeCompare(String(b.selected?.label || 'яяя'), 'ru'));
    sendJson(res, 200, { now, onlineTimeoutMs: CLIENT_ONLINE_TIMEOUT_MS, clients });
    return;
  }

  const clientNoteMatch = /^\/api\/admin\/clients\/([a-zA-Z0-9_-]{8,80})\/note$/.exec(pathname);
  if (clientNoteMatch && method === 'PUT') {
    if (!requireAdmin(req, res)) return;
    const body = await readJson(req);
    if (typeof body.note !== 'string') throw new HttpError(400, 'Некорректная заметка');
    const note = sanitizeMonitorNote(body.note);
    if (note === null) throw new HttpError(400, 'Некорректная заметка');
    const entry = await setMonitorNote(clientNoteMatch[1], note);
    sendJson(res, 200, {
      ok: true,
      clientId: clientNoteMatch[1],
      note: entry?.text || '',
      updatedAt: entry?.updatedAt || null,
    });
    return;
  }

  if (pathname === '/api/events' && method === 'GET') {
    handleEvents(req, res);
    return;
  }

  const uploadMatch = /^\/api\/uploads\/([a-z0-9-]+)$/i.exec(pathname);
  if (uploadMatch && (method === 'GET' || method === 'HEAD')) {
    const sample = state.customSamples.find((s) => s.id === uploadMatch[1]);
    if (!sample) {
      sendJson(res, 404, { error: 'Файл не найден' });
      return;
    }
    const filePath = path.join(uploadsDir, sample.id);
    fs.readFile(filePath, (err, data) => {
      if (err) {
        sendJson(res, 404, { error: 'Файл не найден' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': sample.mime || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      if (method === 'HEAD') res.end();
      else res.end(data);
    });
    return;
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    const ip = getClientIp(req);
    if (!checkLoginRate(ip)) {
      sendJson(res, 429, { error: 'Слишком много попыток. Попробуйте через несколько минут.' });
      return;
    }
    const body = await readJson(req);
    if (typeof body.password !== 'string' || !passwordMatches(body.password)) {
      sendJson(res, 401, { error: 'Неверный пароль' });
      return;
    }
    loginAttempts.delete(ip);
    const exp = Date.now() + TOKEN_TTL_MS;
    sendJson(res, 200, { token: `${exp}.${signExp(exp)}`, expiresAt: exp });
    return;
  }

  if (pathname === '/api/admin/update/check' && method === 'GET') {
    if (!requireAdmin(req, res)) return;
    const result = await updateManager.check();
    sendJson(res, 200, result);
    return;
  }

  if (pathname === '/api/admin/update/apply' && method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const result = await updateManager.start();
    sendJson(res, result.started ? 202 : 200, result);
    return;
  }

  if (pathname === '/api/admin/update/status' && method === 'GET') {
    if (!requireAdmin(req, res)) return;
    const result = await updateManager.getStatus();
    sendJson(res, 200, result);
    return;
  }

  if (pathname === '/api/admin/presets' && method === 'PUT') {
    if (!requireAdmin(req, res)) return;
    const body = await readJson(req);
    const presets = sanitizePresets(body.presets);
    if (!presets) throw new HttpError(400, 'Некорректный список пресетов');
    const next = await mutate((draft) => { draft.presets = presets; });
    sendJson(res, 200, next);
    return;
  }

  const builtinSampleMatch = /^\/api\/admin\/builtin-samples\/([a-z0-9-]+)$/i.exec(pathname);
  if (builtinSampleMatch && method === 'PATCH') {
    if (!requireAdmin(req, res)) return;
    const id = builtinSampleMatch[1];
    if (!BUILTIN_IDS.has(id)) throw new HttpError(404, 'Встроенный бланк не найден');
    const body = await readJson(req);
    if (typeof body.label !== 'string' || !body.label.trim()) throw new HttpError(400, 'Укажите название бланка');
    const label = body.label.trim().slice(0, 200);
    const next = await mutate((draft) => {
      const labels = { ...(draft.builtinLabels || {}) };
      if (label === BUILTIN_DEFAULT_LABELS.get(id)) delete labels[id];
      else labels[id] = label;
      draft.builtinLabels = labels;
    });
    sendJson(res, 200, next);
    return;
  }

  // Единый эндпоинт правки кадра/масштаба для встроенных и загруженных бланков.
  // Старый путь builtin-edits/:id оставлен для обратной совместимости.
  const sampleEditMatch = /^\/api\/admin\/(?:sample-edits|builtin-edits)\/([a-z0-9-]+)$/i.exec(pathname);
  if (sampleEditMatch && method === 'PUT') {
    if (!requireAdmin(req, res)) return;
    const id = sampleEditMatch[1];
    const isBuiltin = BUILTIN_IDS.has(id);
    const isCustom = state.customSamples.some((s) => s.id === id);
    if (!isBuiltin && !isCustom) throw new HttpError(404, 'Бланк не найден');
    const body = await readJson(req);
    let cleanEdit = null;
    if (body.edit != null) {
      cleanEdit = sanitizeBuiltinEdit(body.edit, { strict: true });
      if (!cleanEdit) throw new HttpError(400, 'Некорректные параметры кадрирования или масштаба');
    }
    const next = await mutate((draft) => {
      if (isBuiltin) {
        const edits = { ...(draft.builtinEdits || {}) };
        if (cleanEdit) edits[id] = cleanEdit;
        else delete edits[id];
        draft.builtinEdits = edits;
      } else {
        const edits = { ...(draft.customEdits || {}) };
        if (cleanEdit) edits[id] = cleanEdit;
        else delete edits[id];
        draft.customEdits = edits;
      }
    });
    sendJson(res, 200, next);
    return;
  }

  if (pathname === '/api/admin/time-board' && method === 'PUT') {
    if (!requireAdmin(req, res)) return;
    const body = await readJson(req);
    const parsed = sanitizeTimeBoard(body.timeBoard, { strict: true });
    if (!parsed) throw new HttpError(400, 'Некорректные настройки экрана времени');
    const next = await mutate((draft) => { draft.timeBoard = parsed; });
    sendJson(res, 200, next);
    return;
  }

  if (pathname === '/api/admin/hidden' && method === 'PUT') {
    if (!requireAdmin(req, res)) return;
    const body = await readJson(req);
    if (!Array.isArray(body.hiddenBuiltins)) throw new HttpError(400, 'Некорректный список бланков');
    const hidden = [...new Set(body.hiddenBuiltins.filter((id) => typeof id === 'string' && BUILTIN_IDS.has(id)))];
    const next = await mutate((draft) => { draft.hiddenBuiltins = hidden; });
    sendJson(res, 200, next);
    return;
  }

  if (pathname === '/api/admin/samples' && method === 'POST') {
    if (!requireAdmin(req, res)) return;
    const buf = await readBody(req, MAX_UPLOAD_BYTES);
    if (buf.length === 0) throw new HttpError(400, 'Пустой файл');
    const mime = detectFileMime(buf);
    if (!mime) throw new HttpError(415, 'Поддерживаются изображения JPG, PNG, WebP, GIF и документы PDF');
    const id = `f-${crypto.randomUUID()}`;
    const label = decodeHeader(req.headers['x-file-label'], 'Без названия');
    const width = parseIntParam(req.headers['x-image-width'], 1, 50000);
    const height = parseIntParam(req.headers['x-image-height'], 1, 50000);
    const filePath = path.join(uploadsDir, id);
    await fsp.writeFile(filePath, buf);
    try {
      const next = await mutate((draft) => {
        draft.customSamples.push({
          id, label, width, height, size: buf.length, mime, createdAt: Date.now(),
        });
      });
      sendJson(res, 201, next);
    } catch (err) {
      fsp.unlink(filePath).catch(() => {});
      throw err;
    }
    return;
  }

  const sampleMatch = /^\/api\/admin\/samples\/([a-z0-9-]+)$/i.exec(pathname);
  if (sampleMatch) {
    if (!requireAdmin(req, res)) return;
    const id = sampleMatch[1];
    if (method === 'PATCH') {
      const body = await readJson(req);
      if (typeof body.label !== 'string' || !body.label.trim()) throw new HttpError(400, 'Укажите название файла');
      const label = body.label.trim().slice(0, 200);
      let found = false;
      const next = await mutate((draft) => {
        const item = draft.customSamples.find((s) => s.id === id);
        if (!item) throw new HttpError(404, 'Файл не найден');
        item.label = label;
        found = true;
      });
      if (!found) throw new HttpError(404, 'Файл не найден');
      sendJson(res, 200, next);
      return;
    }
    if (method === 'DELETE') {
      let removed = false;
      const next = await mutate((draft) => {
        const idx = draft.customSamples.findIndex((s) => s.id === id);
        if (idx === -1) throw new HttpError(404, 'Файл не найден');
        draft.customSamples.splice(idx, 1);
        if (draft.customEdits && Object.prototype.hasOwnProperty.call(draft.customEdits, id)) {
          const nextEdits = { ...draft.customEdits };
          delete nextEdits[id];
          draft.customEdits = nextEdits;
        }
        removed = true;
      });
      if (!removed) throw new HttpError(404, 'Файл не найден');
      fsp.unlink(path.join(uploadsDir, id)).catch(() => {});
      sendJson(res, 200, next);
      return;
    }
  }

  sendJson(res, 404, { error: 'Метод API не найден' });
}

// ---------- Статика ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let urlPath;
  try {
    urlPath = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(dist, urlPath));
  if (filePath !== dist && !filePath.startsWith(dist + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' || path.basename(filePath) === 'sw.js'
        ? 'no-cache'
        : 'public, max-age=86400',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(filePath).pipe(res);
  });
}

// ---------- Сервер ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (basePath) {
    if (url.pathname === basePath) {
      res.writeHead(302, {
        Location: `${basePath}/${url.search || ''}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }
    if (!url.pathname.startsWith(`${basePath}/`)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }
    url.pathname = url.pathname.slice(basePath.length) || '/';
  }
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (err) {
      if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
      }
      const status = Number.isInteger(err?.status) ? err.status : 500;
      if (status === 500) console.error('Ошибка API:', err);
      const message = status === 500 ? 'Внутренняя ошибка сервера' : (err?.message || 'Ошибка запроса');
      sendJson(res, status, { error: message });
    }
    return;
  }
  serveStatic(req, res, url);
});

server.listen(port, host, () => {
  console.log(`Сервер запущен: http://localhost:${port}${basePath}/`);
  console.log(`Данные: ${dataDir}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log('Пароль админ-панели: exam-admin (измените переменной окружения ADMIN_PASSWORD)');
  }
});
