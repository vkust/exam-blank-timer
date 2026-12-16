import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import Sidebar from './components/Sidebar.jsx';
import Stage from './components/Stage.jsx';
import SamplePicker from './components/SamplePicker.jsx';
import TimeSettingsModal from './components/TimeSettingsModal.jsx';
import ComputerNameModal from './components/ComputerNameModal.jsx';
import AdminPanel from './components/AdminPanel.jsx';
import AdminLoginModal from './components/AdminLoginModal.jsx';
import ConfirmDialog from './components/ConfirmDialog.jsx';
import BigTimePanel from './components/BigTimePanel.jsx';
import SampleEditorModal from './components/SampleEditorModal.jsx';
import {
  BUILTIN_SAMPLES, DEFAULT_PRESETS, DEFAULT_TIME_BOARD, LIMITS, TIME_BOARD_LIMITS,
} from './config.js';
import {
  STORAGE, safeGet, safeSet, safeRemove, loadJSON, saveJSON, uid,
  loadCachedState, saveCachedState,
  loadAdminToken, saveAdminToken, clearAdminToken,
  removeStrokes, clearLocalExamData, clearLegacyKeys,
  loadLocalSchedule, saveLocalSchedule,
} from './utils/storage.js';
import { api, ApiError } from './utils/api.js';
import { processUploadFile } from './utils/image.js';
import { normalizeBuiltinEdit } from './utils/samples.js';
import { defaultComputerName, normalizeComputerName } from './utils/clientName.js';
import {
  idbGetAllLocalFiles, idbPutLocalFile,
} from './utils/localFiles.js';
import {
  getExamOccurrence, getExamStatus, isValidSchedule, shouldAutoOpenTimeBoard, timeBoardAutoKey,
} from './utils/time.js';

const BUILTIN_KEYS = new Set(BUILTIN_SAMPLES.map((s) => s.id));
const SELECTED_KEY = 'exam.v3.selectedSample';

// Глобальное состояние (с сервера): только бланки и пресеты. Время экзамена — локальное.
function defaultClientState() {
  return {
    version: 0,
    updatedAt: 0,
    presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
    timeBoard: { ...DEFAULT_TIME_BOARD },
    hiddenBuiltins: [],
    builtinLabels: {},
    builtinEdits: {},
    customSamples: [],
  };
}

function normalizeBuiltinEdits(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, edit] of Object.entries(raw)) {
    if (!BUILTIN_KEYS.has(id)) continue;
    const clean = normalizeBuiltinEdit(edit);
    if (clean) out[id] = clean;
  }
  return out;
}

function normalizeBuiltinLabels(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, label] of Object.entries(raw)) {
    if (!BUILTIN_KEYS.has(id) || typeof label !== 'string') continue;
    const clean = label.trim().slice(0, 200);
    if (clean) out[id] = clean;
  }
  return out;
}

function normalizeTimeBoard(raw) {
  const base = { ...DEFAULT_TIME_BOARD };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const delay = Number(raw.delayMinutes);
  return {
    autoOpen: typeof raw.autoOpen === 'boolean' ? raw.autoOpen : base.autoOpen,
    delayMinutes: Number.isInteger(delay)
      ? Math.min(TIME_BOARD_LIMITS.MAX_DELAY_MINUTES, Math.max(TIME_BOARD_LIMITS.MIN_DELAY_MINUTES, delay))
      : base.delayMinutes,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    showCurrentTime: typeof raw.showCurrentTime === 'boolean' ? raw.showCurrentTime : base.showCurrentTime,
    showSchedule: typeof raw.showSchedule === 'boolean' ? raw.showSchedule : base.showSchedule,
    showProgress: typeof raw.showProgress === 'boolean' ? raw.showProgress : base.showProgress,
  };
}

function normalizePresets(raw) {
  if (!Array.isArray(raw)) return DEFAULT_PRESETS.map((p) => ({ ...p }));
  return raw
    .filter((p) => p && typeof p.id === 'string' && p.id)
    .map((p) => {
      const n = Math.round(Number(p.minutes));
      return {
        id: p.id,
        name: typeof p.name === 'string' && p.name.trim() ? p.name : 'Без названия',
        minutes: Number.isFinite(n)
          ? Math.min(LIMITS.MAX_PRESET_MINUTES, Math.max(LIMITS.MIN_PRESET_MINUTES, n))
          : 60,
      };
    });
}

function normalizeClientState(raw) {
  const base = defaultClientState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const customEditsRaw = raw.customEdits && typeof raw.customEdits === 'object' && !Array.isArray(raw.customEdits)
    ? raw.customEdits
    : {};
  return {
    version: Number.isFinite(Number(raw.version)) ? Number(raw.version) : 0,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
    presets: normalizePresets(raw.presets),
    timeBoard: normalizeTimeBoard(raw.timeBoard),
    hiddenBuiltins: Array.isArray(raw.hiddenBuiltins)
      ? [...new Set(raw.hiddenBuiltins.filter((id) => typeof id === 'string' && BUILTIN_KEYS.has(id)))]
      : [],
    builtinLabels: normalizeBuiltinLabels(raw.builtinLabels),
    builtinEdits: normalizeBuiltinEdits(raw.builtinEdits),
    customSamples: Array.isArray(raw.customSamples)
      ? raw.customSamples
        .filter((s) => s && typeof s.id === 'string' && typeof s.url === 'string')
        .map((s) => ({
          id: s.id,
          label: typeof s.label === 'string' && s.label.trim() ? s.label : 'Без названия',
          url: s.url,
          mime: typeof s.mime === 'string' && s.mime ? s.mime : (/\.pdf(?:[?#]|$)/i.test(s.url) ? 'application/pdf' : 'image/jpeg'),
          size: Number(s.size) || 0,
          width: Number(s.width) || 0,
          height: Number(s.height) || 0,
          createdAt: Number(s.createdAt) || 0,
          edit: normalizeBuiltinEdit(customEditsRaw[s.id]),
        }))
      : [],
  };
}

function labelFromFileName(name) {
  return String(name || 'Бланк')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Бланк';
}

function loadLocalEditsInitial() {
  const raw = loadJSON(STORAGE.LOCAL_EDITS, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, value] of Object.entries(raw)) {
    if (typeof id !== 'string' || !id) continue;
    if (value === null) {
      out[id] = null;
      continue;
    }
    const clean = normalizeBuiltinEdit(value);
    if (clean) out[id] = clean;
  }
  return out;
}

export default function App() {
  const [now, setNow] = useState(() => Date.now());
  const [globalState, setGlobalState] = useState(() => normalizeClientState(loadCachedState()));
  const [stateLoaded, setStateLoaded] = useState(() => Boolean(loadCachedState()));
  const [serverOnline, setServerOnline] = useState(true);
  // Время экзамена у каждого устройства своё и хранится только локально.
  const [schedule, setSchedule] = useState(() => {
    const raw = loadLocalSchedule();
    return isValidSchedule(raw)
      ? { startMinutes: raw.startMinutes, endMinutes: raw.endMinutes }
      : null;
  });
  const [selectedKey, setSelectedKey] = useState(() => safeGet(SELECTED_KEY) || null);

  const [localSamples, setLocalSamples] = useState([]);
  const [localFilesLoaded, setLocalFilesLoaded] = useState(false);
  const [localFilesBroken, setLocalFilesBroken] = useState(false);
  const [localEdits, setLocalEdits] = useState(loadLocalEditsInitial);

  const [uploading, setUploading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginNotice, setLoginNotice] = useState(null);
  const [adminToken, setAdminToken] = useState(() => loadAdminToken());
  const [confirmState, setConfirmState] = useState(null);
  const [toast, setToast] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [bigBoardOpen, setBigBoardOpen] = useState(false);
  const [editingSample, setEditingSample] = useState(null);
  const [clientId] = useState(() => {
    let id = safeGet(STORAGE.CLIENT_ID);
    if (!id) {
      id = uid('client');
      safeSet(STORAGE.CLIENT_ID, id);
    }
    return id;
  });
  const [customComputerName, setCustomComputerName] = useState(
    () => normalizeComputerName(safeGet(STORAGE.CLIENT_NAME) || ''),
  );
  const [computerNameOpen, setComputerNameOpen] = useState(false);
  const defaultName = defaultComputerName(clientId);
  const computerName = customComputerName || defaultName;

  const fileInputRef = useRef(null);
  const toastTimerRef = useRef(null);
  const uploadingRef = useRef(false);
  const pendingRef = useRef(null);
  const localSamplesRef = useRef(localSamples);
  localSamplesRef.current = localSamples;
  const heartbeatRef = useRef(null);

  const fullscreenSupported = useMemo(
    () => typeof document !== 'undefined'
      && Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen),
    [],
  );

  const notify = useCallback((message, type = 'info') => {
    window.clearTimeout(toastTimerRef.current);
    const id = Date.now() + Math.random();
    setToast({ id, message, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((current) => (current && current.id === id ? null : current));
    }, 4000);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);

  const applyServerState = useCallback((incoming) => {
    const next = normalizeClientState(incoming);
    setGlobalState(next);
    setStateLoaded(true);
    saveCachedState(next);
  }, []);

  const handleAuthError = useCallback((err, fallbackMessage) => {
    if (err instanceof ApiError && err.status === 401) {
      clearAdminToken();
      setAdminToken(null);
      setAdminOpen(false);
      setLoginNotice('Сессия истекла или требуется пароль. Войдите снова.');
      setLoginOpen(true);
      if (err.message && err.message !== 'Требуется пароль администратора') {
        notify(err.message, 'error');
      }
    } else {
      notify(err?.message || fallbackMessage || 'Ошибка запроса', 'error');
    }
  }, [notify]);

  const getTokenOrThrow = useCallback(() => {
    if (!adminToken || adminToken.expiresAt <= Date.now()) {
      throw new ApiError('Сессия истекла — введите пароль снова', 401);
    }
    return adminToken.token;
  }, [adminToken]);

  // --- Часы: тик ровно по границе секунды + ресинхронизация при возврате на вкладку ---
  useEffect(() => {
    let timer = null;
    let stopped = false;
    const nextDelay = () => 1000 - (Date.now() % 1000) + 15;
    const tick = () => {
      if (stopped) return;
      setNow(Date.now());
      timer = window.setTimeout(tick, nextDelay());
    };
    timer = window.setTimeout(tick, nextDelay());
    const resync = () => { if (!document.hidden) setNow(Date.now()); };
    document.addEventListener('visibilitychange', resync);
    window.addEventListener('focus', resync);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', resync);
      window.removeEventListener('focus', resync);
    };
  }, []);

  // --- Глобальное состояние: первичная загрузка + SSE-подписка на изменения ---
  useEffect(() => {
    clearLegacyKeys();
    let cancelled = false;
    let es = null;

    const refresh = () => api.getState()
      .then((s) => { if (!cancelled) { applyServerState(s); setServerOnline(true); } })
      .catch(() => { if (!cancelled) { setServerOnline(false); setStateLoaded(true); } });

    refresh();
    try {
      es = new EventSource(api.eventsUrl());
      es.addEventListener('state', (event) => {
        if (cancelled) return;
        try {
          applyServerState(JSON.parse(event.data));
          setServerOnline(true);
        } catch { /* ignore malformed event */ }
      });
      es.onopen = () => { if (!cancelled) setServerOnline(true); };
      es.onerror = () => { if (!cancelled) setServerOnline(false); };
    } catch {
      setServerOnline(false);
      setStateLoaded(true);
    }

    const onOnline = () => { refresh(); };
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      es?.close();
      window.removeEventListener('online', onOnline);
    };
  }, [applyServerState]);

  useEffect(() => {
    if (selectedKey) safeSet(SELECTED_KEY, selectedKey);
    else safeRemove(SELECTED_KEY);
  }, [selectedKey]);

  useEffect(() => {
    saveLocalSchedule(schedule);
  }, [schedule]);

  // --- Локальные файлы обычного пользователя (IndexedDB, только этот браузер) ---
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const records = await idbGetAllLocalFiles();
        if (cancelled) return;
        const items = records
          .filter((r) => r && r.id && r.blob)
          .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
          .map((r) => ({
            id: r.id,
            label: r.label || 'Мой бланк',
            blob: r.blob,
            url: URL.createObjectURL(r.blob),
            mime: r.mime || 'image/jpeg',
            width: r.width || 0,
            height: r.height || 0,
            size: r.blob.size || 0,
            createdAt: r.createdAt || 0,
          }));
        setLocalSamples(items);
      } catch {
        if (!cancelled) setLocalFilesBroken(true);
      } finally {
        if (!cancelled) setLocalFilesLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => () => {
    localSamplesRef.current.forEach((s) => {
      try { URL.revokeObjectURL(s.url); } catch { /* ignore */ }
    });
  }, []);

  useEffect(() => {
    if (Object.keys(localEdits).length === 0) {
      safeRemove(STORAGE.LOCAL_EDITS);
    } else if (!saveJSON(STORAGE.LOCAL_EDITS, localEdits)) {
      notify('Не удалось сохранить локальные правки бланков', 'error');
    }
  }, [localEdits, notify]);

  // --- Производные данные ---
  const hasAdminSession = Boolean(adminToken && adminToken.expiresAt > Date.now());
  const presets = globalState.presets;
  const timeBoard = globalState.timeBoard;
  const hiddenIds = globalState.hiddenBuiltins;
  const globalCustomSamples = globalState.customSamples;

  const builtinEdits = globalState.builtinEdits;
  const builtinLabels = globalState.builtinLabels;
  const effectiveEditFor = useCallback((id, globalEdit) => {
    if (hasAdminSession) return globalEdit || null;
    if (Object.prototype.hasOwnProperty.call(localEdits, id)) return localEdits[id];
    return globalEdit || null;
  }, [hasAdminSession, localEdits]);
  const builtinAll = useMemo(
    () => BUILTIN_SAMPLES.map((s) => ({
      ...s,
      label: builtinLabels?.[s.id] || s.label,
      key: `builtin:${s.id}`,
      src: s.file,
      type: 'builtin',
      edit: effectiveEditFor(s.id, builtinEdits?.[s.id] || null),
    })),
    [builtinEdits, builtinLabels, effectiveEditFor],
  );
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const visibleBuiltins = useMemo(
    () => builtinAll.filter((s) => !hiddenSet.has(s.id)),
    [builtinAll, hiddenSet],
  );
  const customSamples = useMemo(
    () => globalCustomSamples.map((c) => ({
      key: `custom:${c.id}`,
      id: c.id,
      type: 'custom',
      label: c.label,
      group: 'Бланк',
      src: c.url,
      mime: c.mime,
      size: c.size,
      width: c.width,
      height: c.height,
      edit: effectiveEditFor(c.id, c.edit || null),
    })),
    [globalCustomSamples, effectiveEditFor],
  );
  const localResolved = useMemo(
    () => localSamples.map((c) => ({
      key: `local:${c.id}`,
      id: c.id,
      type: 'local',
      label: c.label,
      group: 'Бланк',
      src: c.url,
      mime: c.mime,
      size: c.size,
      width: c.width,
      height: c.height,
      edit: Object.prototype.hasOwnProperty.call(localEdits, c.id) ? localEdits[c.id] : null,
    })),
    [localSamples, localEdits],
  );
  const pickerSamples = useMemo(
    () => [...visibleBuiltins, ...customSamples, ...localResolved],
    [visibleBuiltins, customSamples, localResolved],
  );
  const selectedSample = useMemo(() => {
    if (!selectedKey) return null;
    const custom = customSamples.find((s) => s.key === selectedKey);
    if (custom) return custom;
    const local = localResolved.find((s) => s.key === selectedKey);
    if (local) return local;
    const builtin = builtinAll.find((s) => s.key === selectedKey);
    if (builtin && !hiddenSet.has(builtin.id)) return builtin;
    return null;
  }, [selectedKey, customSamples, localResolved, builtinAll, hiddenSet]);

  useEffect(() => {
    if (!stateLoaded || !localFilesLoaded) return;
    if (selectedKey && !selectedSample) setSelectedKey(null);
  }, [stateLoaded, localFilesLoaded, selectedKey, selectedSample]);

  const examStatus = useMemo(() => getExamStatus(schedule, now), [schedule, now]);
  const occurrence = useMemo(() => getExamOccurrence(schedule, now), [schedule, now]);
  const autoHideDisabled = settingsOpen || adminOpen || loginOpen || computerNameOpen || Boolean(confirmState);

  // --- Отправка состояния на сервер для страницы мониторинга (только для админа) ---
  heartbeatRef.current = {
    clientId,
    name: computerName,
    schedule,
    selected: selectedSample
      ? { key: selectedSample.key, label: selectedSample.label, type: selectedSample.type }
      : null,
  };
  const sendHeartbeat = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const payload = heartbeatRef.current;
    if (!payload) return;
    api.heartbeat({ ...payload, now: Date.now() }).catch(() => {});
  }, []);
  useEffect(() => {
    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 5000);
    const onVisible = () => { if (!document.hidden) sendHeartbeat(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', sendHeartbeat);
    window.addEventListener('focus', sendHeartbeat);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', sendHeartbeat);
      window.removeEventListener('focus', sendHeartbeat);
    };
  }, [sendHeartbeat]);
  useEffect(() => {
    const t = window.setTimeout(sendHeartbeat, 120);
    return () => window.clearTimeout(t);
  }, [computerName, schedule, selectedSample?.key, selectedSample?.label, selectedSample?.type, sendHeartbeat]);

  // --- Автооткрытие большого экрана времени через delayMinutes после начала экзамена ---
  useEffect(() => {
    if (bigBoardOpen || settingsOpen || adminOpen || loginOpen || computerNameOpen || confirmState) return;
    const alreadyKey = safeGet(STORAGE.TIME_BOARD_AUTO);
    const decision = shouldAutoOpenTimeBoard({
      schedule, now, settings: timeBoard, alreadyOpenedKey: alreadyKey,
    });
    if (decision.open && decision.key) {
      safeSet(STORAGE.TIME_BOARD_AUTO, decision.key);
      setBigBoardOpen(true);
    }
  }, [bigBoardOpen, settingsOpen, adminOpen, loginOpen, computerNameOpen, confirmState, schedule, now, timeBoard]);

  // Если экран открыт (вручную или автоматически) и порог уже наступил,
  // помечаем сессию, чтобы после закрытия не открыть его повторно.
  useEffect(() => {
    if (!bigBoardOpen) return;
    if (examStatus.status !== 'running' || !occurrence || !schedule) return;
    const threshold = occurrence.startAt + timeBoard.delayMinutes * 60 * 1000;
    if (now < threshold) return;
    const key = timeBoardAutoKey(occurrence, schedule, timeBoard.delayMinutes);
    if (key && safeGet(STORAGE.TIME_BOARD_AUTO) !== key) safeSet(STORAGE.TIME_BOARD_AUTO, key);
  }, [bigBoardOpen, examStatus.status, occurrence, now, timeBoard.delayMinutes, schedule]);

  // --- Действия ---
  const askConfirm = useCallback((options) => setConfirmState(options), []);
  const selectSample = useCallback((key) => setSelectedKey(key), []);

  const uploadFilesWithToken = useCallback(async (files, { select = true, fromAdmin = false } = {}, tokenArg) => {
    if (!files || files.length === 0 || uploadingRef.current) return;
    const token = tokenArg || getTokenOrThrow();
    uploadingRef.current = true;
    setUploading(true);
    let added = 0;
    const errors = [];

    for (const file of files) {
      try {
        const processed = await processUploadFile(file);
        const label = labelFromFileName(file.name);
        const nextState = await api.uploadSample({
          blob: processed.blob, label, width: processed.width, height: processed.height,
        }, token);
        applyServerState(nextState);
        const created = nextState.customSamples[nextState.customSamples.length - 1];
        if (select && created) setSelectedKey(`custom:${created.id}`);
        added += 1;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          uploadingRef.current = false;
          setUploading(false);
          handleAuthError(err);
          return;
        }
        errors.push(err?.message || `Не удалось загрузить «${file.name}»`);
      }
    }

    uploadingRef.current = false;
    setUploading(false);
    if (added > 0) {
      // После загрузки через админку автоматически открываем новый файл на основном экране.
      if (fromAdmin) setAdminOpen(false);
      notify(
        added === 1
          ? (fromAdmin ? 'Файл добавлен' : 'Файл загружен')
          : `${fromAdmin ? 'Добавлено файлов' : 'Загружено файлов'}: ${added}`,
        'success',
      );
    }
    if (errors.length > 0) {
      notify(errors[0] + (errors.length > 1 ? ` (и ещё ошибок: ${errors.length - 1})` : ''), 'error');
    }
  }, [adminToken, applyServerState, getTokenOrThrow, handleAuthError, notify]);

  // Загрузка обычного пользователя: файл остаётся только в этом браузере (IndexedDB).
  const uploadFilesLocal = useCallback(async (files, { select = true } = {}) => {
    if (!files || files.length === 0 || uploadingRef.current) return;
    uploadingRef.current = true;
    setUploading(true);
    let added = 0;
    let lastLabel = '';
    const errors = [];
    let failedPersist = false;

    for (const file of files) {
      try {
        const processed = await processUploadFile(file);
        const id = uid('local');
        const label = labelFromFileName(file.name);
        const createdAt = Date.now();
        const record = {
          id, label, blob: processed.blob, createdAt,
          width: processed.width, height: processed.height, mime: processed.mime,
        };
        try {
          await idbPutLocalFile(record);
        } catch {
          failedPersist = true;
          setLocalFilesBroken(true);
        }
        const url = URL.createObjectURL(processed.blob);
        const item = {
          id,
          label,
          blob: processed.blob,
          url,
          mime: processed.mime || 'image/jpeg',
          width: processed.width || 0,
          height: processed.height || 0,
          size: processed.blob.size || 0,
          createdAt,
        };
        setLocalSamples((prev) => [...prev, item]);
        if (select) setSelectedKey(`local:${id}`);
        lastLabel = label;
        added += 1;
      } catch (err) {
        errors.push(err?.message || `Не удалось загрузить «${file.name}»`);
      }
    }

    uploadingRef.current = false;
    setUploading(false);
    if (added > 0) {
      notify(
        added === 1
          ? `Файл «${lastLabel}» загружен локально — доступен только в этом браузере`
          : `Загружено локально файлов: ${added} (только в этом браузере)`,
        'success',
      );
    }
    if (errors.length > 0) {
      notify(errors[0] + (errors.length > 1 ? ` (и ещё ошибок: ${errors.length - 1})` : ''), 'error');
    } else if (failedPersist) {
      notify('Браузер не дал сохранить локальный файл — после перезагрузки он исчезнет', 'error');
    }
  }, [notify]);

  const requestUploadFiles = useCallback((files, { select = true, fromAdmin = false } = {}) => {
    if (!files || files.length === 0) return;
    if (fromAdmin) {
      // Загрузка из админ-панели всегда общая (на сервер) и требует пароль администратора.
      if (hasAdminSession) {
        uploadFilesWithToken(files, { select, fromAdmin: true });
        return;
      }
      pendingRef.current = { type: 'upload', files, select, fromAdmin: true };
      setLoginNotice('Для загрузки файлов в общую библиотеку нужен пароль администратора');
      setLoginOpen(true);
      return;
    }
    // Основная страница: администратор загружает глобально, обычный пользователь — локально.
    if (hasAdminSession) {
      uploadFilesWithToken(files, { select, fromAdmin: false });
      return;
    }
    uploadFilesLocal(files, { select });
  }, [hasAdminSession, uploadFilesWithToken, uploadFilesLocal]);

  const handleOpenAdmin = useCallback(() => {
    if (adminToken && adminToken.expiresAt > Date.now()) {
      setAdminOpen(true);
    } else {
      clearAdminToken();
      setAdminToken(null);
      pendingRef.current = null;
      setLoginNotice(null);
      setLoginOpen(true);
    }
  }, [adminToken]);

  const handleLogin = useCallback(async (password) => {
    const res = await api.login(password);
    const tokenObj = { token: res.token, expiresAt: res.expiresAt };
    saveAdminToken(tokenObj.token, tokenObj.expiresAt);
    setAdminToken(tokenObj);
    setLoginOpen(false);
    setLoginNotice(null);
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending?.type === 'upload') {
      uploadFilesWithToken(pending.files, { select: pending.select, fromAdmin: pending.fromAdmin }, tokenObj.token);
    } else {
      setAdminOpen(true);
    }
  }, [uploadFilesWithToken]);

  const handleLoginClose = useCallback(() => {
    pendingRef.current = null;
    setLoginOpen(false);
    setLoginNotice(null);
  }, []);

  const handleLogout = useCallback(() => {
    clearAdminToken();
    setAdminToken(null);
    setAdminOpen(false);
    notify('Вы вышли из админ-панели', 'info');
  }, [notify]);

  const handleSaveSchedule = useCallback((nextSchedule) => {
    setSchedule(nextSchedule);
    setSettingsOpen(false);
    notify('Время экзамена сохранено на этом устройстве', 'success');
  }, [notify]);

  const handleToggleBuiltin = useCallback(async (id, visible) => {
    try {
      const token = getTokenOrThrow();
      const prev = globalState.hiddenBuiltins;
      const nextHidden = visible ? prev.filter((x) => x !== id) : [...new Set([...prev, id])];
      const next = await api.saveHidden(nextHidden, token);
      applyServerState(next);
      if (!visible) setSelectedKey((cur) => (cur === `builtin:${id}` ? null : cur));
    } catch (err) {
      handleAuthError(err, 'Не удалось изменить видимость бланка');
    }
  }, [globalState.hiddenBuiltins, getTokenOrThrow, applyServerState, handleAuthError]);

  const handleSavePresets = useCallback(async (nextPresets) => {
    try {
      const token = getTokenOrThrow();
      const next = await api.savePresets(nextPresets, token);
      applyServerState(next);
      notify('Пресеты сохранены', 'success');
    } catch (err) {
      handleAuthError(err);
      throw err;
    }
  }, [getTokenOrThrow, applyServerState, handleAuthError, notify]);

  const handleOpenSampleEditor = useCallback((sample) => {
    if (!sample) return;
    setEditingSample(sample);
  }, []);

  const handleSaveSampleEdit = useCallback(async (sample, edit) => {
    if (!sample) return;
    // Обычный пользователь (или локальный файл) сохраняет кадр/масштаб только в этом браузере.
    const localMode = sample.type === 'local' || !hasAdminSession;
    if (localMode) {
      setLocalEdits((prev) => ({ ...prev, [sample.id]: edit }));
      notify(
        edit
          ? 'Параметры бланка сохранены локально (только в этом браузере)'
          : 'Правки бланка сброшены локально',
        'success',
      );
      return;
    }
    try {
      const token = getTokenOrThrow();
      const next = await api.saveSampleEdit(sample.id, edit, token);
      applyServerState(next);
      setLocalEdits((prev) => {
        if (!Object.prototype.hasOwnProperty.call(prev, sample.id)) return prev;
        const nextLocal = { ...prev };
        delete nextLocal[sample.id];
        return nextLocal;
      });
      notify(edit ? 'Параметры бланка сохранены' : 'Правки бланка сброшены', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleAuthError(err);
      throw err;
    }
  }, [hasAdminSession, getTokenOrThrow, applyServerState, handleAuthError, notify]);

  const handleRenameBuiltin = useCallback(async (id, label) => {
    try {
      const token = getTokenOrThrow();
      const next = await api.renameBuiltin(id, label, token);
      applyServerState(next);
    } catch (err) {
      handleAuthError(err, 'Не удалось переименовать бланк');
    }
  }, [getTokenOrThrow, applyServerState, handleAuthError]);

  const handleSaveTimeBoard = useCallback(async (next) => {
    try {
      const token = getTokenOrThrow();
      const nextState = await api.saveTimeBoard(next, token);
      applyServerState(nextState);
      notify('Настройки экрана времени сохранены', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleAuthError(err);
      throw err;
    }
  }, [getTokenOrThrow, applyServerState, handleAuthError, notify]);

  const handleCheckUpdates = useCallback(async () => {
    try {
      const token = getTokenOrThrow();
      return await api.updateCheck(token);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleAuthError(err);
      throw err;
    }
  }, [getTokenOrThrow, handleAuthError]);

  const handleApplyUpdate = useCallback(async () => {
    try {
      const token = getTokenOrThrow();
      return await api.updateApply(token);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleAuthError(err);
      throw err;
    }
  }, [getTokenOrThrow, handleAuthError]);

  const handleUpdateStatus = useCallback(async () => {
    try {
      const token = getTokenOrThrow();
      return await api.updateStatus(token);
    } catch (err) {
      // Сетевые ошибки во время перезапуска сервера пробрасываем в опрос без тоста.
      if (err instanceof ApiError && err.status === 401) handleAuthError(err);
      throw err;
    }
  }, [getTokenOrThrow, handleAuthError]);

  const handleRenameCustom = useCallback(async (id, label) => {
    try {
      const token = getTokenOrThrow();
      const next = await api.renameSample(id, label, token);
      applyServerState(next);
    } catch (err) {
      handleAuthError(err, 'Не удалось переименовать файл');
    }
  }, [getTokenOrThrow, applyServerState, handleAuthError]);

  const handleDeleteCustom = useCallback(async (id) => {
    try {
      const token = getTokenOrThrow();
      const next = await api.deleteSample(id, token);
      applyServerState(next);
      removeStrokes(`custom:${id}`);
      setSelectedKey((cur) => (cur === `custom:${id}` ? null : cur));
      notify('Файл удалён', 'info');
    } catch (err) {
      handleAuthError(err, 'Не удалось удалить файл');
    }
  }, [getTokenOrThrow, applyServerState, handleAuthError, notify]);

  const handleResetConfirmed = useCallback(() => {
    clearLocalExamData();
    setSchedule(null);
    setSelectedKey(null);
    setSettingsOpen(false);
    setBigBoardOpen(false);
    notify('Таймер, выбранный бланк и рисунки на этом устройстве очищены', 'info');
  }, [notify]);

  const handleSaveComputerName = useCallback((value) => {
    const normalized = normalizeComputerName(value);
    setCustomComputerName(normalized);
    if (normalized) safeSet(STORAGE.CLIENT_NAME, normalized);
    else safeRemove(STORAGE.CLIENT_NAME);
    setComputerNameOpen(false);
    notify(
      normalized ? 'Имя компьютера сохранено' : `Установлено имя по умолчанию: ${defaultName}`,
      'info',
    );
  }, [defaultName, notify]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      notify('Не удалось переключить полноэкранный режим', 'error');
    }
  }, [notify]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Горячая клавиша F — полноэкранный режим (когда не открыты окна и не идёт ввод текста).
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || settingsOpen || adminOpen || loginOpen || computerNameOpen || confirmState) return;
      const t = event.target;
      const editable = t && (
        t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'
        || t.tagName === 'SELECT' || t.isContentEditable
      );
      if (editable) return;
      if (event.code === 'KeyF' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (fullscreenSupported) toggleFullscreen();
        return;
      }
      if (event.code === 'KeyT' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (bigBoardOpen) setBigBoardOpen(false);
        else setBigBoardOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, adminOpen, loginOpen, computerNameOpen, confirmState, fullscreenSupported, toggleFullscreen, bigBoardOpen]);

  const waitingForState = (!stateLoaded || !localFilesLoaded) && selectedKey
    && (selectedKey.startsWith('custom:') || selectedKey.startsWith('local:'));

  return (
    <div className="app">
      <Sidebar
        now={now}
        schedule={schedule}
        examStatus={examStatus}
        computerName={computerName}
        onOpenComputerName={() => setComputerNameOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onReset={() => askConfirm({
          title: 'Сбросить таймер и рисунки?',
          message: 'Таймер экзамена, выбранный бланк и все рисунки будут очищены на этом устройстве. На других устройствах время и рисунки останутся своими. Загруженные файлы и пресеты сохранятся.',
          confirmLabel: 'Сбросить',
          danger: true,
          onConfirm: handleResetConfirmed,
        })}
        onOpenAdmin={handleOpenAdmin}
        onToggleFullscreen={toggleFullscreen}
        isFullscreen={isFullscreen}
        fullscreenSupported={fullscreenSupported}
        onOpenBigBoard={() => setBigBoardOpen(true)}
      />

      <main className={`main${selectedSample ? ' is-stage' : ' is-picker'}`}>
        {examStatus.status === 'finished' && selectedSample && (
          <div className="finished-banner" role="status">Экзамен завершён</div>
        )}

        {waitingForState ? (
          <div className="stage">
            <div className="stage-message" role="status">
              <span className="spinner" aria-hidden="true" />
              <p>Загрузка бланка…</p>
            </div>
          </div>
        ) : selectedSample ? (
          <Stage
            key={selectedSample.key}
            sample={selectedSample}
            autoHideDisabled={autoHideDisabled}
            shortcutsEnabled={!autoHideDisabled}
            askConfirm={askConfirm}
            notify={notify}
            onRemoveSelected={() => setSelectedKey(null)}
            onUploadClick={() => fileInputRef.current?.click()}
            onEditSample={() => handleOpenSampleEditor(selectedSample)}
          />
        ) : (
          <SamplePicker
            samples={pickerSamples}
            onSelect={selectSample}
            onUploadClick={() => fileInputRef.current?.click()}
            onDropFiles={(files) => requestUploadFiles(files, { select: true })}
          />
        )}
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) requestUploadFiles(files, { select: true });
        }}
      />

      <TimeSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        schedule={schedule}
        presets={presets}
        onSave={handleSaveSchedule}
      />

      <ComputerNameModal
        open={computerNameOpen}
        value={customComputerName}
        defaultName={defaultName}
        onClose={() => setComputerNameOpen(false)}
        onSave={handleSaveComputerName}
      />

      <AdminLoginModal
        open={loginOpen}
        onClose={handleLoginClose}
        onLogin={handleLogin}
        notice={loginNotice}
      />

      <AdminPanel
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        onLogout={handleLogout}
        builtinSamples={builtinAll}
        hiddenIds={hiddenIds}
        onToggleBuiltin={handleToggleBuiltin}
        onRenameBuiltin={handleRenameBuiltin}
        onEditSample={handleOpenSampleEditor}
        customSamples={globalCustomSamples}
        uploading={uploading}
        onUploadFiles={(files) => requestUploadFiles(files, { select: true, fromAdmin: true })}
        onRenameCustom={handleRenameCustom}
        onDeleteCustom={handleDeleteCustom}
        presets={presets}
        onSavePresets={handleSavePresets}
        timeBoard={timeBoard}
        onSaveTimeBoard={handleSaveTimeBoard}
        askConfirm={askConfirm}
        serverError={!serverOnline}
        onCheckUpdates={handleCheckUpdates}
        onApplyUpdate={handleApplyUpdate}
        onUpdateStatus={handleUpdateStatus}
      />

      <SampleEditorModal
        open={Boolean(editingSample)}
        sample={editingSample}
        onClose={() => setEditingSample(null)}
        onSave={async (edit) => {
          await handleSaveSampleEdit(editingSample, edit);
        }}
      />

      <BigTimePanel
        open={bigBoardOpen}
        now={now}
        examStatus={examStatus}
        schedule={schedule}
        settings={timeBoard}
        onClose={() => setBigBoardOpen(false)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        fullscreenSupported={fullscreenSupported}
      />

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel={confirmState?.confirmLabel || 'Подтвердить'}
        cancelLabel={confirmState?.cancelLabel || 'Отмена'}
        danger={Boolean(confirmState?.danger)}
        onClose={() => setConfirmState(null)}
        onConfirm={() => {
          const callback = confirmState?.onConfirm;
          setConfirmState(null);
          callback?.();
        }}
      />

      {toast && (
        <div className={`toast is-${toast.type}`} role="status" key={toast.id}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
