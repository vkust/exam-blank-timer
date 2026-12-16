import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

fs.rmSync(dist, { recursive: true, force: true });
copyDir(publicDir, dist);

// Воркер PDF.js копируется рядом со сборкой и затем попадает в precache service worker.
const pdfWorkerSrc = path.join(root, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
if (!fs.existsSync(pdfWorkerSrc)) {
  throw new Error('Не найден pdf.worker.min.mjs из pdfjs-dist. Выполните npm install.');
}
fs.copyFileSync(pdfWorkerSrc, path.join(dist, 'pdf.worker.min.mjs'));

await build({
  entryPoints: {
    app: path.join(root, 'src/main.jsx'),
    monitor: path.join(root, 'src/monitor.jsx'),
  },
  bundle: true,
  format: 'iife',
  target: ['es2020', 'chrome90', 'firefox90', 'safari15'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  outdir: dist,
  entryNames: '[name]',
  logLevel: 'warning',
});

const files = walk(dist).filter((f) => f !== 'sw.js').sort();
const precache = ['./', ...files.map((f) => `./${f}`)];

const hash = crypto.createHash('sha256');
for (const file of files) {
  hash.update(file);
  hash.update(fs.readFileSync(path.join(dist, file)));
}
const version = hash.digest('hex').slice(0, 12);

// Service worker генерируется с актуальным списком файлов и версией кэша.
const sw = `/* Сгенерировано scripts/build.mjs — не редактируйте вручную. */
const CACHE_NAME = 'exam-shell-${version}';
const PRECACHE = ${JSON.stringify(precache, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  // API и загруженные файлы всегда идут в сеть (глобальные настройки и SSE).
  if (url.pathname.includes('/api/')) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      }).catch(() => {
        if (request.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      });
    })
  );
});
`;
fs.writeFileSync(path.join(dist, 'sw.js'), sw);

const total = files.reduce((sum, f) => sum + fs.statSync(path.join(dist, f)).size, 0);
console.log(`Сборка готова: dist/ (${files.length} файлов + sw.js, ${(total / 1024 / 1024).toFixed(2)} МБ), версия кэша ${version}`);
