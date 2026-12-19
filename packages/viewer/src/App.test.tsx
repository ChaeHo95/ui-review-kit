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

  it('aligns TopBar, Sidebar Net reg, and Issues regression counts and separates non-regression network diffs', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

    expect(container.textContent).toContain('FAIL');
    expect(container.textContent).toContain('2026-12-19 12:00 UTC');
    expect(container.textContent).toContain('All (2)');
    expect(container.textContent).toContain('Failed (1)');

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

    // SAMPLE_REPORT /pricing has 2 layout + 2 console + 1 network regression = 5 regressions in Issues tab,
    // and 4 total network diffs (1 statusChanged + 1 responseKeysChanged + 1 added + 1 removed) in Network tab.
    const issuesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Issues'),
    );
    const networkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    expect(issuesTab?.textContent).toBe('Issues5');
    expect(networkTab?.textContent).toBe('Network4');

    act(() => {
      issuesTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Layout regressions');
    expect(container.textContent).toContain('Console and hydration');
    expect(container.textContent).toContain('Network regressions');
    expect(container.textContent).toContain('Additional network changes');
    expect(container.textContent).toContain('div.pricing-wide-banner');
    expect(container.textContent).toContain('Pricing tier sync failed');
    expect(container.textContent).toContain('+ error');
    expect(container.textContent).toContain('- currency');
    expect(container.textContent).toContain('- plans');
  });

  it('supports accessible slider handle, Pixel diff overlay controls, Side by side diff toggle, and mobile overflow guide', () => {
    const overflowReport: ReviewReport = {
      ...SAMPLE_REPORT,
      results: [
        {
          ...SAMPLE_REPORT.results[1],
          screenshots: {
            ...SAMPLE_REPORT.results[1].screenshots,
            width: 534,
            height: 1200,
          },
        },
      ],
    };

    act(() => {
      root.render(<App report={overflowReport} />);
    });

    // Overflow badge and 375px guide appear for overflowing mobile capture.
    expect(container.textContent).toContain('Overflow: +159px');
    expect(container.textContent).toContain('375px viewport');

    // Slider mode has no range input and uses accessible divider handle.
    expect(container.querySelector('input[type="range"]')).toBeNull();
    const sliderHandle = container.querySelector('[role="slider"]') as HTMLDivElement | null;
    expect(sliderHandle).not.toBeNull();
    expect(sliderHandle?.tabIndex).toBe(0);
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('50');

    act(() => {
      sliderHandle?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
      );
    });
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('60');
    expect(container.textContent).toContain('Split: 60%');

    // Side by side mode has Highlight diff toggle that overlays diff mask on both images.
    const sideBySideButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Side by side',
    );
    act(() => {
      sideBySideButton?.click();
    });
    expect(container.querySelectorAll('.diff-mask-overlay')).toHaveLength(0);

    const highlightToggle = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Highlight diff',
    );
    act(() => {
      highlightToggle?.click();
    });
    expect(container.querySelectorAll('.diff-mask-overlay')).toHaveLength(2);

    // Pixel diff mode defaults to On Head + 40% opacity + Changed pixels legend.
    const pixelDiffButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Pixel diff',
    );
    act(() => {
      pixelDiffButton?.click();
    });
    expect(container.textContent).toContain('On Head');
    expect(container.textContent).toContain('On Base');
    expect(container.textContent).toContain('Mask only');
    expect(container.textContent).toContain('Opacity: 40%');
    expect(container.textContent).toContain('Changed pixels');
    expect(container.textContent).not.toContain('Pixel diff heatmap');

    const overlayImg = container.querySelector('.diff-mask-overlay') as HTMLImageElement | null;
    expect(overlayImg?.style.opacity).toBe('0.4');

    const onBaseBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'On Base',
    );
    act(() => {
      onBaseBtn?.click();
    });
    expect(container.querySelector('.stage-image')?.getAttribute('alt')).toContain(
      'Base screenshot',
    );

    const maskOnlyBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Mask only',
    );
    act(() => {
      maskOnlyBtn?.click();
    });
    expect(container.textContent).toContain('Opacity: 100%');
    expect(container.querySelector('.overlay-stage--mask-only')).not.toBeNull();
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

    const layoutTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Layout'),
    );
    act(() => {
      layoutTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('No new layout regressions detected on this route.');

    const consoleTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Console'),
    );
    act(() => {
      consoleTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain(
      'No new console, pageerror, or hydration issues detected.',
    );

    const networkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    act(() => {
      networkTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain(
      'No XHR or fetch network differences detected on this route.',
    );
  });
});
