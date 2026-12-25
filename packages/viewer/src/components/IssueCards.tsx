import { useState } from 'react';
import type { ConsoleIssue, LayoutIssue } from '@ui-review-kit/core/types';
import { parseBrokenImageUrl, parseOverflowDetail } from '../report-status';
import { CopyButton } from './CopyButton';

const LONG_MESSAGE_LINES = 6;
const LONG_MESSAGE_CHARS = 480;

const SOURCE_SEVERITY: Record<ConsoleIssue['source'], number> = {
  pageerror: 0,
  hydration: 1,
  console: 2,
};

export function consoleSeverityRank(issue: ConsoleIssue): number {
  return SOURCE_SEVERITY[issue.source] * 2 + (issue.level === 'error' ? 0 : 1);
}

export function sortConsoleIssues(issues: ConsoleIssue[]): ConsoleIssue[] {
  return [...issues].sort((a, b) => consoleSeverityRank(a) - consoleSeverityRank(b));
}

function getSourcePillClass(source: ConsoleIssue['source']): string {
  if (source === 'hydration') {
    return 'pill pill--hydration';
  }
  if (source === 'pageerror') {
    return 'pill pill--danger';
  }
  return 'pill pill--neutral';
}

export function LayoutIssueCard({ issue, muted = false }: { issue: LayoutIssue; muted?: boolean }) {
  const overflow =
    issue.type === 'horizontal-overflow' ? parseOverflowDetail(issue.detail) : undefined;
  const brokenUrl = issue.type === 'broken-image' ? parseBrokenImageUrl(issue.detail) : undefined;
  const viewportShare = overflow
    ? (overflow.viewportWidth / (overflow.viewportWidth + overflow.overflowPx)) * 100
    : 0;

  return (
    <article className={`issue-card ${muted ? 'issue-card--muted' : ''}`}>
      <div className="issue-card-header">
        <span className={`pill ${muted ? 'pill--neutral' : 'pill--danger'}`}>{issue.type}</span>
        {overflow && <span className="overflow-amount">{`+${overflow.overflowPx}px`}</span>}
        <code className="issue-selector">{issue.selector}</code>
        <CopyButton value={issue.selector} label="selector" listed />
      </div>
      {overflow && (
        <div
          className="overflow-meter"
          role="img"
          aria-label={`${overflow.overflowPx}px past the ${overflow.viewportWidth}px viewport`}
        >
          <span className="overflow-meter-viewport" style={{ width: `${viewportShare}%` }}>
            {overflow.viewportWidth}px viewport
          </span>
          <span className="overflow-meter-excess" />
        </div>
      )}
      {brokenUrl ? (
        <div className="issue-url-row">
          <code className="issue-url">{brokenUrl}</code>
          <CopyButton value={brokenUrl} label="image URL" listed />
        </div>
      ) : (
        <p className="issue-detail">{issue.detail}</p>
      )}
    </article>
  );
}

export function ConsoleIssueCard({
  issue,
  muted = false,
}: {
  issue: ConsoleIssue;
  muted?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const lines = issue.message.split('\n');
  const isLong = lines.length > LONG_MESSAGE_LINES || issue.message.length > LONG_MESSAGE_CHARS;

  return (
    <article className={`issue-card ${muted ? 'issue-card--muted' : ''}`}>
      <div className="issue-card-header">
        <span className={getSourcePillClass(issue.source)}>{issue.source}</span>
        <span
          className={`pill ${muted ? 'pill--neutral' : issue.level === 'error' ? 'pill--danger' : 'pill--warn'}`}
        >
          {issue.level}
        </span>
        <span className="issue-card-spacer" />
        {isLong && (
          <button
            type="button"
            className="link-button"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? 'Collapse' : `Show all ${lines.length} lines`}
          </button>
        )}
        <CopyButton value={issue.message} label="console message" listed />
      </div>
      <pre className={`console-message ${isLong && !expanded ? 'console-message--clamped' : ''}`}>
        {lines.length > 1 ? (
          <>
            <strong className="console-message-head">{lines[0]}</strong>
            {`\n${lines.slice(1).join('\n')}`}
          </>
        ) : (
          issue.message
        )}
      </pre>
    </article>
  );
}
