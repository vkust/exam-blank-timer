import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMinutesToTime, buildTimeSchedule, formatDuration, formatMinutes,
  formatTimeFromMinutes, getExamOccurrence, getExamStatus, isValidSchedule,
  scheduleDurationMinutes, shouldAutoOpenTimeBoard, splitMinutes, timeBoardAutoKey,
  wrapDuration,
} from '../src/utils/time.js';

test('formatDuration выводит ЧЧ:ММ:СС с округлением вверх', () => {
  assert.equal(formatDuration(0), '00:00:00');
  assert.equal(formatDuration(-5000), '00:00:00');
  assert.equal(formatDuration(1), '00:00:01');
  assert.equal(formatDuration(59_001), '00:01:00');
  assert.equal(formatDuration(235 * 60 * 1000), '03:55:00');
  assert.equal(formatDuration(24 * 3600 * 1000 + 1000), '24:00:01');
});

test('formatMinutes выводит часы и минуты по-русски', () => {
  assert.equal(formatMinutes(45), '45 мин');
  assert.equal(formatMinutes(60), '1 ч');
  assert.equal(formatMinutes(120), '2 ч');
  assert.equal(formatMinutes(235), '3 ч 55 мин');
  assert.equal(formatMinutes(0), '0 мин');
});

test('formatTimeFromMinutes и splitMinutes', () => {
  assert.equal(formatTimeFromMinutes(9 * 60), '09:00');
  assert.equal(formatTimeFromMinutes(23 * 60 + 59), '23:59');
  assert.equal(formatTimeFromMinutes(24 * 60 + 5), '00:05');
  assert.deepEqual(splitMinutes(235), { hours: 3, minutes: 55 });
});

test('wrapDuration корректно обрабатывает переход через полночь', () => {
  assert.equal(wrapDuration(9 * 60, 12 * 60 + 55), 235);
  assert.equal(wrapDuration(23 * 60, 60), 120);
  assert.equal(wrapDuration(10 * 60, 10 * 60), 0);
});

test('addMinutesToTime переносит через сутки', () => {
  assert.deepEqual(addMinutesToTime(23, 30, 60), { hours: 0, minutes: 30 });
  assert.deepEqual(addMinutesToTime(9, 0, 235), { hours: 12, minutes: 55 });
});

test('buildTimeSchedule: обычное и ночное расписание', () => {
  assert.deepEqual(
    buildTimeSchedule({ startHours: 10, startMinutes: 0, endHours: 12, endMinutes: 55 }),
    { startMinutes: 600, endMinutes: 775 },
  );
  const night = buildTimeSchedule({ startHours: 23, startMinutes: 0, endHours: 1, endMinutes: 30 });
  assert.deepEqual(night, { startMinutes: 1380, endMinutes: 90 });
  assert.equal(scheduleDurationMinutes(night), 150);
  assert.equal(isValidSchedule(night), true);
});

test('buildTimeSchedule отклоняет некорректные данные и нулевую длительность', () => {
  assert.equal(buildTimeSchedule({ startHours: 10, startMinutes: 0, endHours: 10, endMinutes: 0 }), null);
  assert.equal(buildTimeSchedule({ startHours: 24, startMinutes: 0, endHours: 11, endMinutes: 0 }), null);
  assert.equal(buildTimeSchedule({ startHours: 10, startMinutes: 60, endHours: 11, endMinutes: 0 }), null);
  assert.equal(isValidSchedule(null), false);
  assert.equal(isValidSchedule({ startMinutes: 600, endMinutes: 600 }), false);
  assert.equal(isValidSchedule({ startMinutes: 600, endMinutes: 720 }), true);
});

test('getExamStatus: idle, waiting, running, finished в течение дня', () => {
  assert.deepEqual(getExamStatus(null, Date.now()), { status: 'idle', rem: 0, progress: 0 });
  const schedule = { startMinutes: 10 * 60, endMinutes: 12 * 60 };
  const at = (h, m, s = 0) => new Date(2026, 11, 16, h, m, s, 0).getTime();

  const early = getExamStatus(schedule, at(9, 0));
  assert.equal(early.status, 'waiting');
  assert.equal(early.rem, 60 * 60 * 1000);
  assert.equal(early.progress, 0);

  const running = getExamStatus(schedule, at(11, 0));
  assert.equal(running.status, 'running');
  assert.equal(running.rem, 60 * 60 * 1000);
  assert.equal(running.progress, 0.5);

  const finished = getExamStatus(schedule, at(12, 0));
  assert.deepEqual(finished, { status: 'finished', rem: 0, progress: 1 });

  // На следующий день расписание снова актуально (привязки к дате нет).
  const nextDay = new Date(2026, 11, 17, 10, 30, 0).getTime();
  const nextRunning = getExamStatus(schedule, nextDay);
  assert.equal(nextRunning.status, 'running');
  assert.equal(nextRunning.rem, 90 * 60 * 1000);
});

test('ночной экзамен корректно считается после полуночи', () => {
  const schedule = { startMinutes: 23 * 60, endMinutes: 60 }; // 23:00 — 01:00
  const at = (day, h, m) => new Date(2026, 11, day, h, m, 0, 0).getTime();

  const beforeMidnight = getExamStatus(schedule, at(16, 23, 30));
  assert.equal(beforeMidnight.status, 'running');
  assert.equal(beforeMidnight.rem, 90 * 60 * 1000);

  const afterMidnight = getExamStatus(schedule, at(17, 0, 30));
  assert.equal(afterMidnight.status, 'running');
  assert.equal(afterMidnight.rem, 30 * 60 * 1000);
  assert.equal(afterMidnight.progress, 0.75);

  const afterEnd = getExamStatus(schedule, at(17, 2, 0));
  assert.equal(afterEnd.status, 'waiting');
  assert.equal(afterEnd.rem, (21 * 60 + 0) * 60 * 1000);

  const waitingEvening = getExamStatus(schedule, at(16, 22, 0));
  assert.equal(waitingEvening.status, 'waiting');
  assert.equal(waitingEvening.rem, 60 * 60 * 1000);
});

test('getExamOccurrence возвращает границы сессии, включая ночной переход', () => {
  const schedule = { startMinutes: 10 * 60, endMinutes: 12 * 60 };
  const occ = getExamOccurrence(schedule, new Date(2026, 11, 16, 11, 0).getTime());
  assert.equal(occ.startAt, new Date(2026, 11, 16, 10, 0, 0, 0).getTime());
  assert.equal(occ.endAt, new Date(2026, 11, 16, 12, 0, 0, 0).getTime());
  assert.equal(getExamOccurrence(null, Date.now()), null);

  const night = { startMinutes: 23 * 60, endMinutes: 60 };
  const afterMidnight = getExamOccurrence(night, new Date(2026, 11, 17, 0, 30).getTime());
  assert.equal(afterMidnight.startAt, new Date(2026, 11, 16, 23, 0, 0, 0).getTime());
  assert.equal(afterMidnight.endAt, new Date(2026, 11, 17, 1, 0, 0, 0).getTime());
});

test('shouldAutoOpenTimeBoard: автооткрытие через 2 минуты после начала', () => {
  const schedule = { startMinutes: 10 * 60, endMinutes: 12 * 60 };
  const at = (h, m, s = 0) => new Date(2026, 11, 16, h, m, s, 0).getTime();
  const settings = { autoOpen: true, delayMinutes: 2, theme: 'dark' };

  assert.deepEqual(shouldAutoOpenTimeBoard({ schedule, now: at(9, 59, 30), settings }), { open: false, key: null });
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(10, 0, 30), settings }).open, false);
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(10, 1, 59), settings }).open, false);

  const due = shouldAutoOpenTimeBoard({ schedule, now: at(10, 2, 0), settings });
  assert.equal(due.open, true);
  assert.ok(due.key);
  const occ = getExamOccurrence(schedule, at(10, 2, 0));
  assert.equal(due.key, timeBoardAutoKey(occ, schedule, 2));

  // Повторно в той же сессии не открываем
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(10, 5, 0), settings, alreadyOpenedKey: due.key }).open, false);
  // В следующей сессии (другой день) ключ другой
  const nextDay = shouldAutoOpenTimeBoard({ schedule, now: new Date(2026, 11, 17, 10, 2, 0).getTime(), settings, alreadyOpenedKey: due.key });
  assert.equal(nextDay.open, true);
  assert.notEqual(nextDay.key, due.key);
});

test('shouldAutoOpenTimeBoard: выключено, нулевая задержка, завершённый экзамен', () => {
  const schedule = { startMinutes: 10 * 60, endMinutes: 12 * 60 };
  const at = (h, m, s = 0) => new Date(2026, 11, 16, h, m, s, 0).getTime();
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(10, 5), settings: { autoOpen: false, delayMinutes: 2 } }).open, false);
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(10, 0, 0), settings: { autoOpen: true, delayMinutes: 0 } }).open, true);
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(12, 30), settings: { autoOpen: true, delayMinutes: 2 } }).open, false);
  assert.equal(shouldAutoOpenTimeBoard({ schedule, now: at(9, 30), settings: { autoOpen: true, delayMinutes: 2 } }).open, false);
  assert.equal(shouldAutoOpenTimeBoard({ schedule: null, now: at(10, 30), settings: { autoOpen: true, delayMinutes: 2 } }).open, false);
});

test('rem положителен и не превышает сутки', () => {
  const schedule = { startMinutes: 9 * 60, endMinutes: 10 * 60 };
  for (let h = 0; h < 24; h += 1) {
    const status = getExamStatus(schedule, new Date(2026, 11, 16, h, 15, 0).getTime());
    assert.ok(status.rem >= 0 && status.rem <= 24 * 60 * 60 * 1000);
  }
});
