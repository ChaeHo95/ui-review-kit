import { useState } from 'react';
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
} from './report-status';

declare global {
  interface Window {
    __UI_REVIEW_KIT_REPORT__?: ReviewReport;
  }
}

type DetailTab = 'visual' | 'issues' | 'layout' | 'console' | 'network';

export function getInjectedReport(): ReviewReport | undefined {
  return typeof window !== 'undefined' ? window.__UI_REVIEW_KIT_REPORT__ : undefined;
}

export function App({ report }: { report?: ReviewReport }) {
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

  const failedItems = indexedResults.filter(({ result }) => hasRouteRegression(result));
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

  return (
    <div className="viewer-shell">
      <TopBar report={report} />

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
              <p className="empty-state">Select a route check to inspect its diff details.</p>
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

              <div className="tabs-bar" role="tablist" aria-label="Diff detail tabs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'visual'}
                  className={`tab-button ${activeTab === 'visual' ? 'tab-button--active' : ''}`}
                  onClick={() => setActiveTab('visual')}
                >
                  <span>Visual</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'issues'}
                  className={`tab-button ${activeTab === 'issues' ? 'tab-button--active' : ''}`}
                  onClick={() => setActiveTab('issues')}
                >
                  <span>Issues</span>
                  <span className={`tab-count ${regressionsCount > 0 ? 'tab-count--danger' : ''}`}>
                    {regressionsCount}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'layout'}
                  className={`tab-button ${activeTab === 'layout' ? 'tab-button--active' : ''}`}
                  onClick={() => setActiveTab('layout')}
                >
                  <span>Layout</span>
                  <span
                    className={`tab-count ${
                      activeResult.newLayoutIssues.length > 0 ? 'tab-count--danger' : ''
                    }`}
                  >
                    {activeResult.newLayoutIssues.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'console'}
                  className={`tab-button ${activeTab === 'console' ? 'tab-button--active' : ''}`}
                  onClick={() => setActiveTab('console')}
                >
                  <span>Console</span>
                  <span
                    className={`tab-count ${
                      consoleErrorsCount > 0
                        ? 'tab-count--danger'
                        : activeResult.newConsoleIssues.length > 0
                          ? 'tab-count--warn'
                          : ''
                    }`}
                  >
                    {activeResult.newConsoleIssues.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'network'}
                  className={`tab-button ${activeTab === 'network' ? 'tab-button--active' : ''}`}
                  onClick={() => setActiveTab('network')}
                >
                  <span>Network</span>
                  <span
                    className={`tab-count ${
                      networkRegressionsCount > 0
                        ? 'tab-count--danger'
                        : networkTotalCount > 0
                          ? 'tab-count--warn'
                          : ''
                    }`}
                  >
                    {networkTotalCount}
                  </span>
                </button>
              </div>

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
            </>
          )}
        </main>
      </div>
    </div>
  );
}
