import { useId } from 'react';
import Modal from './Modal.jsx';

export default function ConfirmDialog({
  open, title, message, confirmLabel = 'Подтвердить', cancelLabel = 'Отмена',
  danger = false, onConfirm, onClose,
}) {
  const titleId = useId();
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="confirm-card">
      <h2 id={titleId} className="confirm-title">{title}</h2>
      {message && <p className="confirm-text">{message}</p>}
      <div className="confirm-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose} data-autofocus>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
