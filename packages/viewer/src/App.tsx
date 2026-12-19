import type { ReviewReport } from '@ui-review-kit/core/types';

declare global {
  interface Window {
    __UI_REVIEW_KIT_REPORT__?: ReviewReport;
  }
}

export function getInjectedReport(): ReviewReport | undefined {
  return typeof window !== 'undefined' ? window.__UI_REVIEW_KIT_REPORT__ : undefined;
}

export function App({ report }: { report?: ReviewReport }) {
  if (!report) {
    return (
      <main className="viewer-empty">
        <h1>ui-review-kit report</h1>
        <p>No report payload was injected into this document.</p>
      </main>
    );
  }

  return (
    <main className="viewer-root">
      <h1>ui-review-kit report</h1>
      <p>
        Status: {report.summary.status} ({report.results.length} checks)
      </p>
    </main>
  );
}
