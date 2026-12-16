import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import SampleThumbnail from './SampleThumbnail.jsx';
import {
  IconClose, IconUpload, IconTrash, IconPlus, IconReset, IconAlert, IconLogout,
  IconCheck, IconDownload, IconClock, IconCrop, IconMonitor,
} from './Icons.jsx';
import {
  DEFAULT_PRESETS, DEFAULT_TIME_BOARD, LIMITS, TIME_BOARD_LIMITS,
} from '../config.js';
import { formatBytes } from '../utils/image.js';
import { formatMinutes } from '../utils/time.js';
import { uid } from '../utils/storage.js';

const UPDATE_PHASE_LABELS = {
  starting: 'Запуск обновления…',
  download: 'Скачивание релиза с GitHub…',
  extract: 'Распаковка архива релиза…',
  backup: 'Резервная копия файлов…',
  apply: 'Применение файлов релиза…',
  install: 'Установка зависимостей…',
  build: 'Сборка проекта…',
  done: 'Обновление установлено',
  rollback: 'Откат изменений…',
  error: 'Ошибка обновления',
  restarting: 'Перезапуск сервера…',
};

function formatUpdateDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export default function AdminPanel({
  open,
  onClose,
  onLogout,
  builtinSamples,
  hiddenIds,
  onToggleBuiltin,
  onRenameBuiltin,
  onEditSample,
  customSamples,
  uploading,
  onUploadFiles,
  onRenameCustom,
  onDeleteCustom,
  presets,
  onSavePresets,
  timeBoard,
  onSaveTimeBoard,
  askConfirm,
  serverError,
  onCheckUpdates,
  onApplyUpdate,
  onUpdateStatus,
}) {
  const titleId = useId();
  const fileInputRef = useRef(null);
  const [tab, setTab] = useState('samples');
  const [draftPresets, setDraftPresets] = useState([]);
  const [presetsDirty, setPresetsDirty] = useState(false);
  const [savingPresets, setSavingPresets] = useState(false);
  const [presetError, setPresetError] = useState('');
  const hiddenSet = new Set(hiddenIds);

  // Черновик настроек экрана времени
  const [draftTimeBoard, setDraftTimeBoard] = useState({ ...DEFAULT_TIME_BOARD });
  const [timeBoardDirty, setTimeBoardDirty] = useState(false);
  const [savingTimeBoard, setSavingTimeBoard] = useState(false);
  const [timeBoardError, setTimeBoardError] = useState('');

  // Состояние вкладки «Обновления»
  const pollTimerRef = useRef(null);
  const pollTokenRef = useRef(0);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [updateApplying, setUpdateApplying] = useState(false);
  const [updatePhase, setUpdatePhase] = useState('idle');
  const [updateLog, setUpdateLog] = useState('');
  const [updateDone, setUpdateDone] = useState(false);
  const updateApplyingRef = useRef(false);
  updateApplyingRef.current = updateApplying;

  function stopUpdatePolling() {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollTokenRef.current += 1;
  }

  async function checkUpdates() {
    if (updateApplyingRef.current) return;
    setUpdateChecking(true);
    setUpdateError('');
    try {
      const result = await onCheckUpdates();
      setUpdateInfo(result);
      if (result?.lastUpdate?.log) setUpdateLog(result.lastUpdate.log);
    } catch (err) {
      setUpdateError(err?.message || 'Не удалось проверить обновления');
    } finally {
      setUpdateChecking(false);
    }
  }

  function startUpdatePolling(job) {
    stopUpdatePolling();
    const tokenId = pollTokenRef.current;
    setUpdatePhase('download');
    const tick = async () => {
      if (pollTokenRef.current !== tokenId) return;
      try {
        const status = await onUpdateStatus();
        if (pollTokenRef.current !== tokenId) return;
        setUpdatePhase(status.phase || 'download');
        if (status.log) setUpdateLog(status.log);
        if (!status.running) {
          const last = status.lastUpdate;
          if (last && last.at >= job.startedAt - 3000 && last.toTag === job.to && last.ok) {
            setUpdatePhase('done');
            setUpdateApplying(false);
            setUpdateDone(true);
            if (last.log) setUpdateLog(last.log);
            setUpdateInfo((prev) => (prev ? {
              ...prev,
              updateAvailable: false,
              ahead: false,
              dirty: false,
              current: status.current || prev.current,
              lastUpdate: last,
            } : prev));
            pollTimerRef.current = window.setTimeout(() => window.location.reload(), 1500);
            return;
          }
          if (last && last.at >= job.startedAt - 3000 && !last.ok) {
            setUpdateApplying(false);
            setUpdatePhase('error');
            setUpdateError(last.error || status.error || 'Ошибка обновления');
            if (last.log) setUpdateLog(last.log);
            return;
          }
          if (status.current?.installedTag === job.to) {
            setUpdatePhase('done');
            setUpdateApplying(false);
            setUpdateDone(true);
            pollTimerRef.current = window.setTimeout(() => window.location.reload(), 1500);
            return;
          }
          setUpdateApplying(false);
          setUpdatePhase('error');
          setUpdateError(status.error || 'Обновление не завершилось');
          return;
        }
      } catch (err) {
        if (pollTokenRef.current !== tokenId) return;
        if (err?.status === 401) {
          setUpdateApplying(false);
          setUpdatePhase('error');
          setUpdateError('Сессия истекла — войдите в админ-панель снова');
          return;
        }
        // Сервер недоступен во время перезапуска — продолжаем опрос.
        setUpdatePhase('restarting');
      }
      pollTimerRef.current = window.setTimeout(tick, 800);
    };
    pollTimerRef.current = window.setTimeout(tick, 500);
  }

  async function applyUpdate() {
    if (updateApplyingRef.current) return;
    setUpdateError('');
    setUpdateDone(false);
    setUpdateLog('');
    setUpdateApplying(true);
    setUpdatePhase('starting');
    let res;
    try {
      res = await onApplyUpdate();
    } catch (err) {
      setUpdateApplying(false);
      setUpdatePhase('error');
      setUpdateError(err?.message || 'Не удалось запустить обновление');
      return;
    }
    if (!res?.started) {
      setUpdateApplying(false);
      setUpdatePhase('idle');
      if (res?.alreadyLatest && res.check) {
        setUpdateInfo(res.check);
        setUpdateLog(res.check.lastUpdate?.log || '');
      } else {
        setUpdateError('Обновление не запущено');
      }
      return;
    }
    startUpdatePolling(res);
  }

  useEffect(() => {
    if (!open) {
      stopUpdatePolling();
      return;
    }
    stopUpdatePolling();
    setDraftPresets(presets.map((p) => ({ ...p })));
    setPresetsDirty(false);
    setPresetError('');
    setSavingPresets(false);
    setDraftTimeBoard({ ...DEFAULT_TIME_BOARD, ...(timeBoard || {}) });
    setTimeBoardDirty(false);
    setTimeBoardError('');
    setSavingTimeBoard(false);
    setUpdateInfo(null);
    setUpdateChecking(false);
    setUpdateError('');
    setUpdateApplying(false);
    setUpdatePhase('idle');
    setUpdateLog('');
    setUpdateDone(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => stopUpdatePolling(), []);

  useEffect(() => {
    if (open && tab === 'updates' && !updateInfo && !updateChecking && !updateApplying && !updateDone) {
      checkUpdates();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  // Если пресеты изменились на сервере (SSE), обновляем черновик, пока нет локальных правок.
  useEffect(() => {
    if (open && !presetsDirty) setDraftPresets(presets.map((p) => ({ ...p })));
  }, [presets, open, presetsDirty]);

  useEffect(() => {
    if (open && !timeBoardDirty) {
      setDraftTimeBoard({ ...DEFAULT_TIME_BOARD, ...(timeBoard || {}) });
    }
  }, [timeBoard, open, timeBoardDirty]);

  const guardUnsaved = useCallback((action) => {
    if (!presetsDirty && !timeBoardDirty) {
      action();
      return;
    }
    askConfirm({
      title: 'Закрыть без сохранения?',
      message: 'Изменения в пресетах или настройках экрана времени не сохранены и будут потеряны.',
      confirmLabel: 'Закрыть без сохранения',
      danger: true,
      onConfirm: action,
    });
  }, [presetsDirty, timeBoardDirty, askConfirm]);

  const updateTimeBoard = (patch) => {
    setDraftTimeBoard((prev) => ({ ...prev, ...patch }));
    setTimeBoardDirty(true);
    setTimeBoardError('');
  };

  const cancelTimeBoardChanges = () => {
    setDraftTimeBoard({ ...DEFAULT_TIME_BOARD, ...(timeBoard || {}) });
    setTimeBoardDirty(false);
    setTimeBoardError('');
  };

  const resetTimeBoardDefaults = () => {
    setDraftTimeBoard({ ...DEFAULT_TIME_BOARD });
    setTimeBoardDirty(true);
    setTimeBoardError('');
  };

  const saveTimeBoard = async () => {
    const delayNum = Math.round(Number(draftTimeBoard.delayMinutes));
    const cleaned = {
      autoOpen: Boolean(draftTimeBoard.autoOpen),
      delayMinutes: Number.isFinite(delayNum)
        ? Math.min(TIME_BOARD_LIMITS.MAX_DELAY_MINUTES, Math.max(TIME_BOARD_LIMITS.MIN_DELAY_MINUTES, delayNum))
        : DEFAULT_TIME_BOARD.delayMinutes,
      theme: draftTimeBoard.theme === 'light' ? 'light' : 'dark',
      showCurrentTime: Boolean(draftTimeBoard.showCurrentTime),
      showSchedule: Boolean(draftTimeBoard.showSchedule),
      showProgress: Boolean(draftTimeBoard.showProgress),
    };
    setSavingTimeBoard(true);
    setTimeBoardError('');
    try {
      await onSaveTimeBoard(cleaned);
      setDraftTimeBoard(cleaned);
      setTimeBoardDirty(false);
    } catch (err) {
      setTimeBoardError(err?.message || 'Не удалось сохранить настройки экрана времени');
    } finally {
      setSavingTimeBoard(false);
    }
  };

  const handleClose = () => guardUnsaved(onClose);
  const handleLogoutClick = () => guardUnsaved(onLogout);

  const handleFiles = (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length) onUploadFiles(files);
  };

  const setDraft = (next) => {
    setDraftPresets(next);
    setPresetsDirty(true);
    setPresetError('');
  };

  const updatePreset = (id, patch) => {
    setDraft(draftPresets.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addPreset = () => {
    setDraft([...draftPresets, { id: uid('preset'), name: 'Новый пресет', minutes: 60 }]);
  };

  const removePreset = (id) => {
    setDraft(draftPresets.filter((p) => p.id !== id));
  };

  const resetToDefaults = () => {
    setDraft(DEFAULT_PRESETS.map((p) => ({ ...p })));
  };

  const cancelPresetChanges = () => {
    setDraftPresets(presets.map((p) => ({ ...p })));
    setPresetsDirty(false);
    setPresetError('');
  };

  const savePresets = async () => {
    const cleaned = draftPresets.map((p) => {
      const n = Math.round(Number(p.minutes));
      return {
        id: p.id,
        name: String(p.name || '').trim() || 'Без названия',
        minutes: Number.isFinite(n)
          ? Math.min(LIMITS.MAX_PRESET_MINUTES, Math.max(LIMITS.MIN_PRESET_MINUTES, n))
          : 60,
      };
    });
    setSavingPresets(true);
    setPresetError('');
    try {
      await onSavePresets(cleaned);
      setDraftPresets(cleaned);
      setPresetsDirty(false);
    } catch (err) {
      setPresetError(err?.message || 'Не удалось сохранить пресеты');
    } finally {
      setSavingPresets(false);
    }
  };

  const askDeleteCustom = (sample) => {
    askConfirm({
      title: 'Удалить файл?',
      message: `Файл «${sample.label}» будет удалён для всех пользователей вместе с черновиком рисунка на этом устройстве. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить',
      danger: true,
      onConfirm: () => onDeleteCustom(sample.id),
    });
  };

  const visibleBuiltinList = builtinSamples.filter((s) => !hiddenSet.has(s.id));
  const hiddenBuiltinList = builtinSamples.filter((s) => hiddenSet.has(s.id));

  return (
    <Modal open={open} onClose={handleClose} labelledBy={titleId} className="admin-modal">
      <div className="modal-header admin-header">
        <div>
          <h2 id={titleId} className="modal-title">Админ-панель</h2>
          <p className="modal-subtitle">Настройки общие для всех устройств и сохраняются на сервере</p>
        </div>
        <div className="admin-header-actions">
          <a
            className="btn btn-secondary btn-sm admin-monitor-btn"
            href="./monitor.html"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Открыть страницу мониторинга компьютеров"
            title="Открыть мониторинг компьютеров в новой вкладке"
          >
            <IconMonitor size={16} />
            <span className="admin-monitor-label">Мониторинг</span>
          </a>
          <button
            type="button"
            className="btn btn-secondary btn-sm admin-logout-btn"
            onClick={handleLogoutClick}
            aria-label="Выйти из админ-панели"
            title="Выйти из админ-панели"
          >
            <IconLogout size={16} />
            <span className="admin-logout-label">Выйти</span>
          </button>
          <button type="button" className="icon-btn" onClick={handleClose} aria-label="Закрыть админ-панель">
            <IconClose size={22} />
          </button>
        </div>
      </div>

      <div className="admin-tabs" role="tablist" aria-label="Разделы админ-панели">
        <button
          type="button"
          role="tab"
          id="admin-tab-samples"
          aria-selected={tab === 'samples'}
          aria-controls="admin-panel-samples"
          className={`admin-tab${tab === 'samples' ? ' is-active' : ''}`}
          onClick={() => setTab('samples')}
        >
          Образцы
          <span className="admin-tab-count">{builtinSamples.length + customSamples.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          id="admin-tab-presets"
          aria-selected={tab === 'presets'}
          aria-controls="admin-panel-presets"
          className={`admin-tab${tab === 'presets' ? ' is-active' : ''}`}
          onClick={() => setTab('presets')}
        >
          Пресеты экзамена
          <span className="admin-tab-count">{presets.length}</span>
          {presetsDirty && <span className="admin-dirty-dot" title="Есть несохранённые изменения" />}
        </button>
        <button
          type="button"
          role="tab"
          id="admin-tab-timeboard"
          aria-selected={tab === 'timeboard'}
          aria-controls="admin-panel-timeboard"
          className={`admin-tab${tab === 'timeboard' ? ' is-active' : ''}`}
          onClick={() => setTab('timeboard')}
        >
          <IconClock size={14} />
          Экран времени
          {timeBoardDirty && <span className="admin-dirty-dot" title="Есть несохранённые изменения" />}
        </button>
        <button
          type="button"
          role="tab"
          id="admin-tab-updates"
          aria-selected={tab === 'updates'}
          aria-controls="admin-panel-updates"
          className={`admin-tab${tab === 'updates' ? ' is-active' : ''}`}
          onClick={() => setTab('updates')}
        >
          <IconReset size={14} />
          Обновления
          {updateDone && <span className="admin-tab-count">✓</span>}
        </button>
      </div>

      {tab === 'samples' && (
        <div id="admin-panel-samples" role="tabpanel" aria-labelledby="admin-tab-samples" className="admin-panel">
          {serverError && (
            <p className="form-note is-warning" role="status">
              <IconAlert size={16} />
              Нет связи с сервером — показаны последние сохранённые настройки. Изменения сейчас недоступны.
            </p>
          )}

          <div className="admin-upload-card">
            <div>
              <h3>Загрузить свои бланки</h3>
              <p>
                JPG, PNG, WebP, GIF или PDF, до {formatBytes(LIMITS.MAX_UPLOAD_BYTES)}. Большие изображения
                автоматически сжимаются до {LIMITS.MAX_IMAGE_SIDE} px по длинной стороне, PDF сохраняются
                как есть (многостраничные поддерживаются). Загруженные файлы увидят все пользователи.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              <IconUpload size={18} />
              {uploading ? 'Обработка…' : 'Загрузить файлы'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf,.pdf"
              multiple
              className="visually-hidden"
              tabIndex={-1}
              onChange={handleFiles}
            />
          </div>

          <section className="admin-section" aria-label="Мои файлы">
            <div className="admin-section-head">
              <h3>Мои файлы</h3>
              <span className="admin-count">{customSamples.length}</span>
            </div>
            {customSamples.length === 0 ? (
              <p className="admin-empty">
                Вы ещё не загружали файлы. Нажмите «Загрузить файлы» — они появятся на экране выбора
                у всех пользователей в разделе «Мои файлы».
              </p>
            ) : (
              <ul className="admin-list">
                {customSamples.map((sample) => (
                  <li className="admin-row" key={sample.id}>
                    <SampleThumbnail sample={sample} className="admin-thumb" alt="" />
                    <div className="admin-row-info">
                      <input
                        className="input admin-name-input"
                        defaultValue={sample.label}
                        aria-label={`Название файла «${sample.label}»`}
                        onBlur={(event) => {
                          const value = event.target.value.trim() || 'Без названия';
                          if (value !== sample.label) onRenameCustom(sample.id, value);
                          event.target.value = value;
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            event.currentTarget.blur();
                          }
                        }}
                      />
                      <span className="admin-row-meta">
                        {sample.mime === 'application/pdf' ? 'PDF · ' : (sample.width && sample.height ? `${sample.width}×${sample.height} · ` : '')}
                        {formatBytes(sample.size)}
                        {sample.edit ? ' · изменены кадр/масштаб' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onEditSample({ ...sample, type: 'custom', src: sample.url })}
                      aria-label={`Редактировать файл «${sample.label}»: кадрирование и масштаб`}
                      title="Кадрировать и масштабировать"
                    >
                      <IconCrop size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      onClick={() => askDeleteCustom(sample)}
                      aria-label={`Удалить файл «${sample.label}»`}
                      title="Удалить файл"
                    >
                      <IconTrash size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="admin-section" aria-label="Встроенные бланки">
            <div className="admin-section-head">
              <h3>Встроенные бланки</h3>
              <span className="admin-count">
                {visibleBuiltinList.length} из {builtinSamples.length}
              </span>
            </div>
            <p className="admin-hint">
              Название можно изменить, кнопка с рамкой открывает кадрирование и масштабирование,
              корзина убирает бланк с экрана выбора (вернуть можно в разделе «Скрытые бланки»).
            </p>
            {visibleBuiltinList.length === 0 ? (
              <p className="admin-empty">Все встроенные бланки удалены. Их можно вернуть в разделе «Скрытые бланки».</p>
            ) : (
              <ul className="admin-list">
                {visibleBuiltinList.map((sample) => (
                  <li className="admin-row" key={sample.id}>
                    <SampleThumbnail sample={sample} className="admin-thumb" alt="" />
                    <div className="admin-row-info">
                      <input
                        key={`${sample.id}:${sample.label}`}
                        className="input admin-name-input"
                        defaultValue={sample.label}
                        aria-label={`Название бланка «${sample.label}»`}
                        onBlur={(event) => {
                          const value = event.target.value.trim();
                          if (!value) {
                            event.target.value = sample.label;
                            return;
                          }
                          if (value !== sample.label) onRenameBuiltin(sample.id, value);
                          event.target.value = value;
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            event.currentTarget.blur();
                          }
                        }}
                      />
                      <span className="admin-row-meta">
                        Встроенный бланк
                        {sample.edit ? ' · изменены кадр/масштаб' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onEditSample(sample)}
                      aria-label={`Редактировать бланк «${sample.label}»: кадрирование и масштаб`}
                      title="Кадрировать и масштабировать"
                    >
                      <IconCrop size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      onClick={() => askConfirm({
                        title: 'Удалить встроенный бланк?',
                        message: `Бланк «${sample.label}» будет скрыт с экрана выбора у всех пользователей. Вернуть его можно в разделе «Скрытые бланки».`,
                        confirmLabel: 'Удалить',
                        danger: true,
                        onConfirm: () => onToggleBuiltin(sample.id, false),
                      })}
                      aria-label={`Удалить бланк «${sample.label}»`}
                      title="Удалить из выбора"
                    >
                      <IconTrash size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {hiddenBuiltinList.length > 0 && (
            <section className="admin-section" aria-label="Скрытые бланки">
              <div className="admin-section-head">
                <h3>Скрытые бланки</h3>
                <span className="admin-count">{hiddenBuiltinList.length}</span>
              </div>
              <p className="admin-hint">
                Удалённые встроенные бланки скрыты с экрана выбора. Нажмите «Вернуть», чтобы показать бланк снова.
              </p>
              <ul className="admin-list">
                {hiddenBuiltinList.map((sample) => (
                  <li className="admin-row" key={sample.id}>
                    <SampleThumbnail sample={sample} className="admin-thumb" alt="" />
                    <div className="admin-row-info">
                      <span className="admin-row-name">{sample.label}</span>
                      <span className="admin-row-meta">Скрыт</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onToggleBuiltin(sample.id, true)}
                      aria-label={`Вернуть бланк «${sample.label}»`}
                    >
                      Вернуть
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {tab === 'presets' && (
        <div id="admin-panel-presets" role="tabpanel" aria-labelledby="admin-tab-presets" className="admin-panel">
          {serverError && (
            <p className="form-note is-warning" role="status">
              <IconAlert size={16} />
              Нет связи с сервером — сохранить пресеты сейчас не получится.
            </p>
          )}
          <div className="admin-presets-toolbar">
            <p className="admin-hint">
              Пресеты показываются в окне настройки времени. При выборе пресета окончание экзамена
              рассчитывается автоматически от времени начала. Изменения увидят все пользователи
              после нажатия «Сохранить пресеты».
            </p>
            <div className="admin-presets-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetToDefaults}>
                <IconReset size={16} />
                Сбросить к стандартным
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={addPreset}>
                <IconPlus size={16} />
                Добавить пресет
              </button>
            </div>
          </div>

          {draftPresets.length === 0 ? (
            <p className="admin-empty">
              Пресетов пока нет. Нажмите «Добавить пресет», чтобы создать первый, — или верните
              стандартный набор кнопкой «Сбросить к стандартным».
            </p>
          ) : (
            <ul className="admin-list admin-preset-list">
              {draftPresets.map((preset) => (
                <li className="admin-row admin-preset-row" key={preset.id}>
                  <div className="admin-preset-fields">
                    <input
                      className="input admin-preset-name"
                      value={preset.name}
                      placeholder="Название пресета"
                      aria-label="Название пресета"
                      onChange={(event) => updatePreset(preset.id, { name: event.target.value })}
                      onBlur={(event) => {
                        if (!event.target.value.trim()) updatePreset(preset.id, { name: 'Без названия' });
                      }}
                    />
                    <label className="admin-minutes-field">
                      <span className="visually-hidden">Длительность в минутах</span>
                      <input
                        className="input admin-minutes-input"
                        type="number"
                        inputMode="numeric"
                        min={LIMITS.MIN_PRESET_MINUTES}
                        max={LIMITS.MAX_PRESET_MINUTES}
                        step={1}
                        value={preset.minutes === 0 ? '' : preset.minutes}
                        placeholder="мин"
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => {
                          const raw = event.target.value;
                          const n = raw === '' ? 0 : Math.floor(Number(raw));
                          updatePreset(preset.id, {
                            minutes: Number.isFinite(n)
                              ? Math.max(0, Math.min(LIMITS.MAX_PRESET_MINUTES, n))
                              : 0,
                          });
                        }}
                        onBlur={() => {
                          if (!preset.minutes || preset.minutes < LIMITS.MIN_PRESET_MINUTES) {
                            updatePreset(preset.id, { minutes: 60 });
                          }
                        }}
                      />
                      <span className="admin-minutes-suffix" aria-hidden="true">мин</span>
                    </label>
                    <span className="admin-preset-formatted">
                      {preset.minutes > 0 ? formatMinutes(preset.minutes) : '—'}
                    </span>
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      aria-label={`Удалить пресет «${preset.name || 'Без названия'}»`}
                      title="Удалить пресет"
                      onClick={() => removePreset(preset.id)}
                    >
                      <IconTrash size={18} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {presetError && (
            <p className="form-note is-error" role="alert">
              <IconAlert size={16} /> {presetError}
            </p>
          )}

          {presetsDirty ? (
            <div className="admin-presets-footer">
              <span className="admin-dirty-label">
                <span className="admin-dirty-dot" aria-hidden="true" />
                Есть несохранённые изменения
              </span>
              <div className="admin-presets-footer-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={cancelPresetChanges}
                  disabled={savingPresets}
                >
                  Отменить изменения
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={savePresets}
                  disabled={savingPresets}
                >
                  {savingPresets ? 'Сохранение…' : 'Сохранить пресеты'}
                </button>
              </div>
            </div>
          ) : (
            <p className="admin-footer-note">Изменения сохраняются на сервере и применяются у всех пользователей.</p>
          )}
        </div>
      )}

      {tab === 'timeboard' && (
        <div id="admin-panel-timeboard" role="tabpanel" aria-labelledby="admin-tab-timeboard" className="admin-panel">
          {serverError && (
            <p className="form-note is-warning" role="status">
              <IconAlert size={16} />
              Нет связи с сервером — сохранить настройки экрана времени сейчас не получится.
            </p>
          )}

          <div className="admin-presets-toolbar">
            <p className="admin-hint">
              Большой экран времени открывается на весь экран. По умолчанию — тёмный фон и
              автоматическое открытие через 2 минуты после начала экзамена. Порядок элементов:
              статус → оставшееся время → прогресс → текущее время → начало и окончание.
            </p>
            <div className="admin-presets-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetTimeBoardDefaults}>
                <IconReset size={16} />
                Значения по умолчанию
              </button>
            </div>
          </div>

          <div className="admin-settings-card">
            <div className="admin-setting-row">
              <div className="admin-setting-text">
                <span className="admin-setting-title">Автоматически открывать экран времени</span>
                <span className="admin-hint">
                  Через заданное время после начала экзамена панель сама откроется на весь экран
                  (один раз за сессию на каждом устройстве). Закрыть можно кнопкой «Вернуться» или Esc.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftTimeBoard.autoOpen}
                aria-label="Автоматически открывать экран времени"
                className={`switch${draftTimeBoard.autoOpen ? ' is-on' : ''}`}
                onClick={() => updateTimeBoard({ autoOpen: !draftTimeBoard.autoOpen })}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className={`admin-setting-row${draftTimeBoard.autoOpen ? '' : ' is-disabled'}`}>
              <div className="admin-setting-text">
                <span className="admin-setting-title">Открывать через</span>
                <span className="admin-hint">
                  Минут после начала экзамена. 0 — открыть сразу после начала. По умолчанию — 2 минуты.
                </span>
              </div>
              <label className="admin-minutes-field">
                <span className="visually-hidden">Задержка автооткрытия в минутах</span>
                <input
                  className="input admin-minutes-input admin-delay-input"
                  type="number"
                  inputMode="numeric"
                  min={TIME_BOARD_LIMITS.MIN_DELAY_MINUTES}
                  max={TIME_BOARD_LIMITS.MAX_DELAY_MINUTES}
                  step={1}
                  value={draftTimeBoard.delayMinutes}
                  disabled={!draftTimeBoard.autoOpen}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => {
                    const raw = event.target.value;
                    const n = raw === '' ? 0 : Math.floor(Number(raw));
                    updateTimeBoard({
                      delayMinutes: Number.isFinite(n)
                        ? Math.max(TIME_BOARD_LIMITS.MIN_DELAY_MINUTES, Math.min(TIME_BOARD_LIMITS.MAX_DELAY_MINUTES, n))
                        : 0,
                    });
                  }}
                  onBlur={() => {
                    const n = Math.round(Number(draftTimeBoard.delayMinutes));
                    if (!Number.isFinite(n) || n < TIME_BOARD_LIMITS.MIN_DELAY_MINUTES) {
                      updateTimeBoard({ delayMinutes: DEFAULT_TIME_BOARD.delayMinutes });
                    }
                  }}
                />
                <span className="admin-minutes-suffix" aria-hidden="true">мин</span>
              </label>
            </div>

            <div className="admin-setting-row">
              <div className="admin-setting-text">
                <span className="admin-setting-title">Оформление</span>
                <span className="admin-hint">По умолчанию используется тёмный фон.</span>
              </div>
              <div className="theme-choices" role="group" aria-label="Тема экрана времени">
                <button
                  type="button"
                  className={`theme-choice${draftTimeBoard.theme !== 'light' ? ' is-active' : ''}`}
                  aria-pressed={draftTimeBoard.theme !== 'light'}
                  onClick={() => updateTimeBoard({ theme: 'dark' })}
                >
                  <span className="theme-swatch theme-swatch-dark" aria-hidden="true" />
                  Тёмная
                </button>
                <button
                  type="button"
                  className={`theme-choice${draftTimeBoard.theme === 'light' ? ' is-active' : ''}`}
                  aria-pressed={draftTimeBoard.theme === 'light'}
                  onClick={() => updateTimeBoard({ theme: 'light' })}
                >
                  <span className="theme-swatch theme-swatch-light" aria-hidden="true" />
                  Светлая
                </button>
              </div>
            </div>

            <div className="admin-setting-row">
              <div className="admin-setting-text">
                <span className="admin-setting-title">Текущее время</span>
                <span className="admin-hint">Показывать часы в нижнем блоке экрана.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftTimeBoard.showCurrentTime}
                aria-label="Показывать текущее время"
                className={`switch${draftTimeBoard.showCurrentTime ? ' is-on' : ''}`}
                onClick={() => updateTimeBoard({ showCurrentTime: !draftTimeBoard.showCurrentTime })}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="admin-setting-row">
              <div className="admin-setting-text">
                <span className="admin-setting-title">Время начала и окончания</span>
                <span className="admin-hint">Показывать расписание экзамена на большом экране.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftTimeBoard.showSchedule}
                aria-label="Показывать время начала и окончания"
                className={`switch${draftTimeBoard.showSchedule ? ' is-on' : ''}`}
                onClick={() => updateTimeBoard({ showSchedule: !draftTimeBoard.showSchedule })}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="admin-setting-row">
              <div className="admin-setting-text">
                <span className="admin-setting-title">Прогресс экзамена</span>
                <span className="admin-hint">Полоса «сколько прошло» под таймером.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftTimeBoard.showProgress}
                aria-label="Показывать прогресс экзамена"
                className={`switch${draftTimeBoard.showProgress ? ' is-on' : ''}`}
                onClick={() => updateTimeBoard({ showProgress: !draftTimeBoard.showProgress })}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </div>

          {timeBoardError && (
            <p className="form-note is-error" role="alert">
              <IconAlert size={16} /> {timeBoardError}
            </p>
          )}

          {timeBoardDirty ? (
            <div className="admin-presets-footer">
              <span className="admin-dirty-label">
                <span className="admin-dirty-dot" aria-hidden="true" />
                Есть несохранённые изменения
              </span>
              <div className="admin-presets-footer-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={cancelTimeBoardChanges}
                  disabled={savingTimeBoard}
                >
                  Отменить изменения
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={saveTimeBoard}
                  disabled={savingTimeBoard}
                >
                  {savingTimeBoard ? 'Сохранение…' : 'Сохранить настройки'}
                </button>
              </div>
            </div>
          ) : (
            <p className="admin-footer-note">
              Настройки общие для всех устройств и применяются сразу после сохранения.
            </p>
          )}
        </div>
      )}

      {tab === 'updates' && (
        <div id="admin-panel-updates" role="tabpanel" aria-labelledby="admin-tab-updates" className="admin-panel">
          {serverError && !updateApplying && !updateChecking && (
            <p className="form-note is-warning" role="status">
              <IconAlert size={16} />
              Нет связи с сервером — проверка и установка обновлений сейчас недоступны.
            </p>
          )}

          <div className="update-card">
            <div className="update-card-head">
              <div>
                <h3 className="update-heading">Версия приложения</h3>
                {updateInfo ? (
                  <p className="update-current">
                    {updateInfo.current?.version ? `Версия ${updateInfo.current.version}` : 'Версия не определена'}
                    {updateInfo.current?.installedTag ? ` · релиз ${updateInfo.current.installedTag}` : ''}
                    {updateInfo.repo ? ` · ${updateInfo.repo}` : ''}
                    {updateInfo.current?.isGitRepo && updateInfo.current.shortCommit
                      ? ` · git ${updateInfo.current.branch || 'HEAD'} @ ${updateInfo.current.shortCommit}`
                      : ''}
                  </p>
                ) : (
                  <p className="update-current">
                    Нажмите «Проверить обновления», чтобы узнать, есть ли новые релизы на GitHub.
                  </p>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={checkUpdates}
                disabled={updateChecking || updateApplying}
              >
                <IconReset size={16} />
                {updateChecking ? 'Проверка…' : 'Проверить обновления'}
              </button>
            </div>

            {updateError && (
              <p className="form-note is-error" role="alert">
                <IconAlert size={16} /> {updateError}
              </p>
            )}

            {updateDone && (
              <p className="form-note is-success" role="status">
                <IconCheck size={16} /> Обновление установлено. Страница перезагрузится…
              </p>
            )}

            {updateInfo && !updateApplying && !updateDone && (
              updateInfo.updateAvailable ? (
                <div className="update-available">
                  <div className="update-available-head">
                    <div>
                      <strong className="update-available-title">
                        Доступен релиз {updateInfo.latest?.tag}
                        {updateInfo.latest?.name && updateInfo.latest.name !== updateInfo.latest.tag
                          ? ` — ${updateInfo.latest.name}`
                          : ''}
                      </strong>
                      <p className="update-hint">
                        Архив релиза будет скачан с GitHub и установлен в папку проекта, зависимости и
                        клиент пересоберутся, сервер перезапустится. Работает и для серверов, запущенных
                        не из git-клона. Бланки, пресеты и файлы в <code>server-data</code> сохранятся.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={applyUpdate}
                      disabled={updateChecking || updateInfo.dirty}
                    >
                      <IconDownload size={16} />
                      Обновить сейчас
                    </button>
                  </div>
                  {updateInfo.dirty && (
                    <p className="form-note is-warning">
                      <IconAlert size={16} />
                      На сервере есть несохранённые изменения отслеживаемых файлов — обновление недоступно до их коммита или отмены.
                    </p>
                  )}
                  <div className="update-release-meta">
                    {updateInfo.latest?.publishedAt && (
                      <span>Опубликован {formatUpdateDate(updateInfo.latest.publishedAt)}</span>
                    )}
                    {updateInfo.latest?.htmlUrl && (
                      <a href={updateInfo.latest.htmlUrl} target="_blank" rel="noreferrer">
                        Открыть релиз на GitHub ↗
                      </a>
                    )}
                  </div>
                  {updateInfo.latest?.notes?.trim() && (
                    <div className="update-notes" aria-label="Описание релиза">
                      {updateInfo.latest.notes.trim()}
                    </div>
                  )}
                </div>
              ) : (
                <p className="form-note is-success update-ok" role="status">
                  <IconCheck size={16} />
                  {updateInfo.ahead
                    ? `Установленная версия ${updateInfo.current?.version || ''} новее последнего релиза (${updateInfo.latest?.tag || '—'}).`
                    : `Установлена последняя версия${updateInfo.latest?.tag ? ` — релиз ${updateInfo.latest.tag}` : ''}${updateInfo.checkedAt ? ` (проверено ${new Date(updateInfo.checkedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })})` : ''}.`}
                </p>
              )
            )}

            {updateInfo?.lastUpdate && !updateApplying && !updateDone && (
              <p className="update-last">
                Последнее обновление: {formatUpdateDate(updateInfo.lastUpdate.at)}
                {updateInfo.lastUpdate.ok
                  ? ` — успешно${updateInfo.lastUpdate.toTag ? `, релиз ${updateInfo.lastUpdate.toTag}` : ''}${updateInfo.lastUpdate.toVersion ? ` (версия ${updateInfo.lastUpdate.toVersion})` : ''}`
                  : ` — ошибка: ${updateInfo.lastUpdate.error || 'неизвестная ошибка'}`}
              </p>
            )}
          </div>

          {updateApplying && (
            <div className="update-progress" role="status" aria-live="polite">
              <div className="update-progress-head">
                <span className="spinner spinner-sm" aria-hidden="true" />
                <strong>{UPDATE_PHASE_LABELS[updatePhase] || 'Выполняется обновление…'}</strong>
              </div>
              <p className="update-hint">
                Не закрывайте страницу: после сборки сервер перезапустится, и страница обновится автоматически.
              </p>
              {updateLog && <pre className="update-log">{updateLog}</pre>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
