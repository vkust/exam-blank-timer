/**
 * Отрисовка штрихов. Точки хранятся в нормализованных координатах [0..1]
 * относительно ширины/высоты изображения, толщина — относительно ширины.
 * Это позволяет перерисовывать рисунок при любом размере окна и экспортировать
 * его в исходном разрешении без потерь.
 */
import { DRAWING, strokeWidthFor } from '../config.js';

export function defaultStrokeWidth(tool) {
  return strokeWidthFor(tool, DRAWING.DEFAULT_SIZE);
}

function px(point, w, h) {
  return [point[0] * w, point[1] * h];
}

/** Строит сглаженный путь по точкам (квадратичные кривые через середины отрезков). */
export function traceSmoothPath(ctx, points, w, h) {
  const n = points.length;
  if (n === 0) return;
  const [x0, y0] = px(points[0], w, h);
  ctx.moveTo(x0, y0);
  if (n === 1) {
    ctx.lineTo(x0 + 0.01, y0);
    return;
  }
  if (n === 2) {
    const [x1, y1] = px(points[1], w, h);
    ctx.lineTo(x1, y1);
    return;
  }
  for (let i = 1; i < n - 1; i += 1) {
    const [cx, cy] = px(points[i], w, h);
    const [nx, ny] = px(points[i + 1], w, h);
    ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
  }
  const [lx, ly] = px(points[n - 1], w, h);
  ctx.lineTo(lx, ly);
}

/** Рисует один штрих на контексте размером w×h (CSS-пиксели или пиксели экспорта). */
export function drawStroke(ctx, stroke, w, h) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
  const isEraser = stroke.tool === 'eraser';
  ctx.save();
  ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
  ctx.strokeStyle = stroke.color || '#000000';
  ctx.fillStyle = stroke.color || '#000000';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ratio = Number.isFinite(stroke.width) ? stroke.width : defaultStrokeWidth(stroke.tool);
  const lineWidth = Math.max(1, ratio * w);
  ctx.lineWidth = lineWidth;
  if (stroke.points.length === 1) {
    const [x, y] = px(stroke.points[0], w, h);
    ctx.beginPath();
    ctx.arc(x, y, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    traceSmoothPath(ctx, stroke.points, w, h);
    ctx.stroke();
  }
  ctx.restore();
}

export function paintStrokes(ctx, strokes, w, h) {
  if (!Array.isArray(strokes)) return;
  for (const stroke of strokes) drawStroke(ctx, stroke, w, h);
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

/** Подготавливает штрих к сохранению: округляет координаты, чтобы не раздувать localStorage. */
export function normalizeStroke(stroke) {
  return {
    tool: stroke.tool === 'eraser' ? 'eraser' : 'pen',
    color: typeof stroke.color === 'string' ? stroke.color : '#000000',
    width: Math.round((Number(stroke.width) || defaultStrokeWidth(stroke.tool)) * 100000) / 100000,
    points: stroke.points.map(([x, y]) => [round4(clamp01(x)), round4(clamp01(y))]),
  };
}

/** Проверяет и очищает штрихи, прочитанные из хранилища. */
export function sanitizeStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  for (const item of raw) {
    if (!item || !Array.isArray(item.points) || item.points.length === 0) continue;
    const points = [];
    for (const p of item.points) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]);
      const y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push([clamp01(x), clamp01(y)]);
    }
    if (points.length === 0) continue;
    result.push({
      tool: item.tool === 'eraser' ? 'eraser' : 'pen',
      color: typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color) ? item.color : '#000000',
      width: Number.isFinite(Number(item.width)) && Number(item.width) > 0
        ? Math.min(0.5, Number(item.width))
        : defaultStrokeWidth(item.tool),
      points,
    });
    if (result.length >= 500) break;
  }
  return result;
}

/**
 * Экспортирует изображение вместе с рисунком в PNG (в исходном разрешении,
 * но не больше maxSide по длинной стороне).
 */
export async function exportCompositePng(img, strokes, { maxSide = 4096 } = {}) {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  const scale = Math.min(1, maxSide / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));

  const overlay = document.createElement('canvas');
  overlay.width = w;
  overlay.height = h;
  const octx = overlay.getContext('2d');
  paintStrokes(octx, strokes, w, h);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  ctx.drawImage(overlay, 0, 0);

  return new Promise((resolve, reject) => {
    out.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Не удалось сформировать PNG'));
    }, 'image/png');
  });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
