import type { LayoutIssue } from '@ui-review-kit/core/types';
import { LayoutIssueCard } from './IssueCards';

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
              <LayoutIssueCard key={`${issue.type}:${issue.selector}:${index}`} issue={issue} />
            ))}
          </div>
        )}
      </div>

      {existingLayoutIssues.length > 0 && (
        <details className="collapsible-section">
          <summary>Existing layout issues from base ({existingLayoutIssues.length})</summary>
          <div className="issue-list">
            {existingLayoutIssues.map((issue, index) => (
              <LayoutIssueCard
                key={`${issue.type}:${issue.selector}:existing:${index}`}
                issue={issue}
                muted
              />
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
