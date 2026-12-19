// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App, getInjectedReport } from './App';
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

  it('renders an empty state when no report payload is provided', () => {
    expect(getInjectedReport()).toBeUndefined();
    act(() => {
      root.render(<App />);
    });

    expect(container.textContent).toContain('No report payload was injected into this document.');
  });

  it('renders summary metrics, filters regressions, and switches detail tabs', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

    expect(container.textContent).toContain('FAIL');
    expect(container.textContent).toContain('Checks');
    expect(container.textContent).toContain('Visual changes');
    expect(container.textContent).toContain('New console errors');
    expect(container.textContent).toContain('Layout issues');
    expect(container.textContent).toContain('Network regressions');

    const buttons = Array.from(container.querySelectorAll('button'));
    const regressionsFilterButton = buttons.find((btn) => btn.textContent === 'Regressions only');
    expect(regressionsFilterButton).toBeDefined();

    act(() => {
      regressionsFilterButton?.click();
    });

    const routeButtons = container.querySelectorAll('.route-item');
    expect(routeButtons).toHaveLength(1);
    expect(routeButtons[0]?.textContent).toContain('/pricing');

    const sideBySideButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Side by side',
    );
    act(() => {
      sideBySideButton?.click();
    });
    expect(container.querySelectorAll('.screenshot-figure')).toHaveLength(2);

    const pixelDiffButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'Pixel diff',
    );
    act(() => {
      pixelDiffButton?.click();
    });
    expect(container.textContent).toContain('Pixel diff heatmap');

    const layoutTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Layout'),
    );
    act(() => {
      layoutTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('div.pricing-wide-banner');
    expect(container.textContent).toContain('img.pricing-badge');
    expect(container.textContent).toContain('Existing layout issues from base (1)');

    const consoleTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Console'),
    );
    act(() => {
      consoleTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Pricing tier sync failed');
    expect(container.textContent).toContain('hydration');
    expect(container.textContent).toContain('Existing console issues from base (1)');

    const networkTab = Array.from(container.querySelectorAll('[role="tab"]')).find((btn) =>
      btn.textContent?.startsWith('Network'),
    );
    act(() => {
      networkTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('/api/plans');
    expect(container.textContent).toContain('Regression');
    expect(container.textContent).toContain('currency, plans');
    expect(container.textContent).toContain('/api/events');
    expect(container.textContent).toContain('/api/legacy-tiers');
  });

  it('renders clean empty states on routes without layout, console, or network issues', () => {
    act(() => {
      root.render(<App report={SAMPLE_REPORT} />);
    });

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
