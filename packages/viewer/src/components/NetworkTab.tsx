import type { RouteDiffResult } from '@ui-review-kit/core/types';
import { CopyButton } from './CopyButton';

type NetworkTabProps = {
  networkDiff: RouteDiffResult['networkDiff'];
};

function getHttpStatusClass(status: number): string {
  if (status >= 200 && status < 300) {
    return 'http-badge http-badge--ok';
  }
  if (status >= 300 && status < 400) {
    return 'http-badge http-badge--redirect';
  }
  if (status >= 400 && status < 500) {
    return 'http-badge http-badge--warn';
  }
  return 'http-badge http-badge--error';
}

function PathCell({ path }: { path: string }) {
  return (
    <td>
      <span className="path-cell">
        <code className="path-code">{path}</code>
        <CopyButton value={path} label="path" listed />
      </span>
    </td>
  );
}

function MethodCell({ method }: { method: string }) {
  return (
    <td>
      <span className="method-badge">{method}</span>
    </td>
  );
}

export function NetworkDiffTables({
  networkDiff,
  compact = false,
}: {
  networkDiff: RouteDiffResult['networkDiff'];
  compact?: boolean;
}) {
  // The compact tables sit below an h4 of the Issues tab.
  const Heading = compact ? 'h5' : 'h3';
  const { responseKeysChanged, added, removed } = networkDiff;
  // Regressions first so the rows that need action are at the top of the table.
  const statusChanged = [...networkDiff.statusChanged].sort(
    (a, b) => Number(b.isRegression) - Number(a.isRegression),
  );

  return (
    <div className={compact ? 'network-stack network-stack--compact' : 'network-stack'}>
      {statusChanged.length > 0 && (
        <div className="panel-section">
          <Heading>Status code changes ({statusChanged.length})</Heading>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Status</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {statusChanged.map((item, index) => (
                  <tr
                    key={`${item.method}:${item.path}:${index}`}
                    className={item.isRegression ? 'diff-row--regression' : undefined}
                  >
                    <MethodCell method={item.method} />
                    <PathCell path={item.path} />
                    <td>
                      <span
                        className="status-transition"
                        role="img"
                        aria-label={`${item.baseStatus} to ${item.headStatus}`}
                      >
                        <span className={getHttpStatusClass(item.baseStatus)}>
                          {item.baseStatus}
                        </span>
                        <span className="status-arrow" aria-hidden="true">
                          {'\u2192'}
                        </span>
                        <span className={getHttpStatusClass(item.headStatus)}>
                          {item.headStatus}
                        </span>
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${item.isRegression ? 'pill--danger' : 'pill--warn'}`}>
                        {item.isRegression ? 'Regression' : 'Changed'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {responseKeysChanged.length > 0 && (
        <div className="panel-section">
          <Heading>JSON response key changes ({responseKeysChanged.length})</Heading>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Key diff</th>
                </tr>
              </thead>
              <tbody>
                {responseKeysChanged.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <MethodCell method={item.method} />
                    <PathCell path={item.path} />
                    <td>
                      <div className="key-chip-group">
                        {item.addedKeys.map((key) => (
                          <span key={`add:${key}`} className="key-chip key-chip--added">
                            <span aria-hidden="true">+ </span>
                            <span className="spoken">added </span>
                            {key}
                          </span>
                        ))}
                        {item.removedKeys.map((key) => (
                          <span key={`rem:${key}`} className="key-chip key-chip--removed">
                            <span aria-hidden="true">- </span>
                            <span className="spoken">removed </span>
                            {key}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {added.length > 0 && (
        <div className="panel-section">
          <Heading>Added endpoints ({added.length})</Heading>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {added.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <MethodCell method={item.method} />
                    <PathCell path={item.path} />
                    <td>
                      <span className={getHttpStatusClass(item.status)}>{item.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {removed.length > 0 && (
        <div className="panel-section">
          <Heading>Removed endpoints ({removed.length})</Heading>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Last base status</th>
                </tr>
              </thead>
              <tbody>
                {removed.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <MethodCell method={item.method} />
                    <PathCell path={item.path} />
                    <td>
                      <span className={getHttpStatusClass(item.status)}>{item.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function NetworkTab({ networkDiff }: NetworkTabProps) {
  const { statusChanged, responseKeysChanged, added, removed } = networkDiff;
  const regressions = statusChanged.filter((item) => item.isRegression).length;
  const isEmpty =
    statusChanged.length === 0 &&
    responseKeysChanged.length === 0 &&
    added.length === 0 &&
    removed.length === 0;

  if (isEmpty) {
    return (
      <section className="panel" aria-label="Network diff">
        <p className="empty-state">No XHR or fetch network differences detected on this route.</p>
      </section>
    );
  }

  const otherStatusChanges = statusChanged.length - regressions;
  const summary: Array<{ label: string; count: number; tone: 'danger' | 'warn' | 'neutral' }> = [
    {
      label: regressions === 1 ? 'regression' : 'regressions',
      count: regressions,
      tone: 'danger',
    },
    {
      label: otherStatusChanges === 1 ? 'other status change' : 'other status changes',
      count: otherStatusChanges,
      tone: 'warn',
    },
    {
      label: responseKeysChanged.length === 1 ? 'key change' : 'key changes',
      count: responseKeysChanged.length,
      tone: 'warn',
    },
    { label: 'added', count: added.length, tone: 'neutral' },
    { label: 'removed', count: removed.length, tone: 'neutral' },
  ];

  return (
    <section className="panel" aria-label="Network diff">
      <div className="summary-chips" role="group" aria-label="Network diff summary">
        {summary
          .filter((item) => item.count > 0)
          .map((item) => (
            <span key={item.label} className={`summary-chip summary-chip--${item.tone}`}>
              <strong>{item.count}</strong> {item.label}
            </span>
          ))}
      </div>
      <NetworkDiffTables networkDiff={networkDiff} />
    </section>
  );
}
