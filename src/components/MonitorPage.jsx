import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../utils/api.js';
import { loadAdminToken, saveAdminToken, clearAdminToken } from '../utils/storage.js';
import { formatDuration, formatTimeFromMinutes, getExamStatus } from '../utils/time.js';
import {
  IconMonitor, IconLogout, IconLock, IconAlert, IconClock,
} from './Icons.jsx';

const STATUS_LABELS = {
  idle: 'Таймер не запущен',
  waiting: 'Ожидание начала',
  running: 'До конца осталось',
  finished: 'Экзамен завершён',
};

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

/** Свободное поле заметки/названия в карточке компьютера. Сохраняется на сервере по Enter или при потере фокуса. */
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
      <div className="monitor-note-label">
        <label htmlFor={inputId}>Заметка или название</label>
        <span className={`monitor-note-status${statusClass}`} aria-live="polite">
          {statusText}
        </span>
      </div>
      <input
        id={inputId}
        type="text"
        className="monitor-note-input"
        value={value}
        maxLength={NOTE_MAX_LENGTH}
        placeholder="Например, Кабинет 204 или заметка…"
        aria-label={`Заметка или название для компьютера ${computerName}`}
        autoComplete="off"
        disabled={status === 'saving'}
        onFocus={() => { focusedRef.current = true; }}
        onBlur={() => { focusedRef.current = false; persist(); }}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
      />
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
      ) : (
        <div className="monitor-grid">
          {enriched.map((client) => {
            const { status, rem, progress } = client.examStatus;
            const urgent = status === 'running' && rem <= 5 * 60 * 1000;
            const selected = client.selected;
            return (
              <article className={`monitor-card${client.online ? '' : ' is-offline'}`} key={client.clientId}>
                <div className="monitor-card-head">
                  <div className="monitor-device-wrap">
                    <span className={`monitor-online-dot${client.online ? ' is-on' : ''}`} aria-hidden="true" />
                    <div className="monitor-device-text">
                      <strong className="monitor-computer-name" title={client.name || 'Компьютер'}>
                        {client.name || 'Компьютер'}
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
                  computerName={client.name || 'Компьютер'}
                  note={client.note || ''}
                  token={token.token}
                  onAuthError={handleAuthExpired}
                />
              </article>
            );
          })}
        </div>
      )}

      <p className="monitor-footer-note">
        Компьютеры отправляют данные каждые 5 секунд; компьютер считается офлайн, если данных нет
        дольше 15 секунд. Имя компьютера можно изменить в приложении на самом компьютере — нажмите
        на название под часами. Заметка или название в карточке сохраняются на сервере по Enter или
        при переходе к другому полю. Таймеры и выбранные бланки хранятся локально на каждом компьютере.
      </p>
    </div>
  );
}
