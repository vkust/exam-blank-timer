import { useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { IconClose, IconLock, IconEye, IconEyeOff, IconAlert } from './Icons.jsx';

export default function AdminLoginModal({ open, onClose, onLogin, notice }) {
  const titleId = useId();
  const inputRef = useRef(null);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPassword('');
    setShow(false);
    setError('');
    setSubmitting(false);
  }, [open]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!password) {
      setError('Введите пароль');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onLogin(password);
    } catch (err) {
      setError(err?.message || 'Не удалось войти');
      setSubmitting(false);
      inputRef.current?.focus();
      inputRef.current?.select?.();
    }
  };

  return (
    <Modal open={open} onClose={submitting ? undefined : onClose} labelledBy={titleId} className="login-card">
      <div className="modal-header">
        <div className="login-heading">
          <span className="login-icon"><IconLock size={20} /></span>
          <div>
            <h2 id={titleId} className="modal-title">Вход в админ-панель</h2>
            <p className="modal-subtitle">Введите пароль администратора</p>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть" disabled={submitting}>
          <IconClose size={22} />
        </button>
      </div>

      {notice && !error && (
        <p className="form-note is-warning" role="status">
          <IconAlert size={16} /> {notice}
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <label className="field-label" htmlFor={`${titleId}-password`}>Пароль</label>
        <div className="password-row">
          <input
            ref={inputRef}
            id={`${titleId}-password`}
            className="input"
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }}
            autoComplete="current-password"
            placeholder="Пароль администратора"
            disabled={submitting}
            data-autofocus
          />
          <button
            type="button"
            className="icon-btn password-toggle"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Скрыть пароль' : 'Показать пароль'}
            title={show ? 'Скрыть пароль' : 'Показать пароль'}
            tabIndex={-1}
          >
            {show ? <IconEyeOff size={19} /> : <IconEye size={19} />}
          </button>
        </div>

        {error && (
          <p className="form-note is-error" role="alert">
            <IconAlert size={16} /> {error}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Проверка…' : 'Войти'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
