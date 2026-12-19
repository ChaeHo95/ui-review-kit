import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, getInjectedReport } from './App';
import './styles.css';

async function mountReportViewer(): Promise<void> {
  let activeReport = getInjectedReport();

  if (!activeReport && import.meta.env.DEV) {
    const sampleModule = await import('./sample-report');
    activeReport = sampleModule.SAMPLE_REPORT;
  }

  const rootElement = document.getElementById('root');
  if (rootElement) {
    createRoot(rootElement).render(
      <StrictMode>
        <App report={activeReport} />
      </StrictMode>,
    );
  }
}

void mountReportViewer();
