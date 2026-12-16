import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMinutesToTime, buildTimeSchedule, formatDuration, formatMinutes,
  formatTimeFromMinutes, getExamStatus, isValidSchedule, scheduleDurationMinutes,
  splitMinutes, wrapDuration,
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

test('rem положителен и не превышает сутки', () => {
  const schedule = { startMinutes: 9 * 60, endMinutes: 10 * 60 };
  for (let h = 0; h < 24; h += 1) {
    const status = getExamStatus(schedule, new Date(2026, 11, 16, h, 15, 0).getTime());
    assert.ok(status.rem >= 0 && status.rem <= 24 * 60 * 60 * 1000);
  }
});
