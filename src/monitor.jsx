import { createRoot } from 'react-dom/client';
import MonitorPage from './components/MonitorPage.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <MonitorPage />
  </ErrorBoundary>,
);
