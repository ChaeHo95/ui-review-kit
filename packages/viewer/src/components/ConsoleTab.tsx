import type { ConsoleIssue } from '@ui-review-kit/core/types';

type ConsoleTabProps = {
  newConsoleIssues: ConsoleIssue[];
  existingConsoleIssues: ConsoleIssue[];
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

export function ConsoleTab({ newConsoleIssues, existingConsoleIssues }: ConsoleTabProps) {
  return (
    <section className="panel" aria-label="Console and hydration issues">
      <div className="panel-section">
        <h3>New console issues ({newConsoleIssues.length})</h3>
        {newConsoleIssues.length === 0 ? (
          <p className="empty-state">No new console, pageerror, or hydration issues detected.</p>
        ) : (
          <div className="issue-list">
            {newConsoleIssues.map((issue, index) => (
              <article key={`${issue.fingerprint}:${index}`} className="issue-card">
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
        )}
      </div>

      {existingConsoleIssues.length > 0 && (
        <details className="collapsible-section">
          <summary>Existing console issues from base ({existingConsoleIssues.length})</summary>
          <div className="issue-list">
            {existingConsoleIssues.map((issue, index) => (
              <article
                key={`${issue.fingerprint}:existing:${index}`}
                className="issue-card issue-card--muted"
              >
                <div className="issue-card-header">
                  <span className={getSourcePillClass(issue.source)}>{issue.source}</span>
                  <span className="pill pill--neutral">{issue.level}</span>
                </div>
                <pre className="console-message">{issue.message}</pre>
              </article>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
