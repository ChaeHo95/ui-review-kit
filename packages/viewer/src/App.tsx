import { useState, type KeyboardEvent } from 'react';
import type { ReviewReport } from '@ui-review-kit/core/types';
import { ConsoleTab } from './components/ConsoleTab';
import { IssuesTab } from './components/IssuesTab';
import { LayoutTab } from './components/LayoutTab';
import { NetworkTab } from './components/NetworkTab';
import { Sidebar, type SidebarFilter } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { VisualTab } from './components/VisualTab';
import {
  countCountedConsoleErrors,
  countNetworkDiffTotal,
  countNetworkRegressions,
  countRouteRegressions,
  hasRouteRegression,
  VISUAL_DIFF_THRESHOLD,
} from './report-status';

type ViewerReport = ReviewReport & { failOn?: 'visual' | 'none' | 'regressions' };
declare global {
  interface Window {
    __UI_REVIEW_KIT_REPORT__?: ViewerReport;
  }
}

type DetailTab = 'visual' | 'issues' | 'layout' | 'console' | 'network';

export function getInjectedReport(): ViewerReport | undefined {
  return typeof window !== 'undefined' ? window.__UI_REVIEW_KIT_REPORT__ : undefined;
}

export function App({ report }: { report?: ViewerReport }) {
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<DetailTab>('visual');

  if (!report) {
    return (
      <main className="viewer-empty">
        <h1>ui-review-kit report</h1>
        <p>No report payload was injected into this document.</p>
      </main>
    );
  }

  const indexedResults = report.results.map((result, originalIndex) => ({
    result,
    originalIndex,
  }));

  const policy = report.failOn ?? 'regressions';
  const failedItems = indexedResults.filter(
    ({ result }) =>
      policy !== 'none' &&
      (hasRouteRegression(result) ||
        (policy === 'visual' && result.screenshots.diffRatio > VISUAL_DIFF_THRESHOLD)),
  );
  const policyLabel =
    policy === 'none' ? 'Policy disabled' : failedItems.length ? 'Policy failed' : 'Policy passed';
  const visibleItems = filter === 'regressions' ? failedItems : indexedResults;

  const activeEntry =
    visibleItems.find((item) => item.originalIndex === selectedIndex) ?? visibleItems[0];
  const activeResult = activeEntry?.result;

  const handleFilterChange = (nextFilter: SidebarFilter) => {
    setFilter(nextFilter);
    const nextItems = nextFilter === 'regressions' ? failedItems : indexedResults;
    if (nextItems.length > 0 && !nextItems.some((item) => item.originalIndex === selectedIndex)) {
      setSelectedIndex(nextItems[0].originalIndex);
    }
  };

  const activeViewportPreset = activeResult
    ? report.viewports.find((preset) => preset.name === activeResult.viewport)
    : undefined;
  const regressionsCount = activeResult ? countRouteRegressions(activeResult) : 0;
  const consoleErrorsCount = activeResult ? countCountedConsoleErrors(activeResult) : 0;
  const networkTotalCount = activeResult ? countNetworkDiffTotal(activeResult) : 0;
  const networkRegressionsCount = activeResult ? countNetworkRegressions(activeResult) : 0;

  const tabs: Array<{ id: DetailTab; label: string; count?: number; danger?: boolean }> = [
    { id: 'visual', label: 'Visual' },
    {
      id: 'issues',
      label: 'Issues',
      count: activeResult
        ? activeResult.newLayoutIssues.length +
          activeResult.newConsoleIssues.length +
          networkTotalCount
        : 0,
      danger: regressionsCount > 0,
    },
    { id: 'layout', label: 'Layout', count: activeResult?.newLayoutIssues.length, danger: true },
    {
      id: 'console',
      label: 'Console',
      count: activeResult?.newConsoleIssues.length,
      danger: consoleErrorsCount > 0,
    },
    {
      id: 'network',
      label: 'Network',
      count: networkTotalCount,
      danger: networkRegressionsCount > 0,
    },
  ];

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex((tab) => tab.id === activeTab);
    let next;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        next = (index + tabs.length - 1) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActiveTab(tabs[next].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
  }

  return (
    <div className="viewer-shell">
      <TopBar report={report} policyLabel={policyLabel} policy={policy} />

      <div className="workspace-layout">
        <Sidebar
          items={visibleItems}
          totalCount={indexedResults.length}
          failedCount={failedItems.length}
          selectedIndex={activeEntry?.originalIndex ?? -1}
          filter={filter}
          onFilterChange={handleFilterChange}
          onSelect={(index) => setSelectedIndex(index)}
        />

        <main className="detail-pane">
          {!activeResult ? (
            <section className="panel">
              <p className="empty-state">
                {indexedResults.length
                  ? 'Choose All to see every check.'
                  : 'No checks were recorded. Run a comparison with at least one route.'}
              </p>
            </section>
          ) : (
            <>
              <div className="detail-header">
                <div>
                  <h2>
                    {activeResult.route}{' '}
                    <span className="viewport-tag">{activeResult.viewport}</span>
                  </h2>
                  <p className="detail-urls">
                    <span>Base: {activeResult.baseUrl}</span>
                    <span>Head: {activeResult.headUrl}</span>
                  </p>
                </div>
              </div>

              <div
                className="tabs-bar"
                role="tablist"
                aria-label="Diff detail tabs"
                onKeyDown={moveTab}
              >
                {tabs.map(({ id, label, count, danger }) => (
                  <button
                    type="button"
                    key={id}
                    role="tab"
                    id={`tab-${id}`}
                    aria-controls="detail-panel"
                    tabIndex={activeTab === id ? 0 : -1}
                    aria-selected={activeTab === id}
                    className={`tab-button ${activeTab === id ? 'tab-button--active' : ''}`}
                    onClick={() => setActiveTab(id)}
                  >
                    <span>{label}</span>
                    {count !== undefined && (
                      <span
                        className={`tab-count ${count > 0 ? (danger ? 'tab-count--danger' : 'tab-count--warn') : ''}`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              <div
                id="detail-panel"
                role="tabpanel"
                aria-labelledby={`tab-${activeTab}`}
                tabIndex={0}
              >
                {activeTab === 'visual' && (
                  <VisualTab
                    screenshots={activeResult.screenshots}
                    route={activeResult.route}
                    viewport={activeResult.viewport}
                    viewportWidth={activeViewportPreset?.width}
                  />
                )}
                {activeTab === 'issues' && <IssuesTab result={activeResult} />}
                {activeTab === 'layout' && (
                  <LayoutTab
                    newLayoutIssues={activeResult.newLayoutIssues}
                    existingLayoutIssues={activeResult.existingLayoutIssues}
                  />
                )}
                {activeTab === 'console' && (
                  <ConsoleTab
                    newConsoleIssues={activeResult.newConsoleIssues}
                    existingConsoleIssues={activeResult.existingConsoleIssues}
                  />
                )}
                {activeTab === 'network' && <NetworkTab networkDiff={activeResult.networkDiff} />}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
