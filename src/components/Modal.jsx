import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

// Стек открытых модальных окон: Escape и Tab обрабатывает только верхнее.
const modalStack = [];

/**
 * Базовое модальное окно: портал в body, закрытие по Esc и клику по фону,
 * удержание фокуса внутри, возврат фокуса после закрытия.
 */
export default function Modal({
  open,
  onClose,
  labelledBy,
  className = '',
  children,
  closeOnBackdrop = true,
  initialFocusSelector,
}) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRef = useRef(initialFocusSelector);
  initialFocusRef.current = initialFocusSelector;

  useEffect(() => {
    if (!open) return undefined;
    const id = Symbol('modal');
    modalStack.push(id);
    const previouslyFocused = document.activeElement;
    const node = dialogRef.current;
    const focusTimer = window.setTimeout(() => {
      if (!node) return;
      const selector = initialFocusRef.current;
      const target = (selector && node.querySelector(selector))
        || node.querySelector('[data-autofocus]')
        || node;
      target?.focus?.({ preventScroll: true });
    }, 0);

    const getFocusable = () => {
      if (!node) return [];
      return Array.from(node.querySelectorAll(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
    };

    const onKeyDown = (event) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (event.key === 'Tab') {
        const items = getFocusable();
        if (items.length === 0) {
          event.preventDefault();
          node?.focus?.();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === node || !node?.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !node?.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = modalStack.indexOf(id);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch {
          // элемент мог быть удалён из DOM
        }
      }
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onCloseRef.current?.();
      }}
    >
      <div
        ref={dialogRef}
        className={`modal-card ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
