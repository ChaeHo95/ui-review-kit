import type { RouteDiffResult } from '@ui-review-kit/core/types';
import { countCountedConsoleErrors } from '../report-status';
import { ConsoleIssueCard, LayoutIssueCard, sortConsoleIssues } from './IssueCards';
import { NetworkDiffTables } from './NetworkTab';

type IssuesTabProps = {
  result: RouteDiffResult;
};

export function IssuesTab({ result }: IssuesTabProps) {
  const {
    newLayoutIssues,
    newConsoleIssues,
    existingLayoutIssues,
    existingConsoleIssues,
    networkDiff,
  } = result;

  const regressionStatusChanges = networkDiff.statusChanged.filter((item) => item.isRegression);
  const networkRegressionsDiff: RouteDiffResult['networkDiff'] = {
    statusChanged: regressionStatusChanges,
    responseKeysChanged: [],
    added: [],
    removed: [],
  };
  const additionalNetworkDiff: RouteDiffResult['networkDiff'] = {
    statusChanged: networkDiff.statusChanged.filter((item) => !item.isRegression),
    responseKeysChanged: networkDiff.responseKeysChanged,
    added: networkDiff.added,
    removed: networkDiff.removed,
  };
  const additionalNetworkCount =
    additionalNetworkDiff.statusChanged.length +
    additionalNetworkDiff.responseKeysChanged.length +
    additionalNetworkDiff.added.length +
    additionalNetworkDiff.removed.length;

  const newCount =
    newLayoutIssues.length +
    newConsoleIssues.length +
    regressionStatusChanges.length +
    additionalNetworkCount;
  const existingCount = existingLayoutIssues.length + existingConsoleIssues.length;
  const consoleHasErrors = countCountedConsoleErrors(result) > 0;

  return (
    <section className="panel panel--issues" aria-label="Route regressions overview">
      <div className="issues-scope issues-scope--new">
        <div className="issues-scope-header">
          <h3>New in head</h3>
          <span className={`pill ${newCount > 0 ? 'pill--danger' : 'pill--neutral'}`}>
            {newCount}
          </span>
          <span className="issues-scope-hint">Introduced by this change. Fix these first.</span>
        </div>

        {newCount === 0 && (
          <p className="empty-state">
            No new layout, console, or network issues detected on this route.
          </p>
        )}

        {(newLayoutIssues.length > 0 || newConsoleIssues.length > 0) && (
          <div className="issues-columns">
            {newLayoutIssues.length > 0 && (
              <div className="issue-group">
                <div className="issue-group-header">
                  <h4>Layout regressions</h4>
                  <span className="pill pill--danger">{newLayoutIssues.length}</span>
                </div>
                <div className="issue-list issue-list--compact">
                  {newLayoutIssues.map((issue, index) => (
                    <LayoutIssueCard
                      key={`${issue.type}:${issue.selector}:${index}`}
                      issue={issue}
                    />
                  ))}
                </div>
              </div>
            )}

            {newConsoleIssues.length > 0 && (
              <div className="issue-group">
                <div className="issue-group-header">
                  <h4>Console and hydration</h4>
                  <span className={`pill ${consoleHasErrors ? 'pill--danger' : 'pill--warn'}`}>
                    {newConsoleIssues.length}
                  </span>
                </div>
                <div className="issue-list issue-list--compact">
                  {sortConsoleIssues(newConsoleIssues).map((issue, index) => (
                    <ConsoleIssueCard key={`${issue.fingerprint}:${index}`} issue={issue} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {(regressionStatusChanges.length > 0 || additionalNetworkCount > 0) && (
          <div className="issues-network-row">
            {regressionStatusChanges.length > 0 && (
              <div className="issue-group">
                <div className="issue-group-header">
                  <h4>Network regressions</h4>
                  <span className="pill pill--danger">{regressionStatusChanges.length}</span>
                </div>
                <NetworkDiffTables networkDiff={networkRegressionsDiff} compact />
              </div>
            )}

            {additionalNetworkCount > 0 && (
              <div className="issue-group issue-group--secondary">
                <div className="issue-group-header">
                  <h4>Additional network changes</h4>
                  <span className="pill pill--warn">{additionalNetworkCount}</span>
                </div>
                <NetworkDiffTables networkDiff={additionalNetworkDiff} compact />
              </div>
            )}
          </div>
        )}
      </div>

      {existingCount > 0 && (
        <details className="issues-scope issues-scope--existing">
          <summary>
            <span className="issues-scope-title">Pre-existing in base</span>
            <span className="pill pill--neutral">{existingCount}</span>
            <span className="issues-scope-hint">Already present before this change.</span>
          </summary>
          <div className="issue-list issue-list--compact">
            {existingLayoutIssues.map((issue, index) => (
              <LayoutIssueCard
                key={`${issue.type}:${issue.selector}:existing:${index}`}
                issue={issue}
                muted
              />
            ))}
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
