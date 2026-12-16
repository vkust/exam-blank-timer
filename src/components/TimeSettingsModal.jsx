import { useEffect, useId, useState } from 'react';
import Modal from './Modal.jsx';
import WheelPicker from './WheelPicker.jsx';
import { IconClose, IconAlert, IconClock } from './Icons.jsx';
import { LABELS } from '../config.js';
import {
  addMinutesToTime, buildTimeSchedule, formatDuration, formatMinutes,
  formatTimeFromMinutes, getExamStatus, isValidSchedule, scheduleDurationMinutes,
  splitMinutes, wrapDuration,
} from '../utils/time.js';

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

function initialFromSchedule(schedule, presets) {
  if (isValidSchedule(schedule)) {
    const s = splitMinutes(schedule.startMinutes);
    const e = splitMinutes(schedule.endMinutes);
    const dur = scheduleDurationMinutes(schedule);
    const matched = presets.find((p) => p.minutes === dur && dur > 0);
    return {
      sH: s.hours,
      sM: s.minutes,
      eH: e.hours,
      eM: e.minutes,
      presetId: matched ? matched.id : null,
    };
  }
  // Организатор выставляет время прямо перед экзаменом: по умолчанию — от текущего момента.
  const now = new Date();
  const sH = now.getHours();
  const sM = now.getMinutes();
  const end = addMinutesToTime(sH, sM, 60);
  return { sH, sM, eH: end.hours, eM: end.minutes, presetId: null };
}

export default function TimeSettingsModal({ open, onClose, schedule, presets, onSave }) {
  const titleId = useId();
  const [sH, setSH] = useState(9);
  const [sM, setSM] = useState(0);
  const [eH, setEH] = useState(10);
  const [eM, setEM] = useState(0);
  const [presetId, setPresetId] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const init = initialFromSchedule(schedule, Array.isArray(presets) ? presets : []);
    setSH(init.sH);
    setSM(init.sM);
    setEH(init.eH);
    setEM(init.eM);
    setPresetId(init.presetId);
    setError('');
    setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const activePreset = presetId ? presets.find((p) => p.id === presetId && p.minutes > 0) : null;

  const handleStartChange = (part, value) => {
    const newSH = part === 'h' ? value : sH;
    const newSM = part === 'm' ? value : sM;
    setSH(newSH);
    setSM(newSM);
    setError('');
    if (activePreset) {
      const end = addMinutesToTime(newSH, newSM, activePreset.minutes);
      setEH(end.hours);
      setEM(end.minutes);
    }
  };

  const handleEndChange = (part, value) => {
    if (part === 'h') setEH(value);
    else setEM(value);
    setPresetId(null);
    setError('');
  };

  const applyPreset = (preset) => {
    setPresetId(preset.id);
    const end = addMinutesToTime(sH, sM, preset.minutes);
    setEH(end.hours);
    setEM(end.minutes);
    setError('');
  };

  const setStartNow = () => {
    const now = new Date();
    const newSH = now.getHours();
    const newSM = now.getMinutes();
    const currentDuration = wrapDuration(sH * 60 + sM, eH * 60 + eM) || 60;
    setSH(newSH);
    setSM(newSM);
    const duration = activePreset ? activePreset.minutes : currentDuration;
    const end = addMinutesToTime(newSH, newSM, duration);
    setEH(end.hours);
    setEM(end.minutes);
    setError('');
  };

  const startMin = sH * 60 + sM;
  const endMin = eH * 60 + eM;
  const durMin = wrapDuration(startMin, endMin);
  const candidate = buildTimeSchedule({
    startHours: sH, startMinutes: sM, endHours: eH, endMinutes: eM,
  });
  const status = candidate ? getExamStatus(candidate, Date.now()).status : 'idle';

  const handleSave = async () => {
    if (durMin === 0) {
      setError('Время начала и окончания совпадает — укажите разные значения.');
      return;
    }
    if (!candidate) {
      setError('Проверьте время начала и окончания.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(candidate);
    } catch (err) {
      setError(err?.message || 'Не удалось сохранить время экзамена');
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={saving ? undefined : onClose} labelledBy={titleId} className="time-modal">
      <div className="modal-header">
        <h2 id={titleId} className="modal-title">{LABELS.APP_TITLE}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть" disabled={saving}>
          <IconClose size={22} />
        </button>
      </div>

      {presets.filter((p) => p.minutes > 0).length > 0 && (
        <div className="presets-block">
          <p className="field-label">Пресеты продолжительности</p>
          <div className="preset-chips" role="group" aria-label="Пресеты продолжительности">
            {presets.filter((p) => p.minutes > 0).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-chip${presetId === preset.id ? ' is-active' : ''}`}
                aria-pressed={presetId === preset.id}
                onClick={() => applyPreset(preset)}
                title={`${preset.name?.trim() || 'Без названия'}: ${formatMinutes(preset.minutes)}`}
              >
                <span>{preset.name?.trim() || 'Без названия'}</span>
                <span className="preset-chip-time">{formatMinutes(preset.minutes)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="time-groups">
        <div className="time-group">
          <p className="time-group-title is-start">{LABELS.START_LABEL}</p>
          <div className="time-wheels">
            <WheelPicker items={HOURS} selected={sH} onSelect={(v) => handleStartChange('h', v)} label="ЧАС" ariaLabel="Часы начала" />
            <WheelPicker items={MINUTES} selected={sM} onSelect={(v) => handleStartChange('m', v)} label="МИН" ariaLabel="Минуты начала" />
          </div>
        </div>
        <div className="time-divider" aria-hidden="true" />
        <div className="time-group">
          <p className="time-group-title is-end">{LABELS.END_LABEL}</p>
          <div className="time-wheels">
            <WheelPicker items={HOURS} selected={eH} onSelect={(v) => handleEndChange('h', v)} label="ЧАС" ariaLabel="Часы окончания" />
            <WheelPicker items={MINUTES} selected={eM} onSelect={(v) => handleEndChange('m', v)} label="МИН" ariaLabel="Минуты окончания" />
          </div>
        </div>
      </div>

      <div className="time-extra">
        <div className="duration-summary">
          <span className="field-label">Длительность</span>
          <strong className="duration-value">{durMin > 0 ? formatMinutes(durMin) : '—'}</strong>
          {candidate && (
            <p className="duration-hint">
              {formatTimeFromMinutes(candidate.startMinutes)} — {formatTimeFromMinutes(candidate.endMinutes)}
              {candidate.endMinutes < candidate.startMinutes ? ' (на следующий день)' : ''}
              {' · '}{formatDuration(durMin * 60 * 1000)}
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={setStartNow}
          title="Установить начало экзамена на текущее время"
        >
          <IconClock size={16} />
          Начать сейчас
        </button>
      </div>

      {status === 'finished' && !error && (
        <p className="form-note is-warning" role="status">
          <IconAlert size={16} /> По этому времени экзамен сегодня уже завершён — проверьте часы.
        </p>
      )}
      {error && (
        <p className="form-note is-error" role="alert">
          <IconAlert size={16} /> {error}
        </p>
      )}

      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
          {LABELS.BTN_CANCEL}
        </button>
        <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
          {saving ? 'Сохранение…' : LABELS.BTN_SAVE}
        </button>
      </div>
    </Modal>
  );
}
