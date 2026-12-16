import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { IconChevronUp, IconChevronDown } from './Icons.jsx';

const ITEM_HEIGHT = 44;
const SMOOTH_COMMIT_MS = 300;
// Сколько времени после программной прокрутки игнорировать события scroll.
const PROGRAMMATIC_GUARD_MS = 420;
const SCROLL_SETTLE_MS = 150;

/**
 * Колесо выбора числа: прокрутка пальцем/колесом мыши, кнопки-стрелки
 * и управление с клавиатуры (стрелки, PageUp/PageDown, Home/End).
 * items должен быть стабильным массивом (константой).
 */
export default function WheelPicker({ items, selected, onSelect, label, ariaLabel }) {
  const idPrefix = useId();
  const scrollRef = useRef(null);
  const initialIndex = Math.max(0, items.indexOf(selected));
  const [localIndex, setLocalIndex] = useState(initialIndex);
  const localIndexRef = useRef(initialIndex);
  const targetIndexRef = useRef(initialIndex);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const interactingRef = useRef(false);
  const programmaticRef = useRef(false);
  const timerRef = useRef(null);
  const progTimerRef = useRef(null);

  selectedRef.current = selected;
  onSelectRef.current = onSelect;

  const clampIndex = useCallback(
    (idx) => Math.max(0, Math.min(items.length - 1, idx)),
    [items.length],
  );

  const setLocal = (idx) => {
    localIndexRef.current = idx;
    targetIndexRef.current = idx;
    setLocalIndex(idx);
  };

  const markProgrammatic = (duration) => {
    programmaticRef.current = true;
    window.clearTimeout(progTimerRef.current);
    progTimerRef.current = window.setTimeout(() => {
      programmaticRef.current = false;
    }, duration);
  };

  const commitIndex = useCallback((idx) => {
    const safe = clampIndex(idx);
    const value = items[safe];
    if (value !== undefined && value !== selectedRef.current) {
      onSelectRef.current?.(value);
    }
  }, [clampIndex, items]);

  // Синхронизация с внешним значением (пресет, кнопка «Сейчас», открытие окна).
  useEffect(() => {
    const idx = items.indexOf(selected);
    if (idx === -1) return;
    const el = scrollRef.current;
    const scrollIdx = el ? Math.round(el.scrollTop / ITEM_HEIGHT) : localIndexRef.current;
    // Эхо собственного выбора: колесо уже стоит на нужном значении.
    if (idx === localIndexRef.current && scrollIdx === idx) return;

    window.clearTimeout(timerRef.current);
    interactingRef.current = false;
    setLocal(idx);
    if (el) {
      markProgrammatic(180);
      el.scrollTop = idx * ITEM_HEIGHT;
    }
  }, [selected, items]);

  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    window.clearTimeout(progTimerRef.current);
  }, []);

  const handleScroll = () => {
    // События scroll от программной прокрутки (sync, кнопки) не должны
    // запускать пользовательское «затухание» и перетирать выбранное значение.
    if (programmaticRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const idx = clampIndex(Math.round(el.scrollTop / ITEM_HEIGHT));
    if (idx !== localIndexRef.current) setLocal(idx);
    interactingRef.current = true;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      interactingRef.current = false;
      if (!scrollRef.current) return;
      commitIndex(Math.round(scrollRef.current.scrollTop / ITEM_HEIGHT));
    }, SCROLL_SETTLE_MS);
  };

  // Программный переход к элементу (кнопки и клавиатура).
  const moveTo = useCallback((nextIdx) => {
    const safe = clampIndex(nextIdx);
    setLocal(safe);
    interactingRef.current = true;
    window.clearTimeout(timerRef.current);
    const el = scrollRef.current;
    if (!el) {
      interactingRef.current = false;
      commitIndex(safe);
      return;
    }
    const from = el.scrollTop;
    const to = safe * ITEM_HEIGHT;
    const distance = Math.abs(to - from);
    markProgrammatic(distance > 0 ? PROGRAMMATIC_GUARD_MS : 120);
    el.scrollTo({ top: to, behavior: distance > ITEM_HEIGHT ? 'smooth' : 'auto' });
    timerRef.current = window.setTimeout(() => {
      interactingRef.current = false;
      commitIndex(safe);
    }, distance > 0 ? SMOOTH_COMMIT_MS : 0);
  }, [clampIndex, commitIndex]);

  const adjust = useCallback((delta) => {
    const base = interactingRef.current ? targetIndexRef.current : localIndexRef.current;
    moveTo(base + delta);
  }, [moveTo]);

  const handleKeyDown = (event) => {
    let handled = true;
    switch (event.key) {
      case 'ArrowUp': adjust(-1); break;
      case 'ArrowDown': adjust(1); break;
      case 'PageUp': adjust(-5); break;
      case 'PageDown': adjust(5); break;
      case 'Home': moveTo(0); break;
      case 'End': moveTo(items.length - 1); break;
      default: handled = false;
    }
    if (handled) event.preventDefault();
  };

  const name = ariaLabel || label;

  return (
    <div className="wheel-group">
      <span className="wheel-label" aria-hidden="true">{label}</span>
      <button
        type="button"
        className="wheel-btn wheel-btn-up"
        onClick={() => adjust(-1)}
        aria-label={`${name}: уменьшить на 1`}
        tabIndex={-1}
      >
        <IconChevronUp size={16} />
      </button>
      <div className="wheel-viewport">
        <div className="wheel-highlight" aria-hidden="true" />
        <div className="wheel-mask" aria-hidden="true" />
        <div
          ref={scrollRef}
          className="wheel-scroll"
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          tabIndex={0}
          role="listbox"
          aria-label={name}
          aria-activedescendant={`${idPrefix}-${localIndex}`}
        >
          {items.map((item, idx) => (
            <div
              key={item}
              id={`${idPrefix}-${idx}`}
              role="option"
              aria-selected={idx === localIndex}
              className={`wheel-item${idx === localIndex ? ' is-active' : ''}`}
            >
              {String(item).padStart(2, '0')}
            </div>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="wheel-btn wheel-btn-down"
        onClick={() => adjust(1)}
        aria-label={`${name}: увеличить на 1`}
        tabIndex={-1}
      >
        <IconChevronDown size={16} />
      </button>
    </div>
  );
}
