import type { RouteDiffResult } from '@ui-review-kit/core/types';
import {
  countCountedConsoleErrors,
  countNetworkRegressions,
  formatDiffPercent,
  getRouteStatus,
} from '../report-status';

export type SidebarFilter = 'all' | 'regressions';

type SidebarProps = {
  items: Array<{ result: RouteDiffResult; originalIndex: number }>;
  totalCount: number;
  failedCount: number;
  selectedIndex: number;
  filter: SidebarFilter;
  onFilterChange: (filter: SidebarFilter) => void;
  onSelect: (originalIndex: number) => void;
};

export function Sidebar({
  items,
  totalCount,
  failedCount,
  selectedIndex,
  filter,
  onFilterChange,
  onSelect,
}: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="Route and viewport checks">
      <div className="segmented-control" role="group" aria-label="Filter checks">
        <button
          type="button"
          className={`segment-button ${filter === 'all' ? 'segment-button--active' : ''}`}
          aria-pressed={filter === 'all'}
          onClick={() => onFilterChange('all')}
        >
          All ({totalCount})
        </button>
        <button
          type="button"
          className={`segment-button ${filter === 'regressions' ? 'segment-button--active' : ''}`}
          aria-pressed={filter === 'regressions'}
          onClick={() => onFilterChange('regressions')}
        >
          Failed ({failedCount})
        </button>
      </div>

      {items.length === 0 ? (
        <p className="sidebar-empty">
          {totalCount ? 'No checks failed the selected policy.' : 'No routes to display.'}
        </p>
      ) : (
        <ul className="route-list">
          {items.map(({ result, originalIndex }) => {
            const status = getRouteStatus(result);
            const consoleErrors = countCountedConsoleErrors(result);
            const networkRegressions = countNetworkRegressions(result);
            const isSelected = originalIndex === selectedIndex;

            return (
              <li key={`${result.route}:${result.viewport}:${originalIndex}`}>
                <button
                  type="button"
                  className={`route-item ${isSelected ? 'route-item--active' : ''}`}
                  title={result.route}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelect(originalIndex)}
                >
                  <div className="route-item-top">
                    <span className="route-path">{result.route}</span>
                    <span className={`status-badge status-badge--${status}`}>
                      {status.toUpperCase()}
                    </span>
                  </div>
                  <div className="route-item-meta">
                    <span className="viewport-tag">{result.viewport}</span>
                    <span>Diff {formatDiffPercent(result.screenshots.diffRatio)}</span>
                  </div>
                  {(result.newLayoutIssues.length > 0 ||
                    consoleErrors > 0 ||
                    networkRegressions > 0) && (
                    <div className="route-item-counts">
                      {result.newLayoutIssues.length > 0 && (
                        <span>Layout: {result.newLayoutIssues.length}</span>
                      )}
                      {consoleErrors > 0 && <span>Console: {consoleErrors}</span>}
                      {networkRegressions > 0 && <span>Net reg: {networkRegressions}</span>}
                    </div>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
