import type { LayoutIssue } from '@ui-review-kit/core/types';

type LayoutTabProps = {
  newLayoutIssues: LayoutIssue[];
  existingLayoutIssues: LayoutIssue[];
};

export function LayoutTab({ newLayoutIssues, existingLayoutIssues }: LayoutTabProps) {
  return (
    <section className="panel" aria-label="Layout checks">
      <div className="panel-section">
        <h3>New layout issues ({newLayoutIssues.length})</h3>
        {newLayoutIssues.length === 0 ? (
          <p className="empty-state">No new layout regressions detected on this route.</p>
        ) : (
          <div className="issue-list">
            {newLayoutIssues.map((issue, index) => (
              <article key={`${issue.type}:${issue.selector}:${index}`} className="issue-card">
                <div className="issue-card-header">
                  <span className="pill pill--danger">{issue.type}</span>
                  <code className="issue-selector">{issue.selector}</code>
                </div>
                <p className="issue-detail">{issue.detail}</p>
              </article>
            ))}
          </div>
        )}
      </div>

      {existingLayoutIssues.length > 0 && (
        <details className="collapsible-section">
          <summary>Existing layout issues from base ({existingLayoutIssues.length})</summary>
          <div className="issue-list">
            {existingLayoutIssues.map((issue, index) => (
              <article
                key={`${issue.type}:${issue.selector}:existing:${index}`}
                className="issue-card issue-card--muted"
              >
                <div className="issue-card-header">
                  <span className="pill pill--neutral">{issue.type}</span>
                  <code className="issue-selector">{issue.selector}</code>
                </div>
                <p className="issue-detail">{issue.detail}</p>
              </article>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
