import { useEffect, useState } from 'react';
import { createEditedImageUrl, isMeaningfulEdit, normalizeBuiltinEdit } from '../utils/samples.js';

/**
 * Возвращает URL изображения с учётом правки бланка (кадрирование/масштаб).
 * Для обычных изображений сразу возвращает исходный src. Если src ещё не готов
 * (например, превью PDF), возвращает null.
 */
export function useEditedImageSrc(src, edit) {
  const cleanEdit = normalizeBuiltinEdit(edit);
  const meaningful = isMeaningfulEdit(cleanEdit) ? cleanEdit : null;
  const editKey = meaningful ? JSON.stringify(meaningful) : '';
  const [state, setState] = useState(() => ({
    src: !meaningful && src ? src : null,
    forKey: editKey,
  }));

  useEffect(() => {
    let cancelled = false;
    let objectUrl = null;
    if (!meaningful || !src) {
      setState({ src: meaningful ? null : (src || null), forKey: editKey });
      return undefined;
    }
    setState({ src: null, forKey: editKey });
    createEditedImageUrl(src, meaningful)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setState({ src: url, forKey: editKey });
      })
      .catch(() => {
        if (!cancelled) setState({ src, forKey: editKey });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, editKey]);

  if (state.forKey !== editKey) return !meaningful && src ? src : null;
  return state.src;
}
