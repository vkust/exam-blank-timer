import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import DrawingCanvas from './DrawingCanvas.jsx';
import Toolbar from './Toolbar.jsx';
import { IconAlert, IconChevronLeft, IconChevronRight } from './Icons.jsx';
import { AUTO_HIDE_DELAY, DRAWING, strokeWidthFor } from '../config.js';
import {
  downloadBlob, exportCompositePng, normalizeStroke, sanitizeStrokes,
} from '../utils/drawing.js';
import { loadStrokes, saveStrokes } from '../utils/storage.js';
import { loadPdfDocument, renderPdfPageToBlobUrl } from '../utils/pdf.js';
import {
  createEditedImageUrl, isMeaningfulEdit, isPdfSample, normalizeBuiltinEdit,
} from '../utils/samples.js';

const STAGE_PADDING = 12;

function safeFileName(name) {
  return (String(name || 'blank').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'blank').slice(0, 80);
}

/**
 * Рабочая область с выбранным бланком: изображение или PDF (постранично),
 * неразрушающая правка встроенных бланков (кадр/масштаб), рисование,
 * история действий, экспорт PNG и панель инструментов.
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
  onEditSample,
}) {
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const hideTimerRef = useRef(null);

  const isPdf = isPdfSample(sample);
  const cleanEdit = normalizeBuiltinEdit(sample.edit);
  const editKey = isMeaningfulEdit(cleanEdit) ? JSON.stringify(cleanEdit) : '';

  const [attempt, setAttempt] = useState(0);
  const [loadState, setLoadState] = useState('loading'); // loading | loaded | error
  const [loadError, setLoadError] = useState('');
  const [natural, setNatural] = useState(null);
  const [effectiveSrc, setEffectiveSrc] = useState(null);
  const [available, setAvailable] = useState({ w: 0, h: 0 });

  const [pdfDoc, setPdfDoc] = useState(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);

  const initialDraftKey = isPdf ? `${sample.key}#p1` : sample.key;
  const draftKey = isPdf ? `${sample.key}#p${page}` : sample.key;

  const [strokesState, setStrokesState] = useState(() => ({
    key: initialDraftKey,
    strokes: sanitizeStrokes(loadStrokes(initialDraftKey)),
  }));
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const strokes = strokesState.key === draftKey ? strokesState.strokes : [];

  const [drawMode, setDrawMode] = useState(false);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(DRAWING.COLORS[0].value);
  const [sizeLevel, setSizeLevel] = useState(DRAWING.DEFAULT_SIZE);
  const [toolsVisible, setToolsVisible] = useState(true);
  const [exporting, setExporting] = useState(false);

  // --- Загрузка изображения (обычного или с правкой кадрирования/масштаба) ---
  useEffect(() => {
    if (isPdf) return undefined;
    let cancelled = false;
    let objectUrl = null;
    setLoadState('loading');
    setLoadError('');
    setNatural(null);
    setEffectiveSrc(null);
    (async () => {
      try {
        let src = sample.src;
        if (editKey) {
          objectUrl = await createEditedImageUrl(sample.src, cleanEdit);
          if (cancelled) return;
          src = objectUrl;
        }
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('Не удалось загрузить изображение'));
          img.src = src;
        });
        if (cancelled) return;
        if (!img.naturalWidth || !img.naturalHeight) throw new Error('Некорректное изображение');
        setEffectiveSrc(src);
        setNatural({ w: img.naturalWidth, h: img.naturalHeight });
        setLoadState('loaded');
      } catch (err) {
        if (!cancelled) {
          setLoadState('error');
          setLoadError(err?.message || 'Не удалось загрузить бланк');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPdf, sample.src, editKey, attempt]);

  // --- Загрузка PDF-документа ---
  useEffect(() => {
    if (!isPdf) {
      setPdfDoc(null);
      return undefined;
    }
    let cancelled = false;
    let doc = null;
    setLoadState('loading');
    setLoadError('');
    setNatural(null);
    setEffectiveSrc(null);
    setPdfDoc(null);
    setPage(1);
    setPageCount(1);
    (async () => {
      try {
        doc = await loadPdfDocument(sample.src);
        if (cancelled) {
          try { doc.destroy(); } catch { /* ignore */ }
          return;
        }
        setPdfDoc(doc);
        setPageCount(doc.numPages || 1);
      } catch (err) {
        if (!cancelled) {
          setLoadState('error');
          setLoadError(err?.message || 'Не удалось открыть PDF');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (doc) {
        try { doc.destroy(); } catch { /* ignore */ }
      }
    };
  }, [isPdf, sample.src, attempt]);

  // --- Отрисовка текущей страницы PDF в изображение ---
  useEffect(() => {
    if (!pdfDoc) return undefined;
    let cancelled = false;
    let objectUrl = null;
    setLoadState('loading');
    setLoadError('');
    setNatural(null);
    setEffectiveSrc(null);
    (async () => {
      try {
        const rendered = await renderPdfPageToBlobUrl(pdfDoc, page, editKey ? cleanEdit : null);
        if (cancelled) {
          URL.revokeObjectURL(rendered.url);
          return;
        }
        objectUrl = rendered.url;
        setEffectiveSrc(objectUrl);
        setNatural({ w: rendered.width, h: rendered.height });
        setLoadState('loaded');
      } catch (err) {
        if (!cancelled) {
          setLoadState('error');
          setLoadError(err?.message || 'Не удалось отрисовать страницу PDF');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDoc, page, editKey]);

  // --- Черновики штрихов: для PDF отдельно для каждой страницы ---
  useEffect(() => {
    if (strokesState.key === draftKey) return;
    setStrokesState({ key: draftKey, strokes: sanitizeStrokes(loadStrokes(draftKey)) });
    setPast([]);
    setFuture([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  useEffect(() => {
    const ok = saveStrokes(strokesState.key, strokesState.strokes);
    if (!ok && strokesState.strokes.length > 0) {
      notify('Не удалось сохранить рисунок в память браузера', 'error');
    }
  }, [strokesState, notify]);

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
    if (loadState !== 'loaded') return;
    const stroke = normalizeStroke(rawStroke);
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokesState((prev) => ({
      key: draftKey,
      strokes: [...(prev.key === draftKey ? prev.strokes : []), stroke],
    }));
    setFuture([]);
  }, [strokes, draftKey, loadState]);

  const undo = useCallback(() => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [strokes, ...f].slice(0, DRAWING.MAX_UNDO));
    setStrokesState({ key: draftKey, strokes: prev });
  }, [past, strokes, draftKey]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokesState({ key: draftKey, strokes: next });
  }, [future, strokes, draftKey]);

  const clearAll = useCallback(() => {
    if (strokes.length === 0) return;
    setPast((p) => [...p, strokes].slice(-DRAWING.MAX_UNDO));
    setStrokesState({ key: draftKey, strokes: [] });
    setFuture([]);
  }, [strokes, draftKey]);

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
      const pageSuffix = isPdf && pageCount > 1 ? ` — страница ${page}` : '';
      const blob = await exportCompositePng(img, strokes);
      downloadBlob(blob, `${safeFileName(`${sample.label}${pageSuffix}`)}.png`);
      notify('PNG с рисунком сохранён', 'success');
    } catch (err) {
      notify(err?.message || 'Не удалось сохранить PNG', 'error');
    } finally {
      setExporting(false);
    }
  }, [strokes, sample.label, notify, isPdf, pageCount, page]);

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
          <p>{isPdf ? 'Загрузка PDF…' : 'Загрузка бланка…'}</p>
        </div>
      )}

      {loadState === 'error' && (
        <div className="stage-message stage-error" role="alert">
          <span className="stage-error-icon"><IconAlert size={28} /></span>
          <h2>{isPdf ? 'Не удалось открыть PDF' : 'Не удалось загрузить бланк'}</h2>
          <p className="stage-error-text">
            {loadError
              ? `${loadError}. `
              : ''}
            Файл «{sample.src}» не найден или повреждён. Проверьте, что файлы из папки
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

      {loadState === 'loaded' && box && effectiveSrc && (
        <div className="image-box" style={{ width: `${box.w}px`, height: `${box.h}px` }}>
          <img
            ref={imgRef}
            src={effectiveSrc}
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

      {isPdf && pageCount > 1 && (
        <div className="pdf-pager" role="group" aria-label="Страницы PDF">
          <button
            type="button"
            className="pdf-pager-btn"
            onClick={(event) => { event.stopPropagation(); setPage((p) => Math.max(1, p - 1)); }}
            disabled={page <= 1 || loadState === 'loading'}
            aria-label="Предыдущая страница"
            title="Предыдущая страница"
          >
            <IconChevronLeft size={18} />
          </button>
          <span className="pdf-pager-label mono">Страница {page} из {pageCount}</span>
          <button
            type="button"
            className="pdf-pager-btn"
            onClick={(event) => { event.stopPropagation(); setPage((p) => Math.min(pageCount, p + 1)); }}
            disabled={page >= pageCount || loadState === 'loading'}
            aria-label="Следующая страница"
            title="Следующая страница"
          >
            <IconChevronRight size={18} />
          </button>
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
          onEditSample={onEditSample}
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
