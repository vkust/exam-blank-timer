/**
 * Имя компьютера для страницы мониторинга: общие чистые функции для клиента и сервера.
 * Пользователь может задать своё имя; если оно пустое — используется короткое имя
 * по умолчанию на основе clientId (например, «Компьютер 3FA8»).
 */

export const COMPUTER_NAME_MAX_LENGTH = 40;

/** Нормализует введённое пользователем имя: схлопывает пробелы, обрезает до лимита. */
export function normalizeComputerName(input) {
  if (typeof input !== 'string') return '';
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return Array.from(clean).slice(0, COMPUTER_NAME_MAX_LENGTH).join('').trim();
}

/** Имя по умолчанию для clientId: «Компьютер XXXX». */
export function defaultComputerName(clientId) {
  const raw = String(clientId || '')
    .replace(/^client-/, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const code = raw.slice(-4).padStart(4, '0');
  return `Компьютер ${code}`;
}
