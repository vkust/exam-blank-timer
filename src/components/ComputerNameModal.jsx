import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { IconClose, IconMonitor } from './Icons.jsx';
import { COMPUTER_NAME_MAX_LENGTH } from '../utils/clientName.js';

export default function ComputerNameModal({
  open, value, defaultName, onClose, onSave,
}) {
  const titleId = useId();
  const inputRef = useRef(null);
  const [name, setName] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(value || '');
  }, [open, value]);

  const handleSubmit = (event) => {
    event.preventDefault();
    onSave(name);
  };

  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="computer-name-card">
      <div className="modal-header">
        <div className="login-heading">
          <span className="login-icon"><IconMonitor size={20} /></span>
          <div>
            <h2 id={titleId} className="modal-title">Имя компьютера</h2>
            <p className="modal-subtitle">Так этот компьютер будет виден в мониторинге</p>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">
          <IconClose size={22} />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <label className="field-label" htmlFor={`${titleId}-name`}>Название этого компьютера</label>
        <input
          ref={inputRef}
          id={`${titleId}-name`}
          className="input"
          type="text"
          value={name}
          maxLength={COMPUTER_NAME_MAX_LENGTH}
          onChange={(e) => setName(e.target.value)}
          placeholder={defaultName}
          autoComplete="off"
          data-autofocus
        />
        <p className="computer-name-hint">
          Например, «Кабинет 204» или «Учительский компьютер». Если оставить поле пустым,
          будет использовано имя по умолчанию — «{defaultName}».
        </p>

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary">
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}
