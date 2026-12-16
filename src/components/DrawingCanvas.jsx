import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { paintStrokes } from '../utils/drawing.js';

const MIN_DISTANCE_PX = 1.2;

/**
 * Слой рисования поверх изображения.
 * Хранит только текущий (активный) штрих; завершённые штрихи приходят сверху
 * и перерисовываются целиком при любом изменении размера — рисунок не теряется.
 * Показывает круг-курсор, соответствующий размеру пера или ластика.
 */
export default function DrawingCanvas({
  strokes, active, tool, color, widthRatio, width, height, onStroke, onInteraction,
}) {
  const canvasRef = useRef(null);
  const cursorRef = useRef(null);
  const activeRef = useRef(null);
  const rafRef = useRef(0);
  const strokesRef = useRef(strokes);
  const sizeRef = useRef({ w: width, h: height });
  const widthRatioRef = useRef(widthRatio);
  widthRatioRef.current = widthRatio;

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const { w, h } = sizeRef.current;
    if (!canvas || !w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintStrokes(ctx, strokesRef.current, w, h);
    if (activeRef.current) paintStrokes(ctx, [activeRef.current], w, h);
  }, []);

  useLayoutEffect(() => {
    strokesRef.current = strokes;
    sizeRef.current = { w: width, h: height };
    paint();
  }, [strokes, width, height, paint]);

  // При изменении devicePixelRatio (зум, перенос окна на другой монитор)
  // пересоздаём буфер и заново рисуем все штрихи.
  useEffect(() => {
    const onResize = () => paint();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [paint]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  const showCursor = (nativeEvent) => {
    const canvas = canvasRef.current;
    const cursor = cursorRef.current;
    if (!canvas || !cursor) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    cursor.style.left = `${nativeEvent.clientX - rect.left}px`;
    cursor.style.top = `${nativeEvent.clientY - rect.top}px`;
    cursor.style.opacity = '1';
  };

  const hideCursor = () => {
    if (cursorRef.current) cursorRef.current.style.opacity = '0';
  };

  useEffect(() => {
    if (!active) hideCursor();
  }, [active]);

  const getPoint = (nativeEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return [0, 0];
    const x = (nativeEvent.clientX - rect.left) / rect.width;
    const y = (nativeEvent.clientY - rect.top) / rect.height;
    const clamp = (n) => Math.min(1, Math.max(0, Math.round(n * 10000) / 10000));
    return [clamp(x), clamp(y)];
  };

  const handlePointerDown = (event) => {
    if (!active) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const canvas = event.currentTarget;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // синтетическое событие или старый браузер
    }
    const currentTool = tool === 'eraser' ? 'eraser' : 'pen';
    activeRef.current = {
      pointerId: event.pointerId,
      tool: currentTool,
      color,
      width: widthRatioRef.current,
      points: [getPoint(event.nativeEvent)],
    };
    showCursor(event.nativeEvent);
    onInteraction?.();
    paint();
  };

  const handlePointerMove = (event) => {
    if (active) showCursor(event.nativeEvent);
    const current = activeRef.current;
    if (!current || !active || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    const native = event.nativeEvent;
    let samples = [];
    if (typeof native.getCoalescedEvents === 'function') {
      try {
        samples = native.getCoalescedEvents();
      } catch {
        samples = [];
      }
    }
    if (!samples || samples.length === 0) samples = [native];

    const { w, h } = sizeRef.current;
    const points = current.points;
    let added = false;
    for (const sample of samples) {
      const point = getPoint(sample);
      const last = points[points.length - 1];
      const dx = (point[0] - last[0]) * w;
      const dy = (point[1] - last[1]) * h;
      if (dx * dx + dy * dy >= MIN_DISTANCE_PX * MIN_DISTANCE_PX) {
        points.push(point);
        added = true;
      }
    }
    if (added && !rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        paint();
      });
    }
    onInteraction?.();
  };

  const finishStroke = (event) => {
    const current = activeRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    // Добавляем последнюю точку, если палец/мышь сместились с неё (только для pointerup).
    if (event.type === 'pointerup') {
      const lastPoint = getPoint(event.nativeEvent);
      const tail = current.points[current.points.length - 1];
      const { w, h } = sizeRef.current;
      const dx = (lastPoint[0] - tail[0]) * w;
      const dy = (lastPoint[1] - tail[1]) * h;
      if (dx * dx + dy * dy >= 0.5) current.points.push(lastPoint);
    }

    activeRef.current = null;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
    const { pointerId, ...stroke } = current;
    hideCursor();
    onStroke?.(stroke);
    paint();
  };

  const cursorSize = Math.max(tool === 'eraser' ? 18 : 10, widthRatio * width);

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`drawing-canvas${active ? ' is-active' : ''}`}
        aria-hidden="true"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerEnter={(event) => { if (active) showCursor(event.nativeEvent); }}
        onPointerLeave={hideCursor}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onContextMenu={(e) => { if (active) e.preventDefault(); }}
      />
      {active && (
        <div
          ref={cursorRef}
          className={`brush-cursor${tool === 'eraser' ? ' is-eraser' : ''}`}
          style={{ width: `${cursorSize}px`, height: `${cursorSize}px` }}
          aria-hidden="true"
        />
      )}
    </>
  );
}
