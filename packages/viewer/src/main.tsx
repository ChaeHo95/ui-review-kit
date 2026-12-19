import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, getInjectedReport } from './App';
import { SAMPLE_REPORT } from './sample-report';
import './styles.css';

const injectedReport = getInjectedReport();
const activeReport = injectedReport ?? (import.meta.env.DEV ? SAMPLE_REPORT : undefined);

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App report={activeReport} />
    </StrictMode>,
  );
}
