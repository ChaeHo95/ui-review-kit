import { useState } from 'react';
import type { ConsoleIssue } from '@ui-review-kit/core/types';
import { ConsoleIssueCard, sortConsoleIssues } from './IssueCards';

type ConsoleTabProps = {
  newConsoleIssues: ConsoleIssue[];
  existingConsoleIssues: ConsoleIssue[];
};

type SeverityFilter = 'all' | 'pageerror' | 'hydration' | 'error' | 'warning';

const FILTERS: Array<{ id: SeverityFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pageerror', label: 'pageerror' },
  { id: 'hydration', label: 'hydration' },
  { id: 'error', label: 'error' },
  { id: 'warning', label: 'warning' },
];

function matchesFilter(issue: ConsoleIssue, filter: SeverityFilter): boolean {
  if (filter === 'all') {
    return true;
  }
  if (filter === 'pageerror' || filter === 'hydration') {
    return issue.source === filter;
  }
  return issue.source === 'console' && issue.level === filter;
}

export function ConsoleTab({ newConsoleIssues, existingConsoleIssues }: ConsoleTabProps) {
  const [filter, setFilter] = useState<SeverityFilter>('all');
  const activeFilter = newConsoleIssues.some((issue) => matchesFilter(issue, filter))
    ? filter
    : 'all';
  const visible = sortConsoleIssues(newConsoleIssues).filter((issue) =>
    matchesFilter(issue, activeFilter),
  );

  return (
    <section className="panel" aria-label="Console and hydration issues">
      <div className="panel-section">
        <div className="panel-section-header">
          <h3>New console issues ({newConsoleIssues.length})</h3>
          {newConsoleIssues.length > 1 && (
            <div className="chip-row" role="group" aria-label="Filter console issues by severity">
              {FILTERS.map(({ id, label }) => {
                const count = newConsoleIssues.filter((issue) => matchesFilter(issue, id)).length;
                if (id !== 'all' && count === 0) {
                  return null;
                }
                return (
                  <button
                    key={id}
                    type="button"
                    className={`chip ${activeFilter === id ? 'chip--active' : ''}`}
                    aria-pressed={activeFilter === id}
                    onClick={() => setFilter(id)}
                  >
                    {label} <span className="chip-count">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {newConsoleIssues.length === 0 ? (
          <p className="empty-state">No new console, pageerror, or hydration issues detected.</p>
        ) : (
          <div className="issue-list">
            {visible.map((issue, index) => (
              <ConsoleIssueCard key={`${issue.fingerprint}:${index}`} issue={issue} />
            ))}
          </div>
        )}
      </div>

      {existingConsoleIssues.length > 0 && (
        <details className="collapsible-section">
          <summary>Existing console issues from base ({existingConsoleIssues.length})</summary>
          <div className="issue-list">
            {sortConsoleIssues(existingConsoleIssues).map((issue, index) => (
              <ConsoleIssueCard
                key={`${issue.fingerprint}:existing:${index}`}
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
