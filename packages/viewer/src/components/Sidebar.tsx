import { memo } from 'react';
import { isCompositionKey } from '../use-focus-trap';
import { FilterChip } from './FilterChip';
import type { RefObject } from 'react';
import type { RouteDiffResult } from '@ui-review-kit/core/types';
import {
  countCountedConsoleErrors,
  countNetworkRegressions,
  describeStatusMismatch,
  formatDiffPercent,
  truncateMiddle,
  type RouteStatus,
} from '../report-status';

export type SidebarFilter = 'all' | 'failed' | 'visual' | 'passed';
export type IssueKind = 'layout' | 'console' | 'network';

export const ISSUE_KIND_LABELS: Record<IssueKind, string> = {
  layout: 'new layout issues',
  console: 'new console errors',
  network: 'network regressions',
};

export type CheckEntry = {
  result: RouteDiffResult;
  originalIndex: number;
  status: RouteStatus;
  failed: boolean;
  visual: boolean;
};

type SidebarProps = {
  items: CheckEntry[];
  counts: Record<SidebarFilter, number>;
  selectedIndex: number;
  filter: SidebarFilter;
  onFilterChange: (filter: SidebarFilter) => void;
  viewports: string[];
  viewportFilter: string | null;
  onViewportFilterChange: (viewport: string | null) => void;
  query: string;
  onQueryChange: (query: string) => void;
  issueFilter: IssueKind | null;
  onIssueFilterChange: (kind: IssueKind | null) => void;
  onClearFilters: () => void;
  onSelect: (originalIndex: number) => void;
  searchRef: RefObject<HTMLInputElement | null>;
};

const FILTERS: Array<{ id: SidebarFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'failed', label: 'Failed' },
  { id: 'visual', label: 'Visual' },
  { id: 'passed', label: 'Passed' },
];

const ROUTE_LABEL_LENGTH = 44;

export const Sidebar = memo(function Sidebar({
  items,
  counts,
  selectedIndex,
  filter,
  onFilterChange,
  viewports,
  viewportFilter,
  onViewportFilterChange,
  query,
  onQueryChange,
  issueFilter,
  onIssueFilterChange,
  onClearFilters,
  onSelect,
  searchRef,
}: SidebarProps) {
  const hasActiveFilters =
    filter !== 'all' || viewportFilter !== null || issueFilter !== null || query.trim() !== '';

  return (
    <aside className="sidebar" aria-label="Route and viewport checks">
      <div className="sidebar-controls">
        <input
          ref={searchRef}
          type="search"
          className="search-input"
          placeholder="Filter routes  ( / )"
          aria-label="Filter routes"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          // Leaves the field so J, K and the other single-key shortcuts work again.
          onKeyDown={(event) => {
            if (isCompositionKey(event.nativeEvent)) return;
            if (event.key === 'Enter' || (event.key === 'Escape' && query === '')) {
              event.currentTarget.blur();
            }
          }}
        />

        <div className="segmented-control" role="group" aria-label="Filter checks">
          {FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={`segment-button ${filter === id ? 'segment-button--active' : ''}`}
              aria-pressed={filter === id}
              onClick={() => onFilterChange(id)}
            >
              {label} ({counts[id]})
            </button>
          ))}
        </div>

        {viewports.length > 1 && (
          <div className="chip-row" role="group" aria-label="Filter by viewport">
            <FilterChip
              selected={viewportFilter === null}
              onSelect={() => onViewportFilterChange(null)}
            >
              All viewports
            </FilterChip>
            {viewports.map((name) => (
              <FilterChip
                key={name}
                selected={viewportFilter === name}
                title={name}
                onSelect={() => onViewportFilterChange(name)}
              >
                {name}
              </FilterChip>
            ))}
          </div>
        )}

        {issueFilter !== null && (
          <div className="chip-row">
            <button
              type="button"
              className="chip chip--active"
              title="Remove this filter"
              onClick={() => onIssueFilterChange(null)}
            >
              Only checks with {ISSUE_KIND_LABELS[issueFilter]} {'\u00d7'}
            </button>
          </div>
        )}

        <p className="sidebar-count" aria-live="polite">
          {`${items.length} of ${counts.all} checks`}
        </p>
      </div>

      {items.length === 0 ? (
        <div className="sidebar-empty">
          <p>
            {counts.all === 0
              ? 'No routes to display.'
              : filter === 'failed' && !query && viewportFilter === null && issueFilter === null
                ? 'No checks failed the selected policy.'
                : 'No checks match these filters.'}
          </p>
          {hasActiveFilters && counts.all > 0 && (
            <button type="button" className="tool-button" onClick={onClearFilters}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <ul className="route-list">
          {items.map(({ result, originalIndex, status }, position) => {
            const consoleErrors = countCountedConsoleErrors(result);
            const networkRegressions = countNetworkRegressions(result);
            const isSelected = originalIndex === selectedIndex;
            const startsGroup =
              position === 0 || items[position - 1]?.result.route !== result.route;

            return (
              <li
                key={`${result.route}:${result.viewport}:${originalIndex}`}
                className={startsGroup ? 'route-list-item--group-start' : undefined}
              >
                <button
                  type="button"
                  className={`route-item route-item--${status} ${isSelected ? 'route-item--active' : ''}`}
                  title={`${result.route} (${result.viewport})`}
                  aria-current={isSelected ? 'true' : undefined}
                  data-check-index={originalIndex}
                  onClick={() => onSelect(originalIndex)}
                >
                  <span className="route-item-top">
                    <span className="route-path">
                      {truncateMiddle(result.route, ROUTE_LABEL_LENGTH)}
                    </span>
                    <span className={`status-badge status-badge--${status}`}>
                      {status.toUpperCase()}
                    </span>
                  </span>
                  <span className="route-item-meta">
                    <span className="viewport-tag">{result.viewport}</span>
                    <span>Diff {formatDiffPercent(result.screenshots.diffRatio)}</span>
                    {result.newLayoutIssues.length > 0 && (
                      <span className="route-count">Layout: {result.newLayoutIssues.length}</span>
                    )}
                    {consoleErrors > 0 && (
                      <span className="route-count">Console: {consoleErrors}</span>
                    )}
                    {networkRegressions > 0 && (
                      <span className="route-count">Net reg: {networkRegressions}</span>
                    )}
                    {describeStatusMismatch(result) && (
                      <span className="route-count">Status mismatch</span>
                    )}
                    {result.captureWarnings && result.captureWarnings.length > 0 && (
                      <span className="route-partial" title={result.captureWarnings.join('\n')}>
                        Capture warning
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
});
