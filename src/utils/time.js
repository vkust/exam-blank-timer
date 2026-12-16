/**
 * Чистые функции для работы со временем экзамена.
 * Расписание задаётся временем суток (без привязки к дате): организатор
 * выставляет начало и окончание непосредственно перед экзаменом.
 * Не зависят от DOM — используются в приложении, на сервере и в тестах.
 */

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const MINUTES_PER_DAY = 24 * 60;

/** Секунды в формате ЧЧ:ММ:СС (для таймера). */
export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

/** Минуты от полуночи -> «ЧЧ:ММ». */
export function formatTimeFromMinutes(total) {
  const n = ((Math.round(Number(total) || 0) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Минуты -> «3 ч 55 мин», «45 мин», «2 ч». */
export function formatMinutes(total) {
  const n = Math.max(0, Math.round(Number(total) || 0));
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${m} мин`;
}

/** Минуты от полуночи -> { hours, minutes }. */
export function splitMinutes(total) {
  const n = ((Math.round(total) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return { hours: Math.floor(n / 60), minutes: n % 60 };
}

/** Длительность от startMin до endMin с переходом через полночь (0..1439). */
export function wrapDuration(startMin, endMin) {
  return ((endMin - startMin) % MINUTES_PER_DAY + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/** Прибавить минуты к времени суток. */
export function addMinutesToTime(hours, minutes, delta) {
  return splitMinutes(hours * 60 + minutes + delta);
}

/** Собирает расписание из времени суток. Возвращает null при некорректных данных. */
export function buildTimeSchedule({ startHours, startMinutes, endHours, endMinutes }) {
  const nums = [startHours, startMinutes, endHours, endMinutes];
  if (nums.some((n) => !Number.isInteger(n))) return null;
  if (startHours < 0 || startHours > 23 || endHours < 0 || endHours > 23) return null;
  if (startMinutes < 0 || startMinutes > 59 || endMinutes < 0 || endMinutes > 59) return null;
  const start = startHours * 60 + startMinutes;
  const end = endHours * 60 + endMinutes;
  if (start === end) return null;
  return { startMinutes: start, endMinutes: end };
}

/** Проверка расписания (из глобального состояния сервера). */
export function isValidSchedule(schedule) {
  return Boolean(
    schedule
    && Number.isInteger(schedule.startMinutes)
    && Number.isInteger(schedule.endMinutes)
    && schedule.startMinutes >= 0
    && schedule.startMinutes < MINUTES_PER_DAY
    && schedule.endMinutes >= 0
    && schedule.endMinutes < MINUTES_PER_DAY
    && schedule.startMinutes !== schedule.endMinutes,
  );
}

/** Длительность расписания в минутах. */
export function scheduleDurationMinutes(schedule) {
  if (!isValidSchedule(schedule)) return 0;
  return wrapDuration(schedule.startMinutes, schedule.endMinutes);
}

/**
 * Текущая (или ближайшая сегодняшняя) сессия экзамена: абсолютные метки начала и окончания.
 * Для ночного экзамена после полуночи возвращает сессию, начавшуюся вчера.
 */
export function getExamOccurrence(schedule, now) {
  if (!isValidSchedule(schedule)) return null;
  const nowDate = new Date(now);
  const y = nowDate.getFullYear();
  const mo = nowDate.getMonth();
  const d = nowDate.getDate();
  const { startMinutes, endMinutes } = schedule;
  const sH = Math.floor(startMinutes / 60);
  const sM = startMinutes % 60;
  const eH = Math.floor(endMinutes / 60);
  const eM = endMinutes % 60;
  const makeDate = (dayOffset, h, m) => new Date(y, mo, d + dayOffset, h, m, 0, 0).getTime();

  const overnight = endMinutes < startMinutes;
  if (overnight) {
    const yStart = makeDate(-1, sH, sM);
    const yEnd = makeDate(0, eH, eM);
    if (now >= yStart && now < yEnd) {
      return { startAt: yStart, endAt: yEnd };
    }
  }
  const startAt = makeDate(0, sH, sM);
  let endAt = makeDate(0, eH, eM);
  if (endAt <= startAt) endAt = makeDate(1, eH, eM);
  return { startAt, endAt };
}

/** Ключ сессии для однократного автооткрытия большого экрана времени. */
export function timeBoardAutoKey(occurrence, schedule, delayMinutes) {
  if (!occurrence || !isValidSchedule(schedule)) return null;
  return `${occurrence.startAt}:${schedule.startMinutes}:${schedule.endMinutes}:${Math.max(0, Number(delayMinutes) || 0)}`;
}

/**
 * Нужно ли автоматически открыть большой экран времени.
 * Возвращает { open, key }: key нужно сохранить, чтобы не открывать повторно в этой же сессии.
 */
export function shouldAutoOpenTimeBoard({ schedule, now, settings, alreadyOpenedKey = null }) {
  if (!settings || !settings.autoOpen || !isValidSchedule(schedule)) {
    return { open: false, key: null };
  }
  const status = getExamStatus(schedule, now);
  if (status.status !== 'running') return { open: false, key: null };
  const occurrence = getExamOccurrence(schedule, now);
  if (!occurrence) return { open: false, key: null };
  const delay = Math.max(0, Math.min(24 * 60, Number(settings.delayMinutes) || 0));
  if (now < occurrence.startAt + delay * MINUTE_MS) return { open: false, key: null };
  const key = timeBoardAutoKey(occurrence, schedule, delay);
  if (alreadyOpenedKey && alreadyOpenedKey === key) return { open: false, key: null };
  return { open: true, key };
}

/**
 * Статус экзамена на момент now (timestamp, мс).
 * Расписание повторяется каждый день; ночной экзамен (окончание раньше начала)
 * корректно определяется и после полуночи.
 * status: 'idle' | 'waiting' | 'running' | 'finished'
 */
export function getExamStatus(schedule, now) {
  if (!isValidSchedule(schedule)) {
    return { status: 'idle', rem: 0, progress: 0 };
  }
  const nowDate = new Date(now);
  const y = nowDate.getFullYear();
  const mo = nowDate.getMonth();
  const d = nowDate.getDate();
  const { startMinutes, endMinutes } = schedule;
  const sH = Math.floor(startMinutes / 60);
  const sM = startMinutes % 60;
  const eH = Math.floor(endMinutes / 60);
  const eM = endMinutes % 60;

  const makeDate = (dayOffset, h, m) => new Date(y, mo, d + dayOffset, h, m, 0, 0).getTime();

  // Текущая дневная сессия (окончание может перейти на следующие сутки).
  const startToday = makeDate(0, sH, sM);
  let endToday = makeDate(0, eH, eM);
  const overnight = endMinutes < startMinutes;
  if (endToday <= startToday) endToday = makeDate(1, eH, eM);

  // Для ночного экзамена проверяем ещё и сессию, начавшуюся вчера.
  if (overnight) {
    const startYesterday = makeDate(-1, sH, sM);
    const endYesterday = makeDate(0, eH, eM);
    if (now >= startYesterday && now < endYesterday) {
      const total = endYesterday - startYesterday;
      return {
        status: 'running',
        rem: endYesterday - now,
        progress: Math.min(1, Math.max(0, (now - startYesterday) / total)),
      };
    }
  }

  if (now >= startToday && now < endToday) {
    const total = endToday - startToday;
    return {
      status: 'running',
      rem: endToday - now,
      progress: Math.min(1, Math.max(0, (now - startToday) / total)),
    };
  }
  if (now < startToday) {
    return { status: 'waiting', rem: startToday - now, progress: 0 };
  }
  return { status: 'finished', rem: 0, progress: 1 };
}
