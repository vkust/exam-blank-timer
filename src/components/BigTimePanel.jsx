import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  IconClose, IconClock, IconFullscreen, IconFullscreenExit,
} from './Icons.jsx';
import { DEFAULT_TIME_BOARD, LABELS } from '../config.js';
import { formatDuration, formatTimeFromMinutes } from '../utils/time.js';

const STATUS_TEXT = {
  idle: LABELS.STATUS_IDLE,
  waiting: LABELS.STATUS_WAITING,
  running: LABELS.STATUS_RUNNING,
  finished: LABELS.STATUS_FINISHED,
};

/**
 * Большой экран времени на весь экран.
 * Иерархия по важности: статус → оставшееся время → прогресс →
 * текущее время → время начала и окончания.
 */
export default function BigTimePanel({
  open,
  now,
  examStatus,
  schedule,
  settings,
  onClose,
  isFullscreen,
  onToggleFullscreen,
  fullscreenSupported,
}) {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    const timer = window.setTimeout(() => {
      panelRef.current?.focus?.({ preventScroll: true });
    }, 30);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown, true);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        try { previouslyFocused.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    };
  }, [open]);

  if (!open) return null;

  const cfg = { ...DEFAULT_TIME_BOARD, ...(settings || {}) };
  const theme = cfg.theme === 'light' ? 'light' : 'dark';
  const { status, rem, progress } = examStatus;
  const urgent = status === 'running' && rem <= 5 * 60 * 1000;
  const clock = new Date(now);
  const currentTime = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const startText = schedule ? formatTimeFromMinutes(schedule.startMinutes) : '--:--';
  const endText = schedule ? formatTimeFromMinutes(schedule.endMinutes) : '--:--';
  const isOvernight = schedule && schedule.endMinutes < schedule.startMinutes;
  const showProgress = cfg.showProgress && (status === 'running' || status === 'finished');
  const hasInfo = cfg.showCurrentTime || cfg.showSchedule;

  return createPortal(
    <div
      ref={panelRef}
      className={`time-board theme-${theme} status-${status}${urgent ? ' is-urgent' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Экран времени экзамена"
      tabIndex={-1}
    >
      <header className="tb-header">
        <div className="tb-brand">
          <IconClock size={20} />
          <span>Экзамен · время</span>
        </div>
        <div className="tb-controls">
          {fullscreenSupported && (
            <button
              type="button"
              className="tb-btn"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'}
            >
              {isFullscreen ? <IconFullscreenExit size={18} /> : <IconFullscreen size={18} />}
              <span>{isFullscreen ? 'В окно' : 'Во весь экран'}</span>
            </button>
          )}
          <button
            type="button"
            className="tb-btn tb-btn-close"
            onClick={onClose}
            title="Вернуться (Esc)"
            aria-label="Вернуться к бланку (Esc)"
          >
            <IconClose size={20} />
            <span>Вернуться</span>
          </button>
        </div>
      </header>

      <main className="tb-main">
        <div className={`tb-status is-${status}`}>{STATUS_TEXT[status] || ''}</div>
        <div className={`tb-countdown mono is-${status}${urgent ? ' is-urgent' : ''}`}>
          {formatDuration(rem)}
        </div>

        {showProgress && (
          <div
            className={`tb-progress${status === 'finished' || urgent ? ' is-danger' : ''}`}
            role="progressbar"
            aria-label="Пройдено времени экзамена"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div className="tb-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}

        {hasInfo && (
          <div className="tb-info">
            {cfg.showCurrentTime && (
              <div className="tb-card tb-card-clock">
                <span className="tb-label">Текущее время</span>
                <span className="tb-clock mono">{currentTime}</span>
              </div>
            )}
            {cfg.showSchedule && (
              <div className="tb-card tb-card-schedule">
                <div className="tb-schedule-item">
                  <span className="tb-label">Начало</span>
                  <span className="tb-schedule-value mono">{startText}</span>
                </div>
                <span className="tb-schedule-sep" aria-hidden="true" />
                <div className="tb-schedule-item">
                  <span className="tb-label">Окончание{isOvernight ? ' (след. день)' : ''}</span>
                  <span className="tb-schedule-value mono">{endText}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>,
    document.body,
  );
}
