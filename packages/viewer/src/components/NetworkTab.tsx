import type { RouteDiffResult } from '@ui-review-kit/core/types';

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

export function NetworkDiffTables({
  networkDiff,
  compact = false,
}: {
  networkDiff: RouteDiffResult['networkDiff'];
  compact?: boolean;
}) {
  const { statusChanged, responseKeysChanged, added, removed } = networkDiff;

  return (
    <div className={compact ? 'network-stack network-stack--compact' : 'network-stack'}>
      {statusChanged.length > 0 && (
        <div className="panel-section">
          <h4>Status code changes ({statusChanged.length})</h4>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Status</th>
                  <th>Classification</th>
                </tr>
              </thead>
              <tbody>
                {statusChanged.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <td>
                      <span className="method-badge">{item.method}</span>
                    </td>
                    <td>
                      <code className="path-code">{item.path}</code>
                    </td>
                    <td>
                      <span className="status-transition">
                        <span className={getHttpStatusClass(item.baseStatus)}>
                          {item.baseStatus}
                        </span>
                        <span className="status-arrow" aria-hidden="true">
                          -&gt;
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
          <h4>JSON response key changes ({responseKeysChanged.length})</h4>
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
                    <td>
                      <span className="method-badge">{item.method}</span>
                    </td>
                    <td>
                      <code className="path-code">{item.path}</code>
                    </td>
                    <td>
                      <div className="key-chip-group">
                        {item.addedKeys.map((key) => (
                          <span key={`add:${key}`} className="key-chip key-chip--added">
                            + {key}
                          </span>
                        ))}
                        {item.removedKeys.map((key) => (
                          <span key={`rem:${key}`} className="key-chip key-chip--removed">
                            - {key}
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
          <h4>Added endpoints ({added.length})</h4>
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
                    <td>
                      <span className="method-badge">{item.method}</span>
                    </td>
                    <td>
                      <code className="path-code">{item.path}</code>
                    </td>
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
          <h4>Removed endpoints ({removed.length})</h4>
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
                    <td>
                      <span className="method-badge">{item.method}</span>
                    </td>
                    <td>
                      <code className="path-code">{item.path}</code>
                    </td>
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

  return (
    <section className="panel" aria-label="Network diff">
      <NetworkDiffTables networkDiff={networkDiff} />
    </section>
  );
}
