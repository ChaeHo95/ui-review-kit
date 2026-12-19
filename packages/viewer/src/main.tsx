import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, getInjectedReport } from './App';
import './styles.css';

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App report={getInjectedReport()} />
    </StrictMode>,
  );
}
