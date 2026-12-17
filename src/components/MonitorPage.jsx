import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../utils/api.js';
import {
  STORAGE, safeGet, safeSet, loadAdminToken, saveAdminToken, clearAdminToken,
} from '../utils/storage.js';
import { formatDuration, formatTimeFromMinutes, getExamStatus } from '../utils/time.js';
import {
  IconMonitor, IconLogout, IconLock, IconAlert, IconClock,
  IconPen, IconSearch, IconClose, IconCards, IconList, IconCompact,
  IconChevronDown, IconCheck,
} from './Icons.jsx';

const STATUS_LABELS = {
  idle: 'Таймер не запущен',
  waiting: 'Ожидание начала',
  running: 'До конца осталось',
  finished: 'Экзамен завершён',
};

const MINI_STATUS = {
  idle: 'не запущен',
  waiting: 'ожидание',
  running: 'идёт',
  finished: 'завершён',
};

const VIEW_OPTIONS = [
  { id: 'cards', label: 'Карточки', title: 'Подробные карточки', Icon: IconCards },
  { id: 'list', label: 'Список', title: 'Компактный список', Icon: IconList },
  { id: 'mini', label: 'Минималистичный', title: 'Минималистичный вид', Icon: IconCompact },
];

const SORT_OPTIONS = [
  { id: 'online', label: 'В сети, затем по имени', title: 'Сначала компьютеры в сети, затем по имени' },
  { id: 'name', label: 'По имени компьютера', title: 'По алфавиту имени компьютера' },
  { id: 'blank', label: 'По названию бланка', title: 'По названию открытого бланка' },
  { id: 'timer', label: 'По статусу таймера', title: 'Идут экзамены → ожидают начала → завершены → без таймера' },
  { id: 'remaining', label: 'По оставшемуся времени', title: 'Сначала меньше оставшегося времени у активных таймеров' },
  { id: 'recent', label: 'По последней активности', title: 'Сначала недавно выходившие на связь' },
];

const FILTER_OPTIONS = [
  { id: 'all', label: 'Все', title: 'Все компьютеры' },
  { id: 'online', label: 'В сети', title: 'Компьютеры в сети' },
  { id: 'offline', label: 'Не в сети', title: 'Компьютеры не в сети' },
  { id: 'running', label: 'Идут', title: 'Идут экзамены' },
  { id: 'waiting', label: 'Ожидают', title: 'Ожидают начала' },
  { id: 'finished', label: 'Завершены', title: 'Экзамен завершён' },
  { id: 'idle', label: 'Без таймера', title: 'Таймер не запущен' },
];

function formatAgo(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec} с назад`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} мин назад`;
  return `${Math.floor(min / 60)} ч назад`;
}

function formatUpdated(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const NOTE_MAX_LENGTH = 200;

/** Свободное поле заметки/названия. Сохраняется на сервере по Enter или при потере фокуса. */
function MonitorNoteField({ clientId, computerName, note, token, onAuthError }) {
  const inputId = `monitor-note-${clientId}`;
  const [value, setValue] = useState(note || '');
  const [status, setStatus] = useState('idle'); // idle | saving | saved | error
  const [error, setError] = useState('');
  const valueRef = useRef(note || '');
  const savedRef = useRef(note || '');
  const statusRef = useRef('idle');
  const focusedRef = useRef(false);
  const hintTimerRef = useRef(null);
  const onAuthErrorRef = useRef(onAuthError);
  valueRef.current = value;
  onAuthErrorRef.current = onAuthError;

  // Синхронизация с опросом сервера, если поле не редактируется и нет локальных несохранённых правок.
  useEffect(() => {
    const incoming = note || '';
    if (incoming === savedRef.current) return;
    if (focusedRef.current || statusRef.current === 'saving') return;
    if (valueRef.current !== savedRef.current) return;
    savedRef.current = incoming;
    valueRef.current = incoming;
    setValue(incoming);
  }, [note]);

  useEffect(() => () => window.clearTimeout(hintTimerRef.current), []);

  const persist = async () => {
    const target = valueRef.current.trim();
    if (target === savedRef.current) {
      if (valueRef.current !== savedRef.current) {
        valueRef.current = savedRef.current;
        setValue(savedRef.current);
      }
      if (statusRef.current !== 'saving') {
        statusRef.current = 'idle';
        setStatus('idle');
        setError('');
      }
      return;
    }
    statusRef.current = 'saving';
    setStatus('saving');
    setError('');
    try {
      const res = await api.saveMonitorNote(clientId, target, token);
      const saved = res?.note || '';
      savedRef.current = saved;
      valueRef.current = saved;
      setValue(saved);
      statusRef.current = 'saved';
      setStatus('saved');
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => {
        if (statusRef.current === 'saved') {
          statusRef.current = 'idle';
          setStatus('idle');
        }
      }, 1800);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthErrorRef.current?.();
        return;
      }
      statusRef.current = 'error';
      setStatus('error');
      setError(err?.message || 'Не удалось сохранить');
    }
  };

  const handleChange = (event) => {
    const next = event.target.value;
    valueRef.current = next;
    setValue(next);
    if (statusRef.current === 'saved') {
      window.clearTimeout(hintTimerRef.current);
      statusRef.current = 'idle';
      setStatus('idle');
    }
    if (error) {
      setError('');
      if (statusRef.current === 'error') {
        statusRef.current = 'idle';
        setStatus('idle');
      }
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      valueRef.current = savedRef.current;
      setValue(savedRef.current);
      statusRef.current = 'idle';
      setStatus('idle');
      setError('');
      event.currentTarget.blur();
    }
  };

  let statusText = '';
  let statusClass = '';
  if (status === 'saving') statusText = 'Сохранение…';
  else if (status === 'saved') { statusText = 'Сохранено'; statusClass = ' is-saved'; }
  else if (status === 'error') { statusText = error || 'Ошибка сохранения'; statusClass = ' is-error'; }

  return (
    <div className="monitor-note-field">
      <span className="monitor-note-icon" aria-hidden="true"><IconPen size={13} /></span>
      <input
        id={inputId}
        type="text"
        className={`monitor-note-input${statusText ? ' has-status' : ''}`}
        value={value}
        maxLength={NOTE_MAX_LENGTH}
        placeholder="Заметка…"
        aria-label={`Заметка для компьютера ${computerName}`}
        title="Заметка или название. Enter — сохранить, Esc — отменить"
        autoComplete="off"
        disabled={status === 'saving'}
        onFocus={() => { focusedRef.current = true; }}
        onBlur={() => { focusedRef.current = false; persist(); }}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
      />
      {statusText && (
        <span className={`monitor-note-status${statusClass}`} aria-live="polite">
          {statusText}
        </span>
      )}
    </div>
  );
}

function ClientCard({ client, token, onAuthError }) {
  const { status, rem, progress } = client.examStatus;
  const urgent = status === 'running' && rem <= 5 * 60 * 1000;
  const selected = client.selected;
  const computerName = client.name || 'Компьютер';
  return (
    <article className={`monitor-card${client.online ? '' : ' is-offline'}`}>
      <div className="monitor-card-head">
        <div className="monitor-device-wrap">
          <span className={`monitor-online-dot${client.online ? ' is-on' : ''}`} aria-hidden="true" />
          <div className="monitor-device-text">
            <strong className="monitor-computer-name" title={computerName}>
              {computerName}
            </strong>
            <span className="monitor-device-meta">
              <span className="monitor-browser" title="Браузер и операционная система">
                {client.device || 'Браузер'}
              </span>
              {client.ip && <span className="monitor-meta-sep" aria-hidden="true">·</span>}
              <span className="monitor-ip mono">{client.ip || '—'}</span>
            </span>
          </div>
        </div>
        <span className={`monitor-presence${client.online ? ' is-on' : ''}`}>
          {client.online ? 'в сети' : `не в сети · ${formatAgo(client.lastSeenAgo)}`}
        </span>
      </div>

      <div className="monitor-sample">
        <span className="monitor-label">Открытый бланк</span>
        {selected ? (
          <strong className="monitor-sample-name" title={selected.label}>
            <span className="monitor-sample-text">{selected.label}</span>
            {selected.type === 'local' && <span className="monitor-local-tag">локально</span>}
          </strong>
        ) : (
          <span className="monitor-sample-empty">Бланк не выбран (экран выбора)</span>
        )}
      </div>

      <div className={`monitor-timer is-${status}`}>
        <div className="monitor-timer-top">
          <span className={`status-pill is-${status}`}>{STATUS_LABELS[status]}</span>
          {client.schedule && (
            <span className="monitor-schedule mono">
              {formatTimeFromMinutes(client.schedule.startMinutes)} — {formatTimeFromMinutes(client.schedule.endMinutes)}
            </span>
          )}
        </div>
        <span className={`monitor-countdown mono is-${status}${urgent ? ' is-urgent' : ''}`}>
          {formatDuration(rem)}
        </span>
        {(status === 'running' || status === 'finished') && (
          <div className="monitor-progress" aria-hidden="true">
            <div
              className={`monitor-progress-fill${status === 'finished' || urgent ? ' is-danger' : ''}`}
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        )}
        {!client.schedule && (
          <span className="monitor-no-schedule">Время экзамена на этом компьютере не задано</span>
        )}
      </div>

      <MonitorNoteField
        clientId={client.clientId}
        computerName={computerName}
        note={client.note || ''}
        token={token}
        onAuthError={onAuthError}
      />
    </article>
  );
}

function ClientListRow({ client, token, onAuthError }) {
  const { status, rem } = client.examStatus;
  const urgent = status === 'running' && rem <= 5 * 60 * 1000;
  const selected = client.selected;
  const computerName = client.name || 'Компьютер';
  return (
    <div className={`monitor-list-row${client.online ? '' : ' is-offline'}`} role="row">
      <div className="monitor-list-cell monitor-list-device" role="cell" data-label="Компьютер">
        <div className="monitor-list-device-top">
          <span className={`monitor-online-dot${client.online ? ' is-on' : ''}`} aria-hidden="true" />
          <strong className="monitor-computer-name" title={computerName}>{computerName}</strong>
          <span className={`monitor-presence monitor-list-presence${client.online ? ' is-on' : ''}`}>
            {client.online ? 'в сети' : `не в сети · ${formatAgo(client.lastSeenAgo)}`}
          </span>
        </div>
        <span className="monitor-device-meta">
          <span className="monitor-browser">{client.device || 'Браузер'}</span>
          {client.ip && <span className="monitor-meta-sep" aria-hidden="true">·</span>}
          <span className="monitor-ip mono">{client.ip || '—'}</span>
        </span>
      </div>

      <div className="monitor-list-cell monitor-list-blank" role="cell" data-label="Бланк">
        {selected ? (
          <strong className="monitor-list-sample" title={selected.label}>
            <span className="monitor-list-sample-text">{selected.label}</span>
            {selected.type === 'local' && <span className="monitor-local-tag">локально</span>}
          </strong>
        ) : (
          <span className="monitor-sample-empty">Бланк не выбран</span>
        )}
      </div>

      <div className="monitor-list-cell monitor-list-timer" role="cell" data-label="Таймер">
        <div className="monitor-list-timer-top">
          <span className={`status-pill is-${status}`}>{STATUS_LABELS[status]}</span>
          {client.schedule && (
            <span className="monitor-schedule mono">
              {formatTimeFromMinutes(client.schedule.startMinutes)} — {formatTimeFromMinutes(client.schedule.endMinutes)}
            </span>
          )}
        </div>
        <span className={`monitor-list-countdown mono is-${status}${urgent ? ' is-urgent' : ''}`}>
          {formatDuration(rem)}
        </span>
      </div>

      <div className="monitor-list-cell monitor-list-note" role="cell">
        <MonitorNoteField
          clientId={client.clientId}
          computerName={computerName}
          note={client.note || ''}
          token={token}
          onAuthError={onAuthError}
        />
      </div>
    </div>
  );
}

function ClientMiniCard({ client, token, onAuthError }) {
  const { status, rem } = client.examStatus;
  const urgent = status === 'running' && rem <= 5 * 60 * 1000;
  const selected = client.selected;
  const computerName = client.name || 'Компьютер';
  const sampleText = selected ? selected.label : 'Бланк не выбран';
  return (
    <article className={`monitor-mini-card${client.online ? '' : ' is-offline'}`}>
      <div className="monitor-mini-head">
        <span
          className={`monitor-online-dot${client.online ? ' is-on' : ''}`}
          title={client.online ? 'в сети' : `не в сети · ${formatAgo(client.lastSeenAgo)}`}
          aria-hidden="true"
        />
        <strong className="monitor-mini-name" title={computerName}>{computerName}</strong>
        <span className={`monitor-mini-status is-${status}`}>{MINI_STATUS[status]}</span>
      </div>
      <div className="monitor-mini-main">
        <span className="monitor-mini-sample" title={sampleText}>
          <span className="monitor-mini-sample-text">{sampleText}</span>
          {selected?.type === 'local' && <span className="monitor-local-tag">локально</span>}
        </span>
        <span className={`monitor-mini-countdown mono is-${status}${urgent ? ' is-urgent' : ''}`}>
          {formatDuration(rem)}
        </span>
      </div>
      <div className="monitor-mini-meta">
        <span className="monitor-mini-browser">
          {client.online ? (client.device || 'Браузер') : `не в сети · ${formatAgo(client.lastSeenAgo)}`}
        </span>
        <span className="monitor-mini-ip mono">{client.ip || '—'}</span>
      </div>
      <MonitorNoteField
        clientId={client.clientId}
        computerName={computerName}
        note={client.note || ''}
        token={token}
        onAuthError={onAuthError}
      />
    </article>
  );
}

/** Кастомный доступный выпадающий список сортировки: стабильное меню без нативных скачков. */
function SortDropdown({ value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.id === value));
  const selected = options[selectedIndex] || options[0];
  const listId = 'monitor-sort-listbox';

  const closeMenu = useCallback((focusButton = false) => {
    setOpen(false);
    setActiveIndex(-1);
    if (focusButton) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onDocDown = (event) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(event.target)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('touchstart', onDocDown);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('touchstart', onDocDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const activeEl = menuRef.current?.querySelector('.monitor-sort-option.is-selected');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
    return undefined;
  }, [open]);

  const openMenu = () => {
    setActiveIndex(selectedIndex);
    setOpen(true);
  };

  const chooseOption = (option) => {
    if (option.id !== value) onChange(option.id);
    setOpen(false);
    setActiveIndex(-1);
    buttonRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIndex((current) => Math.min(options.length - 1, (current < 0 ? selectedIndex : current) + 1));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIndex((current) => Math.max(0, (current < 0 ? selectedIndex : current) - 1));
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      const option = options[activeIndex];
      if (option) chooseOption(option);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'Tab' && open) {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className="monitor-sort-dropdown" ref={rootRef}>
      <button
        type="button"
        ref={buttonRef}
        className={`monitor-sort-button${open ? ' is-open' : ''}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Сортировка компьютеров: ${selected.label}`}
        aria-activedescendant={open && activeIndex >= 0 ? `monitor-sort-option-${options[activeIndex]?.id}` : undefined}
        onClick={() => (open ? closeMenu(true) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="monitor-sort-value">{selected.label}</span>
        <span className="monitor-sort-chevron" aria-hidden="true"><IconChevronDown size={16} /></span>
      </button>
      {open && (
        <div className="monitor-sort-menu" id={listId} role="listbox" aria-label="Варианты сортировки" ref={menuRef}>
          {options.map((option, index) => {
            const isSelected = option.id === value;
            const isActive = index === activeIndex;
            return (
              <button
                key={option.id}
                type="button"
                id={`monitor-sort-option-${option.id}`}
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                title={option.title || option.label}
                className={`monitor-sort-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chooseOption(option)}
              >
                <span className="monitor-sort-option-text">{option.label}</span>
                {isSelected && <IconCheck size={15} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function MonitorPage() {
  const [token, setToken] = useState(() => loadAdminToken());
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [data, setData] = useState(null);
  const [fetchError, setFetchError] = useState('');
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState(() => {
    const saved = safeGet(STORAGE.MONITOR_VIEW);
    return VIEW_OPTIONS.some((v) => v.id === saved) ? saved : 'cards';
  });
  const [sort, setSort] = useState(() => {
    const saved = safeGet(STORAGE.MONITOR_SORT);
    return SORT_OPTIONS.some((s) => s.id === saved) ? saved : 'online';
  });
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState('all');
  const [onlyNotes, setOnlyNotes] = useState(false);
  const collator = useMemo(() => new Intl.Collator('ru', { numeric: true, sensitivity: 'base' }), []);

  useEffect(() => { safeSet(STORAGE.MONITOR_VIEW, view); }, [view]);
  useEffect(() => { safeSet(STORAGE.MONITOR_SORT, sort); }, [sort]);

  // Тик каждую секунду для обратного отсчёта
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

  const handleAuthExpired = useCallback(() => {
    clearAdminToken();
    setToken(null);
    setData(null);
    setLoginError('Сессия истекла — войдите снова');
  }, []);

  const fetchClients = useCallback(async (tokenObj) => {
    if (!tokenObj) return;
    try {
      const res = await api.getMonitorClients(tokenObj.token);
      setData(res);
      setFetchError('');
      setFetchedAt(Date.now());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleAuthExpired();
        return;
      }
      setFetchError(err?.message || 'Нет связи с сервером');
    }
  }, [handleAuthExpired]);

  useEffect(() => {
    if (!token) return undefined;
    fetchClients(token);
    const timer = window.setInterval(() => fetchClients(token), 2500);
    const onVisible = () => { if (!document.hidden) fetchClients(token); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [token, fetchClients]);

  const handleLogin = async (event) => {
    event.preventDefault();
    if (!password) {
      setLoginError('Введите пароль');
      return;
    }
    setLoggingIn(true);
    setLoginError('');
    try {
      const res = await api.login(password);
      const tokenObj = { token: res.token, expiresAt: res.expiresAt };
      saveAdminToken(tokenObj.token, tokenObj.expiresAt);
      setToken(tokenObj);
      setPassword('');
      setFetchError('');
    } catch (err) {
      setLoginError(err?.message || 'Не удалось войти');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearAdminToken();
    setToken(null);
    setData(null);
    setFetchError('');
  };

  const clients = data?.clients || [];
  const enriched = useMemo(() => clients.map((client) => {
    const clientNow = now + (Number(client.clockOffsetMs) || 0);
    const examStatus = getExamStatus(client.schedule, clientNow);
    return {
      ...client,
      examStatus,
      lastSeenAgo: Math.max(0, now - client.lastSeen),
    };
  }), [clients, now]);

  const filterCounts = useMemo(() => {
    const counts = { all: 0, online: 0, offline: 0, running: 0, waiting: 0, finished: 0, idle: 0, notes: 0 };
    for (const client of enriched) {
      counts.all += 1;
      counts[client.online ? 'online' : 'offline'] += 1;
      counts[client.examStatus.status] += 1;
      if (String(client.note || '').trim()) counts.notes += 1;
    }
    return counts;
  }, [enriched]);

  const visibleClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = enriched.filter((client) => {
      if (filterKind === 'online' && !client.online) return false;
      if (filterKind === 'offline' && client.online) return false;
      if (!['all', 'online', 'offline'].includes(filterKind) && client.examStatus.status !== filterKind) return false;
      if (onlyNotes && !String(client.note || '').trim()) return false;
      if (q) {
        const hay = [
          client.name, client.note, client.selected?.label, client.device, client.ip,
          STATUS_LABELS[client.examStatus.status],
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const statusOrder = { running: 0, waiting: 1, finished: 2, idle: 3 };
    return filtered.sort((a, b) => {
      const onlineDiff = Number(b.online) - Number(a.online);
      const nameCmp = collator.compare(String(a.name || ''), String(b.name || ''));
      if (sort === 'name') return nameCmp || onlineDiff;
      if (sort === 'blank') {
        return collator.compare(
          String(a.selected?.label || 'яяя'),
          String(b.selected?.label || 'яяя'),
        ) || nameCmp || onlineDiff;
      }
      if (sort === 'timer') {
        const orderDiff = (statusOrder[a.examStatus.status] ?? 9) - (statusOrder[b.examStatus.status] ?? 9);
        return orderDiff || (a.examStatus.rem - b.examStatus.rem) || nameCmp;
      }
      if (sort === 'remaining') {
        const groupOf = (status) => {
          if (status === 'running' || status === 'waiting') return 0;
          if (status === 'finished') return 1;
          return 2;
        };
        const aGroup = groupOf(a.examStatus.status);
        const bGroup = groupOf(b.examStatus.status);
        if (aGroup !== bGroup) return aGroup - bGroup;
        if (aGroup === 0) {
          return (a.examStatus.rem - b.examStatus.rem) || nameCmp || onlineDiff;
        }
        return nameCmp || onlineDiff;
      }
      if (sort === 'recent') {
        return (b.lastSeen - a.lastSeen) || onlineDiff || nameCmp;
      }
      return onlineDiff || nameCmp || collator.compare(
        String(a.selected?.label || 'яяя'),
        String(b.selected?.label || 'яяя'),
      );
    });
  }, [enriched, query, filterKind, onlyNotes, sort, collator]);

  const hasActiveFilters = Boolean(query.trim()) || filterKind !== 'all' || onlyNotes;
  const resetFilters = () => {
    setQuery('');
    setFilterKind('all');
    setOnlyNotes(false);
  };

  const onlineCount = enriched.filter((c) => c.online).length;
  const runningCount = enriched.filter((c) => c.online && c.examStatus.status === 'running').length;
  const waitingCount = enriched.filter((c) => c.online && c.examStatus.status === 'waiting').length;

  if (!token) {
    return (
      <div className="monitor-page monitor-login-page">
        <form className="monitor-login-card" onSubmit={handleLogin} noValidate>
          <span className="monitor-login-icon"><IconMonitor size={30} /></span>
          <h1>Мониторинг компьютеров</h1>
          <p>
            Введите пароль администратора, чтобы видеть, какие бланки открыты и какие таймеры
            запущены на других компьютерах.
          </p>
          <label className="field-label" htmlFor="monitor-password">Пароль администратора</label>
          <div className="password-row">
            <input
              id="monitor-password"
              className="input"
              type="password"
              value={password}
              autoComplete="current-password"
              placeholder="Пароль администратора"
              onChange={(e) => { setPassword(e.target.value); if (loginError) setLoginError(''); }}
              disabled={loggingIn}
              autoFocus
            />
            <span className="monitor-lock-icon" aria-hidden="true"><IconLock size={18} /></span>
          </div>
          {loginError && (
            <p className="form-note is-error" role="alert"><IconAlert size={16} /> {loginError}</p>
          )}
          <button type="submit" className="btn btn-primary" disabled={loggingIn}>
            {loggingIn ? 'Проверка…' : 'Войти'}
          </button>
          <a className="monitor-back-link" href="./">← Вернуться к бланкам</a>
        </form>
      </div>
    );
  }

  return (
    <div className="monitor-page">
      <header className="monitor-header">
        <div className="monitor-heading">
          <span className="monitor-heading-icon"><IconMonitor size={26} /></span>
          <div>
            <h1>Мониторинг компьютеров</h1>
            <p>
              Имена компьютеров, выбранные бланки и таймеры. Данные обновляются автоматически
              {fetchedAt ? ` · обновлено в ${formatUpdated(fetchedAt)}` : ''}.
            </p>
          </div>
        </div>
        <div className="monitor-header-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fetchClients(token)}>
            <IconClock size={16} />
            Обновить
          </button>
          <a className="btn btn-secondary btn-sm" href="./">К бланкам</a>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            <IconLogout size={16} />
            Выйти
          </button>
        </div>
      </header>

      {fetchError && (
        <p className="form-note is-warning monitor-note" role="status">
          <IconAlert size={16} /> {fetchError} — показаны последние полученные данные.
        </p>
      )}

      <div className="monitor-summary">
        <div className="monitor-summary-card">
          <span className="monitor-label">Компьютеров в сети</span>
          <strong>{onlineCount}<span className="monitor-summary-total"> / {enriched.length}</span></strong>
        </div>
        <div className="monitor-summary-card">
          <span className="monitor-label">Идут экзамены</span>
          <strong className="is-running">{runningCount}</strong>
        </div>
        <div className="monitor-summary-card">
          <span className="monitor-label">Ожидают начала</span>
          <strong className="is-waiting">{waitingCount}</strong>
        </div>
      </div>

      {enriched.length > 0 && (
        <div className="monitor-toolbar">
          <div className="monitor-toolbar-row">
            <div className="monitor-search">
              <span className="monitor-search-icon" aria-hidden="true"><IconSearch size={15} /></span>
              <input
                type="search"
                className="monitor-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск: имя, бланк, заметка, IP…"
                aria-label="Поиск компьютеров"
              />
              {query && (
                <button
                  type="button"
                  className="monitor-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="Очистить поиск"
                  title="Очистить поиск"
                >
                  <IconClose size={14} />
                </button>
              )}
            </div>

            <div className="monitor-sort">
              <span className="monitor-sort-label">Сортировка</span>
              <SortDropdown value={sort} options={SORT_OPTIONS} onChange={setSort} />
            </div>

            <div className="monitor-view-switch" role="group" aria-label="Вид отображения">
              {VIEW_OPTIONS.map(({ id, label, title, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`monitor-view-btn${view === id ? ' is-active' : ''}`}
                  aria-pressed={view === id}
                  title={title}
                  onClick={() => setView(id)}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="monitor-filters-row">
            <div className="monitor-filter-chips" role="group" aria-label="Фильтр компьютеров">
              {FILTER_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`monitor-filter-chip${filterKind === option.id ? ' is-active' : ''}`}
                  aria-pressed={filterKind === option.id}
                  title={option.title}
                  onClick={() => setFilterKind(option.id)}
                >
                  {option.label}
                  <span className="monitor-filter-chip-count">{filterCounts[option.id] ?? 0}</span>
                </button>
              ))}
              <button
                type="button"
                className={`monitor-filter-chip monitor-filter-notes${onlyNotes ? ' is-active' : ''}`}
                aria-pressed={onlyNotes}
                title="Только компьютеры с заполненной заметкой"
                onClick={() => setOnlyNotes((value) => !value)}
              >
                <IconPen size={12} />
                С заметкой
                <span className="monitor-filter-chip-count">{filterCounts.notes}</span>
              </button>
            </div>
            {hasActiveFilters && (
              <button type="button" className="monitor-filter-reset" onClick={resetFilters}>
                Сбросить фильтры
              </button>
            )}
            <span className="monitor-filter-count" role="status">
              Показано {visibleClients.length} из {enriched.length}
            </span>
          </div>
        </div>
      )}

      {data === null && !fetchError ? (
        <div className="monitor-empty" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Загрузка данных…</p>
        </div>
      ) : enriched.length === 0 ? (
        <div className="monitor-empty">
          <span className="monitor-empty-icon"><IconMonitor size={26} /></span>
          <h2>Пока нет подключённых компьютеров</h2>
          <p>
            Откройте приложение на другом компьютере или в другом браузере — он появится здесь
            автоматически в течение нескольких секунд.
          </p>
        </div>
      ) : visibleClients.length === 0 ? (
        <div className="monitor-empty monitor-empty-filtered">
          <span className="monitor-empty-icon"><IconSearch size={26} /></span>
          <h2>Ничего не найдено</h2>
          <p>Попробуйте изменить запрос или сбросить фильтры.</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
            Сбросить фильтры
          </button>
        </div>
      ) : view === 'cards' ? (
        <div className="monitor-grid" aria-label="Компьютеры">
          {visibleClients.map((client) => (
            <ClientCard
              key={client.clientId}
              client={client}
              token={token.token}
              onAuthError={handleAuthExpired}
            />
          ))}
        </div>
      ) : view === 'list' ? (
        <div className="monitor-list" role="table" aria-label="Компьютеры">
          <div className="monitor-list-head" role="row">
            <span role="columnheader">Компьютер</span>
            <span role="columnheader">Бланк</span>
            <span role="columnheader">Таймер</span>
            <span role="columnheader">Заметка</span>
          </div>
          {visibleClients.map((client) => (
            <ClientListRow
              key={client.clientId}
              client={client}
              token={token.token}
              onAuthError={handleAuthExpired}
            />
          ))}
        </div>
      ) : (
        <div className="monitor-mini-grid" aria-label="Компьютеры">
          {visibleClients.map((client) => (
            <ClientMiniCard
              key={client.clientId}
              client={client}
              token={token.token}
              onAuthError={handleAuthExpired}
            />
          ))}
        </div>
      )}

      <p className="monitor-footer-note">
        Компьютеры отправляют данные каждые 5 секунд; компьютер считается офлайн, если данных нет
        дольше 15 секунд. Имя компьютера можно изменить в приложении на самом компьютере — нажмите
        на название под часами. Заметка сохраняется в поле «Заметка…» по Enter или при переходе к
        другому полю. Таймеры и выбранные бланки хранятся локально на каждом компьютере.
      </p>
    </div>
  );
}
