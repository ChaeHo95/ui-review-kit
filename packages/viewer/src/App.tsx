import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { ReviewReport } from '@ui-review-kit/core/types';
import { announce } from './announce';
import { ConsoleTab } from './components/ConsoleTab';
import { CopyButton } from './components/CopyButton';
import { HelpDialog } from './components/HelpDialog';
import { IssuesTab } from './components/IssuesTab';
import { LayoutTab } from './components/LayoutTab';
import { NetworkTab } from './components/NetworkTab';
import { Sidebar, type CheckEntry, type IssueKind, type SidebarFilter } from './components/Sidebar';
import { StepButton } from './components/StepButton';
import { TopBar, type ThemeChoice } from './components/TopBar';
import { DEFAULT_VISUAL_SETTINGS, VisualTab, type VisualSettings } from './components/VisualTab';
import {
  VISUAL_DIFF_THRESHOLD,
  countCountedConsoleErrors,
  countNetworkDiffTotal,
  countNetworkRegressions,
  countRouteRegressions,
  describeInvalidReport,
  describeStatusMismatch,
  failsPolicy,
  getRouteStatus,
  isVisualChange,
  type FailOnPolicy,
} from './report-status';
import { isCompositionKey, isTypingTarget, shortcutKey } from './use-focus-trap';

type ViewerReport = ReviewReport & { failOn?: FailOnPolicy };
declare global {
  interface Window {
    __UI_REVIEW_KIT_REPORT__?: ViewerReport;
  }
}

const DETAIL_TABS = ['visual', 'issues', 'layout', 'console', 'network'] as const;
type DetailTab = (typeof DETAIL_TABS)[number];

const THEME_STORAGE_KEY = 'ui-review-kit:theme';
const SHORTCUTS_STORAGE_KEY = 'ui-review-kit:shortcuts';

export function getInjectedReport(): ViewerReport | undefined {
  const report = typeof window !== 'undefined' ? window.__UI_REVIEW_KIT_REPORT__ : undefined;
  // An unchanged check has one screenshot in the page. The payload is not validated yet.
  const results: Array<ReviewReport['results'][number] | null> | undefined = report?.results;
  for (const result of Array.isArray(results) ? results : []) {
    const screenshots = result?.screenshots;
    if (screenshots) screenshots.headDataUrl ??= screenshots.baseDataUrl;
  }
  return report;
}

function isDetailTab(value: string | null): value is DetailTab {
  return DETAIL_TABS.some((tab) => tab === value);
}

// The selected check and tab live in the URL hash so a reload or a shared link keeps the place.
function readLocationHash(): { check?: number; tab?: DetailTab } {
  if (typeof window === 'undefined') {
    return {};
  }
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const check = Number.parseInt(params.get('check') ?? '', 10);
  const tab = params.get('tab');
  return {
    ...(Number.isSafeInteger(check) && check >= 1 ? { check: check - 1 } : {}),
    ...(isDetailTab(tab) ? { tab } : {}),
  };
}

function readStoredTheme(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    // Storage can be blocked for file:// documents; the system theme still applies.
    return 'system';
  }
}

function readStoredShortcutsEnabled(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function hasIssueKind(result: ViewerReport['results'][number], kind: IssueKind): boolean {
  if (kind === 'layout') {
    return result.newLayoutIssues.length > 0;
  }
  return kind === 'console'
    ? countCountedConsoleErrors(result) > 0
    : countNetworkRegressions(result) > 0;
}

export function App({ report }: { report?: ViewerReport }) {
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [viewportFilter, setViewportFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState<number>(() => readLocationHash().check ?? 0);
  const [activeTab, setActiveTab] = useState<DetailTab>(() => readLocationHash().tab ?? 'visual');
  const [visualSettings, setVisualSettings] = useState<VisualSettings>(DEFAULT_VISUAL_SETTINGS);
  const [theme, setTheme] = useState<ThemeChoice>(readStoredTheme);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [issueFilter, setIssueFilter] = useState<IssueKind | null>(null);
  const [stageExpanded, setStageExpanded] = useState(false);
  const [shortcutsEnabled, setShortcutsEnabled] = useState(readStoredShortcutsEnabled);
  const searchRef = useRef<HTMLInputElement>(null);

  const invalidReason = useMemo(
    () => (report ? describeInvalidReport(report) : undefined),
    [report],
  );
  const policy: FailOnPolicy = report?.failOn ?? 'regressions';
  const visualThreshold = report?.visualThreshold ?? VISUAL_DIFF_THRESHOLD;

  const entries = useMemo<CheckEntry[]>(
    () =>
      report && !invalidReason
        ? report.results.map((result, originalIndex) => ({
            result,
            originalIndex,
            status: getRouteStatus(result, visualThreshold),
            failed: failsPolicy(result, policy, visualThreshold),
            visual: isVisualChange(result, visualThreshold),
          }))
        : [],
    [report, invalidReason, policy, visualThreshold],
  );

  const viewportNames = useMemo(
    () => [...new Set(entries.map((entry) => entry.result.viewport))],
    [entries],
  );

  const counts = useMemo<Record<SidebarFilter, number>>(
    () => ({
      all: entries.length,
      failed: entries.filter((entry) => entry.failed).length,
      visual: entries.filter((entry) => entry.visual).length,
      passed: entries.filter((entry) => entry.status === 'pass').length,
    }),
    [entries],
  );

  const needle = query.trim().toLowerCase();
  const visibleItems = useMemo(
    () =>
      entries.filter(
        (entry) =>
          (filter === 'all' ||
            (filter === 'failed' && entry.failed) ||
            (filter === 'visual' && entry.visual) ||
            (filter === 'passed' && entry.status === 'pass')) &&
          (viewportFilter === null || entry.result.viewport === viewportFilter) &&
          (issueFilter === null || hasIssueKind(entry.result, issueFilter)) &&
          (needle === '' || entry.result.route.toLowerCase().includes(needle)),
      ),
    [entries, filter, viewportFilter, issueFilter, needle],
  );

  const activeEntry =
    visibleItems.find((item) => item.originalIndex === selectedIndex) ?? visibleItems[0];
  const activeResult = activeEntry?.result;
  const activeIndex = activeEntry?.originalIndex;
  const activePosition = activeEntry ? visibleItems.indexOf(activeEntry) : -1;

  const clearFilters = useCallback(() => {
    setFilter('all');
    setViewportFilter(null);
    setIssueFilter(null);
    setQuery('');
  }, []);

  const moveSelection = (delta: number) => {
    const next = visibleItems[activePosition + delta];
    if (next) {
      setSelectedIndex(next.originalIndex);
    }
  };

  const moveToIssue = (direction: 1 | -1) => {
    const total = visibleItems.length;
    for (let step = 1; step <= total; step += 1) {
      const candidate = visibleItems[(activePosition + direction * step + total * step) % total];
      if (candidate && candidate.status !== 'pass') {
        setSelectedIndex(candidate.originalIndex);
        return;
      }
    }
  };

  // Runs before the first paint so a stored theme never flashes the other one.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = theme;
    }
    try {
      if (theme === 'system') {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch {
      // The choice still applies for this page view.
    }
  }, [theme]);

  // When a filter hides the selected check, the check shown in its place becomes the selection,
  // so clearing the filter does not jump back.
  useEffect(() => {
    if (activeIndex !== undefined && activeIndex !== selectedIndex) {
      setSelectedIndex(activeIndex);
    }
  }, [activeIndex, selectedIndex]);

  const updateShortcutsEnabled = useCallback((enabled: boolean) => {
    setShortcutsEnabled(enabled);
    try {
      if (enabled) {
        window.localStorage.removeItem(SHORTCUTS_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SHORTCUTS_STORAGE_KEY, 'off');
      }
    } catch {
      // The choice still applies for this page view.
    }
  }, []);

  const listToggleRef = useRef<HTMLButtonElement>(null);
  // Empty until the first selection effect has run, so opening a report does not move focus.
  const shownIndexRef = useRef<number>(undefined);

  useEffect(() => {
    if (!activeEntry) {
      return;
    }
    const { originalIndex: activeIndex, result, status } = activeEntry;
    const hash = `#check=${activeIndex + 1}&tab=${activeTab}`;
    if (window.location.hash !== hash) {
      try {
        window.history.replaceState(null, '', hash);
      } catch {
        // Some embedded viewers forbid history changes; navigation still works without it.
      }
    }
    const item = document.querySelector<HTMLElement>(`[data-check-index="${activeIndex}"]`);
    if (item && typeof item.scrollIntoView === 'function') {
      item.scrollIntoView({ block: 'nearest' });
    }
    // Focus follows the selection when it sat on another check, or when the control that held
    // it went away with the previous check. Space and Enter then act on the check shown.
    const focused = document.activeElement;
    const previousIndex = shownIndexRef.current;
    shownIndexRef.current = activeIndex;
    if (previousIndex === undefined) {
      return;
    }
    if (item && (focused === document.body || focused?.closest('.route-list'))) {
      item.focus({ preventScroll: true });
    } else if (previousIndex !== activeIndex) {
      announce(`${result.route}, ${result.viewport}, ${status}`);
    }
  }, [activeEntry, activeTab]);

  // The list switches between horizontal and vertical navigation at narrow widths.
  useEffect(() => {
    const item = document.querySelector<HTMLElement>('.route-item--active');
    const list = item?.closest('.route-list');
    if (!item || !list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const bounds = list.getBoundingClientRect();
      const selected = item.getBoundingClientRect();
      // A small horizontal scroll can snap back to the previous card.
      const clipped = selected.left < bounds.left || selected.right > bounds.right;
      item.scrollIntoView({ block: 'nearest', inline: clipped ? 'start' : 'nearest' });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeIndex, sidebarHidden]);

  // With several reports open, the tab title tells them apart.
  // The saved summary covers the comparison only, so a status mismatch turns it into a failure.
  const statusMismatches = useMemo(
    () => entries.filter((entry) => describeStatusMismatch(entry.result)).length,
    [entries],
  );
  const summaryStatus =
    report && !invalidReason ? (statusMismatches ? 'fail' : report.summary.status) : undefined;
  const failedCount = entries.filter((entry) => entry.failed).length;
  useEffect(() => {
    if (summaryStatus === undefined) {
      return;
    }
    const detail = failedCount > 0 ? ` (${failedCount} failed)` : '';
    document.title = `${summaryStatus.toUpperCase()}${detail} - ui-review-kit report`;
  }, [summaryStatus, failedCount]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = readLocationHash();
      if (next.check !== undefined) {
        // A link to a check that the filters hide must still open that check.
        clearFilters();
        setSelectedIndex(next.check);
      }
      if (next.tab !== undefined) {
        setActiveTab(next.tab);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [clearFilters]);

  // The window listener below reads the latest closures through this ref.
  const shortcutsRef = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined);
  shortcutsRef.current = (event) => {
    if (isCompositionKey(event)) return;
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      helpOpen ||
      !shortcutsEnabled ||
      isTypingTarget(event.target)
    ) {
      return;
    }
    // The expanded comparison is a modal dialog: nothing behind it reacts, except opening help.
    if (stageExpanded && event.key !== '?') {
      return;
    }
    switch (shortcutKey(event)) {
      case 'j':
        moveSelection(1);
        break;
      case 'k':
        moveSelection(-1);
        break;
      case 'n':
        // Shift decides the direction, so Caps Lock does not reverse it.
        moveToIssue(event.shiftKey ? -1 : 1);
        break;
      case '/':
        if (sidebarHidden) {
          setSidebarHidden(false);
          // The search field mounts with the sidebar, so focus it after the next paint.
          setTimeout(() => searchRef.current?.focus(), 0);
        } else {
          searchRef.current?.focus();
        }
        break;
      case 's': {
        // The list takes its focused item with it; the button that brings it back gets focus.
        const inList = document.activeElement?.closest('.sidebar');
        setSidebarHidden((current) => !current);
        if (inList) {
          setTimeout(() => listToggleRef.current?.focus(), 0);
        }
        break;
      }
      case '?':
        setHelpOpen(true);
        break;
      case '1':
      case '2':
      case '3':
      case '4':
      case '5': {
        const next = DETAIL_TABS[Number(event.key) - 1] ?? 'visual';
        setActiveTab(next);
        if (document.activeElement?.closest('.tabs-bar, #detail-panel')) {
          document.getElementById('tab-' + next)?.focus();
        } else {
          announce(`${next[0]?.toUpperCase()}${next.slice(1)} tab`);
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  };

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => shortcutsRef.current(event);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  if (!report) {
    return (
      <main className="viewer-empty">
        <h1>ui-review-kit report</h1>
        <p>No report payload was injected into this document.</p>
      </main>
    );
  }

  if (invalidReason) {
    return (
      <main className="viewer-empty" role="alert">
        <h1>ui-review-kit report</h1>
        <p>The injected report cannot be displayed. {invalidReason}</p>
      </main>
    );
  }

  const policyLabel =
    counts.failed > 0 ? 'Policy failed' : policy === 'none' ? 'Policy disabled' : 'Policy passed';
  const activeMismatch = activeResult ? describeStatusMismatch(activeResult) : undefined;
  const activeViewportPreset = activeResult
    ? report.viewports.find((preset) => preset.name === activeResult.viewport)
    : undefined;
  const regressionsCount = activeResult ? countRouteRegressions(activeResult) : 0;
  const consoleErrorsCount = activeResult ? countCountedConsoleErrors(activeResult) : 0;
  const networkTotalCount = activeResult ? countNetworkDiffTotal(activeResult) : 0;
  const networkRegressionsCount = activeResult ? countNetworkRegressions(activeResult) : 0;
  const hasOtherIssues = visibleItems.some(
    (item) => item.status !== 'pass' && item.originalIndex !== activeIndex,
  );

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
      <TopBar
        report={report}
        status={summaryStatus ?? report.summary.status}
        statusMismatches={statusMismatches}
        policyLabel={policyLabel}
        policy={policy}
        counts={counts}
        theme={theme}
        onThemeChange={setTheme}
        onFilter={(next, issue) => {
          setSidebarHidden(false);
          setFilter(next);
          setIssueFilter(issue ?? null);
          setViewportFilter(null);
          setQuery('');
        }}
        onShowHelp={() => setHelpOpen(true)}
      />

      <div className={`workspace-layout ${sidebarHidden ? 'workspace-layout--full' : ''}`}>
        {!sidebarHidden && (
          <Sidebar
            items={visibleItems}
            counts={counts}
            selectedIndex={activeIndex ?? -1}
            filter={filter}
            onFilterChange={setFilter}
            viewports={viewportNames}
            viewportFilter={viewportFilter}
            onViewportFilterChange={setViewportFilter}
            query={query}
            onQueryChange={setQuery}
            issueFilter={issueFilter}
            onIssueFilterChange={setIssueFilter}
            onClearFilters={clearFilters}
            onSelect={setSelectedIndex}
            searchRef={searchRef}
          />
        )}

        <main className="detail-pane">
          {!activeResult || !activeEntry ? (
            <section className="panel panel--empty">
              {entries.length === 0 ? (
                <>
                  <h2>No checks were recorded</h2>
                  <p className="empty-state">
                    Run a comparison with at least one route, for example{' '}
                    <code>ui-review-kit --base &lt;url&gt; --head &lt;url&gt; --routes /</code>.
                  </p>
                </>
              ) : (
                <>
                  <h2>No checks match the current filters</h2>
                  <p className="empty-state">
                    {filter === 'failed'
                      ? 'No check failed the selected policy.'
                      : 'Change the search text or filters to see checks again.'}
                  </p>
                  <button type="button" className="tool-button" onClick={clearFilters}>
                    Clear filters
                  </button>
                </>
              )}
            </section>
          ) : (
            <>
              <div className="detail-header">
                <div className="detail-title-row">
                  <button
                    type="button"
                    className="tool-button"
                    ref={listToggleRef}
                    aria-expanded={!sidebarHidden}
                    title="Show or hide the check list (S)"
                    onClick={() => setSidebarHidden((current) => !current)}
                  >
                    {sidebarHidden ? 'Show list' : 'Hide list'}
                  </button>
                  <h2 title={activeResult.route}>{activeResult.route}</h2>
                  <span className="viewport-tag">
                    {activeResult.viewport +
                      (activeViewportPreset &&
                      activeResult.viewport !==
                        `${activeViewportPreset.width}x${activeViewportPreset.height}`
                        ? ` ${activeViewportPreset.width}x${activeViewportPreset.height}`
                        : '')}
                  </span>
                  <span className={`status-badge status-badge--${activeEntry.status}`}>
                    {activeEntry.status.toUpperCase()}
                  </span>
                  {activeMismatch && (
                    <span className="status-badge status-badge--fail">{activeMismatch}</span>
                  )}
                  <span className="topbar-spacer" />
                  <span className="spoken">
                    {`Check ${activePosition + 1} of ${visibleItems.length}`}
                  </span>
                  <span className="check-position" aria-hidden="true">
                    {activePosition + 1} / {visibleItems.length}
                  </span>
                  <StepButton
                    className="tool-button tool-button--icon"
                    aria-label="Previous check"
                    title="Previous check (K)"
                    atEnd={activePosition <= 0}
                    onClick={() => moveSelection(-1)}
                  >
                    {'\u2191'}
                  </StepButton>
                  <StepButton
                    className="tool-button tool-button--icon"
                    aria-label="Next check"
                    title="Next check (J)"
                    atEnd={activePosition >= visibleItems.length - 1}
                    onClick={() => moveSelection(1)}
                  >
                    {'\u2193'}
                  </StepButton>
                  <StepButton
                    className="tool-button"
                    title="Next check with an issue (N)"
                    atEnd={!hasOtherIssues}
                    onClick={() => moveToIssue(1)}
                  >
                    Next issue
                  </StepButton>
                </div>
                <p className="detail-urls">
                  <span className="meta-pair">
                    <span className="meta-label">Base</span>
                    <code title={activeResult.baseUrl}>{activeResult.baseUrl}</code>
                    <CopyButton value={activeResult.baseUrl} label="base URL" />
                  </span>
                  <span className="meta-pair">
                    <span className="meta-label">Head</span>
                    <code title={activeResult.headUrl}>{activeResult.headUrl}</code>
                    <CopyButton value={activeResult.headUrl} label="head URL" />
                  </span>
                </p>
              </div>

              {summaryStatus === 'pass' && (
                <p className="notice notice--success" role="status">
                  <strong>
                    {entries.length === 1
                      ? '1 check passed.'
                      : `All ${entries.length} checks passed.`}
                  </strong>{' '}
                  No visual, layout, console, or network changes were detected between base and
                  head.
                </p>
              )}

              <div
                className="tabs-bar"
                role="tablist"
                aria-label="Diff detail tabs"
                onKeyDown={moveTab}
              >
                {tabs.map(({ id, label, count, danger }, index) => (
                  <button
                    type="button"
                    key={id}
                    role="tab"
                    id={`tab-${id}`}
                    aria-controls="detail-panel"
                    aria-keyshortcuts={String(index + 1)}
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
                className={
                  activeTab === 'visual' ? 'detail-panel detail-panel--visual' : 'detail-panel'
                }
                role="tabpanel"
                aria-labelledby={`tab-${activeTab}`}
                tabIndex={0}
              >
                {activeTab === 'visual' && (
                  <VisualTab
                    key={activeEntry.originalIndex}
                    screenshots={activeResult.screenshots}
                    route={activeResult.route}
                    viewport={activeResult.viewport}
                    viewportWidth={activeViewportPreset?.width}
                    captureWarnings={activeResult.captureWarnings}
                    settings={visualSettings}
                    onSettingsChange={setVisualSettings}
                    shortcutsDisabled={helpOpen || !shortcutsEnabled}
                    onExpandedChange={setStageExpanded}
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

      {helpOpen && (
        <HelpDialog
          onClose={() => setHelpOpen(false)}
          shortcutsEnabled={shortcutsEnabled}
          onShortcutsEnabledChange={updateShortcutsEnabled}
        />
      )}
      <p className="announcement" role="status" />
    </div>
  );
}
