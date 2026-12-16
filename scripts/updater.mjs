/**
 * Система обновлений: проверка новых коммитов в GitHub (через git remote origin)
 * и применение обновления на сервере (git pull --ff-only → npm install при
 * необходимости → npm run build → перезапуск сервера).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function runCommand(cmd, args, { cwd, env, timeoutMs = 5 * 60 * 1000, onLine } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        windowsHide: true,
        shell: process.platform === 'win32' && cmd === 'npm',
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
      let buf = (isErr ? errBuf : outBuf) + text;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      if (isErr) errBuf = buf; else outBuf = buf;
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

async function git(root, args, { allowFail = false } = {}) {
  const res = await runCommand('git', args, {
    cwd: root,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    timeoutMs: 90 * 1000,
  });
  if (res.code !== 0 && !allowFail) {
    const detail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 500);
    throw new Error(`git ${args[0]}${detail ? `: ${detail}` : ` завершился с кодом ${res.code}`}`);
  }
  return res;
}

async function npm(root, args, onLine) {
  const res = await runCommand('npm', args, {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1', npm_config_fund: 'false', npm_config_update_notifier: 'false' },
    onLine,
  });
  if (res.code !== 0) {
    const detail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-4).join(' ').slice(0, 400);
    throw new Error(`npm ${args.join(' ')} завершился с кодом ${res.code}${detail ? `: ${detail}` : ''}`);
  }
}

function parseLogLine(line) {
  const [commit, shortCommit, subject, date, author] = line.split('\x1f');
  return { commit, shortCommit, subject, date, author };
}

export async function getRepoInfo(root) {
  let version = '';
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, '')).version || '';
  } catch { /* ignore */ }
  const info = {
    isGitRepo: false,
    version,
    branch: null,
    commit: null,
    shortCommit: null,
    subject: null,
    date: null,
    dirty: false,
  };
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree'], { allowFail: true });
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return info;
  info.isGitRepo = true;

  const branch = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
  info.branch = branch.code === 0 ? branch.stdout.trim() : null;
  const commit = await git(root, ['rev-parse', 'HEAD'], { allowFail: true });
  info.commit = commit.code === 0 ? commit.stdout.trim() : null;
  info.shortCommit = info.commit ? info.commit.slice(0, 7) : null;
  if (info.commit) {
    const meta = await git(root, ['log', '-1', '--format=%s%x1f%cI'], { allowFail: true });
    if (meta.code === 0) {
      const [subject, date] = meta.stdout.trim().split('\x1f');
      info.subject = subject || '';
      info.date = date || '';
    }
  }
  const status = await git(root, ['status', '--porcelain', '--untracked-files=no'], { allowFail: true });
  info.dirty = status.code === 0 && Boolean(status.stdout.trim());
  return info;
}

export async function checkForUpdates(root) {
  const current = await getRepoInfo(root);
  if (!current.isGitRepo) {
    throw httpError(400, 'Сервер запущен не из git-репозитория: автоматическое обновление недоступно. Разверните проект через git clone.');
  }
  if (!current.branch || current.branch === 'HEAD') {
    throw httpError(400, 'Репозиторий находится в отсоединённом состоянии (detached HEAD). Переключитесь на ветку main.');
  }
  const fetchRes = await git(root, ['fetch', '--prune', 'origin'], { allowFail: true });
  if (fetchRes.code !== 0) {
    const detail = (fetchRes.stderr || fetchRes.stdout || '').trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300);
    throw httpError(502, `Не удалось получить данные с GitHub${detail ? `: ${detail}` : ''}`);
  }
  const remoteRef = `origin/${current.branch}`;
  const verify = await git(root, ['rev-parse', '--verify', remoteRef], { allowFail: true });
  if (verify.code !== 0) {
    throw httpError(400, `В удалённом репозитории не найдена ветка «${current.branch}»`);
  }
  const latestCommit = (await git(root, ['rev-parse', remoteRef])).stdout.trim();
  const behindRes = await git(root, ['rev-list', '--count', `HEAD..${remoteRef}`], { allowFail: true });
  const aheadRes = await git(root, ['rev-list', '--count', `${remoteRef}..HEAD`], { allowFail: true });
  const behind = Number.parseInt(behindRes.stdout.trim(), 10) || 0;
  const ahead = Number.parseInt(aheadRes.stdout.trim(), 10) || 0;

  const latestMeta = await git(root, ['log', '-1', '--format=%H%x1f%h%x1f%s%x1f%cI%x1f%an', remoteRef], { allowFail: true });
  const latest = latestMeta.code === 0 && latestMeta.stdout.trim()
    ? parseLogLine(latestMeta.stdout.trim())
    : { commit: latestCommit, shortCommit: latestCommit.slice(0, 7), subject: '', date: '', author: '' };

  let commits = [];
  if (behind > 0) {
    const logRes = await git(root, [
      'log', '-n', '30', '--format=%H%x1f%h%x1f%s%x1f%cI%x1f%an', `HEAD..${remoteRef}`,
    ], { allowFail: true });
    if (logRes.code === 0) {
      commits = logRes.stdout.split(/\r?\n/).filter(Boolean).map(parseLogLine);
    }
  }

  return {
    isGitRepo: true,
    checkedAt: Date.now(),
    current,
    latest: {
      commit: latest.commit,
      shortCommit: latest.shortCommit,
      subject: latest.subject,
      date: latest.date,
      author: latest.author,
    },
    updateAvailable: behind > 0,
    behind,
    ahead,
    dirty: current.dirty,
    commits,
  };
}

function hashFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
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
    try {
      const data = JSON.parse(fs.readFileSync(this.statusFile, 'utf8'));
      return data && typeof data === 'object' ? data : null;
    } catch {
      return null;
    }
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

  isRunning() {
    return this.state.running;
  }

  async getStatus() {
    let current = null;
    try { current = await getRepoInfo(this.root); } catch { /* ignore */ }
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
    const result = await checkForUpdates(this.root);
    return { ...result, updateRunning: this.state.running, lastUpdate: this.lastUpdate };
  }

  async start() {
    if (this.state.running) {
      throw httpError(409, 'Обновление уже выполняется');
    }
    const check = await this.check();
    if (check.dirty) {
      throw httpError(409, 'В проекте есть несохранённые изменения файлов. Закоммитьте или отмените их перед обновлением.');
    }
    if (check.ahead > 0 && check.behind === 0) {
      throw httpError(409, 'Локальная версия опережает GitHub — обновлять нечего.');
    }
    if (!check.updateAvailable) {
      return { started: false, alreadyLatest: true, check };
    }
    this.state = {
      running: true,
      phase: 'pull',
      log: [],
      error: null,
      startedAt: Date.now(),
      from: check.current.commit,
      to: check.latest.commit,
    };
    const runPromise = this.runUpdate(check);
    runPromise.catch((err) => console.error('Ошибка фонового обновления:', err));
    return {
      started: true,
      from: this.state.from,
      to: this.state.to,
      startedAt: this.state.startedAt,
    };
  }

  async runUpdate(check) {
    const oldCommit = check.current.commit;
    const oldShort = check.current.shortCommit || oldCommit.slice(0, 7);
    const branch = check.current.branch;
    const remoteRef = `origin/${branch}`;
    const targetCommit = check.latest.commit;
    const lockFile = path.join(this.root, 'package-lock.json');
    const lockBefore = hashFile(lockFile);
    let pulled = false;

    try {
      this.state.phase = 'pull';
      this.log(`Получение изменений из GitHub (ветка ${branch})...`);
      await git(this.root, ['merge', '--ff-only', remoteRef]);
      pulled = true;
      const newCommit = (await git(this.root, ['rev-parse', 'HEAD'])).stdout.trim();
      this.log(`Изменения применены: ${oldShort} → ${newCommit.slice(0, 7)}`);

      const lockAfterPull = hashFile(lockFile);
      const needsInstall = lockBefore !== lockAfterPull || !fs.existsSync(path.join(this.root, 'node_modules'));
      if (needsInstall) {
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

      const info = await getRepoInfo(this.root);
      this.state.phase = 'done';
      this.log('Обновление установлено. Перезапуск сервера...');
      this.lastUpdate = {
        ok: true,
        at: Date.now(),
        from: oldCommit,
        fromShort: oldShort,
        to: newCommit,
        toShort: newCommit.slice(0, 7),
        branch,
        version: info.version || null,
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
      try {
        const headNow = (await git(this.root, ['rev-parse', 'HEAD'], { allowFail: true })).stdout.trim();
        if (pulled && headNow && headNow !== oldCommit) {
          this.state.phase = 'rollback';
          this.log(`Откат к предыдущей версии (${oldShort})...`);
          await git(this.root, ['reset', '--hard', oldCommit]);
          if (hashFile(lockFile) !== lockBefore) {
            this.log('Восстановление зависимостей предыдущей версии...');
            await npm(this.root, ['install', '--no-audit', '--no-fund'], (line) => this.log(line));
          }
          this.log('Пересборка предыдущей версии...');
          await npm(this.root, ['run', 'build'], (line) => this.log(line));
          this.log('Откат выполнен, сервер продолжает работать на прежней версии.');
        }
      } catch (rollbackErr) {
        this.log(`Ошибка отката: ${rollbackErr?.message || rollbackErr}`);
      }
      this.state.running = false;
      this.state.phase = 'error';
      this.state.error = message;
      this.lastUpdate = {
        ok: false,
        at: Date.now(),
        from: oldCommit,
        fromShort: oldShort,
        to: targetCommit,
        toShort: targetCommit ? targetCommit.slice(0, 7) : null,
        branch,
        error: message,
        log: this.state.log.slice(-80).join('\n'),
      };
      this.persistLastUpdate();
    }
  }
}
