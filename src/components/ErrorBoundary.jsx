import { Component } from 'react';
import { clearRecoveryData } from '../utils/storage.js';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Оставляем след в консоли для диагностики.
    console.error('Ошибка приложения:', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <div className="crash-card">
          <h1>Что-то пошло не так</h1>
          <p>
            Произошла непредвиденная ошибка. Попробуйте перезагрузить страницу. Если ошибка
            повторяется, сбросьте локальные данные этого браузера — глобальные настройки на
            сервере останутся нетронутыми.
          </p>
          <pre className="crash-details">{String(this.state.error?.message || this.state.error)}</pre>
          <div className="crash-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Перезагрузить
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                clearRecoveryData();
                window.location.reload();
              }}
            >
              Сбросить локальные данные и перезагрузить
            </button>
          </div>
        </div>
      </div>
    );
  }
}
