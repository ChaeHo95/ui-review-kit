import { createRequire } from 'node:module';
import { chromium, type Browser, type Locator, type Page, type Response } from 'playwright';
import { CAPTURE_GAP_MS, captureRounds, type SideCaptures } from './capture-rounds.js';
import { classifyConsoleSource, type ConsoleMessage } from './diff.js';
import { answerWithin, closeContext, endWithin } from './time-limit.js';
import { describeCaptureDrift } from './visual-diff.js';
import type { LayoutIssue, NetworkRequestSummary, PixelRect, ViewportPreset } from './types.js';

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

// Neutral gray keeps masked boxes visually distinct from the magenta diff color.
const MASK_COLOR = '#808080';
const IMAGE_SETTLE_TIMEOUT_MS = 3000;
const SCROLL_MAX_STEPS = 60;
const SCROLL_PAUSE_MS = 100;
const REPEAT_SETTLE_TIMEOUT_MS = 1000;

/**
 * One ordered step before capture. `visible` and `hidden` wait for a state and change nothing.
 * The others act on the page. A `fill` value never reaches a result, a warning or an error.
 */
export type ScenarioStep =
  | { action: 'click' | 'visible' | 'hidden' | 'hover'; selector: string }
  | { action: 'fill'; selector: string; value: string }
  | { action: 'press'; key: string; selector?: string };

const isStateStep = (
  step: ScenarioStep,
): step is { action: 'visible' | 'hidden'; selector: string } =>
  step.action === 'visible' || step.action === 'hidden';

export class ScenarioStepError extends Error {
  constructor(
    readonly failure: {
      side: 'base' | 'head';
      step: number;
      action: ScenarioStep['action'];
      reason: 'TIMEOUT' | 'WRONG_ORIGIN' | 'STEP_FAILED';
      /** The check that failed. A plan can hold several routes and viewports. */
      route?: string;
      viewport?: string;
    },
  ) {
    super('Scenario step failed.');
  }
}

/** Pages show their light theme unless a run asks for the dark one. */
export const DEFAULT_COLOR_SCHEME = 'light';

export type CollectPageOptions = {
  side?: 'base' | 'head';
  steps?: ScenarioStep[];
  /** Names the check in a step failure. */
  route?: string;
  /** HTTP status the main document must have after the steps. Another status adds a warning. */
  expectedStatus?: number;
  mask?: string[];
  /** Walk the page from top to bottom before capture so scroll-triggered content loads. */
  scrollPage?: boolean;
  /** Color scheme the page is asked to render. The default is light. */
  colorScheme?: 'light' | 'dark';
  storageState?: string;
  headers?: Record<string, string>;
  /** Shared by the two sides of a check. Without it, the page decides alone when it is at rest. */
  rounds?: SideCaptures;
};

export type CollectedPageData = {
  url: string;
  /** Address at capture time. A redirect can lead to a private one, so reports never hold it. */
  capturedUrl: string;
  screenshot: Buffer;
  layoutIssues: LayoutIssue[];
  consoleIssues: ConsoleMessage[];
  networkRequests: NetworkRequestSummary[];
  /** HTTP status of the main document at capture time. */
  documentStatus?: number;
  /** Page-pixel rectangles covered by mask selectors at capture time. */
  maskRects: PixelRect[];
  /** Human-readable notes about content the screenshot could not cover. */
  captureWarnings: string[];
};

export type UrlCredentials = { username: string; password: string; origin: string };

function decodeUrlPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Separates the user name and password of a URL from the address. The browser context signs in
 * with them, and reports, file names and errors only ever see the address.
 */
export function splitUrlCredentials(rawUrl: string): {
  url: string;
  httpCredentials?: UrlCredentials;
} {
  const parsed = new URL(rawUrl);
  if (!parsed.username && !parsed.password) {
    return { url: rawUrl };
  }
  const httpCredentials = {
    username: decodeUrlPart(parsed.username),
    password: decodeUrlPart(parsed.password),
    origin: parsed.origin,
  };
  parsed.username = '';
  parsed.password = '';
  return { url: parsed.toString(), httpCredentials };
}

export function validateTargetUrl(rawUrl: string, label: string): string {
  let protocol = '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
    protocol = parsed.protocol;
  } catch {
    // The errors below cover an address that does not parse.
  }

  // The input can be incomplete, so everything before the last "@" counts as a sign-in. A text that
  // does not look like an address is not repeated, because it can be a secret in the wrong place.
  // That includes a host with a ":" and no port, as in "http://USER:PASSWORD" without its host.
  const address = rawUrl.trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)?.*@/is, '$1');
  const hasScheme =
    /^[a-z][a-z0-9+.-]*:\/\/(?:[^\s:/?#[\]]*|\[[\da-f:.]+\])(?::\d*)?(?:[/?#]|$)/i.test(address);
  const lacksScheme = /^(?:[\w.-]+|\[[\da-f:]+\]):\d+(?:[/?#]|$)/i.test(address);
  const shown = hasScheme || lacksScheme ? ` "${address}"` : '';
  if (protocol && hasScheme) {
    throw new Error(
      `Unsupported protocol "${protocol}" for ${label} URL${shown}. Only http: and https: are allowed.`,
    );
  }
  throw new Error(`Invalid ${label} URL${shown}. Provide a full http:// or https:// URL.`);
}

function hashPath(url: URL): string | undefined {
  if (!/^#!?\//.test(url.hash)) return undefined;
  return url.hash.slice(1).split(/[?#]/, 1)[0]?.replace(/\/$/, '');
}

export function hashRouteWarning(requested: URL, captured: URL): string | undefined {
  if (hashPath(requested) !== hashPath(captured)) {
    return 'The hash route changed. Verify the expected screen and sign-in state for this role.';
  }
  return undefined;
}

export function normalizeRoute(route: string): string {
  const trimmed = route.trim();
  if (!trimmed) {
    return '/';
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    // The address can hold a password, so the error does not repeat it.
    throw new Error('Use a path such as "/pricing", not a full address.');
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/** The end of a path that names the file of a page, such as "/index.html". */
const PAGE_FILE = /\/[^/]+\.(?:x?html?|php|aspx?|jsp)$/i;

/** The folder that the routes of a target are in, such as "/pr-1" for "/pr-1/index.html". */
export function targetFolder(targetUrl: string): string {
  return new URL(targetUrl).pathname.replace(PAGE_FILE, '').replace(/\/+$/, '');
}

function isInFolder(pathname: string, folder: string): boolean {
  return pathname === folder || pathname.startsWith(`${folder}/`);
}

/**
 * The address of a route. The path of the target comes first, unless the route already starts with
 * it. The route "/" is the target as it was given.
 */
export function resolveRouteUrl(targetUrl: string, route: string): string {
  const url = new URL(targetUrl);
  const normalized = normalizeRoute(route);
  if (normalized !== '/') {
    const folder = targetFolder(targetUrl);
    // Parsed on a host of its own, so a route such as "//example.com" cannot lead to another one.
    const { pathname, search, hash } = new URL(`http://route${normalized}`);
    url.pathname = isInFolder(pathname, folder) ? pathname : folder + pathname;
    url.search = search;
    url.hash = hash;
  }
  return url.toString();
}

/** The route that opens a path of the site, or undefined when the path is outside of the folder. */
export function routeInFolder(pathname: string, folder: string): string | undefined {
  if (pathname === folder) return '/';
  if (!isInFolder(pathname, folder)) return undefined;
  const route = pathname.slice(folder.length);
  // Below "/docs", "/docs/docs/intro" keeps its full path. "/docs/intro" is another page.
  return isInFolder(route, folder) ? pathname : route;
}

/**
 * Without listed routes, the targets name the page. When all of them name the same one, it is the
 * route and the sites are compared from their root. Otherwise the path of each target is the folder
 * that its routes are in, as for two previews on one host.
 */
export function planRoutes(
  targetUrls: string[],
  listed?: string[],
): { routes: string[]; siteOf: (targetUrl: string) => string } {
  const pages = new Set(
    targetUrls.map((targetUrl) => {
      const { pathname, search, hash } = new URL(targetUrl);
      return pathname + search + hash;
    }),
  );
  if (listed?.length || pages.size > 1) {
    return {
      routes: listed?.length ? listed.map(normalizeRoute) : ['/'],
      siteOf: (targetUrl) => targetUrl,
    };
  }
  return { routes: [...pages], siteOf: (targetUrl) => new URL('/', targetUrl).toString() };
}

export function chromiumInstallCommand(): string {
  const { version } = createRequire(import.meta.url)('playwright/package.json');
  return `pnpm dlx playwright@${version} install chromium`;
}

export class MissingChromiumError extends Error {
  constructor(cause: unknown) {
    super(
      `Playwright Chromium executable is missing. Run "${chromiumInstallCommand()}" and retry.`,
      { cause },
    );
  }
}

export async function launchReviewBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/executable (?:doesn't|does not) exist/i.test(message)) {
      throw new MissingChromiumError(error);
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

/** Reads a fetch or XHR response. It never fails, because the page can close in the meantime. */
async function readResponse(response: Response): Promise<{
  request: NetworkRequestSummary;
  /** The keys of a JSON body are not known. */
  unread: boolean;
}> {
  const request = response.request();
  let pathname: string;
  try {
    pathname = new URL(request.url()).pathname;
  } catch {
    pathname = request.url();
  }
  const contentType = response.headers()['content-type'];
  const isJson = contentType?.toLowerCase().includes('application/json') ?? false;
  const responseKeys = await parseJsonResponseKeys(response, contentType);
  return {
    request: {
      method: request.method().toUpperCase(),
      path: pathname,
      status: response.status(),
      ...(contentType !== undefined ? { contentType } : {}),
      ...(responseKeys !== undefined ? { responseKeys } : {}),
    },
    unread: isJson && responseKeys === undefined,
  };
}

/**
 * Waits for web fonts and images, starts lazy images and pauses videos. A full-page capture would
 * otherwise show them half loaded or on a different frame each time.
 */
async function settleMedia(page: Page, timeoutMs: number): Promise<void> {
  await page
    .evaluate(async (settleTimeoutMs) => {
      const deadline = new Promise<void>((resolve) => setTimeout(resolve, settleTimeoutMs));
      // A font that never finishes loading must not hold this step.
      if (document.fonts && document.fonts.ready) {
        await Promise.race([document.fonts.ready, deadline]);
      }

      // A playing video shows a different frame in every capture. Each one is paused on its
      // first frame.
      const videos = Array.from(document.querySelectorAll('video'));
      const rewound = videos.map((video) => {
        video.pause();
        if (video.readyState === 0 || video.currentTime === 0) {
          return Promise.resolve();
        }
        const seeked = new Promise<void>((resolve) => {
          video.addEventListener('seeked', () => resolve(), { once: true });
        });
        video.currentTime = 0;
        return seeked;
      });
      await Promise.race([Promise.all(rewound), deadline]);

      // Lazy images below the fold never start loading on their own in a full-page capture.
      const images = Array.from(document.querySelectorAll('img'));
      for (const img of images) {
        if (img.loading === 'lazy') {
          img.loading = 'eager';
        }
      }

      const settle = (img: HTMLImageElement): Promise<void> => {
        const loaded = img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            });
        return loaded.then(() =>
          img.naturalWidth > 0 && typeof img.decode === 'function'
            ? img.decode().catch(() => undefined)
            : undefined,
        );
      };

      await Promise.race([
        Promise.all(images.map(settle)),
        new Promise<void>((resolve) => setTimeout(resolve, settleTimeoutMs)),
      ]);
    }, timeoutMs)
    .catch(() => undefined);
}

type Mask = { selector: string; locator: Locator };

type PageState = {
  layoutIssues: LayoutIssue[];
  /** Content that the screenshot cannot show. */
  warnings: string[];
  maskRects: PixelRect[];
};

/** Reads the layout findings and the masked areas of the page as it is now. */
async function measurePage(page: Page, masks: Mask[]): Promise<PageState> {
  // `clippedBelow` holds dialog findings that the report has no layout type for.
  const { issues: layoutIssues, clippedBelow } = await page.evaluate(() => {
    const issues: LayoutIssue[] = [];
    const clippedBelow: string[] = [];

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

    // An open dialog is usually fixed, so it never widens the document and the check above
    // misses it. Content that runs past a side edge there hides its own controls.
    const viewportHeight = window.innerHeight;
    const dialogs = Array.from(
      document.querySelectorAll(
        'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]',
      ),
    );
    const scrollsDown = (box: Element) => /^(auto|scroll)$/.test(getComputedStyle(box).overflowY);
    const pageScrolls = [document.documentElement, document.body].every(
      (box) => !box || !/^(hidden|clip)$/.test(getComputedStyle(box).overflowY),
    );
    const wide: Element[] = [];
    const cutOff: Element[] = [];
    for (const dialog of dialogs) {
      if (!dialog.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const parts = [dialog, ...Array.from(dialog.querySelectorAll('*')).slice(0, 2000)];
      for (const part of parts) {
        if (wide.length >= 5) break;
        if (wide.some((found) => found.contains(part))) continue;
        const rect = part.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        // An element that lies wholly past an edge is an off-screen drawer, not an overflow.
        const pastRight = rect.left < viewportWidth && rect.right > viewportWidth + 1;
        const pastLeft = rect.right > 0 && rect.left < -1;
        if (!pastRight && !pastLeft) continue;
        // Content inside a box that clips or scrolls sideways does not spill out of it.
        let clipped = false;
        for (
          let box = part.parentElement;
          box && !clipped && dialog.contains(box);
          box = box.parentElement
        ) {
          const edges = box.getBoundingClientRect();
          clipped =
            getComputedStyle(box).overflowX !== 'visible' &&
            (!pastRight || edges.right <= viewportWidth + 1) &&
            (!pastLeft || edges.left >= -1);
        }
        if (clipped) continue;
        wide.push(part);
        const left = `left edge (${Math.round(rect.left)}px)`;
        issues.push({
          type: 'horizontal-overflow',
          selector: buildSelector(part),
          detail: pastRight
            ? `Dialog content right edge (${Math.round(rect.right)}px) exceeds viewport width (${viewportWidth}px)${pastLeft ? ` and its ${left} is outside it` : ''}`
            : `Dialog content ${left} is outside the viewport width (${viewportWidth}px)`,
        });
      }
      // A dialog cut off below the screen is a problem only when nothing can scroll to the
      // rest of it. The outermost cut-off element of each dialog is reported.
      for (const part of parts) {
        if (cutOff.length >= 5) break;
        if (cutOff.some((found) => found.contains(part))) continue;
        const rect = part.getBoundingClientRect();
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.top >= viewportHeight ||
          rect.bottom <= viewportHeight + 1
        )
          continue;
        // Walk up to the element that pins this content to the viewport. A box on the way
        // that scrolls or clips vertically and ends inside the viewport keeps it in reach.
        let pinned = false;
        let reachable = false;
        for (let box: Element | null = part; box && !reachable; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (box !== part || box === dialog) {
            reachable =
              style.overflowY !== 'visible' &&
              box.getBoundingClientRect().bottom <= viewportHeight + 1;
          }
          // A scrolling wrapper around a dialog in the flow also reaches its end.
          if (!reachable && box !== part && !dialog.contains(box) && scrollsDown(box))
            reachable = true;
          if (style.position === 'fixed') {
            pinned = true;
            break;
          }
        }
        if (reachable || (!pinned && pageScrolls)) continue;
        cutOff.push(part);
        clippedBelow.push(
          `An open dialog (${buildSelector(part)}) extends ${Math.round(rect.bottom - viewportHeight)}px below the viewport and cannot be scrolled. Controls at its bottom may be out of reach.`,
        );
      }
    }

    const images = Array.from(document.querySelectorAll('img'));
    for (const img of images) {
      if (img.complete && img.naturalWidth === 0) {
        const selector = buildSelector(img);
        const raw = img.getAttribute('src') || img.src || '(empty src)';
        // A query or fragment often holds a signature or a cache key that changes on every
        // load. With it, the same broken image would count as new on each comparison.
        const src =
          (raw.startsWith('data:') ? raw.split(',', 1)[0] : raw.split(/[?#]/, 1)[0]) ||
          '(empty src)';
        issues.push({
          type: 'broken-image',
          selector,
          detail: `Broken image: ${src}`,
        });
      }
    }

    return { issues, clippedBelow };
  });

  const warnings = await page
    .evaluate((): string[] => {
      const root = document.documentElement;
      if (root.scrollHeight > window.innerHeight + 1) {
        return [];
      }
      const warnings: string[] = [];
      const elements = Array.from(document.querySelectorAll('body, body *')).slice(0, 5000);
      for (const element of elements) {
        const hidden = element.scrollHeight - element.clientHeight;
        if (
          hidden <= 100 ||
          element.clientHeight < window.innerHeight * 0.5 ||
          element.clientWidth < window.innerWidth * 0.5
        ) {
          continue;
        }
        const style = getComputedStyle(element);
        if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') {
          continue;
        }
        // An off-screen or invisible drawer does not hide any captured content.
        const rect = element.getBoundingClientRect();
        if (
          style.visibility !== 'visible' ||
          rect.bottom <= 0 ||
          rect.right <= 0 ||
          rect.top >= window.innerHeight ||
          rect.left >= window.innerWidth
        ) {
          continue;
        }
        const tag = element.tagName.toLowerCase();
        const selector = element.id ? `${tag}#${element.id}` : tag;
        warnings.push(
          `Inner scroll container "${selector}" holds ${element.scrollHeight}px of content, but only the visible ${element.clientHeight}px was captured and compared.`,
        );
        break;
      }
      return warnings;
    })
    .catch((): string[] => []);
  warnings.push(...clippedBelow);

  const maskRects: PixelRect[] = [];
  if (masks.length > 0) {
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    for (const { selector, locator } of masks) {
      try {
        // boundingBox is relative to the main frame viewport, so elements inside iframes
        // land where Playwright paints their mask.
        for (const element of await locator.all()) {
          const box = await element.boundingBox();
          if (box && box.width > 0 && box.height > 0) {
            maskRects.push({
              x: box.x + scroll.x,
              y: box.y + scroll.y,
              width: box.width,
              height: box.height,
            });
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Only a selector that cannot be parsed is a usage error. Anything else, such as a
        // navigation during capture, keeps its own message.
        if (!/selector/i.test(message)) {
          throw error;
        }
        throw new Error(
          `Invalid mask selector "${selector}": ${message.split('\n')[0] ?? message}`,
          { cause: error },
        );
      }
    }
  }

  return { layoutIssues, warnings, maskRects };
}

/** Runs in the page. The result is a time like that of `Date.now()`, or NaN without an entry. */
function readDocumentTime(): number {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return performance.timeOrigin + (entry?.domContentLoadedEventEnd ?? NaN);
}

export async function collectPageSnapshot(
  browser: Browser,
  rawTargetUrl: string,
  viewport: ViewportPreset,
  timeoutMs: number,
  options: CollectPageOptions = {},
): Promise<CollectedPageData> {
  const { url: targetUrl, httpCredentials } = splitUrlCredentials(rawTargetUrl);
  const hasHeaders = options.headers !== undefined && Object.keys(options.headers).length > 0;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: options.colorScheme ?? DEFAULT_COLOR_SCHEME,
    ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
    ...(hasHeaders ? { extraHTTPHeaders: options.headers } : {}),
    ...(httpCredentials ? { httpCredentials } : {}),
  });

  const consoleIssues: ConsoleMessage[] = [];
  const responses: ReturnType<typeof readResponse>[] = [];
  const dialogKinds: string[] = [];
  let openedPages = 0;
  /** Counts the documents that the page has opened. */
  let documents = 0;

  try {
    const page = await context.newPage();
    page.on('domcontentloaded', () => {
      documents += 1;
    });
    // A native dialog blocks the page until it is answered. Dismissing it is what the browser
    // context does on its own; the listener only adds the record.
    page.on('dialog', (dialog) => {
      if (dialog.type() !== 'beforeunload') dialogKinds.push(dialog.type());
      void dialog.dismiss().catch(() => undefined);
    });
    context.on('page', (opened) => {
      if (opened !== page) openedPages += 1;
    });

    page.on('console', (msg) => {
      const type = msg.type();
      if (type !== 'error' && type !== 'warning') {
        return;
      }

      const text = msg.text();
      consoleIssues.push({
        level: type === 'error' ? 'error' : 'warning',
        source: classifyConsoleSource('console', text),
        message: text,
      });
    });

    page.on('pageerror', (error) => {
      const text = error.message || String(error);
      consoleIssues.push({ level: 'error', source: 'pageerror', message: text });
    });

    let documentStatus: number | undefined;
    let pendingStatus: number | undefined;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && pendingStatus !== undefined) {
        documentStatus = pendingStatus;
        pendingStatus = undefined;
      }
    });
    page.on('response', (response) => {
      const request = response.request();
      const resourceType = request.resourceType();
      // Scenario clicks can replace the main document after the initial navigation.
      if (resourceType === 'document' && response.frame() === page.mainFrame()) {
        const status = response.status();
        pendingStatus = status === 204 || status === 205 ? undefined : status;
      }
      if (resourceType !== 'fetch' && resourceType !== 'xhr') {
        return;
      }

      responses.push(readResponse(response));
    });

    /** What the page has done up to now. Everything later belongs to a later capture. */
    const observe = () => ({
      url: page.url(),
      documentStatus,
      consoleIssues: [...consoleIssues],
      responses: [...responses],
      dialogKinds: [...dialogKinds],
      openedPages,
    });

    const openedAt = Date.now();
    try {
      await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: timeoutMs,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to navigate to ${targetUrl}: ${message}`, { cause: error });
    }

    const deadline = Date.now() + timeoutMs;
    for (const [index, step] of (options.steps ?? []).entries()) {
      const remaining = deadline - Date.now();
      const failed = (reason: ScenarioStepError['failure']['reason']) =>
        new ScenarioStepError({
          side: options.side ?? 'base',
          step: index + 1,
          action: step.action,
          reason,
          ...(options.route !== undefined ? { route: options.route, viewport: viewport.name } : {}),
        });
      if (remaining <= 0) throw failed('TIMEOUT');
      // A step that acts on the page must not run on a sign-in page of another origin.
      if (!isStateStep(step) && new URL(page.url()).origin !== new URL(targetUrl).origin)
        throw failed('WRONG_ORIGIN');
      try {
        const element =
          step.selector === undefined ? undefined : page.locator('css=' + step.selector);
        const timeout = { timeout: remaining };
        if (step.action === 'press') {
          if (element) await element.press(step.key, timeout);
          else await endWithin(page.keyboard.press(step.key), remaining);
        } else if (step.action === 'click') await element?.click(timeout);
        else if (step.action === 'hover') await element?.hover(timeout);
        else if (step.action === 'fill') await element?.fill(step.value, timeout);
        else await element?.waitFor({ state: step.action, ...timeout });
      } catch (error) {
        throw failed(
          error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'STEP_FAILED',
        );
      }
    }
    await page
      .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 3000) })
      .catch(() => undefined);

    // A script that never yields holds every call into its page. Such a page fails with an error
    // that names it.
    const respondLimitMs = timeoutMs + IMAGE_SETTLE_TIMEOUT_MS * 3;
    const respond = <T>(work: Promise<T>): Promise<T> =>
      endWithin(
        work,
        respondLimitMs,
        () =>
          new Error(
            `Failed to capture ${targetUrl}: the page did not respond within ${respondLimitMs} ms.`,
          ),
      );
    // Content that appears only once it scrolls into view is missing from a full-page capture
    // unless the page is walked first. The walk is opt-in because it makes a page with endless
    // scrolling longer.
    let scrollStoppedEarly = false;
    if (options.scrollPage) {
      const walked = page
        .evaluate(
          async ({ maxSteps, pauseMs }) => {
            const pause = () => new Promise<void>((resolve) => setTimeout(resolve, pauseMs));
            let y = 0;
            let steps = 0;
            let more = true;
            while (more && steps < maxSteps) {
              const max = document.documentElement.scrollHeight - window.innerHeight;
              if (y >= max) {
                more = false;
                break;
              }
              y = Math.min(y + Math.max(200, window.innerHeight), max);
              window.scrollTo(0, y);
              await pause();
              steps += 1;
            }
            const stoppedEarly =
              more && y < document.documentElement.scrollHeight - window.innerHeight;
            window.scrollTo(0, 0);
            await pause();
            return stoppedEarly;
          },
          { maxSteps: SCROLL_MAX_STEPS, pauseMs: SCROLL_PAUSE_MS },
        )
        .catch(() => false);
      scrollStoppedEarly = await respond(walked);
      await page
        .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 3000) })
        .catch(() => undefined);
    }

    const masks: Mask[] = (options.mask ?? [])
      .map((selector) => selector.trim())
      .filter((selector) => selector.length > 0)
      .map((selector) => ({ selector, locator: page.locator(selector) }));
    // Playwright waits for web fonts again before it captures, so a font request that never
    // completes ends here. The navigation timeout bounds that wait and the error names the page.
    // It does not bound every moment of a capture, so the capture has the other limit as well.
    const capture = () =>
      respond(
        page
          .screenshot({
            fullPage: true,
            type: 'png',
            animations: 'disabled',
            caret: 'hide',
            timeout: timeoutMs,
            ...(masks.length > 0
              ? { mask: masks.map(({ locator }) => locator), maskColor: MASK_COLOR }
              : {}),
          })
          .catch((error: unknown) => {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`Failed to capture ${targetUrl}: ${reason}`, { cause: error });
          }),
      );
    const readAndCapture = async () => {
      await respond(settleMedia(page, IMAGE_SETTLE_TIMEOUT_MS));
      // Best effort only: a strict style-src CSP rejects injected styles. The screenshot call
      // disables animations and the caret on its own, so capture still stays stable.
      const styled = page.addStyleTag({ content: DISABLE_ANIMATIONS_CSS }).catch(() => undefined);
      await respond(styled);
      const state = await respond(measurePage(page, masks));
      // Both sides of a check count their time from the moment at which the document was ready. The
      // browser knows it. An event would arrive here late whenever this process is busy.
      const readyAt = await respond(page.evaluate(readDocumentTime).catch(() => 0));
      const loadedAt = Math.min(Math.max(readyAt || 0, openedAt), Date.now());
      const start = Date.now() - loadedAt;
      const screenshot = await capture();
      return { state, screenshot, loadedAt, start, end: Date.now() - loadedAt };
    };

    /** The document that the latest state was read from. */
    let readDocument = documents;
    const first = await readAndCapture().catch(async (error: unknown) => {
      // A page that opens another document stops every script that reads the old one.
      const limit = { timeout: Math.min(timeoutMs, 3000) };
      await page.waitForLoadState('domcontentloaded', limit).catch(() => undefined);
      if (documents === readDocument) throw error;
      await page.waitForLoadState('networkidle', limit).catch(() => undefined);
      readDocument = documents;
      return readAndCapture();
    });

    // A page that still moves is captured again until two captures in a row match. A number that
    // counts up, or content behind a placeholder, is then compared in its final state.
    const { loadedAt } = first;
    const rounds = options.rounds ?? captureRounds(1).base;
    let latest: Pick<typeof first, 'state' | 'screenshot'> &
      ReturnType<typeof observe> & { failed?: boolean } = { ...first, ...observe() };
    const captures = [latest];
    let goesOn = await rounds.next({ start: first.start, end: first.end, moved: true });
    while (goesOn) {
      const start = Date.now() - loadedAt;
      const before = observe();
      const again = await capture().catch(() => undefined);
      const end = Date.now() - loadedAt;
      const after = observe();
      // Equal captures are equal files. Reading the pixels of a tall page would take longer than
      // the pause between two captures.
      const moved = !again?.equals(latest.screenshot) || documents !== readDocument;
      // A page at rest looked like this when the capture began. A slow capture can end much later,
      // and the messages from that time belong to a later one.
      const observed = moved ? after : before;
      let { state, screenshot } = latest;
      if (again && moved) {
        // The new content gets the same treatment as the page that loaded first.
        readDocument = documents;
        const measured = settleMedia(page, REPEAT_SETTLE_TIMEOUT_MS).then(() =>
          measurePage(page, masks),
        );
        state = (await answerWithin(measured, timeoutMs)) ?? state;
        screenshot = again;
      }
      latest = { state, screenshot, ...observed, ...(again ? {} : { failed: true }) };
      captures.push(latest);
      goesOn = await rounds.next({ start, end, moved, failed: !again });
    }
    const chosen = rounds.chosen() ?? captures.length - 1;
    const compared = captures[chosen] ?? latest;
    const { state } = compared;

    const captureWarnings = [...state.warnings];
    // The states asserted after the last action must still hold once the capture is done.
    const steps = options.steps ?? [];
    let lastAction = steps.length - 1;
    while (lastAction >= 0 && isStateStep(steps[lastAction] as ScenarioStep)) lastAction -= 1;
    for (const step of steps.slice(lastAction + 1).filter(isStateStep)) {
      const element = page.locator('css=' + step.selector);
      const confirmed = await answerWithin(
        step.action === 'visible' ? element.isVisible() : element.isHidden(),
        timeoutMs,
      );
      if (!confirmed) {
        captureWarnings.push(
          step.action === 'visible'
            ? 'The final visible step could not be confirmed after capture. Verify the expected role in the screenshot and rerun the scenario.'
            : 'A final hidden step could not be confirmed after capture. An element that must stay hidden appeared. Verify the screenshot and rerun the scenario.',
        );
        break;
      }
    }

    const shownStatus = compared.documentStatus;
    if (options.expectedStatus !== undefined) {
      if (shownStatus !== options.expectedStatus)
        captureWarnings.push(
          `The main document returned ${shownStatus === undefined ? 'no HTTP status' : `HTTP ${shownStatus}`}. The plan expected HTTP ${options.expectedStatus} for this role.`,
        );
    } else if (shownStatus === 401 || shownStatus === 403) {
      captureWarnings.push(
        `The main document returned HTTP ${shownStatus}. Confirm the expected access for this role before you accept the result.`,
      );
    } else if (shownStatus !== undefined && shownStatus >= 400) {
      captureWarnings.push(
        `The main document returned HTTP ${shownStatus}. Check the address and the server before you accept the result.`,
      );
    }
    // A redirect can put both builds on the same sign-in screen. Keep its destination private.
    const requested = new URL(targetUrl);
    const captured = new URL(compared.url);
    if (
      requested.origin !== captured.origin ||
      requested.pathname.replace(/\/$/, '') !== captured.pathname.replace(/\/$/, '')
    ) {
      captureWarnings.push(
        'The captured page has a different origin or path. Verify the expected destination and sign-in state for this role.',
      );
    }
    const hashWarning = hashRouteWarning(requested, captured);
    if (hashWarning) captureWarnings.push(hashWarning);
    if (scrollStoppedEarly) {
      captureWarnings.push(
        `Scrolling stopped after ${SCROLL_MAX_STEPS} screens before the bottom of the page. Content that loads on scroll below that point may be missing.`,
      );
    }

    const before = captures[chosen - 1] ?? compared;
    const drift = compared.failed
      ? 'A repeat capture failed. Check the screenshot and rerun to verify stability.'
      : describeCaptureDrift(before.screenshot, compared.screenshot, CAPTURE_GAP_MS);
    if (drift) captureWarnings.push(drift);
    const dialogCount = compared.dialogKinds.length;
    if (dialogCount > 0) {
      const kinds = [...new Set(compared.dialogKinds)].join(', ');
      captureWarnings.push(
        `The page opened ${dialogCount === 1 ? '1 native dialog' : `${dialogCount} native dialogs`} (${kinds}). Each one was dismissed, which answers a confirm or prompt with Cancel. Check that the screenshot shows the intended state.`,
      );
    }
    if (compared.openedPages > 0) {
      captureWarnings.push(
        `The page opened ${compared.openedPages === 1 ? '1 new tab or window' : `${compared.openedPages} new tabs or windows`}. Only the original page was captured.`,
      );
    }
    const answers = await Promise.all(compared.responses);
    const networkRequests = answers.map(({ request }) => request);
    const refusedPaths = new Set(
      networkRequests.filter(({ status }) => status === 401 || status === 403).map((r) => r.path),
    );
    // Both builds can show the same signed-out shell, so equal failures would pass a comparison.
    if (refusedPaths.size > 0) {
      captureWarnings.push(
        `Requests from the page returned HTTP 401 or 403 on ${refusedPaths.size === 1 ? '1 path' : `${refusedPaths.size} paths`}. Confirm the sign-in state and role before you accept the result.`,
      );
    }
    const unread = answers.filter((answer) => answer.unread).length;
    if (unread > 0)
      captureWarnings.push(
        `JSON responses without a readable top-level object: ${unread}. Key checks skipped for the affected groups. Check the response format and timing. HTTP status checks still apply.`,
      );

    return {
      url: targetUrl,
      capturedUrl: compared.url,
      screenshot: compared.screenshot,
      layoutIssues: state.layoutIssues,
      consoleIssues: compared.consoleIssues,
      networkRequests,
      ...(shownStatus !== undefined ? { documentStatus: shownStatus } : {}),
      maskRects: state.maskRects,
      captureWarnings,
    };
  } finally {
    await closeContext(context);
  }
}
