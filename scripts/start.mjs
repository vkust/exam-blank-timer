/**
 * Супервизор сервера: запускает scripts/server.mjs и перезапускает его
 * после обновления (сервер завершается с кодом 75). npm start использует этот файл.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverScript = path.join(root, 'scripts', 'server.mjs');
const RESTART_CODE = 75;

let child = null;
let stopping = false;

function startServer() {
  if (stopping) return;
  child = spawn(process.execPath, [serverScript], {
    cwd: root,
    env: { ...process.env, EXAM_SUPERVISED: '1' },
    stdio: 'inherit',
    windowsHide: false,
  });
  child.on('error', (err) => {
    console.error('Не удалось запустить сервер:', err?.message || err);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) return;
    if (code === RESTART_CODE) {
      console.log('Перезапуск сервера после обновления...');
      setTimeout(startServer, 300);
      return;
    }
    if (signal) process.exit(0);
    process.exit(code ?? 0);
  });
}

function stop(signal) {
  if (stopping) return;
  stopping = true;
  try { child?.kill(signal || 'SIGTERM'); } catch { /* ignore */ }
  setTimeout(() => process.exit(0), 1200).unref();
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGHUP', () => stop('SIGHUP'));

startServer();
