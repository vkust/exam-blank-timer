import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import DrawingCanvas from './DrawingCanvas.jsx';
import Toolbar from './Toolbar.jsx';
import { IconAlert } from './Icons.jsx';
import { AUTO_HIDE_DELAY, DRAWING, strokeWidthFor } from '../config.js';
import {
  downloadBlob, exportCompositePng, normalizeStroke, sanitizeStrokes,
} from '../utils/drawing.js';
import { loadStrokes, saveStrokes } from '../utils/storage.js';

const STAGE_PADDING = 12;

function safeFileName(name) {
  return (String(name || 'blank').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'blank').slice(0, 80);
}

/**
 * Рабочая область с выбранным бланком: загрузка изображения, подгонка по размеру,
 * рисование, история действий, экспорт PNG и панель инструментов.
 * Монтируется заново (key=sample.key) при смене образца.
 */
export default function Stage({
  sample,
  autoHideDisabled,
  shortcutsEnabled,
  askConfirm,
  notify,
  onRemoveSelected,
  onUploadClick,
}) {
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const hideTimerRef = useRef(null);

  const [attempt, setAttempt] = useState(0);
  const [loadState, setLoadState] = useState('loading'); // loading | loaded | error
  const [natural, setNatural] = useState(null);
  const [available, setAvailable] = useState({ w: 0, h: 0 });

  const [strokes, setStrokes] = useState(() => sanitizeStrokes(loadStrokes(sample.key)));
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);

  const [drawMode, setDrawMode] = useState(false);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(DRAWING.COLORS[0].value);
  const [sizeLevel, setSizeLevel] = useState(DRAWING.DEFAULT_SIZE);
  const [toolsVisible, setToolsVisible] = useState(true);
  const [exporting, setExporting] = useState(false);

  // --- Загрузка изображения с обработкой ошибок ---
  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    setNatural(null);
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      if (!img.naturalWidth || !img.naturalHeight) {
        setLoadState('error');
        return;
      }
      setNatural({ w: img.naturalWidth, h: img.naturalHeight });
      setLoadState('loaded');
    };
    img.onerror = () => {
      if (!cancelled) setLoadState('error');
    };
    img.src = sample.src;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [sample.src, attempt]);

  // --- Размер доступной области (реагирует на любые изменения окна и панелей) ---
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const update = () => {
      setAvailable({ w: el.clientWidth, h: el.clientHeight });
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const box = useMemo(() => {
    if (!natural) return null;
    const availW = Math.max(0, available.w - STAGE_PADDING * 2);
    const availH = Math.max(0, available.h - STAGE_PADDING * 2);
    if (availW < 10 || availH < 10) return null;
    const scale = Math.min(availW / natural.w, availH / natural.h);
    return {
      w: Math.max(1, Math.floor(natural.w * scale)),
      h: Math.max(1, Math.floor(natural.h * scale)),
    };
  }, [natural, available]);

  // --- Сохранение черновика рисунка для текущего образца ---
  useEffect(() => {
    const ok = saveStrokes(sample.key, strokes);
    if (!ok && strokes.length > 0) {
      notify('Не удалось сохранить рисунок в память браузера', 'error');
    }
  }, [strokes, sample.key, notify]);

  // --- Панель инструментов: в режиме просмотра скрывается через 5 секунд,
  //     в режиме рисования всегда остаётся на экране. ---
  const autoHideDisabledRef = useRef(autoHideDisabled);
  autoHideDisabledRef.current = autoHideDisabled;
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  const showTools = useCallback(() => {
    window.clearTimeout(hideTimerRef.current);
    setToolsVisible(true);
    if (!autoHideDisabledRef.current && !drawModeRef.current) {
      hideTimerRef.current = window.setTimeout(() => setToolsVisible(false), AUTO_HIDE_DELAY);
    }
  }, []);

  useEffect(() => {
    window.clearTimeout(hideTimerRef.current);
    if (loadState !== 'loaded') return undefined;
    setToolsVisible(true);
    if (!drawMode && !autoHideDisabled) {
      hideTimerRef.current = window.setTimeout(() => setToolsVisible(false), AUTO_HIDE_DELAY);
    }
    return () => window.clearTimeout(hideTimerRef.current);
  }, [drawMode, autoHideDisabled, loadState]);

  useEffect(() => () => window.clearTimeout(hideTimerRef.current), []);

  // --- История рисования ---
  const handleStroke = useCallback((rawStroke) => {
    const stroke = normalizeStroke(rawStroke);
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokes((s) => [...s, stroke]);
    setFuture([]);
  }, [strokes]);

  const undo = useCallback(() => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [strokes, ...f].slice(0, DRAWING.MAX_UNDO));
    setStrokes(prev);
  }, [past, strokes]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokes(next);
  }, [future, strokes]);

  const clearAll = useCallback(() => {
    if (strokes.length === 0) return;
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokes([]);
    setFuture([]);
  }, [strokes]);

  // --- Горячие клавиши ---
  useEffect(() => {
    if (!shortcutsEnabled) return undefined;
    const onKeyDown = (event) => {
      const target = event.target;
      const editable = target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT' || target.isContentEditable
      );
      if (editable) return;
      if (event.key === 'Escape' && drawMode) {
        event.preventDefault();
        setDrawMode(false);
        return;
      }
      if (!drawMode) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.code === 'KeyZ') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && event.code === 'KeyY') {
        event.preventDefault();
        redo();
        return;
      }
      if (!mod && !event.altKey) {
        if (event.code === 'KeyP') { event.preventDefault(); setTool('pen'); }
        else if (event.code === 'KeyE') { event.preventDefault(); setTool('eraser'); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsEnabled, drawMode, undo, redo]);

  // --- Экспорт PNG ---
  const handleExport = useCallback(async () => {
    const img = imgRef.current;
    if (!img || !img.complete || !img.naturalWidth) {
      notify('Изображение ещё не загружено', 'error');
      return;
    }
    setExporting(true);
    try {
      const blob = await exportCompositePng(img, strokes);
      downloadBlob(blob, `${safeFileName(sample.label)}.png`);
      notify('PNG с рисунком сохранён', 'success');
    } catch (err) {
      notify(err?.message || 'Не удалось сохранить PNG', 'error');
    } finally {
      setExporting(false);
    }
  }, [strokes, sample.label, notify]);

  const handleStageClick = () => {
    if (loadState !== 'loaded') return;
    if (!drawMode) showTools();
  };

  const widthRatio = strokeWidthFor(tool, sizeLevel);

  return (
    <div className="stage" ref={stageRef} onClick={handleStageClick}>
      {loadState === 'loading' && (
        <div className="stage-message" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Загрузка бланка…</p>
        </div>
      )}

      {loadState === 'error' && (
        <div className="stage-message stage-error" role="alert">
          <span className="stage-error-icon"><IconAlert size={28} /></span>
          <h2>Не удалось загрузить бланк</h2>
          <p className="stage-error-text">
            Файл «{sample.src}» не найден или повреждён. Проверьте, что изображения из папки
            <code> samples </code> загружены на сервер вместе с приложением.
          </p>
          <div className="stage-error-actions">
            <button type="button" className="btn btn-primary" onClick={() => setAttempt((a) => a + 1)}>
              Повторить
            </button>
            <button type="button" className="btn btn-secondary" onClick={onRemoveSelected}>
              Выбрать другой бланк
            </button>
          </div>
        </div>
      )}

      {loadState === 'loaded' && box && (
        <div className="image-box" style={{ width: `${box.w}px`, height: `${box.h}px` }}>
          <img
            ref={imgRef}
            src={sample.src}
            alt={sample.label}
            className="stage-image"
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
          />
          <DrawingCanvas
            strokes={strokes}
            active={drawMode}
            tool={tool}
            color={color}
            widthRatio={widthRatio}
            width={box.w}
            height={box.h}
            onStroke={handleStroke}
            onInteraction={showTools}
          />
        </div>
      )}

      {loadState === 'loaded' && (
        <Toolbar
          visible={toolsVisible}
          drawMode={drawMode}
          tool={tool}
          color={color}
          sizeLevel={sizeLevel}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          hasStrokes={strokes.length > 0}
          exporting={exporting}
          onStartDraw={() => setDrawMode(true)}
          onDone={() => setDrawMode(false)}
          onToolChange={setTool}
          onColorChange={setColor}
          onSizeChange={setSizeLevel}
          onUndo={undo}
          onRedo={redo}
          onClear={clearAll}
          onUpload={onUploadClick}
          onExport={handleExport}
          onDelete={() => {
            if (strokes.length > 0) {
              askConfirm({
                title: 'Убрать бланк с экрана?',
                message: 'Рисунок сохранится в черновике и вернётся, когда вы снова откроете этот бланк.',
                confirmLabel: 'Убрать',
                onConfirm: onRemoveSelected,
              });
            } else {
              onRemoveSelected();
            }
          }}
          onInteraction={showTools}
        />
      )}
    </div>
  );
}
