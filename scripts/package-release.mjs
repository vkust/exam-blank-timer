/**
 * Собирает универсальные архивы релиза в release/ (без Node.js внутри):
 *   exam-blank-timer-v<версия>.tar.gz
 *   exam-blank-timer-v<версия>.zip
 *
 * В архив входят исходники, скрипты, документация и уже собранный dist/.
 * Для запуска нужен установленный Node.js 22+ (`npm start`).
 * Не входят: node_modules, server-data, .git, archive, release, .env.
 *
 * Для архивов со встроенным Node.js (Windows x64 / Linux x64) см. package-portable.mjs.
 * Перед запуском должен быть выполнен `npm run build`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyReleaseFiles, ensureReleaseInputs } from './release-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) throw new Error('В package.json не указана версия');

ensureReleaseInputs(root);

const folderName = `exam-blank-timer-v${version}`;
const releaseDir = path.join(root, 'release');
const stageParent = path.join(releaseDir, '.stage');
const stageDir = path.join(stageParent, folderName);

fs.rmSync(stageParent, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });

const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Команда "${cmd} ${args.join(' ')}" завершилась с кодом ${result.status}`);
  }
};

const tarPath = path.join(releaseDir, `${folderName}.tar.gz`);
const zipPath = path.join(releaseDir, `${folderName}.zip`);

try {
  copyReleaseFiles(root, stageDir);
  run('tar', ['-czf', tarPath, '-C', stageParent, folderName]);

  if (process.platform === 'win32') {
    // Встроенный bsdtar в Windows 10+ умеет создавать zip через -a.
    run('tar', ['-a', '-c', '-f', zipPath, '-C', stageParent, folderName]);
  } else {
    const zipResult = spawnSync('zip', ['-qr', zipPath, folderName], {
      cwd: stageParent,
      stdio: 'inherit',
    });
    if (zipResult.error || zipResult.status !== 0) {
      run('python3', ['-m', 'zipfile', '-c', zipPath, folderName], { cwd: stageParent });
    }
  }
} finally {
  fs.rmSync(stageParent, { recursive: true, force: true });
}

const sizeMb = (file) => (fs.statSync(file).size / (1024 * 1024)).toFixed(2);
console.log(`Готовые архивы релиза v${version}:`);
console.log(`  release/${folderName}.tar.gz — ${sizeMb(tarPath)} МБ`);
console.log(`  release/${folderName}.zip — ${sizeMb(zipPath)} МБ`);
