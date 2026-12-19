import type { RouteDiffResult } from '@ui-review-kit/core/types';

type NetworkTabProps = {
  networkDiff: RouteDiffResult['networkDiff'];
};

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
      {statusChanged.length > 0 && (
        <div className="panel-section">
          <h3>Status code changes ({statusChanged.length})</h3>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Base</th>
                  <th>Head</th>
                  <th>Classification</th>
                </tr>
              </thead>
              <tbody>
                {statusChanged.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <td>
                      <code>{item.method}</code>
                    </td>
                    <td>
                      <code>{item.path}</code>
                    </td>
                    <td>{item.baseStatus}</td>
                    <td>{item.headStatus}</td>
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
          <h3>JSON response key changes ({responseKeysChanged.length})</h3>
          <div className="table-scroll">
            <table className="diff-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>Added keys</th>
                  <th>Removed keys</th>
                </tr>
              </thead>
              <tbody>
                {responseKeysChanged.map((item, index) => (
                  <tr key={`${item.method}:${item.path}:${index}`}>
                    <td>
                      <code>{item.method}</code>
                    </td>
                    <td>
                      <code>{item.path}</code>
                    </td>
                    <td>{item.addedKeys.length > 0 ? item.addedKeys.join(', ') : 'None'}</td>
                    <td>{item.removedKeys.length > 0 ? item.removedKeys.join(', ') : 'None'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {added.length > 0 && (
        <div className="panel-section">
          <h3>Added endpoints ({added.length})</h3>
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
                      <code>{item.method}</code>
                    </td>
                    <td>
                      <code>{item.path}</code>
                    </td>
                    <td>{item.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {removed.length > 0 && (
        <div className="panel-section">
          <h3>Removed endpoints ({removed.length})</h3>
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
                      <code>{item.method}</code>
                    </td>
                    <td>
                      <code>{item.path}</code>
                    </td>
                    <td>{item.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
