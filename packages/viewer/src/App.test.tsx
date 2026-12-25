// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReviewReport } from '@ui-review-kit/core/types';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, getInjectedReport } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  describeInvalidReport,
  formatUtcTimestamp,
  parseOverflowDetail,
  truncateMiddle,
} from './report-status';
import { SAMPLE_REPORT } from './sample-report';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const [homeResult, pricingResult] = SAMPLE_REPORT.results;
if (!homeResult || !pricingResult) {
  throw new Error('Expected SAMPLE_REPORT to have two results');
}

describe('@ui-review-kit/viewer App', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete window.__UI_REVIEW_KIT_REPORT__;
    window.history.replaceState(null, '', '#');
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    vi.restoreAllMocks();
  });

  const render = (report?: Parameters<typeof App>[0]['report']) => {
    act(() => {
      root.render(<App report={report} />);
    });
  };
  const click = (element: Element | null | undefined) => {
    if (!element) {
      throw new Error('Expected an element to click');
    }
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };
  const buttonByText = (text: string) =>
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text);
  const buttonByLabel = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const tabByLabel = (label: string) =>
    Array.from(container.querySelectorAll('[role="tab"]')).find((tab) =>
      tab.textContent?.startsWith(label),
    );
  const pressKey = (key: string, init: KeyboardEventInit = {}, target: EventTarget = window) => {
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
      );
    });
  };
  const routeItems = () => Array.from(container.querySelectorAll<HTMLElement>('.route-item'));
  const activeRoute = () => container.querySelector('.detail-header h2')?.textContent;

  it('skips unrelated rows on tab changes and refreshes a replacement report', () => {
    const other = {
      ...pricingResult,
      get route() {
        return pricingResult.route;
      },
    };
    const route = vi.spyOn(other, 'route', 'get');
    render({ ...SAMPLE_REPORT, results: [homeResult, other] });
    route.mockClear();
    click(tabByLabel('Network'));
    expect(route).not.toHaveBeenCalled();
    render({ ...SAMPLE_REPORT, results: [homeResult, { ...other, route: '/updated' }] });
    expect(routeItems()[1]?.textContent).toContain('/updated');
  });

  it('fails a check whose document status differs from the expected one', () => {
    const quiet = {
      ...homeResult,
      captureWarnings: undefined,
      screenshots: { ...homeResult.screenshots, diffRatio: 0, changed: false },
      newLayoutIssues: [],
      newConsoleIssues: [],
      networkDiff: { added: [], removed: [], statusChanged: [], responseKeysChanged: [] },
    };
    const reportWith = (
      documentStatus?: ReviewReport['results'][number]['documentStatus'],
      failOn?: 'none',
    ) => ({
      ...SAMPLE_REPORT,
      ...(failOn ? { failOn } : {}),
      summary: { ...SAMPLE_REPORT.summary, status: 'pass' as const },
      results: [{ ...quiet, ...(documentStatus ? { documentStatus } : {}) }],
    });
    const badges = () =>
      Array.from(container.querySelectorAll('.status-badge')).map((badge) => badge.textContent);

    render(reportWith());
    const before = container.innerHTML;
    expect(badges()).toEqual(['PASS', 'PASS', 'PASS']);
    expect(container.textContent).toContain('Policy passed');
    // A status that matches on both builds changes nothing.
    render(reportWith({ expected: 403, base: 403, head: 403 }));
    expect(container.innerHTML).toBe(before);

    render(reportWith({ expected: 403, base: 403, head: 200 }));
    expect(badges()).toEqual([
      'FAIL',
      '1 status mismatch',
      'FAIL',
      'FAIL',
      'Head HTTP 200, expected 403',
    ]);
    expect(container.textContent).toContain('Policy failed');
    expect(container.textContent).toContain('Failed (1)');
    expect(container.textContent).not.toContain('checks passed.');
    expect(document.title).toContain('FAIL (1 failed)');
    expect(routeItems()[0]?.textContent).toContain('Status mismatch');

    render(reportWith({ expected: 403, base: 200, head: null }, 'none'));
    expect(badges()).toContain('Base HTTP 200, head no HTTP status, expected 403');
    expect(container.textContent).toContain('Policy failed');
  });

  const px = (
    element: Element | null,
    property: 'width' | 'height' | 'left' | 'top' | 'opacity',
  ) => (element instanceof HTMLElement ? element.style[property] : undefined);

  const manyResults = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...(i % 2 === 0 ? homeResult : pricingResult),
      route: '/route-' + Math.floor(i / 2),
    }));

  it('handles zero checks and selects the last of 60 checks', () => {
    render({ ...SAMPLE_REPORT, results: [] });
    expect(container.textContent).toContain('No checks were recorded');

    render({ ...SAMPLE_REPORT, results: manyResults(60) });
    const last = routeItems().filter((button) => button.textContent?.includes('/route-29'));
    expect(last).toHaveLength(2);
    click(last[1]);
    expect(activeRoute()).toBe('/route-29');
    expect(container.querySelector('.check-position')?.textContent).toBe('60 / 60');
  });

  it('moves focus and selection together across the detail tabs', () => {
    render(SAMPLE_REPORT);
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs[0].focus();
    for (const [key, index] of [
      ['ArrowLeft', 4],
      ['ArrowRight', 0],
      ['End', 4],
      ['Home', 0],
      ['5', 4],
      ['2', 1],
    ] as const) {
      pressKey(key, {}, document.activeElement ?? window);
      expect(document.activeElement).toBe(tabs[index]);
      expect(tabs[index].getAttribute('aria-selected')).toBe('true');
      expect(container.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
      expect(container.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(
        tabs[index].id,
      );
    }
  });

  it('formats timestamps and parses report helper inputs', () => {
    expect(formatUtcTimestamp('2026-12-19T12:00:00.000Z')).toBe('2026-12-19 12:00 UTC');
    expect(formatUtcTimestamp('invalid-date')).toBe('invalid-date');
    expect(
      parseOverflowDetail(
        'Element right edge (540px) exceeds viewport width (375px; scrollWidth=540px)',
      ),
    ).toEqual({ overflowPx: 165, viewportWidth: 375 });
    expect(
      parseOverflowDetail('Document scrollWidth (520px) exceeds viewport width (375px)'),
    ).toEqual({ overflowPx: 145, viewportWidth: 375 });
    expect(parseOverflowDetail('Pre-existing overflow on base')).toBeUndefined();
    expect(truncateMiddle('/short', 20)).toBe('/short');
    const long = truncateMiddle('/a'.repeat(100), 44);
    expect(long).toHaveLength(44);
    expect(long).toContain('\u2026');
  });

  it('names the color scheme of the captures', () => {
    const scope = () => container.querySelector('.topbar-meta')?.textContent;
    render(SAMPLE_REPORT);
    expect(scope()).not.toContain('color scheme');
    render({ ...SAMPLE_REPORT, colorScheme: 'dark' });
    expect(scope()).toContain('dark color scheme');
  });

  /** The text of an element without the parts that assistive technology does not get. */
  function spokenText(element: Element | null | undefined): string {
    const copy = element?.cloneNode(true) as Element | undefined;
    copy?.querySelectorAll('[aria-hidden="true"]').forEach((part) => part.remove());
    return copy?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  it('gives a screen reader words where the page shows a symbol', () => {
    render(SAMPLE_REPORT);
    expect(spokenText(container.querySelector('.detail-title-row'))).toContain('Check 1 of 2');
    click(routeItems()[1]);
    expect(spokenText(container.querySelector('.detail-title-row'))).toContain('Check 2 of 2');
    click(tabByLabel('Network'));
    expect(spokenText(container.querySelector('.key-chip--added'))).toBe('added error');
    expect(spokenText(container.querySelector('.key-chip--removed'))).toBe('removed currency');
  });

  /** Sentences in several text nodes. VoiceOver stops at each node, so it reads them in pieces. */
  function splitSentences(): string[] {
    // These elements are read by their name, which joins the pieces.
    const named = 'button, h1, h2, h3, h4, h5, summary, [role="img"], [aria-hidden="true"]';
    return [...container.querySelectorAll('*')]
      .filter((element) => {
        if (element.closest(named)) return false;
        let pieces = 0;
        return [...element.childNodes].some((node) => {
          if (node.nodeType !== Node.TEXT_NODE) pieces = 0;
          else if (node.textContent?.trim()) pieces += 1;
          return pieces > 1;
        });
      })
      .map((element) => element.textContent ?? '');
  }

  it('keeps each sentence in one piece for a screen reader', () => {
    const screenshots = {
      ...pricingResult.screenshots,
      baseWidth: 375,
      baseHeight: 901,
      headWidth: 532,
      headHeight: 812,
      width: 532,
      height: 901,
      ignoredPixels: 1200,
      overlapDiffPixels: 220_536,
      overlapDiffRatio: 0.7243,
      paddingDiffPixels: 160_859,
      colorChanges: [{ base: '#ffffff', head: '#f1f5f9', pixels: 128_352 }],
      verticalShift: {
        fromY: 120,
        deltaY: 40,
        comparedRows: 780,
        alignedDiffPixels: 312,
        alignedDiffRatio: 0.0003,
      },
    };
    render({
      ...SAMPLE_REPORT,
      colorScheme: 'dark',
      results: [
        {
          ...pricingResult,
          screenshots,
          captureWarnings: ['One warning.'],
          documentStatus: { expected: 403, base: 403, head: 200 },
        },
      ],
    });
    for (const mode of ['Slider', 'Side by side', 'Overlay', 'Blink', 'Onion']) {
      click(buttonByText(mode));
      expect(splitSentences(), mode).toEqual([]);
    }
    for (const tab of ['Issues', 'Layout', 'Console', 'Network']) {
      click(tabByLabel(tab));
      expect(splitSentences(), tab).toEqual([]);
    }
  });

  it('puts the tables of the Issues tab one heading level below their group', () => {
    render(SAMPLE_REPORT);
    click(routeItems()[1]);
    click(tabByLabel('Issues'));
    const group = [...container.querySelectorAll('.issue-group')].find((item) =>
      item.textContent?.startsWith('Network regressions'),
    );
    expect([...(group?.querySelectorAll('h3, h4, h5') ?? [])].map((item) => item.tagName)).toEqual([
      'H4',
      'H5',
    ]);
  });

  it('names what each copy button of a list copies', () => {
    render(SAMPLE_REPORT);
    click(routeItems()[1]);
    for (const [tab, name] of [
      ['Layout', 'Copy selector div.pricing-wide-banner'],
      ['Network', 'Copy path /api/plans'],
    ] as const) {
      click(tabByLabel(tab));
      expect(container.querySelector(`button[aria-label="${name}"]`)).not.toBeNull();
    }
    click(tabByLabel('Console'));
    const names = [...container.querySelectorAll('.issue-card .copy-button')].map(
      (button) => button.getAttribute('aria-label') ?? '',
    );
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(names.length);
    expect(Math.max(...names.map((name) => name.length))).toBeLessThanOrEqual(101);
  });

  it('tells a screen reader what changed away from the focus', () => {
    vi.useFakeTimers();
    try {
      const spoken = () => {
        act(() => vi.runAllTimers());
        return container.querySelector('.announcement[role="status"]')?.textContent;
      };
      render(SAMPLE_REPORT);
      const next = buttonByLabel('Next check');
      next?.focus();
      expect(spoken()).toBe('');
      click(next);
      expect(spoken()).toBe('/pricing, mobile, fail');
      // The button stays in place at the last check, so the focus does too.
      expect(next?.getAttribute('aria-disabled')).toBe('true');
      expect(next?.disabled).toBe(false);
      click(next);
      expect(activeRoute()).toBe('/pricing');

      pressKey('4');
      expect(spoken()).toBe('Console tab');
      // The focus moves to a check of the list or to a tab, and a screen reader reads those.
      click(buttonByLabel('Previous check'));
      expect(spoken()).toBe('/, desktop, warn');
      routeItems()[0]?.focus();
      pressKey('j');
      expect(document.activeElement).toBe(routeItems()[1]);
      container.querySelector<HTMLElement>('#tab-console')?.focus();
      pressKey('5');
      expect(document.activeElement).toBe(tabByLabel('Network'));
      expect(spoken()).toBe('/, desktop, warn');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never skips a heading level on any tab', () => {
    render(SAMPLE_REPORT);
    for (const tab of ['Visual', 'Issues', 'Layout', 'Console', 'Network']) {
      click(tabByLabel(tab));
      const levels = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'), (heading) =>
        Number(heading.tagName.slice(1)),
      );
      expect(levels.length, tab).toBeGreaterThan(1);
      levels.reduce((previous, level) => {
        expect(level - previous, `${tab}: ${levels.join(' ')}`).toBeLessThanOrEqual(1);
        return level;
      }, 0);
    }
  });

  it('restores the screenshot that base and head of an unchanged check share', () => {
    const { headDataUrl, ...shared } = pricingResult.screenshots;
    const results = [{ ...homeResult, screenshots: shared }, pricingResult, {}, null];
    try {
      window.__UI_REVIEW_KIT_REPORT__ = { ...SAMPLE_REPORT, results } as typeof SAMPLE_REPORT;
      expect(
        getInjectedReport()?.results.map((result) => result?.screenshots?.headDataUrl),
      ).toEqual([shared.baseDataUrl, headDataUrl, undefined, undefined]);
      for (const payload of [{}, { results: null }, { results: {} }, { results: 3 }]) {
        window.__UI_REVIEW_KIT_REPORT__ = payload as typeof SAMPLE_REPORT;
        expect(getInjectedReport()).toEqual(payload);
        render(getInjectedReport());
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(
          'The report payload has no "results" list.',
        );
      }
    } finally {
      delete window.__UI_REVIEW_KIT_REPORT__;
    }
  });

  it('renders an empty state without a payload and a clear message for a malformed payload', () => {
    expect(getInjectedReport()).toBeUndefined();
    render();
    expect(container.textContent).toContain('No report payload was injected into this document.');

    expect(describeInvalidReport(SAMPLE_REPORT)).toBeUndefined();
    const broken = { ...SAMPLE_REPORT, results: [{ route: '/' }] } as unknown as ReviewReport;
    render(broken);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Check 1 in the report payload is missing required fields.',
    );

    // Payloads that would throw while rendering are rejected with a readable reason.
    const bad = (patch: object) => describeInvalidReport({ ...SAMPLE_REPORT, ...patch });
    expect(bad({ summary: {} })).toContain('summary');
    expect(bad({ viewports: undefined })).toContain('viewports');
    const withResult = (patch: object) => bad({ results: [{ ...homeResult, ...patch }] });
    expect(withResult({ screenshots: {} })).toContain('Check 1');
    expect(withResult({ networkDiff: {} })).toContain('Check 1');
    expect(withResult({ newConsoleIssues: [null] })).toContain('Check 1');
    expect(withResult({ existingLayoutIssues: undefined })).toContain('Check 1');
    expect(withResult({})).toBeUndefined();
  });

  it('filters visual policy failures without changing the review status', () => {
    const report = {
      ...SAMPLE_REPORT,
      failOn: 'visual' as const,
      results: [{ ...homeResult, screenshots: { ...homeResult.screenshots, diffRatio: 0.13 } }],
      summary: { ...SAMPLE_REPORT.summary, status: 'warn' as const, visualChanges: 1 },
    };
    render(report);
    expect(container.textContent).toContain('Failed (1)');
    expect(container.textContent).toContain('Policy failed');
    expect(document.title).toBe('WARN (1 failed) - ui-review-kit report');
    expect(container.textContent).toContain('WARN');
    render({ ...report, failOn: 'none' });
    expect(container.textContent).toContain('Failed (0)');
    expect(container.textContent).toContain('Policy disabled');
  });

  it('uses the precomputed visual flag and falls back to the ratio for older reports', () => {
    const small = { ...homeResult.screenshots, diffRatio: 0.0002, diffPixels: 400 };
    render({
      ...SAMPLE_REPORT,
      results: [
        { ...homeResult, route: '/flagged', screenshots: { ...small, changed: true } },
        { ...homeResult, route: '/legacy', screenshots: { ...small, changed: undefined } },
      ],
    });
    expect(container.textContent).toContain('Visual (1)');
    expect(container.textContent).toContain('Passed (1)');
    click(buttonByText('Visual (1)'));
    expect(routeItems().map((item) => item.textContent)).toEqual([
      expect.stringContaining('/flagged'),
    ]);
  });

  it('aligns TopBar, Sidebar Net reg, and Issues regression counts and distinguishes warning vs danger tab badges', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          newConsoleIssues: [
            {
              level: 'warning',
              source: 'console',
              message: 'Minor console warning',
              fingerprint: 'console:Minor console warning',
            },
          ],
          networkDiff: {
            added: [{ method: 'GET', path: '/api/ping', status: 200 }],
            removed: [],
            statusChanged: [],
            responseKeysChanged: [],
          },
        },
        pricingResult,
      ],
    });

    expect(container.textContent).toContain('FAIL');
    expect(container.textContent).toContain('2026-12-19 12:00 UTC');
    expect(container.textContent).toContain('2 routes x 2 viewports (desktop, mobile)');
    expect(tabByLabel('Issues')?.textContent).toBe('Issues2');
    expect(tabByLabel('Console')?.querySelector('.tab-count--warn')).not.toBeNull();
    expect(tabByLabel('Network')?.querySelector('.tab-count--warn')).not.toBeNull();

    // A warning-only console group must not be painted as an error.
    click(tabByLabel('Issues'));
    const warningGroup = Array.from(container.querySelectorAll('.issue-group')).find((group) =>
      group.textContent?.includes('Console and hydration'),
    );
    expect(warningGroup?.querySelector('.issue-group-header .pill--warn')).not.toBeNull();

    click(buttonByText('Failed (1)'));
    expect(routeItems()).toHaveLength(1);
    expect(routeItems()[0]?.textContent).toContain('/pricing');
    expect(routeItems()[0]?.textContent).toContain('Net reg: 1');
    expect(tabByLabel('Issues')?.textContent).toBe('Issues8');
    expect(tabByLabel('Network')?.textContent).toBe('Network4');
    expect(tabByLabel('Network')?.querySelector('.tab-count--danger')).not.toBeNull();

    expect(container.textContent).toContain('Layout regressions');
    expect(container.textContent).toContain('Console and hydration');
    expect(container.textContent).toContain('Network regressions');
    expect(container.textContent).toContain('Additional network changes');
  });

  it('filters checks by search text, status, and viewport, and recovers from an empty result', () => {
    render({ ...SAMPLE_REPORT, results: manyResults(8) });
    expect(container.querySelector('.sidebar-count')?.textContent).toBe('8 of 8 checks');

    const search = container.querySelector<HTMLInputElement>('input[type="search"]');
    const setQuery = (value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          search,
          value,
        );
        search?.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    setQuery('ROUTE-3');
    expect(routeItems()).toHaveLength(2);
    expect(activeRoute()).toBe('/route-3');

    click(buttonByText('mobile'));
    expect(container.querySelector('.chip[aria-pressed="true"]')?.textContent).toBe('mobile');
    expect(routeItems()).toHaveLength(1);
    expect(routeItems()[0]?.textContent).toContain('mobile');

    setQuery('nothing-matches');
    expect(routeItems()).toHaveLength(0);
    expect(container.textContent).toContain('No checks match the current filters');
    click(buttonByText('Clear filters'));
    expect(routeItems()).toHaveLength(8);
    expect(search?.value).toBe('');

    // Summary metrics double as filters.
    click(
      Array.from(container.querySelectorAll('.metric-card')).find((card) =>
        card.textContent?.includes('Failed checks'),
      ),
    );
    expect(routeItems()).toHaveLength(4);
    expect(routeItems().every((item) => item.textContent?.includes('FAIL'))).toBe(true);
  });

  it('drives triage from the keyboard and mirrors the selection in the URL hash', () => {
    const results = manyResults(6).map((result, index) =>
      index === 2 || index === 4
        ? {
            ...result,
            screenshots: { ...result.screenshots, changed: false, diffRatio: 0, diffPixels: 0 },
          }
        : result,
    );
    render({ ...SAMPLE_REPORT, results });
    expect(window.location.hash).toBe('#check=1&tab=visual');

    pressKey('j');
    expect(container.querySelector('.check-position')?.textContent).toBe('2 / 6');
    expect(window.location.hash).toBe('#check=2&tab=visual');
    expect(routeItems()[1]?.getAttribute('aria-current')).toBe('true');
    pressKey('k');
    pressKey('k');
    expect(container.querySelector('.check-position')?.textContent).toBe('1 / 6');

    // N skips passing checks (index 2 passes) and wraps around.
    pressKey('n');
    pressKey('n');
    expect(container.querySelector('.check-position')?.textContent).toBe('4 / 6');
    pressKey('N', { shiftKey: true });
    expect(container.querySelector('.check-position')?.textContent).toBe('2 / 6');
    click(buttonByText('Next issue'));
    expect(container.querySelector('.check-position')?.textContent).toBe('4 / 6');

    pressKey('5');
    expect(tabByLabel('Network')?.getAttribute('aria-selected')).toBe('true');
    expect(window.location.hash).toBe('#check=4&tab=network');
    pressKey('1');
    expect(tabByLabel('Visual')?.getAttribute('aria-selected')).toBe('true');

    // Typing in the search field must not trigger shortcuts.
    const search = container.querySelector<HTMLInputElement>('input[type="search"]');
    pressKey('/');
    expect(document.activeElement).toBe(search);
    pressKey('j', {}, search ?? window);
    pressKey('3', {}, search ?? window);
    expect(container.querySelector('.check-position')?.textContent).toBe('4 / 6');
    expect(tabByLabel('Visual')?.getAttribute('aria-selected')).toBe('true');
    search?.blur();

    pressKey('?');
    const help = container.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]');
    expect(help?.textContent).toContain('Next / previous check with an issue');
    expect(help?.contains(document.activeElement)).toBe(true);
    pressKey('j');
    expect(container.querySelector('.check-position')?.textContent).toBe('4 / 6');
    pressKey('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('restores the selected check and tab from the URL hash', () => {
    window.history.replaceState(null, '', '#check=2&tab=network');
    render(SAMPLE_REPORT);
    expect(activeRoute()).toBe('/pricing');
    expect(tabByLabel('Network')?.getAttribute('aria-selected')).toBe('true');

    act(() => {
      window.history.replaceState(null, '', '#check=1&tab=console');
      window.dispatchEvent(new Event('hashchange'));
    });
    expect(activeRoute()).toBe('/');
    expect(tabByLabel('Console')?.getAttribute('aria-selected')).toBe('true');
  });

  it('opens Overlay for checks with changed pixels, Slider otherwise, and keeps the chosen mode across tabs', () => {
    const clean = {
      ...homeResult,
      route: '/clean',
      screenshots: {
        ...homeResult.screenshots,
        changed: false,
        diffPixels: 0,
        diffRatio: 0,
        regions: [],
      },
    };
    render({ ...SAMPLE_REPORT, results: [homeResult, clean] });
    expect(buttonByText('Overlay')?.getAttribute('aria-pressed')).toBe('true');
    // The default highlight is a translucent tint over a gray page, without the white scrim.
    expect(container.querySelector('.stage-scrim')).toBeNull();
    expect(container.querySelector('.shot-image--grayscale')).not.toBeNull();
    expect(container.textContent).toContain('Opacity: 60%');
    expect(px(container.querySelector('.diff-mask-overlay'), 'opacity')).toBe('0.6');

    click(routeItems()[1]);
    expect(buttonByText('Slider')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[role="slider"]')).not.toBeNull();

    click(buttonByText('Onion'));
    expect(container.textContent).toContain('Head opacity: 50%');
    click(tabByLabel('Issues'));
    click(tabByLabel('Visual'));
    click(routeItems()[0]);
    expect(buttonByText('Onion')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('places base, head, mask, regions, and guides on one canvas at exact pixel coordinates', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...pricingResult,
          screenshots: {
            ...pricingResult.screenshots,
            width: 532,
            height: 901,
            baseWidth: 375,
            baseHeight: 901,
            headWidth: 532,
            headHeight: 812,
            paddingDiffPixels: 47347,
            regions: [
              { x: 20, y: 30, width: 50, height: 40, pixels: 2000 },
              { x: 100, y: 700, width: 10, height: 10, pixels: 100 },
            ],
          },
        },
      ],
    });
    click(buttonByText('1:1'));
    click(buttonByText('Side by side'));
    click(buttonByText('Highlight diff'));

    const canvases = container.querySelectorAll('.stage-canvas');
    expect(canvases).toHaveLength(2);
    for (const canvas of canvases) {
      expect([px(canvas, 'width'), px(canvas, 'height')]).toEqual(['532px', '901px']);
      const mask = canvas.querySelector('.diff-mask-overlay');
      expect([px(mask, 'width'), px(mask, 'height')]).toEqual(['532px', '901px']);
      const firstBox = canvas.querySelector('.region-box');
      expect([px(firstBox, 'left'), px(firstBox, 'top')]).toEqual(['16px', '26px']);
      expect([px(firstBox, 'width'), px(firstBox, 'height')]).toEqual(['58px', '48px']);
      expect(px(canvas.querySelector('.overflow-guide'), 'left')).toBe('375px');
    }

    const baseImage = container.querySelector('.shot--base img');
    const headImage = container.querySelector('.shot--head img');
    expect([px(baseImage, 'width'), px(baseImage, 'height')]).toEqual(['375px', '901px']);
    expect([px(headImage, 'width'), px(headImage, 'height')]).toEqual(['532px', '812px']);
    expect(container.querySelector('.shot--base .padding-label')?.textContent).toBe(
      'Not in base (+157px)',
    );
    expect(container.querySelector('.shot--head .padding-label')?.textContent).toBe(
      'Not in head (+89px)',
    );
    expect(container.textContent).toContain('Overflow: +157px');
    expect(container.textContent).toContain('375px viewport');

    // Zooming scales every layer by the same factor.
    click(buttonByLabel('Zoom in'));
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('150%');
    const zoomed = container.querySelector('.stage-canvas');
    expect([px(zoomed, 'width'), px(zoomed, 'height')]).toEqual(['798px', '1351.5px']);
    expect(px(zoomed?.querySelector('.shot--base img') ?? null, 'width')).toBe('562.5px');
    expect(px(zoomed?.querySelector('.region-box') ?? null, 'left')).toBe('26px');
    expect(px(zoomed?.querySelector('.overflow-guide') ?? null, 'left')).toBe('562.5px');
    pressKey('-');
    pressKey('-');
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('75%');
    pressKey('0');
    expect(buttonByText('Fit')?.getAttribute('aria-pressed')).toBe('true');

    // Region navigation cycles through regions and marks the active one.
    expect(container.textContent).toContain('2 regions');
    click(buttonByLabel('Next changed region'));
    expect(container.textContent).toContain('Region 1 of 2');
    pressKey(']');
    expect(container.textContent).toContain('Region 2 of 2');
    expect(container.querySelectorAll('.region-box--active')).toHaveLength(2);
    expect(container.querySelector('.minimap-mark--active')).not.toBeNull();
    pressKey('[');
    expect(container.textContent).toContain('Region 1 of 2');
  });

  it('supports slider presets and pixel-level keyboard steps, plus dimension and overflow summaries', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          viewport: 'desktop',
          screenshots: {
            ...homeResult.screenshots,
            width: 1600,
            height: 900,
            baseWidth: 1440,
            baseHeight: 900,
            headWidth: 1600,
            headHeight: 820,
            diffPixels: 100000,
            diffRatio: 100000 / (1600 * 900),
            overlapDiffPixels: 25000,
            overlapDiffRatio: 25000 / (1440 * 820),
            paddingDiffPixels: 75000,
          },
        },
      ],
    });
    click(buttonByText('Slider'));

    expect(container.textContent).toContain('Overflow: +160px');
    expect(container.textContent).toContain('1440px viewport');
    expect(container.textContent).toContain('Size: 1440x900 to 1600x820');
    expect(container.textContent).toContain('Overlap diff: 2.12% (25,000 px)');
    expect(container.textContent).toContain('Padding share: 75.0% (75,000 px)');

    click(buttonByText('100%'));
    expect(container.textContent).toContain('Split: 100%');
    click(buttonByText('0%'));
    expect(container.textContent).toContain('Split: 0%');
    click(buttonByText('50%'));

    expect(container.querySelector('.stage-canvas input[type="range"]')).toBeNull();
    const slider = container.querySelector<HTMLDivElement>('[role="slider"]');
    expect(slider?.tabIndex).toBe(0);
    expect(slider?.getAttribute('aria-valuenow')).toBe('50');
    expect(slider?.getAttribute('aria-valuetext')).toBe('50% (800px of 1600px)');
    pressKey('ArrowRight', {}, slider ?? window);
    expect(slider?.getAttribute('aria-valuetext')).toBe('50% (801px of 1600px)');
    pressKey('ArrowLeft', { shiftKey: true }, slider ?? window);
    expect(slider?.getAttribute('aria-valuetext')).toBe('49% (791px of 1600px)');
    pressKey('PageUp', {}, slider ?? window);
    expect(slider?.getAttribute('aria-valuenow')).toBe('59');
    pressKey('End', {}, slider ?? window);
    expect(slider?.getAttribute('aria-valuenow')).toBe('100');
    pressKey('Home', {}, slider ?? window);
    expect(slider?.getAttribute('aria-valuenow')).toBe('0');
  });

  it('expands the comparison into a focus-trapped dialog and closes it with Escape', () => {
    render(SAMPLE_REPORT);
    const expand = buttonByLabel('Expand comparison to the full window');
    expand?.focus();
    click(expand);

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-label')).toBe('Expanded visual comparison for / (desktop)');
    expect(dialog?.classList.contains('panel--expanded')).toBe(true);
    expect(buttonByLabel('Close expanded comparison')).not.toBeNull();

    const focusables = dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    const tabbable = Array.from(focusables ?? []).filter((element) => element.tabIndex >= 0);
    // Minimap marks are buttons outside the Tab order and must not be treated as the last stop.
    expect(dialog?.querySelector('.minimap-mark')).not.toBeNull();
    const first = tabbable[0];
    const last = tabbable[tabbable.length - 1];
    expect(last?.classList.contains('minimap-mark')).toBe(false);
    last?.focus();
    pressKey('Tab', {}, last ?? window);
    expect(document.activeElement).toBe(first);
    pressKey('Tab', { shiftKey: true }, first ?? window);
    expect(document.activeElement).toBe(last);

    pressKey('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(buttonByLabel('Expand comparison to the full window'));

    pressKey('f');
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    pressKey('f');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('offers Overlay background, dim, and grayscale controls and a Blink mode driven by B', () => {
    render(SAMPLE_REPORT);
    expect(container.querySelector('.shot--head')).not.toBeNull();
    expect(container.querySelector('.shot--base')).toBeNull();
    expect(container.textContent).toContain('Changed pixels');

    click(buttonByText('On Base'));
    expect(container.querySelector('.shot--base')).not.toBeNull();
    click(buttonByText('Grayscale'));
    expect(container.querySelector('.shot-image--grayscale')).toBeNull();
    click(buttonByText('Dim'));
    expect(container.querySelector('.stage-scrim')).not.toBeNull();

    click(buttonByText('Mask only'));
    expect(container.querySelector('.shot')).toBeNull();
    expect(container.querySelector('.stage-canvas--mask-only')).not.toBeNull();
    expect(container.textContent).toContain('Opacity: 100%');
    expect(buttonByText('Dim')?.disabled).toBe(true);

    const visibleSide = () =>
      Array.from(container.querySelectorAll<HTMLElement>('.shot'))
        .filter((shot) => shot.style.visibility !== 'hidden')
        .map((shot) => (shot.classList.contains('shot--base') ? 'base' : 'head'));
    pressKey('b');
    expect(buttonByText('Blink')?.getAttribute('aria-pressed')).toBe('true');
    expect(visibleSide()).toEqual(['base']);
    pressKey('b');
    expect(visibleSide()).toEqual(['head']);
    click(buttonByText('Show base'));
    expect(visibleSide()).toEqual(['base']);

    vi.useFakeTimers();
    try {
      click(buttonByText('Auto'));
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(visibleSide()).toEqual(['head']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a fallback for a screenshot that fails to load and keeps pre-padded images aligned', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          screenshots: {
            ...homeResult.screenshots,
            width: 400,
            height: 300,
            baseWidth: 400,
            baseHeight: 200,
            headWidth: 400,
            headHeight: 300,
          },
        },
      ],
    });
    click(buttonByText('1:1'));
    click(buttonByText('Side by side'));

    // A report from an older CLI embeds the base already padded to the canvas size.
    const baseImage = container.querySelector<HTMLImageElement>('.shot--base img');
    expect(px(baseImage, 'height')).toBe('200px');
    Object.defineProperty(baseImage, 'naturalWidth', { value: 400 });
    Object.defineProperty(baseImage, 'naturalHeight', { value: 300 });
    act(() => {
      baseImage?.dispatchEvent(new Event('load'));
    });
    expect(px(container.querySelector('.shot--base img'), 'height')).toBe('300px');

    act(() => {
      container.querySelector('.shot--head img')?.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('.shot--head img')).toBeNull();
    expect(container.querySelector('.shot--head .shot-error')?.textContent).toBe(
      'Head screenshot could not be displayed.',
    );
  });

  it('renders safely without NaN for legacy v0.1 reports lacking optional screenshot dimension fields', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          screenshots: {
            baseDataUrl: homeResult.screenshots.baseDataUrl,
            headDataUrl: homeResult.screenshots.headDataUrl,
            diffDataUrl: homeResult.screenshots.diffDataUrl,
            width: 1440,
            height: 900,
            diffPixels: 0,
            diffRatio: 0,
          },
        },
        {
          ...pricingResult,
          screenshots: {
            baseDataUrl: pricingResult.screenshots.baseDataUrl,
            headDataUrl: pricingResult.screenshots.headDataUrl,
            diffDataUrl: pricingResult.screenshots.diffDataUrl,
            width: 532,
            height: 901,
            diffPixels: 0,
            diffRatio: 0,
            baseWidth: 375,
            baseHeight: 901,
            headWidth: 532,
            headHeight: 812,
            paddingDiffPixels: 0,
          },
        },
      ],
    });

    expect(container.querySelector('.dimension-summary-bar')).toBeNull();
    expect(container.querySelector('.minimap')).toBeNull();
    expect(container.textContent).not.toContain('Region');
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).toContain('Pixel diff: 0.00%');

    click(routeItems()[1]);
    // A label on an element without a role is not exposed reliably.
    expect(container.querySelector('.dimension-summary-bar')?.getAttribute('role')).toBe('group');
    expect(container.textContent).toContain('Size: 375x901 to 532x812');
    expect(container.textContent).toContain('Padding share: 0.0% (0 px)');
    expect(container.textContent).not.toContain('Overlap diff');
    expect(container.textContent).not.toContain('NaN');
  });

  it('explains vertical shifts and incomplete captures above the stage', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          captureWarnings: ['Inner scroll container "div#app" holds 4000px of content.'],
          screenshots: {
            ...homeResult.screenshots,
            verticalShift: {
              fromY: 120,
              deltaY: 40,
              comparedRows: 780,
              alignedDiffPixels: 312,
              alignedDiffRatio: 0.0003,
            },
          },
        },
      ],
    });
    expect(container.textContent).toContain(
      'Content from y=120px moved down by 40px. Re-aligned, only 0.03% of those 780 rows differ (312 px).',
    );
    expect(container.querySelector('.notice--warn strong')?.textContent).toBe('Capture warning');
    expect(container.querySelector('.route-item .route-partial')?.getAttribute('title')).toContain(
      'Inner scroll container',
    );
    expect(container.textContent).toContain('Inner scroll container "div#app"');
  });

  it('separates new issues from pre-existing ones and copies selectors and URLs', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    render({ ...SAMPLE_REPORT, results: [pricingResult] });
    click(tabByLabel('Issues'));

    const newScope = container.querySelector('.issues-scope--new');
    const existingScope = container.querySelector('.issues-scope--existing');
    expect(newScope?.textContent).toContain('New in head');
    expect(newScope?.querySelector('.issues-scope-header .pill')?.textContent).toBe('8');
    expect(newScope?.textContent).toContain('div.pricing-wide-banner');
    expect(newScope?.textContent).not.toContain('div.legacy-banner');
    expect(existingScope?.textContent).toContain('Pre-existing in base');
    expect(existingScope?.querySelector('summary .pill')?.textContent).toBe('2');
    expect(existingScope?.textContent).toContain('div.legacy-banner');
    expect(existingScope?.textContent).toContain('Deprecated browser flag warning');
    expect(existingScope?.querySelectorAll('.issue-card--muted')).toHaveLength(2);

    // Hydration outranks a plain console error in the list order.
    const consoleCards = Array.from(newScope?.querySelectorAll('.issue-group') ?? [])
      .find((group) => group.textContent?.includes('Console and hydration'))
      ?.querySelectorAll('.issue-card');
    expect(consoleCards?.[0]?.textContent).toContain('hydration');

    click(tabByLabel('Layout'));
    expect(container.querySelector('.overflow-amount')?.textContent).toBe('+165px');
    expect(container.querySelector('.overflow-meter')?.getAttribute('aria-label')).toBe(
      '165px past the 375px viewport',
    );
    click(container.querySelector('button[aria-label^="Copy selector"]'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenLastCalledWith('div.pricing-wide-banner');
    expect(container.querySelector('button[aria-label^="Copy selector"]')?.textContent).toBe(
      'Copied',
    );
    click(container.querySelector('button[aria-label^="Copy image URL"]'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenLastCalledWith('/missing-badge.png');
  });

  it('filters console issues by severity and collapses long stack traces', () => {
    const stack = [
      'TypeError: plans.map is not a function',
      ...Array.from({ length: 12 }, (_, i) => `    at frame${i} (app.js:${i}:1)`),
    ].join('\n');
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...pricingResult,
          newConsoleIssues: [
            ...pricingResult.newConsoleIssues,
            { level: 'error', source: 'pageerror', message: stack, fingerprint: 'pageerror:x' },
            {
              level: 'warning',
              source: 'console',
              message: 'Slow frame',
              fingerprint: 'console:slow',
            },
          ],
        },
      ],
    });
    click(tabByLabel('Console'));

    const cards = () =>
      Array.from(container.querySelectorAll('.panel-section > .issue-list .issue-card'));
    expect(cards()).toHaveLength(4);
    expect(container.querySelector('.chip[aria-pressed="true"]')?.textContent).toContain('All');
    expect(cards()[0]?.textContent).toContain('pageerror');
    expect(container.querySelector('.console-message--clamped')).not.toBeNull();
    // The first line of a stack trace is the message; it stays visually distinct.
    expect(container.querySelector('.console-message-head')?.textContent).toBe(
      'TypeError: plans.map is not a function',
    );
    expect(container.querySelector('.console-message--clamped')?.textContent).toBe(stack);
    click(buttonByText('Show all 13 lines'));
    expect(container.querySelector('.console-message--clamped')).toBeNull();
    expect(buttonByText('Collapse')?.getAttribute('aria-expanded')).toBe('true');

    const chip = (label: string) =>
      Array.from(container.querySelectorAll('.chip')).find((item) =>
        item.textContent?.startsWith(label),
      );
    expect(chip('All')?.textContent).toBe('All 4');
    click(chip('warning'));
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.textContent).toContain('Slow frame');
    click(chip('hydration'));
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.textContent).toContain('Hydration failed');
  });

  it('highlights network regressions first and labels status transitions', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...pricingResult,
          networkDiff: {
            ...pricingResult.networkDiff,
            statusChanged: [
              {
                method: 'GET',
                path: '/api/a',
                baseStatus: 200,
                headStatus: 204,
                isRegression: false,
              },
              ...pricingResult.networkDiff.statusChanged,
            ],
          },
        },
      ],
    });
    click(tabByLabel('Network'));

    expect(container.querySelector('.summary-chips')?.textContent).toBe(
      '1 regression1 other status change1 key change1 added1 removed',
    );
    expect(container.querySelector('.summary-chips')?.getAttribute('role')).toBe('group');
    const rows = container.querySelectorAll('.diff-table tbody tr');
    expect(rows[0]?.classList.contains('diff-row--regression')).toBe(true);
    expect(rows[0]?.querySelector('.status-transition')?.getAttribute('role')).toBe('img');
    expect(rows[0]?.querySelector('.status-transition')?.getAttribute('aria-label')).toBe(
      '200 to 500',
    );
    expect(rows[0]?.textContent).toContain('200\u2192500');
    expect(rows[1]?.classList.contains('diff-row--regression')).toBe(false);
    expect(container.querySelector('.key-chip--added')?.textContent).toBe('+ added error');
    expect(container.querySelector('.key-chip--removed')?.textContent).toBe('- removed currency');
    expect(container.querySelectorAll('button[aria-label^="Copy path /"]').length).toBeGreaterThan(
      3,
    );
  });

  it('renders clean empty states on routes without layout, console, or network issues', () => {
    render(SAMPLE_REPORT);
    click(tabByLabel('Issues'));
    expect(container.textContent).toContain(
      'No new layout, console, or network issues detected on this route.',
    );
    expect(container.querySelector('.issues-scope--existing')).toBeNull();

    const clean = {
      ...homeResult,
      screenshots: {
        ...homeResult.screenshots,
        changed: false,
        diffPixels: 0,
        diffRatio: 0,
        regions: [],
      },
    };
    render({
      ...SAMPLE_REPORT,
      results: [clean],
      summary: {
        totalChecks: 1,
        visualChanges: 0,
        newConsoleErrors: 0,
        newLayoutIssues: 0,
        networkRegressions: 0,
        status: 'pass',
      },
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('1 check passed.');
    expect(container.textContent).toContain('Policy passed');
    expect(buttonByText('Next issue')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('renders custom viewport labels and overflow guides dynamically', () => {
    render({
      ...SAMPLE_REPORT,
      viewports: [
        { name: 'tablet-landscape', width: 768, height: 1024 },
        { name: '1280x800', width: 1280, height: 800 },
      ],
      results: [
        {
          ...homeResult,
          route: '/pricing',
          viewport: 'tablet-landscape',
          screenshots: {
            ...homeResult.screenshots,
            width: 860,
            height: 1024,
            baseWidth: 768,
            baseHeight: 1024,
            headWidth: 860,
            headHeight: 1024,
          },
        },
        {
          ...homeResult,
          route: '/' + 'very-long-segment/'.repeat(12),
          viewport: '1280x800',
          screenshots: { ...homeResult.screenshots, width: 1280, height: 800 },
        },
      ],
    });

    expect(container.querySelector('.detail-header .viewport-tag')?.textContent).toBe(
      'tablet-landscape 768x1024',
    );
    expect(container.textContent).toContain('Overflow: +92px');
    expect(container.textContent).toContain('768px viewport');

    // A very long route is shortened in the list but kept whole in the tooltip and header.
    const longItem = routeItems()[1];
    expect(longItem?.querySelector('.route-path')?.textContent).toHaveLength(44);
    expect(longItem?.getAttribute('title')).toContain('very-long-segment/very-long-segment/');
    click(longItem);
    expect(container.querySelector('.detail-header .viewport-tag')?.textContent).toBe('1280x800');
    expect(container.querySelector('.detail-header h2')?.getAttribute('title')).toHaveLength(217);
  });

  it('switches between system, light, and dark themes and remembers the choice', () => {
    render(SAMPLE_REPORT);
    const themeButton = () =>
      Array.from(container.querySelectorAll('button')).find((button) =>
        button.textContent?.startsWith('Theme:'),
      );
    expect(themeButton()?.textContent).toBe('Theme: system');
    expect(document.documentElement.dataset.theme).toBeUndefined();

    click(themeButton());
    expect(document.documentElement.dataset.theme).toBe('light');
    click(themeButton());
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('ui-review-kit:theme')).toBe('dark');

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    render(SAMPLE_REPORT);
    expect(themeButton()?.textContent).toBe('Theme: dark');
    click(themeButton());
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem('ui-review-kit:theme')).toBeNull();
  });

  it('hides and restores the check list without losing the selection', () => {
    render({ ...SAMPLE_REPORT, results: manyResults(6) });
    pressKey('j');
    const toggle = () => buttonByText('Hide list') ?? buttonByText('Show list');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');

    click(toggle());
    expect(container.querySelector('.sidebar')).toBeNull();
    expect(container.querySelector('.workspace-layout--full')).not.toBeNull();
    expect(toggle()?.textContent).toBe('Show list');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');

    // Keyboard triage keeps working while the list is hidden.
    pressKey('j');
    expect(container.querySelector('.check-position')?.textContent).toBe('3 / 6');

    pressKey('s');
    expect(container.querySelector('.sidebar')).not.toBeNull();
    expect(routeItems()[2]?.getAttribute('aria-current')).toBe('true');
    pressKey('s');
    expect(container.querySelector('.sidebar')).toBeNull();

    // A summary metric applies a filter, so the list it filters comes back.
    click(container.querySelector('.metric-card'));
    expect(container.querySelector('.sidebar')).not.toBeNull();
  });

  it('shows the error instead of a blank page when rendering throws', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new Error('Cannot read properties of undefined');
    };
    act(() => {
      root.render(
        <ErrorBoundary>
          <Broken />
        </ErrorBoundary>,
      );
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('The report could not be rendered.');
    expect(alert?.textContent).toContain('Cannot read properties of undefined');
    expect(consoleError).toHaveBeenCalled();
  });

  it('keeps text and status color tokens at WCAG AA contrast in both themes', () => {
    const css = readFileSync(path.resolve('src/styles.css'), 'utf8');
    const tokens = (selector: string) => {
      const start = css.indexOf(selector);
      expect(start).toBeGreaterThanOrEqual(0);
      const body = css.slice(start, css.indexOf('}', start));
      return Object.fromEntries(
        Array.from(body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi), (match) => [
          match[1],
          match[2],
        ]),
      );
    };
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5]
        .map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
        .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const contrast = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    };

    const light = tokens(':root {');
    const dark = { ...light, ...tokens(":root[data-theme='dark'] {") };
    // The system-preference block must carry the same dark values as the manual toggle.
    expect(tokens(":root:not([data-theme='light']) {")).toEqual(
      tokens(":root[data-theme='dark'] {"),
    );

    const pairs: Array<[string, string]> = [
      ...['text', 'text-2', 'text-3'].flatMap((text) =>
        ['bg', 'surface', 'surface-2', 'surface-3'].map((surface): [string, string] => [
          text,
          surface,
        ]),
      ),
      ['text', 'accent-bg'],
      ['text-2', 'accent-bg'],
      ['danger', 'danger-bg'],
      ['warn', 'warn-bg'],
      ['success', 'success-bg'],
      ['info', 'info-bg'],
      ['hydration', 'hydration-bg'],
      ['on-accent', 'accent'],
      ['danger', 'surface'],
      ['danger', 'surface-2'],
      ['danger', 'accent-bg'],
      ['info', 'surface-2'],
      ['text', 'danger-bg'],
      ['text', 'warn-bg'],
      ['text', 'info-bg'],
      ['text', 'success-bg'],
    ];
    for (const [theme, values] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      for (const [foreground, background] of pairs) {
        const ratio = contrast(values[foreground] ?? '', values[background] ?? '');
        expect(ratio, `${theme}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps shortcuts from reaching the page behind an open dialog', () => {
    render({ ...SAMPLE_REPORT, results: manyResults(6) });
    const position = () => container.querySelector('.check-position')?.textContent;
    const zoom = () => container.querySelector('.zoom-readout')?.textContent;

    // Help open: comparison shortcuts stay inert.
    pressKey('?');
    pressKey('f');
    pressKey('+');
    pressKey('b');
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(zoom()).toBe('100%');
    expect(buttonByText('Overlay')?.getAttribute('aria-pressed')).toBe('true');
    pressKey('Escape');

    // Expanded comparison open: triage shortcuts stay inert, comparison shortcuts work.
    pressKey('f');
    const expanded = () => container.querySelector('.panel--expanded');
    expect(expanded()).not.toBeNull();
    pressKey('j');
    pressKey('2');
    pressKey('s');
    pressKey('/');
    expect(expanded()).not.toBeNull();
    expect(position()).toBe('1 / 6');
    expect(container.querySelector('.sidebar')).not.toBeNull();
    expect(document.activeElement).not.toBe(container.querySelector('input[type="search"]'));
    pressKey('+');
    expect(zoom()).toBe('150%');

    // Help can still open on top, and Escape closes one layer at a time.
    const help = () => container.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]');
    pressKey('?');
    expect(help()).not.toBeNull();
    pressKey('Escape');
    expect(help()).toBeNull();
    expect(expanded()).not.toBeNull();
    pressKey('Escape');
    expect(expanded()).toBeNull();
    pressKey('j');
    expect(position()).toBe('2 / 6');
  });

  it('lets single-key shortcuts be turned off and remembers the choice', () => {
    render({ ...SAMPLE_REPORT, results: manyResults(6) });
    click(buttonByLabel('Keyboard shortcuts'));
    const toggle = () => buttonByText('Single-key shortcuts');
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true');
    click(toggle());
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem('ui-review-kit:shortcuts')).toBe('off');
    pressKey('Escape');
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    pressKey('j');
    pressKey('2');
    pressKey('f');
    pressKey('?');
    expect(container.querySelector('.check-position')?.textContent).toBe('1 / 6');
    expect(tabByLabel('Visual')?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    // Buttons and Escape keep working, and the setting survives a reload.
    click(buttonByLabel('Next check'));
    expect(container.querySelector('.check-position')?.textContent).toBe('2 / 6');
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    render({ ...SAMPLE_REPORT, results: manyResults(6) });
    // The URL hash restores check 2, and J is still ignored.
    pressKey('j');
    expect(container.querySelector('.check-position')?.textContent).toBe('2 / 6');
    click(buttonByLabel('Keyboard shortcuts'));
    click(toggle());
    expect(window.localStorage.getItem('ui-review-kit:shortcuts')).toBeNull();
    pressKey('Escape');
    pressKey('j');
    expect(container.querySelector('.check-position')?.textContent).toBe('3 / 6');
  });

  it('filters by issue kind from the summary metrics even when the policy is disabled', () => {
    render({ ...SAMPLE_REPORT, failOn: 'none' });
    expect(container.textContent).toContain('Failed (0)');
    const metric = (label: string) =>
      Array.from(container.querySelectorAll('.metric-card')).find((card) =>
        card.textContent?.includes(label),
      );

    click(metric('Layout issues'));
    expect(routeItems()).toHaveLength(1);
    expect(routeItems()[0]?.textContent).toContain('/pricing');
    expect(activeRoute()).toBe('/pricing');
    const chip = () =>
      Array.from(container.querySelectorAll('.chip')).find((item) =>
        item.textContent?.startsWith('Only checks with'),
      );
    expect(chip()?.textContent).toContain('new layout issues');

    click(metric('Network regressions'));
    expect(chip()?.textContent).toContain('network regressions');
    expect(routeItems()).toHaveLength(1);

    // Removing the filter keeps the check that was being inspected.
    click(chip());
    expect(routeItems()).toHaveLength(2);
    expect(activeRoute()).toBe('/pricing');
    expect(routeItems()[1]?.getAttribute('aria-current')).toBe('true');
    expect(window.location.hash).toBe('#check=2&tab=visual');
  });

  it('keeps the same part of the screenshot centered when the zoom changes and shows masked pixels', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          screenshots: {
            ...homeResult.screenshots,
            width: 1000,
            height: 6000,
            ignoredPixels: 5000,
          },
        },
      ],
    });
    expect(container.textContent).toContain('Masked: 5,000 px');
    click(buttonByText('1:1'));

    const pane = container.querySelector<HTMLElement>('.stage-viewport');
    if (!pane) {
      throw new Error('Expected a stage viewport');
    }
    Object.defineProperty(pane, 'clientWidth', { value: 600 });
    Object.defineProperty(pane, 'clientHeight', { value: 400 });
    // jsdom has no layout: place the canvas at the stage padding, moving with the scroll.
    const canvas = pane.querySelector<HTMLElement>('.stage-canvas');
    if (!canvas) {
      throw new Error('Expected a stage canvas');
    }
    canvas.getBoundingClientRect = () =>
      new DOMRect(16 - pane.scrollLeft, 16 - pane.scrollTop, 0, 0);
    // Scroll so canvas point (500, 3000) is in the middle of the 600x400 scroll area.
    pane.scrollLeft = 16 + 500 - 300;
    pane.scrollTop = 16 + 3000 - 200;
    act(() => {
      pane.dispatchEvent(new Event('scroll'));
    });

    click(buttonByLabel('Zoom in'));
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('150%');
    expect([pane.scrollLeft, pane.scrollTop]).toEqual([16 + 750 - 300, 16 + 4500 - 200]);
    act(() => {
      pane.dispatchEvent(new Event('scroll'));
    });
    click(buttonByLabel('Zoom out'));
    click(buttonByLabel('Zoom out'));
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('75%');
    expect([pane.scrollLeft, pane.scrollTop]).toEqual([16 + 375 - 300, 16 + 2250 - 200]);
  });

  it('renders hostile report strings as text and never as markup', () => {
    const payload = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    render({
      ...SAMPLE_REPORT,
      baseUrl: `http://127.0.0.1/${payload}`,
      results: [
        {
          ...pricingResult,
          route: `/${payload}`,
          viewport: payload,
          captureWarnings: [payload],
          newLayoutIssues: [
            { type: 'broken-image', selector: payload, detail: `Broken image: ${payload}` },
          ],
          newConsoleIssues: [
            {
              level: 'error',
              source: 'console',
              message: `${payload}\n${payload}`,
              fingerprint: payload,
            },
          ],
          networkDiff: {
            added: [{ method: payload, path: payload, status: 200 }],
            removed: [],
            statusChanged: [],
            responseKeysChanged: [
              { method: 'GET', path: payload, addedKeys: [payload], removedKeys: [payload] },
            ],
          },
        },
      ],
    });
    for (const tab of ['Visual', 'Issues', 'Layout', 'Console', 'Network']) {
      click(tabByLabel(tab));
      expect(container.querySelector('img[src="x"], script')).toBeNull();
    }
    expect(container.textContent).toContain(payload);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('uses declared tokens for viewer colors and resolves every variable', () => {
    const css = readFileSync(path.resolve('src/styles.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const declared = new Set(Array.from(css.matchAll(/(--[\w-]+)\s*:/g), (match) => match[1]));
    const references = Array.from(css.matchAll(/var\(\s*(--[\w-]+)/g), (match) => match[1]);
    expect(references.filter((name) => !declared.has(name))).toEqual([]);
    const rules = css.replace(/--[\w-]+\s*:[^;]+;/g, '');
    expect(rules.match(/#[a-f\d]{3,8}\b|\b(?:rgba?|hsla?|oklch|color)\(/gi) ?? []).toEqual([]);
  });

  it('keeps composition keys out of navigation and search dismissal', () => {
    render(SAMPLE_REPORT);
    const first = activeRoute();
    pressKey('j', { isComposing: true, code: 'KeyJ' });
    expect(activeRoute()).toBe(first);
    const search = container.querySelector<HTMLInputElement>('.search-input');
    search?.focus();
    for (const key of ['Enter', 'Escape']) {
      pressKey(key, { isComposing: true }, search ?? window);
      expect(document.activeElement).toBe(search);
    }
    pressKey('Enter', { keyCode: 229 }, search ?? window);
    expect(document.activeElement).toBe(search);
  });

  it('restores the opener after a tap that does not focus its button', () => {
    render(SAMPLE_REPORT);
    for (const label of ['Keyboard shortcuts', 'Expand comparison to the full window']) {
      const opener = buttonByLabel(label);
      click(opener);
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      pressKey('Escape');
      expect(document.activeElement === opener).toBe(true);
    }
  });

  it('keeps shortcuts and focus usable with a non-Latin input method, Caps Lock, search, and dialogs', () => {
    render(SAMPLE_REPORT);
    const first = activeRoute();
    // A Korean input method reports its own character; the physical key still moves on.
    pressKey('\u3153', { code: 'KeyJ' });
    expect(activeRoute()).not.toBe(first);
    pressKey('\u314F', { code: 'KeyK' });
    expect(activeRoute()).toBe(first);
    // Caps Lock sends an upper-case N without Shift: still forward.
    pressKey('N');
    const forward = activeRoute();
    pressKey('N', { shiftKey: true });
    pressKey('n');
    expect(activeRoute()).toBe(forward);

    // Enter leaves the search field, so single keys act as shortcuts again.
    const search = container.querySelector<HTMLInputElement>('.search-input');
    search?.focus();
    pressKey('Enter', {}, search ?? window);
    expect(document.activeElement).not.toBe(search);

    // A hash link opens its check even when a filter hides it.
    click(buttonByText('Failed (1)'));
    window.location.hash = '#check=1&tab=visual';
    act(() => {
      window.dispatchEvent(new Event('hashchange'));
    });
    expect(activeRoute()).toBe(first);
    expect(buttonByText('All (2)')?.getAttribute('aria-pressed')).toBe('true');

    // After a click on plain dialog text, Shift+Tab stays inside the dialog.
    pressKey('?');
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) {
      throw new Error('Expected the help dialog');
    }
    expect(dialog.tabIndex).toBe(-1);
    dialog.focus();
    pressKey('Tab', { shiftKey: true }, dialog);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(dialog);
  });

  it('marks the stepped region in every mode and stops zoom buttons at the limits', () => {
    render(SAMPLE_REPORT);
    click(buttonByText('Slider'));
    expect(container.querySelector('.region-box')).toBeNull();
    pressKey(']');
    expect(container.querySelectorAll('.region-box--active')).toHaveLength(1);
    click(buttonByText('Onion'));
    expect(container.querySelectorAll('.region-box--active')).toHaveLength(1);

    click(buttonByText('Overlay'));
    click(buttonByText('Mask only'));
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="Diff mask opacity"]')?.value,
    ).toBe('100');

    for (let step = 0; step < 12; step += 1) {
      pressKey('+');
    }
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('400%');
    expect(buttonByLabel('Zoom in')?.getAttribute('aria-disabled')).toBe('true');
    expect(buttonByLabel('Zoom out')?.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows the comparison summary sentence and strengthens the default tint at small zoom', () => {
    const sentence = '1 region changed: 200 px at x=200, y=300, 20x10. 200 pixels differ (0.17%).';
    render({
      ...SAMPLE_REPORT,
      results: [{ ...homeResult, screenshots: { ...homeResult.screenshots, summary: sentence } }],
    });
    expect(container.querySelector('.notice--info')?.textContent).toBe(sentence);
    expect(container.querySelector('.color-changes')).toBeNull();

    click(buttonByText('1:1'));
    expect(container.textContent).toContain('Opacity: 60%');
    for (let step = 0; step < 3; step += 1) {
      pressKey('-');
    }
    expect(container.querySelector('.zoom-readout')?.textContent).toBe('25%');
    expect(container.textContent).toContain('Opacity: 85%');
    expect(px(container.querySelector('.diff-mask-overlay'), 'opacity')).toBe('0.85');
  });

  it('lists which color became which, with a swatch that only accepts a color', () => {
    render({
      ...SAMPLE_REPORT,
      results: [
        {
          ...homeResult,
          screenshots: {
            ...homeResult.screenshots,
            colorChanges: [
              { base: '#ffffff', head: '#f3f4f6', pixels: 90000 },
              { base: '#2563eb', head: 'url(https://example.com/x.png)', pixels: 400 },
            ],
          },
        },
      ],
    });
    const items = [...container.querySelectorAll('.color-changes li')];
    expect(items.map((item) => item.textContent)).toEqual([
      '#ffffff to #f3f4f6 (90,000 px)',
      '#2563eb to url(https://example.com/x.png) (400 px)',
    ]);
    const chips = [...container.querySelectorAll<HTMLElement>('.color-changes .diff-swatch')];
    expect(chips).toHaveLength(4);
    expect(chips[1]?.style.backgroundColor).toBe('rgb(243, 244, 246)');
    expect(chips[3]?.getAttribute('style') ?? '').not.toContain('url');
    expect(chips.every((chip) => chip.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('keeps focus on a control after S hides the list and after Clear filters', async () => {
    render(SAMPLE_REPORT);
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    routeItems()[0]?.focus();
    pressKey('s');
    await settle();
    expect(document.activeElement?.textContent).toBe('Show list');

    pressKey('s');
    const search = container.querySelector<HTMLInputElement>('.search-input');
    if (!search) {
      throw new Error('Expected the search field');
    }
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setValue?.call(search, 'no-such-route');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(buttonByText('Clear filters'));
    await settle();
    // The button goes away with the empty state; focus lands on the check that is shown.
    expect(document.activeElement).toBe(routeItems()[0]);
    expect(routeItems()).toHaveLength(2);
  });
});
