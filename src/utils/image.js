import { LIMITS } from '../config.js';

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} КБ`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} МБ`;
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Не удалось сжать изображение'));
    }, type, quality);
  });
}

/**
 * Проверяет загруженный файл (изображение или PDF) и при необходимости сжимает изображение:
 * длинная сторона <= MAX_IMAGE_SIDE, большие изображения перекодируются в JPEG.
 * PDF сохраняется как есть после проверки сигнатуры %PDF-.
 */
export async function processUploadFile(file) {
  if (!file) throw new Error('Файл не выбран');
  const fileName = file.name || '';
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(fileName);
  if (isPdf) {
    if (file.size > LIMITS.MAX_UPLOAD_BYTES) {
      throw new Error(`Файл «${fileName}» слишком большой (максимум ${formatBytes(LIMITS.MAX_UPLOAD_BYTES)})`);
    }
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const magicOk = head.length >= 5
      && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d;
    if (!magicOk) throw new Error(`Файл «${fileName}» не является корректным PDF`);
    return { blob: file, width: null, height: null, mime: 'application/pdf' };
  }
  const typeOk = file.type ? file.type.startsWith('image/') : /\.(jpe?g|png|webp|gif|bmp)$/i.test(fileName);
  if (!typeOk) throw new Error(`Файл «${fileName}» не является изображением или PDF`);
  if (file.size > LIMITS.MAX_UPLOAD_BYTES) {
    throw new Error(`Файл «${fileName}» слишком большой (максимум ${formatBytes(LIMITS.MAX_UPLOAD_BYTES)})`);
  }

  const url = URL.createObjectURL(file);
  let img;
  try {
    img = await loadImageFromUrl(url);
  } finally {
    URL.revokeObjectURL(url);
  }

  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) throw new Error(`Не удалось определить размеры файла «${file.name}»`);

  const longSide = Math.max(nw, nh);
  const needResize = longSide > LIMITS.MAX_IMAGE_SIDE;
  const needRecompress = needResize || file.size > LIMITS.RECOMPRESS_ABOVE_BYTES;

  if (!needRecompress) {
    return {
      blob: file,
      width: nw,
      height: nh,
      mime: file.type || 'image/jpeg',
    };
  }


  const scale = Math.min(1, LIMITS.MAX_IMAGE_SIDE / longSide);
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.9);
  return { blob, width: w, height: h, mime: 'image/jpeg' };
}
