/**
 * Собирает готовые к развёртыванию архивы релиза в release/:
 *   exam-blank-timer-v<версия>.tar.gz
 *   exam-blank-timer-v<версия>.zip
 *
 * В архив входят исходники, скрипты, документация и уже собранный dist/,
 * поэтому его достаточно распаковать и выполнить `npm start` (Node.js 22+).
 * Не входят: node_modules, server-data, .git, archive, release, .env.
 *
 * Перед запуском должен быть выполнен `npm run build`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) throw new Error('В package.json не указана версия');

const folderName = `exam-blank-timer-v${version}`;
const releaseDir = path.join(root, 'release');
const stageParent = path.join(releaseDir, '.stage');
const stageDir = path.join(stageParent, folderName);

const requiredBuildFiles = [
  'dist/index.html',
  'dist/monitor.html',
  'dist/app.js',
  'dist/monitor.js',
  'dist/sw.js',
  'dist/pdf.worker.min.mjs',
];
for (const rel of requiredBuildFiles) {
  if (!fs.existsSync(path.join(root, rel))) {
    throw new Error(`Нет файла ${rel}. Сначала выполните: npm run build`);
  }
}

const include = [
  'dist',
  'public',
  'src',
  'scripts',
  'tests',
  'package.json',
  'package-lock.json',
  'README.md',
  'CHANGELOG.md',
  'AGENTS.md',
  '.env.example',
  '.gitignore',
];
for (const rel of include) {
  if (!fs.existsSync(path.join(root, rel))) {
    throw new Error(`Не найден файл или папка для архива: ${rel}`);
  }
}

fs.rmSync(releaseDir, { recursive: true, force: true });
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
  for (const rel of include) {
    const from = path.join(root, rel);
    const to = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
  }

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
