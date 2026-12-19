import { chromium, type Browser, type Response } from 'playwright';
import { classifyConsoleSource, normalizeConsoleFingerprint } from './diff.js';
import type { ConsoleIssue, LayoutIssue, NetworkRequestSummary, ViewportPreset } from './types.js';

const DISABLE_ANIMATIONS_CSS = `
*,
*::before,
*::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  caret-color: transparent !important;
}
`;

export type CollectPageOptions = {
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
};

export type CollectedPageData = {
  url: string;
  screenshot: Buffer;
  layoutIssues: LayoutIssue[];
  consoleIssues: ConsoleIssue[];
  networkRequests: NetworkRequestSummary[];
};

export function validateTargetUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label} URL "${rawUrl}". Provide a full http:// or https:// URL.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported protocol "${parsed.protocol}" for ${label} URL "${rawUrl}". Only http: and https: are allowed.`,
    );
  }

  return parsed.toString();
}

export function normalizeRoute(route: string): string {
  const trimmed = route.trim();
  if (!trimmed) {
    return '/';
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function resolveRouteUrl(baseUrl: string, route: string): string {
  const normalized = normalizeRoute(route);
  return new URL(normalized, baseUrl).toString();
}

export async function launchReviewBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/executable doesn't exist|browserType\.launch/i.test(message)) {
      throw new Error(
        `Playwright Chromium browser could not be launched. Run "pnpm exec playwright install chromium" and retry. (${message})`,
        { cause: error },
      );
    }
    throw new Error(`Failed to launch Playwright Chromium: ${message}`, { cause: error });
  }
}

async function parseJsonResponseKeys(
  response: Response,
  contentType: string | undefined,
): Promise<string[] | undefined> {
  if (!contentType || !contentType.toLowerCase().includes('application/json')) {
    return undefined;
  }

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bodyText = await Promise.race([
      response.text(),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve(''), 3000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!bodyText.trim()) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return Object.keys(parsed).sort();
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export async function collectPageSnapshot(
  browser: Browser,
  targetUrl: string,
  viewport: ViewportPreset,
  timeoutMs: number,
  options: CollectPageOptions = {},
): Promise<CollectedPageData> {
  const hasHeaders = options.headers !== undefined && Object.keys(options.headers).length > 0;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
    ...(hasHeaders ? { extraHTTPHeaders: options.headers } : {}),
  });

  const consoleIssues: ConsoleIssue[] = [];
  const networkRequests: NetworkRequestSummary[] = [];
  const pendingNetworkTasks: Array<Promise<void>> = [];

  try {
    const page = await context.newPage();

    page.on('console', (msg) => {
      const type = msg.type();
      if (type !== 'error' && type !== 'warning') {
        return;
      }

      const text = msg.text();
      const source = classifyConsoleSource('console', text);
      consoleIssues.push({
        level: type === 'error' ? 'error' : 'warning',
        source,
        message: text,
        fingerprint: normalizeConsoleFingerprint(source, text),
      });
    });

    page.on('pageerror', (error) => {
      const text = error.message || String(error);
      consoleIssues.push({
        level: 'error',
        source: 'pageerror',
        message: text,
        fingerprint: normalizeConsoleFingerprint('pageerror', text),
      });
    });

    page.on('response', (response) => {
      const request = response.request();
      const resourceType = request.resourceType();
      if (resourceType !== 'fetch' && resourceType !== 'xhr') {
        return;
      }

      const task = (async () => {
        let pathname: string;
        try {
          pathname = new URL(request.url()).pathname;
        } catch {
          pathname = request.url();
        }

        const headers = response.headers();
        const contentType = headers['content-type'];
        const responseKeys = await parseJsonResponseKeys(response, contentType);

        networkRequests.push({
          method: request.method().toUpperCase(),
          path: pathname,
          status: response.status(),
          ...(contentType !== undefined ? { contentType } : {}),
          ...(responseKeys !== undefined ? { responseKeys } : {}),
        });
      })();

      pendingNetworkTasks.push(task);
    });

    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to navigate to ${targetUrl}: ${message}`, { cause: error });
    }

    await page
      .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 3000) })
      .catch(() => undefined);

    await page
      .evaluate(async () => {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }

        const pendingImages = Array.from(document.querySelectorAll('img')).filter(
          (img) => !img.complete,
        );
        if (pendingImages.length > 0) {
          await Promise.race([
            Promise.all(
              pendingImages.map(
                (img) =>
                  new Promise<void>((resolve) => {
                    img.addEventListener('load', () => resolve(), { once: true });
                    img.addEventListener('error', () => resolve(), { once: true });
                  }),
              ),
            ),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ]);
        }
      })
      .catch(() => undefined);

    await page.addStyleTag({ content: DISABLE_ANIMATIONS_CSS });

    const layoutIssues = await page.evaluate((): LayoutIssue[] => {
      const issues: LayoutIssue[] = [];

      const buildSelector = (element: Element): string => {
        const tag = element.tagName.toLowerCase();
        const idPart = element.id ? `#${element.id}` : '';
        const classList = Array.from(element.classList)
          .filter((name) => name.length > 0)
          .slice(0, 2)
          .map((name) => `.${name}`)
          .join('');
        return `${tag}${idPart}${classList}`;
      };

      const viewportWidth = window.innerWidth;
      const scrollWidth = document.documentElement.scrollWidth;
      if (scrollWidth > viewportWidth) {
        const seenSelectors = new Set<string>();
        const allElements = Array.from(document.querySelectorAll('body *'));
        for (const element of allElements) {
          const rect = element.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) {
            continue;
          }
          if (rect.right > viewportWidth + 1) {
            const selector = buildSelector(element);
            if (!seenSelectors.has(selector)) {
              seenSelectors.add(selector);
              issues.push({
                type: 'horizontal-overflow',
                selector,
                detail: `Element right edge (${Math.round(rect.right)}px) exceeds viewport width (${viewportWidth}px; scrollWidth=${scrollWidth}px)`,
              });
              if (seenSelectors.size >= 10) {
                break;
              }
            }
          }
        }

        if (seenSelectors.size === 0) {
          issues.push({
            type: 'horizontal-overflow',
            selector: 'html',
            detail: `Document scrollWidth (${scrollWidth}px) exceeds viewport width (${viewportWidth}px)`,
          });
        }
      }

      const images = Array.from(document.querySelectorAll('img'));
      for (const img of images) {
        if (img.complete && img.naturalWidth === 0) {
          const selector = buildSelector(img);
          const src = img.getAttribute('src') || img.src || '(empty src)';
          issues.push({
            type: 'broken-image',
            selector,
            detail: `Broken image: ${src}`,
          });
        }
      }

      return issues;
    });

    const maskLocators = (options.mask ?? [])
      .map((selector) => selector.trim())
      .filter((selector) => selector.length > 0)
      .map((selector) => page.locator(selector));

    const screenshot = await page.screenshot({
      fullPage: true,
      type: 'png',
      ...(maskLocators.length > 0 ? { mask: maskLocators } : {}),
    });
    await Promise.allSettled(pendingNetworkTasks);

    return {
      url: targetUrl,
      screenshot,
      layoutIssues,
      consoleIssues,
      networkRequests,
    };
  } finally {
    await context.close();
  }
}
