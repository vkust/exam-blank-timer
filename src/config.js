/**
 * Настройки приложения.
 * Встроенные образцы лежат в public/samples и копируются в dist/samples при сборке.
 */
export const BUILTIN_SAMPLES = [
  { id: 'rus-218', label: 'Русский язык · 218', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-218.jpg' },
  { id: 'rus-219', label: 'Русский язык · 219', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-219.jpg' },
  { id: 'rus-222', label: 'Русский язык · 222', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-222.jpg' },
  { id: 'rus-223', label: 'Русский язык · 223', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-223.jpg' },
  { id: 'rus-301', label: 'Русский язык · 301', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-301.jpg' },
  { id: 'rus-303', label: 'Русский язык · 303', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-303.jpg' },
  { id: 'rus-304', label: 'Русский язык · 304', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-rus-304.jpg' },
  { id: 'mat-02', label: 'Математика · 02', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-mat-02.jpg' },
  { id: 'mat-22', label: 'Математика · 22', group: 'ЕГЭ · Бланк регистрации', file: 'samples/ege-mat-22.jpg' },
  { id: 'soch', label: 'Итоговое сочинение', group: 'Итоговое сочинение', file: 'samples/soch-blank.jpg' },
];

export const DEFAULT_PRESETS = [
  { id: 'preset-ege', name: 'ЕГЭ', minutes: 235 },
  { id: 'preset-soch', name: 'Итоговое сочинение', minutes: 235 },
  { id: 'preset-trial', name: 'Пробный экзамен', minutes: 120 },
  { id: 'preset-short', name: 'Срез знаний', minutes: 45 },
];

// Глобальные настройки большого экрана времени (админка → «Экран времени»).
export const DEFAULT_TIME_BOARD = {
  autoOpen: true, // автоматически открывать экран времени после начала экзамена
  delayMinutes: 2, // через сколько минут после начала экзамена открывать
  theme: 'dark', // 'dark' — тёмный фон (по умолчанию), 'light' — светлый
  showCurrentTime: true,
  showSchedule: true,
  showProgress: true,
};

export const TIME_BOARD_LIMITS = {
  MIN_DELAY_MINUTES: 0,
  MAX_DELAY_MINUTES: 180,
};

export const DRAWING = {
  // Толщина штриха как доля ширины изображения: три уровня для пера и ластика.
  PEN_WIDTHS: [0.002, 0.004, 0.007],
  ERASER_WIDTHS: [0.03, 0.05, 0.075],
  DEFAULT_SIZE: 1,
  COLORS: [
    { value: '#0f172a', name: 'Чёрный' },
    { value: '#ef4444', name: 'Красный' },
    { value: '#2563eb', name: 'Синий' },
    { value: '#10b981', name: 'Зелёный' },
  ],
  MAX_UNDO: 60,
};

export function strokeWidthFor(tool, sizeIndex) {
  const list = tool === 'eraser' ? DRAWING.ERASER_WIDTHS : DRAWING.PEN_WIDTHS;
  const idx = Math.min(list.length - 1, Math.max(0, Math.round(sizeIndex ?? DRAWING.DEFAULT_SIZE)));
  return list[idx];
}

export const AUTO_HIDE_DELAY = 5000;

export const LIMITS = {
  MAX_UPLOAD_BYTES: 40 * 1024 * 1024, // исходный файл на устройстве
  MAX_IMAGE_SIDE: 2560, // длинная сторона после сжатия
  RECOMPRESS_ABOVE_BYTES: 1.8 * 1024 * 1024,
  MAX_PRESET_MINUTES: 1439,
  MIN_PRESET_MINUTES: 1,
};

export const LABELS = {
  APP_TITLE: 'Настройка времени экзамена',
  CURRENT_TIME: 'Текущее время',
  START_LABEL: 'Начало экзамена',
  END_LABEL: 'Окончание экзамена',
  STATUS_RUNNING: 'До конца осталось',
  STATUS_IDLE: 'Таймер не запущен',
  STATUS_FINISHED: 'Экзамен завершён',
  STATUS_WAITING: 'Ожидание начала',
  BTN_CANCEL: 'Отмена',
  BTN_SAVE: 'Сохранить',
  BTN_DONE: 'Готово',
  ADD_SAMPLE: 'Выберите образец или загрузите свой',
  UPLOAD_BTN: 'Загрузить файл с устройства',
};
