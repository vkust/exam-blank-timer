import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

const container = document.getElementById('root');
createRoot(container).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

// Service worker для оффлайн-работы (только по http/https, не по file://).
if ('serviceWorker' in navigator
  && (window.location.protocol === 'https:' || window.location.protocol === 'http:')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Не удалось зарегистрировать service worker:', err);
    });
  });
}
