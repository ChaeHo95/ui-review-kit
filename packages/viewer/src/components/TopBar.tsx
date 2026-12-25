import type { ReviewReport } from '@ui-review-kit/core/types';
import { formatUtcTimestamp } from '../report-status';
import type { IssueKind, SidebarFilter } from './Sidebar';

export type ThemeChoice = 'system' | 'light' | 'dark';

type TopBarProps = {
  report: ReviewReport;
  status: ReviewReport['summary']['status'];
  statusMismatches: number;
  policy: string;
  policyLabel: string;
  counts: Record<SidebarFilter, number>;
  theme: ThemeChoice;
  onThemeChange: (theme: ThemeChoice) => void;
  onFilter: (filter: SidebarFilter, issue?: IssueKind) => void;
  onShowHelp: () => void;
};

const NEXT_THEME: Record<ThemeChoice, ThemeChoice> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

export function TopBar({
  report,
  status,
  statusMismatches,
  policy,
  policyLabel,
  counts,
  theme,
  onThemeChange,
  onFilter,
  onShowHelp,
}: TopBarProps) {
  const { summary } = report;
  const viewportNames = report.viewports.map((preset) => preset.name).join(', ');
  const { routes, viewports, colorScheme } = report;
  const scope =
    `${routes.length} ${routes.length === 1 ? 'route' : 'routes'} x ` +
    `${viewports.length} ${viewports.length === 1 ? 'viewport' : 'viewports'}` +
    (viewportNames ? ` (${viewportNames})` : '') +
    (colorScheme ? `, ${colorScheme} color scheme` : '');

  const metrics: Array<{
    label: string;
    value: number;
    tone?: 'danger' | 'warn';
    filter: SidebarFilter;
    issue?: IssueKind;
  }> = [
    { label: 'Checks', value: summary.totalChecks, filter: 'all' },
    {
      label: 'Failed checks',
      value: counts.failed,
      tone: counts.failed > 0 ? 'danger' : undefined,
      filter: 'failed',
    },
    {
      label: 'Visual changes',
      value: summary.visualChanges,
      tone: summary.visualChanges > 0 ? 'warn' : undefined,
      filter: 'visual',
    },
    {
      label: 'New console errors',
      value: summary.newConsoleErrors,
      tone: summary.newConsoleErrors > 0 ? 'danger' : undefined,
      filter: 'all',
      issue: 'console',
    },
    {
      label: 'Layout issues',
      value: summary.newLayoutIssues,
      tone: summary.newLayoutIssues > 0 ? 'danger' : undefined,
      filter: 'all',
      issue: 'layout',
    },
    {
      label: 'Network regressions',
      value: summary.networkRegressions,
      tone: summary.networkRegressions > 0 ? 'danger' : undefined,
      filter: 'all',
      issue: 'network',
    },
  ];

  return (
    <header className="topbar">
      <div className="topbar-row">
        <h1>
          <svg width="20" height="20" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <rect x="1" y="3" width="24" height="20" rx="5" className="logo-frame" />
            <path d="M13 3v20M5 13h5m6 0h5" className="logo-mark" strokeWidth="2" />
          </svg>
          ui-review-kit report
        </h1>
        <span className={`status-badge status-badge--${status}`}>{status.toUpperCase()}</span>
        {statusMismatches > 0 && (
          <span className="status-badge status-badge--fail">
            {`${statusMismatches} status ${statusMismatches === 1 ? 'mismatch' : 'mismatches'}`}
          </span>
        )}
        <span className="policy-result">{`${policyLabel} (${policy})`}</span>
        <span className="topbar-spacer" />
        <button
          type="button"
          className="tool-button"
          aria-label={`Theme: ${theme}. Switch to ${NEXT_THEME[theme]}.`}
          title="Switch color theme"
          onClick={() => onThemeChange(NEXT_THEME[theme])}
        >
          Theme: {theme}
        </button>
        <button
          type="button"
          className="tool-button tool-button--icon"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onShowHelp();
          }}
        >
          ?
        </button>
      </div>

      <p className="topbar-meta">
        <span className="meta-pair" title={report.baseUrl}>
          <span className="meta-label">Base</span>
          <code>{report.baseUrl}</code>
        </span>
        <span className="meta-pair" title={report.headUrl}>
          <span className="meta-label">Head</span>
          <code>{report.headUrl}</code>
        </span>
        <span className="meta-pair" title={viewportNames}>
          <span className="meta-label">Scope</span>
          {scope}
        </span>
        <span className="meta-pair generated-at">
          <span className="meta-label">Generated</span>
          {formatUtcTimestamp(report.createdAt)}
        </span>
      </p>

      <section className="metrics-grid" aria-label="Review summary metrics">
        {metrics.map(({ label, value, tone, filter, issue }) => (
          <button
            key={label}
            type="button"
            className={`metric-card ${tone ? `metric-card--${tone}` : ''}`}
            title={
              issue
                ? `Show checks with ${label.toLowerCase()}`
                : `Show ${filter === 'all' ? 'all' : filter} checks`
            }
            onClick={() => onFilter(filter, issue)}
          >
            <strong className="metric-value">{value}</strong>
            <span className="metric-label">{label}</span>
          </button>
        ))}
      </section>
    </header>
  );
}
