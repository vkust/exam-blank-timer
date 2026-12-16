import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { IconClose, IconAlert, IconCrop, IconReset } from './Icons.jsx';
import {
  editOutputSize, isMeaningfulEdit, isPdfSample, normalizeBuiltinEdit,
} from '../utils/samples.js';
import { renderPdfFirstPagePreview } from '../utils/pdf.js';

const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.04;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function computeCrop(start, mode, dx, dy) {
  if (mode === 'move') {
    return {
      ...start,
      x: round4(clamp(start.x + dx, 0, 1 - start.width)),
      y: round4(clamp(start.y + dy, 0, 1 - start.height)),
    };
  }
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (mode.includes('w')) left = clamp(start.x + dx, 0, right - MIN_CROP);
  if (mode.includes('e')) right = clamp(right + dx, left + MIN_CROP, 1);
  if (mode.includes('n')) top = clamp(start.y + dy, 0, bottom - MIN_CROP);
  if (mode.includes('s')) bottom = clamp(bottom + dy, top + MIN_CROP, 1);

  return {
    x: round4(left),
    y: round4(top),
    width: round4(right - left),
    height: round4(bottom - top),
  };
}

/**
 * Редактор бланка (встроенного или загруженного, изображения или PDF):
 * интерактивное кадрирование (рамка и углы) + масштаб итогового изображения.
 * Для PDF предпросмотром служит первая страница, правка применяется ко всем страницам.
 */
export default function SampleEditorModal({ open, sample, onClose, onSave }) {
  const titleId = useId();
  const stageRef = useRef(null);
  const [crop, setCrop] = useState(FULL_CROP);
  const [scale, setScale] = useState(1);
  const [previewSrc, setPreviewSrc] = useState(null);
  const [natural, setNatural] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const sampleSrc = sample?.src || sample?.url || '';
  const isPdf = isPdfSample(sample);

  useEffect(() => {
    if (!open || !sample) return undefined;
    const clean = normalizeBuiltinEdit(sample.edit);
    setCrop(clean ? { ...clean.crop } : { ...FULL_CROP });
    setScale(clean ? clean.scale : 1);
    setPreviewSrc(null);
    setNatural(null);
    setLoadError('');
    setError('');
    setSaving(false);

    let cancelled = false;
    let objectUrl = null;

    (async () => {
      try {
        if (isPdf) {
          if (!sampleSrc) throw new Error('Не удалось загрузить PDF');
          const rendered = await renderPdfFirstPagePreview(sampleSrc);
          if (cancelled) {
            URL.revokeObjectURL(rendered.url);
            return;
          }
          objectUrl = rendered.url;
          setPreviewSrc(objectUrl);
          setNatural({ w: rendered.width, h: rendered.height });
        } else {
          if (!sampleSrc) throw new Error('Не удалось загрузить изображение бланка');
          const img = new Image();
          img.onload = () => {
            if (cancelled) return;
            if (!img.naturalWidth || !img.naturalHeight) {
              setLoadError('Не удалось определить размеры изображения');
              return;
            }
            setPreviewSrc(sampleSrc);
            setNatural({ w: img.naturalWidth, h: img.naturalHeight });
          };
          img.onerror = () => {
            if (!cancelled) setLoadError('Не удалось загрузить изображение бланка');
          };
          img.src = sampleSrc;
        }
      } catch (err) {
        if (!cancelled) setLoadError(err?.message || 'Не удалось загрузить бланк для редактирования');
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, sample, sampleSrc, isPdf]);

  const output = useMemo(
    () => (natural ? editOutputSize(natural.w, natural.h, { crop, scale }) : null),
    [natural, crop, scale],
  );

  const startDrag = (event, mode) => {
    if (saving) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startCrop = { ...crop };
    const onMove = (moveEvent) => {
      const dx = (moveEvent.clientX - startX) / rect.width;
      const dy = (moveEvent.clientY - startY) / rect.height;
      setCrop(computeCrop(startCrop, mode, dx, dy));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const setCropPercent = (field, rawValue) => {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) return;
    const v = value / 100;
    setCrop((prev) => {
      if (field === 'x') return { ...prev, x: round4(clamp(v, 0, 1 - prev.width)) };
      if (field === 'y') return { ...prev, y: round4(clamp(v, 0, 1 - prev.height)) };
      if (field === 'width') return { ...prev, width: round4(clamp(v, MIN_CROP, 1 - prev.x)) };
      if (field === 'height') return { ...prev, height: round4(clamp(v, MIN_CROP, 1 - prev.y)) };
      return prev;
    });
  };

  const resetCrop = () => setCrop({ ...FULL_CROP });
  const resetAll = () => {
    setCrop({ ...FULL_CROP });
    setScale(1);
  };

  const handleSave = async () => {
    if (!sample || !natural) return;
    const candidate = {
      crop: {
        x: round4(crop.x),
        y: round4(crop.y),
        width: round4(crop.width),
        height: round4(crop.height),
      },
      scale: Math.round(scale * 100) / 100,
    };
    const payload = isMeaningfulEdit(candidate) ? candidate : null;
    setSaving(true);
    setError('');
    try {
      await onSave(payload);
      onClose();
    } catch (err) {
      setError(err?.message || 'Не удалось сохранить правку бланка');
      setSaving(false);
    }
  };

  if (!sample) return null;

  return (
    <Modal open={open} onClose={saving ? undefined : onClose} labelledBy={titleId} className="editor-modal">
      <div className="modal-header">
        <div>
          <h2 id={titleId} className="modal-title">
            <IconCrop size={18} /> Кадрирование и масштаб
          </h2>
          <p className="modal-subtitle">Бланк «{sample.label}» — правка общая для всех устройств</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть" disabled={saving}>
          <IconClose size={22} />
        </button>
      </div>

      <div className="editor-layout">
        <div className="editor-preview">
          {loadError ? (
            <p className="form-note is-error" role="alert"><IconAlert size={16} /> {loadError}</p>
          ) : !previewSrc ? (
            <div className="editor-loading" role="status">
              <span className="spinner" aria-hidden="true" />
              <p>{isPdf ? 'Загрузка первой страницы PDF…' : 'Загрузка бланка…'}</p>
            </div>
          ) : (
            <div className="crop-stage" ref={stageRef}>
              <img
                src={previewSrc}
                alt={sample.label}
                draggable={false}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  if (!natural && img.naturalWidth && img.naturalHeight) {
                    setNatural({ w: img.naturalWidth, h: img.naturalHeight });
                  }
                }}
              />
              {natural && (
                <div
                  className="crop-rect"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.width * 100}%`,
                    height: `${crop.height * 100}%`,
                  }}
                  onPointerDown={(event) => startDrag(event, 'move')}
                  role="presentation"
                  title="Перетащите рамку, чтобы выбрать область"
                >
                  <span className="crop-handle crop-handle-nw" onPointerDown={(e) => startDrag(e, 'nw')} />
                  <span className="crop-handle crop-handle-ne" onPointerDown={(e) => startDrag(e, 'ne')} />
                  <span className="crop-handle crop-handle-sw" onPointerDown={(e) => startDrag(e, 'sw')} />
                  <span className="crop-handle crop-handle-se" onPointerDown={(e) => startDrag(e, 'se')} />
                </div>
              )}
            </div>
          )}
          <p className="editor-hint">
            Перетаскивайте рамку за центр, а углы — для изменения размера области.
            {isPdf
              ? ' Для PDF кадр и масштаб применяются ко всем страницам (координаты считаются от размера страницы); показана первая страница.'
              : ' Кадрирование определяет, какая часть бланка показывается на экране.'}
          </p>
        </div>

        <div className="editor-controls">
          <div className="editor-block">
            <div className="editor-block-head">
              <span className="field-label">Кадр (в % от оригинала)</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetCrop} disabled={saving || !natural}>
                <IconReset size={14} />
                Весь бланк
              </button>
            </div>
            <div className="editor-grid">
              <label className="editor-field">
                <span>Отступ слева (X)</span>
                <input
                  className="input" type="number" min={0} max={100} step={1}
                  value={Math.round(crop.x * 100)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCropPercent('x', e.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="editor-field">
                <span>Отступ сверху (Y)</span>
                <input
                  className="input" type="number" min={0} max={100} step={1}
                  value={Math.round(crop.y * 100)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCropPercent('y', e.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="editor-field">
                <span>Ширина</span>
                <input
                  className="input" type="number" min={4} max={100} step={1}
                  value={Math.round(crop.width * 100)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCropPercent('width', e.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="editor-field">
                <span>Высота</span>
                <input
                  className="input" type="number" min={4} max={100} step={1}
                  value={Math.round(crop.height * 100)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCropPercent('height', e.target.value)}
                  disabled={saving}
                />
              </label>
            </div>
          </div>

          <div className="editor-block">
            <div className="editor-block-head">
              <span className="field-label">Масштаб итогового изображения</span>
              <strong className="editor-scale-value">{Math.round(scale * 100)}%</strong>
            </div>
            <input
              className="editor-range"
              type="range"
              min={50}
              max={200}
              step={5}
              value={Math.round(scale * 100)}
              onChange={(e) => setScale(Number(e.target.value) / 100)}
              disabled={saving}
              aria-label="Масштаб итогового изображения в процентах"
            />
            <div className="editor-range-ends" aria-hidden="true"><span>50%</span><span>200%</span></div>
            <p className="editor-hint">
              Масштаб задаёт разрешение отредактированного бланка (влияет на чёткость и PNG-экспорт).
            </p>
          </div>

          <div className="editor-summary">
            {natural && output ? (
              <>
                <span>Оригинал: <strong>{natural.w}×{natural.h} px</strong></span>
                <span>Результат: <strong>{output.outW}×{output.outH} px</strong></span>
              </>
            ) : (
              <span>Загрузка параметров изображения…</span>
            )}
          </div>

          {error && (
            <p className="form-note is-error" role="alert"><IconAlert size={16} /> {error}</p>
          )}
        </div>
      </div>

      <div className="modal-actions editor-actions">
        <button type="button" className="btn btn-secondary" onClick={resetAll} disabled={saving || !natural}>
          Сбросить всё
        </button>
        <span className="editor-actions-spacer" />
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
          Отмена
        </button>
        <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving || !natural}>
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
      </div>
    </Modal>
  );
}
