import {
  IconPen, IconEraser, IconUpload, IconTrash, IconUndo, IconRedo, IconDownload, IconCheck, IconCrop,
} from './Icons.jsx';
import { DRAWING, LABELS } from '../config.js';

const SIZE_LABELS = ['Тонко', 'Средне', 'Толсто'];

export default function Toolbar({
  visible,
  drawMode,
  tool,
  color,
  sizeLevel,
  canUndo,
  canRedo,
  hasStrokes,
  exporting,
  onStartDraw,
  onDone,
  onToolChange,
  onColorChange,
  onSizeChange,
  onUndo,
  onRedo,
  onClear,
  onUpload,
  onDelete,
  onExport,
  onEditSample,
  onInteraction,
}) {
  const stop = (fn) => (event) => {
    event.stopPropagation();
    onInteraction?.();
    fn?.();
  };

  return (
    <div
      className={`dock-wrap${visible ? '' : ' is-hidden'}`}
      inert={!visible}
      aria-hidden={!visible}
    >
      {!drawMode ? (
        <div className="dock dock-view" role="toolbar" aria-label="Действия с бланком">
          <button
            type="button"
            className="dock-primary"
            onClick={stop(onStartDraw)}
            aria-label="Рисовать на бланке"
            title="Рисовать на бланке"
          >
            <IconPen size={19} />
            <span>Рисовать</span>
          </button>
          <div className="dock-group" role="group" aria-label="Кадр, файл и экспорт">
            <button
              type="button"
              className="dock-btn"
              onClick={stop(onEditSample)}
              aria-label="Кадрировать и масштабировать бланк"
              title="Кадрировать и масштабировать бланк"
            >
              <IconCrop size={18} />
              <span className="dock-label">Кадрировать</span>
            </button>
            <button
              type="button"
              className="dock-btn"
              onClick={stop(onUpload)}
              aria-label="Загрузить другой файл"
              title="Загрузить другой файл"
            >
              <IconUpload size={18} />
              <span className="dock-label">Загрузить</span>
            </button>
            <button
              type="button"
              className="dock-btn"
              onClick={stop(onExport)}
              disabled={exporting}
              aria-label="Скачать PNG с рисунком"
              title="Скачать PNG с рисунком"
            >
              <IconDownload size={18} />
              <span className="dock-label">{exporting ? 'Сохраняем…' : 'Скачать PNG'}</span>
            </button>
            <button
              type="button"
              className="dock-btn dock-btn-danger"
              onClick={stop(onDelete)}
              aria-label="Убрать бланк с экрана"
              title="Убрать бланк с экрана"
            >
              <IconTrash size={18} />
              <span className="dock-label">Убрать</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="dock dock-draw" role="toolbar" aria-label="Инструменты рисования">
          <div className="dock-group dock-tools" role="group" aria-label="Инструмент">
            <button
              type="button"
              className={`dock-tool${tool === 'pen' ? ' is-active' : ''}`}
              aria-pressed={tool === 'pen'}
              title="Перо (P)"
              onClick={stop(() => onToolChange('pen'))}
            >
              <IconPen size={18} />
              <span>Перо</span>
            </button>
            <button
              type="button"
              className={`dock-tool${tool === 'eraser' ? ' is-active' : ''}`}
              aria-pressed={tool === 'eraser'}
              title="Ластик (E)"
              onClick={stop(() => onToolChange('eraser'))}
            >
              <IconEraser size={18} />
              <span>Ластик</span>
            </button>
          </div>

          <div className="dock-group dock-colors" role="group" aria-label="Цвет пера">
            {DRAWING.COLORS.map((item) => {
              const selected = color === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  className={`color-dot${selected ? ' is-active' : ''}`}
                  style={{ backgroundColor: item.value }}
                  aria-label={`Цвет: ${item.name}`}
                  aria-pressed={selected && tool === 'pen'}
                  title={`${item.name}${selected ? ' (выбран)' : ''}`}
                  onClick={stop(() => { onColorChange(item.value); onToolChange('pen'); })}
                >
                  {selected && <IconCheck size={14} />}
                </button>
              );
            })}
          </div>

          <div className="dock-group dock-sizes" role="group" aria-label="Толщина">
            {SIZE_LABELS.map((sizeName, idx) => (
              <button
                key={sizeName}
                type="button"
                className={`size-btn${sizeLevel === idx ? ' is-active' : ''}`}
                aria-label={`Толщина: ${sizeName.toLowerCase()}`}
                aria-pressed={sizeLevel === idx}
                title={`Толщина: ${sizeName.toLowerCase()}`}
                onClick={stop(() => onSizeChange(idx))}
              >
                <span className={`size-dot-visual size-${idx}`} />
              </button>
            ))}
          </div>

          <div className="dock-group dock-history" role="group" aria-label="История рисования">
            <button
              type="button"
              className="dock-btn dock-icon-btn"
              onClick={stop(onUndo)}
              disabled={!canUndo}
              aria-label="Отменить (Ctrl+Z)"
              title="Отменить (Ctrl+Z)"
            >
              <IconUndo size={18} />
              <span className="dock-label">Отменить</span>
            </button>
            <button
              type="button"
              className="dock-btn dock-icon-btn"
              onClick={stop(onRedo)}
              disabled={!canRedo}
              aria-label="Повторить (Ctrl+Shift+Z)"
              title="Повторить (Ctrl+Shift+Z)"
            >
              <IconRedo size={18} />
              <span className="dock-label">Повторить</span>
            </button>
            <button
              type="button"
              className="dock-btn dock-icon-btn dock-btn-danger"
              onClick={stop(onClear)}
              disabled={!hasStrokes}
              aria-label="Очистить рисунок"
              title="Очистить рисунок (можно отменить)"
            >
              <IconTrash size={18} />
              <span className="dock-label">Очистить</span>
            </button>
          </div>

          <button
            type="button"
            className="dock-done"
            onClick={stop(onDone)}
            aria-label={LABELS.BTN_DONE}
            title="Выйти из режима рисования (Esc)"
          >
            <IconCheck size={18} />
            <span>{LABELS.BTN_DONE}</span>
          </button>
        </div>
      )}
    </div>
  );
}
