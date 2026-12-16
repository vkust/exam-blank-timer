import {
  IconReset, IconSettings, IconFullscreen, IconFullscreenExit, IconClock, IconExpand,
  IconMonitor, IconPen,
} from './Icons.jsx';
import { LABELS } from '../config.js';
import { formatDuration, formatTimeFromMinutes } from '../utils/time.js';

const STATUS_LABEL = {
  idle: LABELS.STATUS_IDLE,
  waiting: LABELS.STATUS_WAITING,
  running: LABELS.STATUS_RUNNING,
  finished: LABELS.STATUS_FINISHED,
};

export default function Sidebar({
  now, schedule, examStatus, computerName, onOpenComputerName, onOpenSettings, onReset, onOpenAdmin,
  onToggleFullscreen, isFullscreen, fullscreenSupported, onOpenBigBoard,
}) {
  const { status, rem, progress } = examStatus;
  const urgent = status === 'running' && rem <= 5 * 60 * 1000;
  const clock = new Date(now);
  const currentTime = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
  const startText = schedule ? formatTimeFromMinutes(schedule.startMinutes) : '--:--';
  const endText = schedule ? formatTimeFromMinutes(schedule.endMinutes) : '--:--';
  const dateText = schedule ? 'Время экзамена' : 'Настроить время';

  return (
    <aside className="sidebar" aria-label="Панель экзамена">
      <div className="sidebar-main">
        <div className="clock">
          <span className="eyebrow">{LABELS.CURRENT_TIME}</span>
          <span className="clock-time mono">{currentTime}</span>
          <button
            type="button"
            className="computer-name-chip"
            onClick={onOpenComputerName}
            aria-label={`Имя компьютера: ${computerName}. Изменить имя компьютера`}
            title="Изменить имя компьютера"
          >
            <IconMonitor size={13} />
            <span className="computer-name-chip-text">{computerName}</span>
            <IconPen size={11} />
          </button>
        </div>

        <button
          type="button"
          className="schedule-card"
          onClick={onOpenSettings}
          aria-label={`${LABELS.APP_TITLE}: начало ${startText}, окончание ${endText}. Открыть настройки`}
          title="Настроить время экзамена"
        >
          <span className="schedule-date">
            <IconClock size={13} />
            {dateText}
          </span>
          <span className="schedule-row">
            <span className="eyebrow is-start">{LABELS.START_LABEL}</span>
            <span className="schedule-time mono">{startText}</span>
          </span>
          <span className="schedule-row">
            <span className="eyebrow is-end">{LABELS.END_LABEL}</span>
            <span className="schedule-time mono">{endText}</span>
          </span>
        </button>

        <div className="timer-block">
          <button
            type="button"
            className="timer-open"
            onClick={onOpenBigBoard}
            aria-label="Открыть экран времени во весь экран"
            title="Открыть экран времени во весь экран (T)"
          >
            <span className="timer-open-icon" aria-hidden="true"><IconExpand size={15} /></span>
            <span className={`status-pill is-${status}`} aria-live="polite">{STATUS_LABEL[status]}</span>
            <span className={`countdown mono is-${status}${urgent ? ' is-urgent' : ''}`}>
              {formatDuration(rem)}
            </span>
            <span className="mobile-schedule mono">
              {schedule ? `${startText} — ${endText}` : 'Время экзамена не задано'}
            </span>
          </button>
          {(status === 'running' || status === 'finished') && (
            <div
              className={`progress${status === 'finished' ? ' is-finished' : ''}${urgent ? ' is-urgent' : ''}`}
              role="progressbar"
              aria-label="Пройдено времени экзамена"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
            >
              <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>
      </div>

      <div className="sidebar-actions">
        <button
          type="button"
          className="side-btn side-btn-name"
          onClick={onOpenComputerName}
          aria-label={`Имя компьютера: ${computerName}. Изменить имя компьютера`}
          title="Имя компьютера"
        >
          <IconMonitor size={18} />
        </button>
        <button
          type="button"
          className="side-btn side-btn-settings"
          onClick={onOpenSettings}
          aria-label="Настроить время экзамена"
          title="Настроить время экзамена"
        >
          <IconClock size={18} />
        </button>
        <button
          type="button"
          className="side-btn side-btn-reset"
          onClick={onReset}
          aria-label="Сбросить настройки и рисунки"
          title="Сбросить настройки и рисунки"
        >
          <IconReset size={18} />
        </button>
        <button
          type="button"
          className="side-btn"
          onClick={onOpenAdmin}
          aria-label="Админ-панель: образцы и пресеты"
          title="Админ-панель"
        >
          <IconSettings size={19} />
        </button>
        {fullscreenSupported && (
          <button
            type="button"
            className="side-btn"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим'}
            title={isFullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим'}
          >
            {isFullscreen ? <IconFullscreenExit size={19} /> : <IconFullscreen size={19} />}
          </button>
        )}
      </div>
    </aside>
  );
}
