/**
 * Собирает автономные архивы релиза со встроенным Node.js 22 LTS и npm:
 *   release/exam-blank-timer-v<версия>-windows-x64.zip  (start.cmd)
 *   release/exam-blank-timer-v<версия>-linux-x64.tar.gz (start.sh)
 *
 * На сервере нужен только распаковать архив и запустить start-скрипт:
 * Node.js и npm уже внутри (node/), клиент собран в dist/.
 * Перед запуском должен быть выполнен `npm run build`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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
const stageParent = path.join(releaseDir, '.portable-stage');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-portable-node-'));
const NODE_DIST_INDEX = 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt';
const NSSM_URL = 'https://nssm.cc/release/nssm-2.24.zip';
const NSSM_ZIP_SHA256 = '727d1e42275c605e0f04aba98095c38a8e1e46def453cdffce42869428aa6743';
const WINDOWS_SERVICE_FILES = [
  'install-service.cmd',
  'install-service.ps1',
  'uninstall-service.cmd',
  'uninstall-service.ps1',
];

const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Команда "${cmd} ${args.join(' ')}" завершилась с кодом ${result.status}`);
  }
};

async function fetchText(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Не удалось получить ${url}: HTTP ${res.status}`);
  return res.text();
}

async function downloadFile(url, destPath, expectedSha256) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Не удалось скачать ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (expectedSha256) {
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual !== expectedSha256) {
      throw new Error(`Контрольная сумма не совпала для ${url}`);
    }
  }
  fs.writeFileSync(destPath, buf);
}

function extractZip(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (process.platform === 'win32') {
    run('tar', ['-xf', archive, '-C', dest]);
    return;
  }
  const zipRes = spawnSync('unzip', ['-q', archive, '-d', dest], { stdio: 'pipe' });
  if (!zipRes.error && zipRes.status === 0) return;
  run('python3', ['-m', 'zipfile', '-e', archive, dest]);
}

function extractTarGz(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (process.platform === 'win32') {
    // bsdtar в Windows не умеет создавать симлинки из Linux-архива; они не нужны —
    // для запуска используются только bin/node, LICENSE и lib/node_modules/npm.
    run('tar', [
      '-xzf', archive, '-C', dest,
      '--exclude', '*/bin/npm',
      '--exclude', '*/bin/npx',
      '--exclude', '*/bin/corepack',
    ]);
    return;
  }
  run('tar', ['-xzf', archive, '-C', dest]);
}

function printSize(label, file) {
  const mb = (fs.statSync(file).size / (1024 * 1024)).toFixed(2);
  console.log(`  ${label} — ${mb} МБ`);
}

function createZip(stageDir, archivePath) {
  if (process.platform === 'win32') {
    run('tar', ['-a', '-c', '-f', archivePath, '-C', stageParent, path.basename(stageDir)]);
    return;
  }
  const zipRes = spawnSync('zip', ['-qr', archivePath, path.basename(stageDir)], {
    cwd: stageParent,
    stdio: 'pipe',
  });
  if (!zipRes.error && zipRes.status === 0) return;
  run('python3', ['-m', 'zipfile', '-c', archivePath, path.basename(stageDir)], { cwd: stageParent });
}

function copyWindowsNode(extractedRoot, nodeDest) {
  fs.mkdirSync(nodeDest, { recursive: true });
  for (const rel of ['node.exe', 'npm.cmd', 'npx.cmd', 'LICENSE']) {
    const from = path.join(extractedRoot, rel);
    if (!fs.existsSync(from)) throw new Error(`В дистрибутиве Node.js нет ${rel}`);
    fs.copyFileSync(from, path.join(nodeDest, rel));
  }
  const npmDir = path.join(extractedRoot, 'node_modules', 'npm');
  if (!fs.existsSync(npmDir)) throw new Error('В дистрибутиве Node.js нет node_modules/npm');
  fs.cpSync(npmDir, path.join(nodeDest, 'node_modules', 'npm'), {
    recursive: true,
    dereference: true,
  });
}

function copyLinuxNode(extractedRoot, nodeDest) {
  const binDir = path.join(nodeDest, 'bin');
  const libDir = path.join(nodeDest, 'lib', 'node_modules');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });

  const nodeBinSrc = path.join(extractedRoot, 'bin', 'node');
  const licenseSrc = path.join(extractedRoot, 'LICENSE');
  const npmDir = path.join(extractedRoot, 'lib', 'node_modules', 'npm');
  for (const src of [nodeBinSrc, licenseSrc, npmDir]) {
    if (!fs.existsSync(src)) throw new Error(`В дистрибутиве Node.js нет ${path.basename(src)}`);
  }
  const nodeBinDest = path.join(binDir, 'node');
  fs.copyFileSync(nodeBinSrc, nodeBinDest);
  try { fs.chmodSync(nodeBinDest, 0o755); } catch { /* Windows local test */ }
  fs.copyFileSync(licenseSrc, path.join(nodeDest, 'LICENSE'));
  fs.cpSync(npmDir, path.join(libDir, 'npm'), { recursive: true, dereference: true });

  for (const [name, cli] of [['npm', 'npm-cli.js'], ['npx', 'npx-cli.js']]) {
    const wrapper = [
      '#!/bin/sh',
      'SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
      `exec "$SCRIPT_DIR/node" "$SCRIPT_DIR/../lib/node_modules/npm/bin/${cli}" "$@"`,
      '',
    ].join('\n');
    const dest = path.join(binDir, name);
    fs.writeFileSync(dest, wrapper, 'utf8');
    try { fs.chmodSync(dest, 0o755); } catch { /* Windows local test */ }
  }
}

const startCmd = [
  '@echo off',
  'setlocal',
  'cd /d "%~dp0"',
  'chcp 65001 >nul',
  'set "PATH=%~dp0node;%PATH%"',
  'if not exist "node\\node.exe" (',
  '  echo Built-in Node.js not found: node\\node.exe',
  '  pause',
  '  exit /b 1',
  ')',
  '"node\\node.exe" --env-file-if-exists=.env scripts\\start.mjs',
  'if errorlevel 1 pause',
  '',
].join('\r\n');

const startSh = [
  '#!/bin/sh',
  'set -eu',
  'cd "$(dirname "$0")"',
  'export PATH="$PWD/node/bin:$PATH"',
  'exec ./node/bin/node --env-file-if-exists=.env scripts/start.mjs',
  '',
].join('\n');

async function main() {
  console.log('Поиск актуального Node.js 22 LTS на nodejs.org...');
  const sums = await fetchText(NODE_DIST_INDEX);
  const lines = sums.split(/\r?\n/);
  const winLine = lines.find((line) => /^[0-9a-f]{64}\s+node-v22\.\d+\.\d+-win-x64\.zip$/.test(line.trim()));
  if (!winLine) throw new Error('Не найден дистрибутив Node.js 22 для Windows x64');
  const [winHash, winName] = winLine.trim().split(/\s+/);
  const nodeVersion = /node-(v22\.\d+\.\d+)-win-x64\.zip$/.exec(winName)?.[1];
  if (!nodeVersion) throw new Error('Не удалось определить версию Node.js 22');
  const linuxName = `node-${nodeVersion}-linux-x64.tar.gz`;
  const linuxLine = lines.find((line) => line.trim().endsWith(` ${linuxName}`));
  if (!linuxLine) throw new Error(`Не найден дистрибутив ${linuxName}`);
  const [linuxHash] = linuxLine.trim().split(/\s+/);

  const baseUrl = `https://nodejs.org/dist/${nodeVersion}/`;
  const winArchive = path.join(tmpDir, winName);
  const linuxArchive = path.join(tmpDir, linuxName);
  const nssmArchive = path.join(tmpDir, 'nssm-2.24.zip');
  console.log(`Скачивание Node.js ${nodeVersion} (Windows x64 + Linux x64) и NSSM 2.24...`);
  await Promise.all([
    downloadFile(baseUrl + winName, winArchive, winHash),
    downloadFile(baseUrl + linuxName, linuxArchive, linuxHash),
    downloadFile(NSSM_URL, nssmArchive, NSSM_ZIP_SHA256),
  ]);

  const winExtract = path.join(tmpDir, 'win');
  const linuxExtract = path.join(tmpDir, 'linux');
  const nssmExtract = path.join(tmpDir, 'nssm');
  extractZip(winArchive, winExtract);
  extractTarGz(linuxArchive, linuxExtract);
  extractZip(nssmArchive, nssmExtract);
  const winRoot = path.join(winExtract, `node-${nodeVersion}-win-x64`);
  const linuxRoot = path.join(linuxExtract, `node-${nodeVersion}-linux-x64`);
  const nssmExeSrc = path.join(nssmExtract, 'nssm-2.24', 'win64', 'nssm.exe');
  if (!fs.existsSync(nssmExeSrc)) throw new Error('В архиве NSSM не найден win64/nssm.exe');

  fs.rmSync(stageParent, { recursive: true, force: true });
  fs.mkdirSync(stageParent, { recursive: true });
  fs.mkdirSync(releaseDir, { recursive: true });

  const winFolder = `${folderName}-windows-x64`;
  const winStage = path.join(stageParent, winFolder);
  copyReleaseFiles(root, winStage);
  copyWindowsNode(winRoot, path.join(winStage, 'node'));
  fs.writeFileSync(path.join(winStage, 'start.cmd'), startCmd, 'utf8');

  // Установщик службы Windows: NSSM + скрипты установки/удаления в корне архива.
  const serviceDir = path.join(winStage, 'service');
  fs.mkdirSync(serviceDir, { recursive: true });
  fs.copyFileSync(nssmExeSrc, path.join(serviceDir, 'nssm.exe'));
  const nssmReadme = path.join(nssmExtract, 'nssm-2.24', 'README.txt');
  if (fs.existsSync(nssmReadme)) fs.copyFileSync(nssmReadme, path.join(serviceDir, 'NSSM-README.txt'));
  for (const name of WINDOWS_SERVICE_FILES) {
    const from = path.join(root, 'scripts', 'windows', name);
    if (!fs.existsSync(from)) throw new Error(`Не найден скрипт службы: scripts/windows/${name}`);
    fs.copyFileSync(from, path.join(winStage, name));
  }

  const winZipPath = path.join(releaseDir, `${winFolder}.zip`);
  createZip(winStage, winZipPath);

  const linuxFolder = `${folderName}-linux-x64`;
  const linuxStage = path.join(stageParent, linuxFolder);
  copyReleaseFiles(root, linuxStage);
  copyLinuxNode(linuxRoot, path.join(linuxStage, 'node'));
  const startShPath = path.join(linuxStage, 'start.sh');
  fs.writeFileSync(startShPath, startSh, 'utf8');
  try { fs.chmodSync(startShPath, 0o755); } catch { /* Windows local test */ }
  const linuxTarPath = path.join(releaseDir, `${linuxFolder}.tar.gz`);
  run('tar', ['-czf', linuxTarPath, '-C', stageParent, linuxFolder]);

  console.log(`Автономные архивы релиза v${version} (Node.js ${nodeVersion} внутри, в Windows-архиве — установщик службы NSSM):`);
  printSize(`release/${winFolder}.zip`, winZipPath);
  printSize(`release/${linuxFolder}.tar.gz`, linuxTarPath);
}

try {
  await main();
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(stageParent, { recursive: true, force: true });
}
