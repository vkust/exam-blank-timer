/**
 * Общий список файлов и проверки для сборки релизных архивов.
 * Используется scripts/package-release.mjs и scripts/package-portable.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';

export const RELEASE_INCLUDE = [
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

export const REQUIRED_BUILD_FILES = [
  'dist/index.html',
  'dist/monitor.html',
  'dist/app.js',
  'dist/monitor.js',
  'dist/sw.js',
  'dist/pdf.worker.min.mjs',
];

export function ensureReleaseInputs(root) {
  for (const rel of REQUIRED_BUILD_FILES) {
    if (!fs.existsSync(path.join(root, rel))) {
      throw new Error(`Нет файла ${rel}. Сначала выполните: npm run build`);
    }
  }
  for (const rel of RELEASE_INCLUDE) {
    if (!fs.existsSync(path.join(root, rel))) {
      throw new Error(`Не найден файл или папка для архива: ${rel}`);
    }
  }
}

export function copyReleaseFiles(root, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const rel of RELEASE_INCLUDE) {
    const from = path.join(root, rel);
    const to = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
  }
}
