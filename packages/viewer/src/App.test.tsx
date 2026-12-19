// @vitest-environment jsdom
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

  it('renders formatted UTC timestamp, segmented filter, accessible slider handle, and unified Issues tab', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

    expect(container.textContent).toContain('FAIL');
    expect(container.textContent).toContain('2026-12-19 12:00 UTC');
    expect(container.textContent).toContain('All (2)');
    expect(container.textContent).toContain('Failed (1)');

    // Visual tab uses an accessible divider handle instead of a full-width range input.
    expect(container.querySelector('input[type="range"]')).toBeNull();
    const sliderHandle = container.querySelector('[role="slider"]') as HTMLDivElement | null;
    expect(sliderHandle).not.toBeNull();
    expect(sliderHandle?.tabIndex).toBe(0);
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('50');
    expect(container.textContent).toContain('Split: 50%');

    act(() => {
      sliderHandle?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
      );
    });
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('60');
    expect(container.textContent).toContain('Split: 60%');

    act(() => {
      sliderHandle?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      );
    });
    expect(sliderHandle?.getAttribute('aria-valuenow')).toBe('59');

    // Filter to failed checks only.
    const failedFilterButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Failed (1)',
    );
    act(() => {
      failedFilterButton?.click();
    });

    const routeButtons = container.querySelectorAll('.route-item');
    expect(routeButtons).toHaveLength(1);
    expect(routeButtons[0]?.textContent).toContain('/pricing');

    // Unified Issues tab renders Layout, Console, and Network regressions together.
    const issuesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Issues'),
    );
    act(() => {
      issuesTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('div.pricing-wide-banner');
    expect(container.textContent).toContain('img.pricing-badge');
    expect(container.textContent).toContain('Pricing tier sync failed');
    expect(container.textContent).toContain('hydration');
    expect(container.textContent).toContain('/api/plans');
    expect(container.textContent).toContain('200');
    expect(container.textContent).toContain('500');
    expect(container.textContent).toContain('+ error');
    expect(container.textContent).toContain('- currency');
    expect(container.textContent).toContain('- plans');

    // Individual tabs remain available and render collapsible existing items.
    const layoutTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Layout'),
    );
    act(() => {
      layoutTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Existing layout issues from base (1)');

    const consoleTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Console'),
    );
    act(() => {
      consoleTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Existing console issues from base (1)');

    const networkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    act(() => {
      networkTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('/api/events');
    expect(container.textContent).toContain('/api/legacy-tiers');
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
