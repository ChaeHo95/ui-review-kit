// @vitest-environment jsdom
import type { ReviewReport } from '@ui-review-kit/core/types';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, getInjectedReport } from './App';
import { formatUtcTimestamp } from './report-status';
import { SAMPLE_REPORT } from './sample-report';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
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
  });

  it('handles zero checks and selects the last of 60 checks', () => {
    act(() => {
      root.render(<App report={{ ...SAMPLE_REPORT, results: [] }} />);
    });
    expect(container.textContent).toContain('No checks were recorded');
    const results = Array.from({ length: 60 }, (_, i) => ({
      ...SAMPLE_REPORT.results[i % 2],
      route: '/route-' + Math.floor(i / 2),
    }));
    act(() => {
      root.render(<App report={{ ...SAMPLE_REPORT, results }} />);
    });
    const last = Array.from(container.querySelectorAll('button')).filter((button) =>
      button.textContent?.includes('/route-29'),
    );
    expect(last).toHaveLength(2);
    act(() => {
      last[1].click();
    });
    expect(container.querySelector('.detail-header')?.textContent).toContain('/route-29');
  });

  it('moves focus and selection together across the detail tabs', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs[0].focus();
    for (const [key, index] of [
      ['ArrowLeft', 4],
      ['ArrowRight', 0],
      ['End', 4],
      ['Home', 0],
    ] as const) {
      act(() => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
      });
      expect(document.activeElement).toBe(tabs[index]);
      expect(tabs[index].getAttribute('aria-selected')).toBe('true');
      expect(container.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
      expect(container.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(
        tabs[index].id,
      );
    }
  });

  it('formats ISO timestamps into readable UTC format', () => {
    expect(formatUtcTimestamp('2026-12-19T12:00:00.000Z')).toBe('2026-12-19 12:00 UTC');
    expect(formatUtcTimestamp('invalid-date')).toBe('invalid-date');
  });

  it('renders an empty state when no report payload is provided', () => {
    expect(getInjectedReport()).toBeUndefined();
    act(() => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('No report payload was injected into this document.');
  });

  it('filters visual policy failures without changing the review status', () => {
    const item = SAMPLE_REPORT.results[0];
    const report = {
      ...SAMPLE_REPORT,
      failOn: 'visual' as const,
      results: [{ ...item, screenshots: { ...item.screenshots, diffRatio: 0.13 } }],
      summary: { ...SAMPLE_REPORT.summary, status: 'warn' as const, visualChanges: 1 },
    };
    act(() => root.render(<App report={report} />));
    expect(container.textContent).toContain('Failed (1)');
    expect(container.textContent).toContain('Policy failed');
    expect(container.textContent).toContain('WARN');
    act(() => root.render(<App report={{ ...report, failOn: 'none' }} />));
    expect(container.textContent).toContain('Failed (0)');
    expect(container.textContent).toContain('Policy disabled');
  });
  it('aligns TopBar, Sidebar Net reg, and Issues regression counts and distinguishes warning vs danger tab badges', () => {
    const reportWithWarningOnly: ReviewReport = {
      ...SAMPLE_REPORT,
      results: [
        {
          ...SAMPLE_REPORT.results[0],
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
        SAMPLE_REPORT.results[1],
      ],
    };

    act(() => {
      root.render(<App report={reportWithWarningOnly} />);
    });

    expect(container.textContent).toContain('FAIL');
    expect(container.textContent).toContain('2026-12-19 12:00 UTC');

    const homeIssuesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Issues'),
    );
    const homeConsoleTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Console'),
    );
    const homeNetworkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    expect(homeIssuesTab?.textContent).toBe('Issues2');
    expect(homeConsoleTab?.querySelector('.tab-count--warn')).not.toBeNull();
    expect(homeNetworkTab?.querySelector('.tab-count--warn')).not.toBeNull();

    const failedFilterButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Failed (1)',
    );
    act(() => {
      failedFilterButton?.click();
    });

    const routeButtons = container.querySelectorAll('.route-item');
    expect(routeButtons).toHaveLength(1);
    expect(routeButtons[0]?.textContent).toContain('/pricing');
    expect(routeButtons[0]?.textContent).toContain('Net reg: 1');

    const issuesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Issues'),
    );
    const networkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    expect(issuesTab?.textContent).toBe('Issues8');
    expect(networkTab?.textContent).toBe('Network4');
    expect(networkTab?.querySelector('.tab-count--danger')).not.toBeNull();

    act(() => {
      issuesTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Layout regressions');
    expect(container.textContent).toContain('Console and hydration');
    expect(container.textContent).toContain('Network regressions');
    expect(container.textContent).toContain('Additional network changes');
  });

  it('supports quick presets, dimension/overlap summary, desktop overflow guide, and 1:1 lightbox modal', () => {
    const detailedReport: ReviewReport = {
      ...SAMPLE_REPORT,
      results: [
        {
          ...SAMPLE_REPORT.results[0],
          viewport: 'desktop',
          screenshots: {
            ...SAMPLE_REPORT.results[0].screenshots,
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
    };

    act(() => {
      root.render(<App report={detailedReport} />);
    });

    // Overflow guide works for desktop as well as mobile.
    expect(container.textContent).toContain('Overflow: +160px');
    expect(container.textContent).toContain('1440px viewport');

    // Dimension / overlap summary bar renders size change, overlap diff, and padding share.
    expect(container.textContent).toContain('Size: 1440x900 -> 1600x820');
    expect(container.textContent).toContain('Overlap diff: 2.12% (25,000 px)');
    expect(container.textContent).toContain('Padding share: 75.0% (75,000 px)');

    // Quick preset buttons 0% / 50% / 100% update slider split.
    const preset100 = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === '100%',
    );
    const preset0 = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === '0%',
    );
    act(() => {
      preset100?.click();
    });
    expect(container.textContent).toContain('Split: 100%');
    act(() => {
      preset0?.click();
    });
    expect(container.textContent).toContain('Split: 0%');

    // Open 1:1 lightbox from Side by side and close with Escape.
    const sideBySideButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Side by side',
    );
    act(() => {
      sideBySideButton?.click();
    });

    const zoomableBase = container.querySelector('.overlay-stage--zoomable') as HTMLElement | null;
    expect(zoomableBase).not.toBeNull();
    act(() => {
      zoomableBase?.focus();
      zoomableBase?.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const close = dialog?.querySelector('button');
    expect(document.activeElement).toBe(close);
    close?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(dialog?.querySelector('.lightbox-body'));
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(close);
    expect(dialog?.textContent).toContain('1:1 (1600 x 900)');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    expect(document.activeElement).toBe(zoomableBase);

    // Open 1:1 lightbox from Pixel diff and close with Close button.
    const pixelDiffButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Pixel diff',
    );
    act(() => {
      pixelDiffButton?.click();
    });
    const zoomableDiff = container.querySelector('.overlay-stage--zoomable') as HTMLElement | null;
    act(() => {
      zoomableDiff?.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    const closeBtn = container.querySelector(
      '[aria-label="Close zoom modal"]',
    ) as HTMLElement | null;
    act(() => {
      closeBtn?.click();
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('supports accessible slider keyboard navigation, Pixel diff controls, and Side by side Highlight diff toggle', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

    expect(container.querySelector('input[type="range"]')).toBeNull();
    const sliderHandle = container.querySelector('[role="slider"]') as HTMLDivElement | null;
    expect(sliderHandle?.tabIndex).toBe(0);
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('50');

    act(() => {
      sliderHandle?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
      );
    });
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('60');

    const sideBySideButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Side by side',
    );
    act(() => {
      sideBySideButton?.click();
    });
    const highlightToggle = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Highlight diff',
    );
    act(() => {
      highlightToggle?.click();
    });
    expect(container.querySelectorAll('.diff-mask-overlay')).toHaveLength(2);

    const pixelDiffButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Pixel diff',
    );
    act(() => {
      pixelDiffButton?.click();
    });
    expect(container.textContent).toContain('Opacity: 40%');
    expect(container.textContent).toContain('Changed pixels');
  });

  it('renders safely without NaN for legacy v0.1 reports lacking optional screenshot dimension fields', () => {
    const legacyReport: ReviewReport = {
      ...SAMPLE_REPORT,
      results: [
        {
          ...SAMPLE_REPORT.results[0],
          screenshots: {
            baseDataUrl: SAMPLE_REPORT.results[0].screenshots.baseDataUrl,
            headDataUrl: SAMPLE_REPORT.results[0].screenshots.headDataUrl,
            diffDataUrl: SAMPLE_REPORT.results[0].screenshots.diffDataUrl,
            width: 1440,
            height: 900,
            diffPixels: 0,
            diffRatio: 0,
          },
        },
        {
          ...SAMPLE_REPORT.results[1],
          screenshots: {
            baseDataUrl: SAMPLE_REPORT.results[1].screenshots.baseDataUrl,
            headDataUrl: SAMPLE_REPORT.results[1].screenshots.headDataUrl,
            diffDataUrl: SAMPLE_REPORT.results[1].screenshots.diffDataUrl,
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
    };

    act(() => {
      root.render(<App report={legacyReport} />);
    });

    expect(container.querySelector('.dimension-summary-bar')).toBeNull();
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).toContain('Pixel diff: 0.00%');

    // Switch to the second route with partial optional fields and diffPixels === 0.
    const routeButtons = container.querySelectorAll('.route-item');
    act(() => {
      (routeButtons[1] as HTMLButtonElement | undefined)?.click();
    });
    expect(container.querySelector('.dimension-summary-bar')).not.toBeNull();
    expect(container.textContent).toContain('Size: 375x901 -> 532x812');
    expect(container.textContent).toContain('Padding share: 0.0% (0 px)');
    expect(container.textContent).not.toContain('Overlap diff');
    expect(container.textContent).not.toContain('NaN');
  });

  it('renders clean empty states on routes without layout, console, or network issues', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

    const issuesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Issues'),
    );
    act(() => {
      issuesTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain(
      'No new layout, console, or network issues detected on this route.',
    );
  });

  it('renders custom viewport labels and overflow guides dynamically', () => {
    const firstResult = SAMPLE_REPORT.results[0];
    if (!firstResult) {
      throw new Error('Expected SAMPLE_REPORT to have at least one result');
    }

    const customViewportReport: ReviewReport = {
      ...SAMPLE_REPORT,
      viewports: [
        { name: 'tablet', width: 768, height: 1024 },
        { name: '1280x800', width: 1280, height: 800 },
      ],
      results: [
        {
          ...firstResult,
          route: '/pricing',
          viewport: 'tablet',
          screenshots: {
            ...firstResult.screenshots,
            width: 860,
            height: 1024,
            baseWidth: 768,
            baseHeight: 1024,
            headWidth: 860,
            headHeight: 1024,
          },
        },
        {
          ...firstResult,
          route: '/',
          viewport: '1280x800',
          screenshots: {
            ...firstResult.screenshots,
            width: 1280,
            height: 800,
          },
        },
      ],
    };

    act(() => {
      root.render(<App report={customViewportReport} />);
    });

    expect(container.textContent).toContain('tablet');
    expect(container.textContent).toContain('1280x800');
    expect(container.textContent).toContain('Overflow: +92px');
    expect(container.textContent).toContain('768px viewport');
  });
});
