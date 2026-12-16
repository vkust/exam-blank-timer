import * as pdfjsLib from 'pdfjs-dist';
import { editOutputSize, isMeaningfulEdit } from './samples.js';

let configured = false;

function configurePdfJs() {
  if (configured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
  configured = true;
}

function resolvePdfUrl(src) {
  if (/^(blob:|data:|https?:)/i.test(src)) return src;
  return new URL(src, document.baseURI).href;
}

export async function loadPdfDocument(src) {
  configurePdfJs();
  const task = pdfjsLib.getDocument({ url: resolvePdfUrl(src), isEvalSupported: false });
  return task.promise;
}

/**
 * Рендерит страницу PDF в JPEG-blob URL с достаточным для экрана разрешением.
 * Если передана правка (кадр/масштаб), она применяется к отрисованной странице.
 */
export async function renderPdfPageToBlobUrl(doc, pageNumber, edit = null) {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(1600 / baseViewport.width, 2400 / baseViewport.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;

  let outputCanvas = canvas;
  if (isMeaningfulEdit(edit)) {
    const { sx, sy, sw, sh, outW, outH } = editOutputSize(canvas.width, canvas.height, edit);
    const edited = document.createElement('canvas');
    edited.width = outW;
    edited.height = outH;
    const ectx = edited.getContext('2d');
    ectx.fillStyle = '#ffffff';
    ectx.fillRect(0, 0, outW, outH);
    ectx.imageSmoothingEnabled = true;
    ectx.imageSmoothingQuality = 'high';
    ectx.drawImage(canvas, sx, sy, sw, sh, 0, 0, outW, outH);
    outputCanvas = edited;
  }

  const blob = await new Promise((resolve, reject) => {
    outputCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Не удалось подготовить страницу PDF'))), 'image/jpeg', 0.92);
  });
  return {
    url: URL.createObjectURL(blob),
    width: outputCanvas.width,
    height: outputCanvas.height,
  };
}

/** Рендерит первую страницу PDF во временный blob URL (для редактора кадрирования/масштаба). */
export async function renderPdfFirstPagePreview(src) {
  const doc = await loadPdfDocument(src);
  try {
    return await renderPdfPageToBlobUrl(doc, 1, null);
  } finally {
    try { await doc.destroy(); } catch { /* ignore */ }
  }
}

const thumbnailCache = new Map();

/** Возвращает data-URL превью первой страницы PDF (с кэшированием). */
export function getPdfThumbnail(src) {
  if (thumbnailCache.has(src)) return thumbnailCache.get(src);
  const promise = (async () => {
    const doc = await loadPdfDocument(src);
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(360 / base.width, 480 / base.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.82);
    } finally {
      try { await doc.destroy(); } catch { /* ignore */ }
    }
  })();
  thumbnailCache.set(src, promise);
  promise.catch(() => thumbnailCache.delete(src));
  return promise;
}
