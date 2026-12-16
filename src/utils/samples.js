/**
 * Работа с образцами: определение PDF, нормализация правок встроенных бланков
 * (кадрирование + масштаб) и подготовка отредактированного изображения.
 */

export const BUILTIN_EDIT_LIMITS = {
  MIN_CROP: 0.02,
  MIN_SCALE: 0.25,
  MAX_SCALE: 4,
  MAX_OUTPUT_PIXELS: 24 * 1024 * 1024,
};

export function isPdfSample(sample) {
  if (!sample) return false;
  if (sample.mime === 'application/pdf') return true;
  return /\.pdf(?:[?#]|$)/i.test(String(sample.src || sample.file || ''));
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

/** Проверяет и нормализует правку встроенного бланка; возвращает null, если правка некорректна. */
export function normalizeBuiltinEdit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cropRaw = raw.crop;
  if (!cropRaw || typeof cropRaw !== 'object') return null;
  const x = Number(cropRaw.x);
  const y = Number(cropRaw.y);
  const width = Number(cropRaw.width);
  const height = Number(cropRaw.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || width > 1 || height > 1 || x + width > 1.0001 || y + height > 1.0001) {
    return null;
  }
  const scaleRaw = raw.scale === undefined ? 1 : Number(raw.scale);
  const scale = Number.isFinite(scaleRaw)
    ? Math.min(BUILTIN_EDIT_LIMITS.MAX_SCALE, Math.max(BUILTIN_EDIT_LIMITS.MIN_SCALE, scaleRaw))
    : 1;
  return {
    crop: {
      x: Math.round(clamp01(x) * 10000) / 10000,
      y: Math.round(clamp01(y) * 10000) / 10000,
      width: Math.round(Math.min(width, 1 - clamp01(x)) * 10000) / 10000,
      height: Math.round(Math.min(height, 1 - clamp01(y)) * 10000) / 10000,
    },
    scale: Math.round(scale * 100) / 100,
  };
}

/** Является ли правка «нетривиальной» (полный кадр и масштаб 100% = без изменений). */
export function isMeaningfulEdit(edit) {
  if (!edit) return false;
  const c = edit.crop;
  const full = c.x <= 0.0005 && c.y <= 0.0005 && c.width >= 0.999 && c.height >= 0.999;
  return !(full && Math.abs((Number(edit.scale) || 1) - 1) < 0.005);
}

export function editOutputSize(naturalWidth, naturalHeight, edit) {
  const crop = edit?.crop || { x: 0, y: 0, width: 1, height: 1 };
  const scale = Number(edit?.scale) || 1;
  const sx = Math.round(crop.x * naturalWidth);
  const sy = Math.round(crop.y * naturalHeight);
  const sw = Math.max(1, Math.min(naturalWidth - sx, Math.round(crop.width * naturalWidth)));
  const sh = Math.max(1, Math.min(naturalHeight - sy, Math.round(crop.height * naturalHeight)));
  let outW = Math.max(1, Math.round(sw * scale));
  let outH = Math.max(1, Math.round(sh * scale));
  const pixels = outW * outH;
  if (pixels > BUILTIN_EDIT_LIMITS.MAX_OUTPUT_PIXELS) {
    const k = Math.sqrt(BUILTIN_EDIT_LIMITS.MAX_OUTPUT_PIXELS / pixels);
    outW = Math.max(1, Math.round(outW * k));
    outH = Math.max(1, Math.round(outH * k));
  }
  return { sx, sy, sw, sh, outW, outH };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось загрузить изображение бланка'));
    img.src = src;
  });
}

/** Создаёт отредактированное изображение (кадр + масштаб) и возвращает blob-URL. */
export async function createEditedImageUrl(src, edit) {
  const img = await loadImage(src);
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) throw new Error('Не удалось определить размеры бланка');
  const { sx, sy, sw, sh, outW, outH } = editOutputSize(nw, nh, edit);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Не удалось подготовить изображение бланка'))), 'image/jpeg', 0.92);
  });
  return URL.createObjectURL(blob);
}
