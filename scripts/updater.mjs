/**
 * Система обновлений по релизам GitHub.
 * Проверяет последний релиз через GitHub API и устанавливает его архив
 * (tarball релиза) в папку проекта — работает и для серверов, запущенных
 * не из git-клона. Пользовательские данные в server-data/ и .env не затрагиваются.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_REPO = 'vkust/exam-blank-timer';
const GITHUB_API = 'https://api.github.com';
const PROTECTED_ENTRIES = new Set(['server-data', '.env', 'node_modules', '.git', 'archive']);
const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
}

function runCommand(cmd, args, { cwd, env, timeoutMs = 5 * 60 * 1000, onLine } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        windowsHide: true,
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: err?.message || String(err) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let outBuf = '';
    let errBuf = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      try { child.kill(); } catch { /* ignore */ }
      stderr += `\nКоманда превысила лимит времени (${Math.round(timeoutMs / 1000)} с)`;
    }, timeoutMs);
    const feed = (chunk, isErr) => {
      const text = chunk.toString('utf8');
      if (isErr) stderr += text; else stdout += text;
      if (!onLine) return;
      const buf = (isErr ? errBuf : outBuf) + text;
      const lines = buf.split(/\r?\n/);
      const rest = lines.pop() || '';
      if (isErr) errBuf = rest; else outBuf = rest;
      for (const line of lines) if (line.trim()) onLine(line.trim());
    };
    child.stdout?.on('data', (c) => feed(c, false));
    child.stderr?.on('data', (c) => feed(c, true));
    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}\n${err?.message || err}` });
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (outBuf.trim() && onLine) onLine(outBuf.trim());
      if (errBuf.trim() && onLine) onLine(errBuf.trim());
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function git(root, args) {
  return runCommand('git', args, {
    cwd: root,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    timeoutMs: 30 * 1000,
  });
}

function findBundledNpmCli() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = process.platform === 'win32'
    ? [path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    : [
      path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ];
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
  }
  return null;
}

async function npm(root, args, onLine) {
  const isWin = process.platform === 'win32';
  const npmCli = findBundledNpmCli();
  const cmd = npmCli ? process.execPath : (isWin ? (process.env.ComSpec || 'cmd.exe') : 'npm');
  const cmdArgs = npmCli
    ? [npmCli, ...args]
    : (isWin ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : args);
  const res = await runCommand(cmd, cmdArgs, {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1', npm_config_fund: 'false', npm_config_update_notifier: 'false' },
    onLine,
  });
  if (res.code !== 0) {
    const detail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 400);
    throw new Error(`npm ${args.join(' ')} завершился с кодом ${res.code}${detail ? `: ${detail}` : ''}`);
  }
}

function hashFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function copyEntry(src, dest) {
  fs.cpSync(src, dest, { recursive: true, force: true, dereference: false, preserveTimestamps: true });
}

function readJsonLoose(file) {
  try {
    return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

export function getRepoSlug(root) {
  const envRepo = process.env.UPDATE_REPO || process.env.GITHUB_REPO;
  if (envRepo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(envRepo.trim())) return envRepo.trim();
  const pkg = readJsonLoose(path.join(root, 'package.json'));
  const rawUrl = typeof pkg?.repository === 'string' ? pkg.repository : pkg?.repository?.url;
  if (typeof rawUrl === 'string') {
    const m = /github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?(?:[#?].*)?$/.exec(rawUrl.trim());
    if (m) return `${m[1]}/${m[2]}`;
  }
  return DEFAULT_REPO;
}

function githubHeaders() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'exam-blank-timer-updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function tagToVersion(tag) {
  return String(tag || '').trim().replace(/^v/i, '');
}

function parseVersion(value) {
  const m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(value || ''));
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function readInstalledRelease(dataDir) {
  const data = readJsonLoose(path.join(dataDir, 'installed-release.json'));
  if (!data || typeof data.tag !== 'string' || !data.tag) return null;
  return {
    tag: data.tag,
    version: typeof data.version === 'string' ? data.version : tagToVersion(data.tag),
    name: typeof data.name === 'string' ? data.name : data.tag,
    installedAt: Number(data.installedAt) || null,
    repo: typeof data.repo === 'string' ? data.repo : null,
  };
}

function writeInstalledRelease(dataDir, info) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'installed-release.json'), JSON.stringify(info, null, 2), 'utf8');
}

async function fetchLatestRelease(repo) {
  let res;
  try {
    res = await fetch(`${GITHUB_API}/repos/${repo}/releases/latest`, { headers: githubHeaders() });
  } catch (err) {
    throw httpError(502, `Нет связи с GitHub API: ${err?.message || err}`);
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 404) {
    throw httpError(404, 'На GitHub ещё нет опубликованных релизов. Создайте релиз с тегом вида v4.2.0.');
  }
  if (!res.ok) {
    const msg = data?.message ? `: ${data.message}` : '';
    throw httpError(502, `GitHub API вернул ошибку ${res.status}${msg}`);
  }
  if (!data || typeof data.tag_name !== 'string') {
    throw httpError(502, 'Некорректный ответ GitHub API о релизе');
  }
  const tag = data.tag_name;
  const version = tagToVersion(tag);
  return {
    tag,
    version,
    name: data.name || tag,
    publishedAt: data.published_at || data.created_at || null,
    htmlUrl: data.html_url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
    notes: typeof data.body === 'string' ? data.body.slice(0, 8000) : '',
    tarballUrl: data.tarball_url || `${GITHUB_API}/repos/${repo}/tarball/${encodeURIComponent(tag)}`,
    prerelease: Boolean(data.prerelease),
  };
}

export async function getCurrentInfo(root, dataDir) {
  const pkg = readJsonLoose(path.join(root, 'package.json'));
  const version = typeof pkg?.version === 'string' ? pkg.version : '';
  const installed = readInstalledRelease(dataDir);
  const inferredTag = version ? `v${version}` : null;
  const info = {
    version,
    installedTag: installed?.tag || inferredTag,
    installedRelease: installed,
    installedInferred: !installed,
    isGitRepo: false,
    branch: null,
    commit: null,
    shortCommit: null,
    dirty: false,
  };
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code === 0 && inside.stdout.trim() === 'true') {
    info.isGitRepo = true;
    const branch = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    info.branch = branch.code === 0 ? branch.stdout.trim() : null;
    const commit = await git(root, ['rev-parse', 'HEAD']);
    info.commit = commit.code === 0 ? commit.stdout.trim() : null;
    info.shortCommit = info.commit ? info.commit.slice(0, 7) : null;
    const status = await git(root, ['status', '--porcelain', '--untracked-files=no']);
    info.dirty = status.code === 0 && Boolean(status.stdout.trim());
  }
  return info;
}

export async function checkForUpdates(root, dataDir) {
  const repo = getRepoSlug(root);
  const current = await getCurrentInfo(root, dataDir);
  const latest = await fetchLatestRelease(repo);
  const cmp = compareVersions(current.version, latest.version);
  const ahead = cmp > 0;
  const updateAvailable = current.installedTag !== latest.tag && cmp <= 0;
  return {
    repo,
    checkedAt: Date.now(),
    current,
    latest,
    updateAvailable,
    ahead,
    dirty: current.dirty,
  };
}

async function downloadFile(url, destPath, onLog) {
  let res;
  try {
    res = await fetch(url, { headers: githubHeaders(), redirect: 'follow' });
  } catch (err) {
    throw new Error(`Не удалось скачать архив релиза: ${err?.message || err}`);
  }
  if (!res.ok) {
    throw new Error(`Не удалось скачать архив релиза (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) throw new Error('Скачан пустой архив релиза');
  if (buf.length > MAX_ARCHIVE_BYTES) throw new Error(`Архив релиза слишком большой (${formatBytes(buf.length)})`);
  fs.writeFileSync(destPath, buf);
  onLog?.(`Архив релиза скачан (${formatBytes(buf.length)}).`);
}

export class UpdateManager {
  constructor({ root, dataDir, restart }) {
    this.root = root;
    this.dataDir = dataDir;
    this.restart = restart;
    this.statusFile = path.join(dataDir, 'update-status.json');
    this.state = {
      running: false,
      phase: 'idle',
      log: [],
      error: null,
      startedAt: null,
      from: null,
      to: null,
    };
    this.lastUpdate = this.loadLastUpdate();
  }

  loadLastUpdate() {
    const data = readJsonLoose(this.statusFile);
    return data && typeof data === 'object' ? data : null;
  }

  persistLastUpdate() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.statusFile, JSON.stringify(this.lastUpdate, null, 2), 'utf8');
    } catch { /* ignore */ }
  }

  log(line) {
    const parts = String(line ?? '').replace(/\r/g, '').split('\n');
    for (const raw of parts) {
      const text = raw.trim();
      if (!text) continue;
      this.state.log.push(text.slice(0, 500));
      if (this.state.log.length > 240) this.state.log.shift();
    }
  }

  async getStatus() {
    let current = null;
    try { current = await getCurrentInfo(this.root, this.dataDir); } catch { /* ignore */ }
    return {
      running: this.state.running,
      phase: this.state.phase,
      error: this.state.error,
      log: this.state.log.slice(-80).join('\n'),
      startedAt: this.state.startedAt,
      from: this.state.from,
      to: this.state.to,
      lastUpdate: this.lastUpdate,
      current,
    };
  }

  async check() {
    const result = await checkForUpdates(this.root, this.dataDir);
    return { ...result, updateRunning: this.state.running, lastUpdate: this.lastUpdate };
  }

  async start() {
    if (this.state.running) {
      throw httpError(409, 'Обновление уже выполняется');
    }
    const check = await this.check();
    if (check.dirty) {
      throw httpError(409, 'В проекте есть несохранённые изменения отслеживаемых файлов. Закоммитьте или отмените их перед обновлением.');
    }
    if (check.ahead) {
      throw httpError(409, `Установленная версия (${check.current.version}) новее последнего релиза (${check.latest.tag}).`);
    }
    if (!check.updateAvailable) {
      return { started: false, alreadyLatest: true, check };
    }
    this.state = {
      running: true,
      phase: 'download',
      log: [],
      error: null,
      startedAt: Date.now(),
      from: check.current.installedTag,
      to: check.latest.tag,
    };
    this.runUpdate(check).catch((err) => console.error('Ошибка фонового обновления:', err));
    return {
      started: true,
      from: this.state.from,
      to: this.state.to,
      toVersion: check.latest.version,
      startedAt: this.state.startedAt,
    };
  }

  async runUpdate(check) {
    const { repo, latest: release, current } = check;
    const oldVersion = current.version;
    const oldTag = current.installedTag;
    const lockFile = path.join(this.root, 'package-lock.json');
    const lockOriginal = hashFile(lockFile);
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-release-update-'));
    const archivePath = path.join(tmpBase, 'release.tar.gz');
    const extractDir = path.join(tmpBase, 'extract');
    const backupDir = path.join(tmpBase, 'backup');
    let releaseEntries = [];
    let backedUpEntries = [];
    let applied = false;

    try {
      fs.mkdirSync(extractDir, { recursive: true });
      fs.mkdirSync(backupDir, { recursive: true });

      this.state.phase = 'download';
      this.log(`Скачивание релиза ${release.tag} с GitHub (${repo})...`);
      await downloadFile(release.tarballUrl, archivePath, (line) => this.log(line));

      this.state.phase = 'extract';
      this.log('Распаковка архива релиза...');
      const tarRes = await runCommand('tar', ['-xzf', archivePath, '-C', extractDir, '--strip-components=1'], {
        cwd: tmpBase,
        env: process.env,
        timeoutMs: 120 * 1000,
      });
      if (tarRes.code !== 0) {
        const detail = (tarRes.stderr || '').trim().slice(0, 300);
        throw new Error(`Не удалось распаковать архив релиза${detail ? `: ${detail}` : ''}`);
      }
      if (!fs.existsSync(path.join(extractDir, 'package.json')) || !fs.existsSync(path.join(extractDir, 'scripts', 'server.mjs'))) {
        throw new Error('Архив релиза не содержит файлов приложения (package.json, scripts/server.mjs)');
      }
      const releasePkg = readJsonLoose(path.join(extractDir, 'package.json'));
      const releaseVersion = typeof releasePkg?.version === 'string' && releasePkg.version ? releasePkg.version : release.version;
      releaseEntries = fs.readdirSync(extractDir).filter((name) => !PROTECTED_ENTRIES.has(name));
      this.log(`Релиз ${release.tag}${releaseVersion ? ` (версия ${releaseVersion})` : ''}: файлов верхнего уровня — ${releaseEntries.length}.`);

      // Резервная копия текущих файлов приложения (без server-data, .env, node_modules, .git, archive)
      this.state.phase = 'backup';
      this.log('Резервная копия текущих файлов...');
      backedUpEntries = fs.readdirSync(this.root).filter((name) => !PROTECTED_ENTRIES.has(name));
      for (const name of backedUpEntries) {
        copyEntry(path.join(this.root, name), path.join(backupDir, name));
      }

      this.state.phase = 'apply';
      this.log('Применение файлов релиза...');
      for (const name of releaseEntries) {
        const dest = path.join(this.root, name);
        fs.rmSync(dest, { recursive: true, force: true });
        copyEntry(path.join(extractDir, name), dest);
      }
      applied = true;

      const lockAfterApply = hashFile(lockFile);
      if (lockAfterApply !== lockOriginal || !fs.existsSync(path.join(this.root, 'node_modules'))) {
        this.state.phase = 'install';
        this.log('Установка зависимостей (npm install)...');
        await npm(this.root, ['install', '--no-audit', '--no-fund'], (line) => this.log(line));
        this.log('Зависимости установлены.');
      } else {
        this.log('Зависимости не изменились — npm install не требуется.');
      }

      this.state.phase = 'build';
      this.log('Сборка проекта (npm run build)...');
      await npm(this.root, ['run', 'build'], (line) => this.log(line));
      if (!fs.existsSync(path.join(this.root, 'dist', 'index.html'))) {
        throw new Error('Сборка не создала dist/index.html');
      }

      // Если сервер запущен из git-клона, переводим его на тег релиза,
      // чтобы рабочее дерево оставалось чистым для следующих обновлений.
      if (current.isGitRepo) {
        try {
          const fetchTags = await git(this.root, ['fetch', '--tags', '--force', 'origin']);
          if (fetchTags.code === 0) {
            const tagCommit = await git(this.root, ['rev-parse', '--verify', `refs/tags/${release.tag}^{commit}`]);
            if (tagCommit.code === 0) {
              const checkout = await git(this.root, ['checkout', '--force', release.tag]);
              if (checkout.code === 0) this.log(`Git-репозиторий переключён на тег ${release.tag}.`);
              else this.log(`Предупреждение: не удалось переключить git на тег ${release.tag}: ${(checkout.stderr || '').trim().slice(0, 200)}`);
            }
          }
        } catch (gitErr) {
          this.log(`Предупреждение: не удалось синхронизировать git с тегом релиза: ${gitErr?.message || gitErr}`);
        }
      }

      const installedInfo = {
        tag: release.tag,
        version: releaseVersion || oldVersion,
        name: release.name || release.tag,
        installedAt: Date.now(),
        repo,
      };
      writeInstalledRelease(this.dataDir, installedInfo);

      this.state.phase = 'done';
      this.log(`Релиз ${release.tag} установлен. Перезапуск сервера...`);
      this.lastUpdate = {
        ok: true,
        at: Date.now(),
        fromTag: oldTag,
        fromVersion: oldVersion,
        toTag: release.tag,
        toVersion: installedInfo.version,
        version: installedInfo.version,
        repo,
        log: this.state.log.slice(-60).join('\n'),
      };
      this.persistLastUpdate();
      this.state.running = false;
      this.state.error = null;
      if (typeof this.restart === 'function') this.restart();
    } catch (err) {
      const message = err?.message || String(err);
      this.log(`ОШИБКА: ${message}`);
      this.state.error = message;
      if (applied) {
        try {
          this.state.phase = 'rollback';
          this.log(`Откат к предыдущей версии (${oldVersion || oldTag})...`);
          const touched = new Set([...releaseEntries, ...backedUpEntries]);
          for (const name of touched) {
            if (PROTECTED_ENTRIES.has(name)) continue;
            fs.rmSync(path.join(this.root, name), { recursive: true, force: true });
          }
          for (const name of backedUpEntries) {
            copyEntry(path.join(backupDir, name), path.join(this.root, name));
          }
          if (hashFile(lockFile) !== lockOriginal) {
            this.log('Восстановление зависимостей предыдущей версии...');
            await npm(this.root, ['install', '--no-audit', '--no-fund'], (line) => this.log(line));
          }
          this.log('Пересборка предыдущей версии...');
          await npm(this.root, ['run', 'build'], (line) => this.log(line));
          this.log('Откат выполнен, сервер продолжает работать на прежней версии.');
        } catch (rollbackErr) {
          this.log(`Ошибка отката: ${rollbackErr?.message || rollbackErr}`);
        }
      }
      this.state.running = false;
      this.state.phase = 'error';
      this.state.error = message;
      this.lastUpdate = {
        ok: false,
        at: Date.now(),
        fromTag: oldTag,
        fromVersion: oldVersion,
        toTag: release.tag,
        toVersion: release.version || null,
        repo,
        error: message,
        log: this.state.log.slice(-80).join('\n'),
      };
      this.persistLastUpdate();
    } finally {
      try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}
