import type { ReviewReport } from '@ui-review-kit/core/types';
import { formatUtcTimestamp } from '../report-status';

type TopBarProps = {
  report: ReviewReport;
  policy: string;
  policyLabel: string;
};

export function TopBar({ report, policy, policyLabel }: TopBarProps) {
  const { summary } = report;

  return (
    <header className="topbar">
      <div className="topbar-header">
        <div className="topbar-title-group">
          <span className={`status-badge status-badge--${summary.status}`}>
            {summary.status.toUpperCase()}
          </span>
          <div className="topbar-heading-block">
            <h1>
              <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <rect x="1" y="3" width="24" height="20" rx="5" fill="currentColor" />
                <path d="M13 3v20M5 13h5m6 0h5" stroke="#0b1520" strokeWidth="2" />
              </svg>
              ui-review-kit report
            </h1>
            <span className="policy-result">
              {policyLabel} ({policy})
            </span>
            <p className="topbar-meta">
              <span>Base: {report.baseUrl}</span>
              <span>Head: {report.headUrl}</span>
              <span className="generated-at">
                Generated: {formatUtcTimestamp(report.createdAt)}
              </span>
            </p>
          </div>
        </div>
      </div>

      <section className="metrics-grid" aria-label="Review summary metrics">
        <div className="metric-card">
          <span className="metric-label">Checks</span>
          <strong className="metric-value">{summary.totalChecks}</strong>
        </div>
        <div className="metric-card">
          <span className="metric-label">Visual changes</span>
          <strong className="metric-value">{summary.visualChanges}</strong>
        </div>
        <div className={`metric-card ${summary.newConsoleErrors > 0 ? 'metric-card--danger' : ''}`}>
          <span className="metric-label">New console errors</span>
          <strong className="metric-value">{summary.newConsoleErrors}</strong>
        </div>
        <div className={`metric-card ${summary.newLayoutIssues > 0 ? 'metric-card--danger' : ''}`}>
          <span className="metric-label">Layout issues</span>
          <strong className="metric-value">{summary.newLayoutIssues}</strong>
        </div>
        <div
          className={`metric-card ${summary.networkRegressions > 0 ? 'metric-card--danger' : ''}`}
        >
          <span className="metric-label">Network regressions</span>
          <strong className="metric-value">{summary.networkRegressions}</strong>
        </div>
      </section>
    </header>
  );
}
