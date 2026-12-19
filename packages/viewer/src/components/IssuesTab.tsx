import type { ConsoleIssue, RouteDiffResult } from '@ui-review-kit/core/types';
import { NetworkDiffTables } from './NetworkTab';

type IssuesTabProps = {
  result: RouteDiffResult;
};

function getSourcePillClass(source: ConsoleIssue['source']): string {
  if (source === 'hydration') {
    return 'pill pill--hydration';
  }
  if (source === 'pageerror') {
    return 'pill pill--danger';
  }
  return 'pill pill--neutral';
}

export function IssuesTab({ result }: IssuesTabProps) {
  const { newLayoutIssues, newConsoleIssues, networkDiff } = result;
  const hasNetwork =
    networkDiff.statusChanged.length > 0 ||
    networkDiff.responseKeysChanged.length > 0 ||
    networkDiff.added.length > 0 ||
    networkDiff.removed.length > 0;
  const hasAnyIssues = newLayoutIssues.length > 0 || newConsoleIssues.length > 0 || hasNetwork;

  if (!hasAnyIssues) {
    return (
      <section className="panel" aria-label="Route regressions overview">
        <p className="empty-state">
          No new layout, console, or network issues detected on this route.
        </p>
      </section>
    );
  }

  return (
    <section className="panel panel--issues" aria-label="Route regressions overview">
      <div className="issues-columns">
        {newLayoutIssues.length > 0 && (
          <div className="issue-group">
            <div className="issue-group-header">
              <h3>Layout regressions</h3>
              <span className="pill pill--danger">{newLayoutIssues.length}</span>
            </div>
            <div className="issue-list issue-list--compact">
              {newLayoutIssues.map((issue, index) => (
                <article
                  key={`${issue.type}:${issue.selector}:${index}`}
                  className="issue-card issue-card--compact"
                >
                  <div className="issue-card-header">
                    <span className="pill pill--danger">{issue.type}</span>
                    <code className="issue-selector">{issue.selector}</code>
                  </div>
                  <p className="issue-detail">{issue.detail}</p>
                </article>
              ))}
            </div>
          </div>
        )}

        {newConsoleIssues.length > 0 && (
          <div className="issue-group">
            <div className="issue-group-header">
              <h3>Console and hydration</h3>
              <span className="pill pill--danger">{newConsoleIssues.length}</span>
            </div>
            <div className="issue-list issue-list--compact">
              {newConsoleIssues.map((issue, index) => (
                <article
                  key={`${issue.fingerprint}:${index}`}
                  className="issue-card issue-card--compact"
                >
                  <div className="issue-card-header">
                    <span className={getSourcePillClass(issue.source)}>{issue.source}</span>
                    <span
                      className={`pill ${issue.level === 'error' ? 'pill--danger' : 'pill--warn'}`}
                    >
                      {issue.level}
                    </span>
                  </div>
                  <pre className="console-message">{issue.message}</pre>
                </article>
              ))}
            </div>
          </div>
        )}
      </div>

      {hasNetwork && (
        <div className="issue-group issue-group--network">
          <div className="issue-group-header">
            <h3>Network changes</h3>
            <span
              className={`pill ${
                networkDiff.statusChanged.some((item) => item.isRegression)
                  ? 'pill--danger'
                  : 'pill--warn'
              }`}
            >
              {networkDiff.statusChanged.length +
                networkDiff.responseKeysChanged.length +
                networkDiff.added.length +
                networkDiff.removed.length}
            </span>
          </div>
          <NetworkDiffTables networkDiff={networkDiff} compact />
        </div>
      )}
    </section>
  );
}
