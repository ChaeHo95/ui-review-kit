import type { Browser } from 'playwright';
import {
  launchReviewBrowser,
  normalizeRoute,
  resolveRouteUrl,
  routeInFolder,
  splitUrlCredentials,
  targetFolder,
  validateTargetUrl,
} from './collect.js';
import { DEFAULT_TIMEOUT_MS } from './run-review.js';
import { answerWithin, closeContext } from './time-limit.js';

export const DEFAULT_MAX_ROUTES = 10;

const STATIC_ASSET_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.ico',
  '.pdf',
  '.zip',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.map',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp4',
  '.webm',
  '.mp3',
  '.xml',
  '.json',
]);

const SKIPPED_SCHEMES = /^(mailto|tel|javascript|data|blob):/i;

export type DiscoverRoutesOptions = {
  seedRoutes?: string[];
  maxRoutes?: number;
  timeoutMs?: number;
  storageState?: string;
  headers?: Record<string, string>;
  browser?: Browser;
  onIncomplete?: (route: string) => void;
};

// A signed-in crawl must not end its own session or change data by opening a link. A path with
// one of these segments is never followed. List such a route explicitly to check it.
const UNSAFE_SEGMENT =
  /^(?:log[-_]?out|log[-_]?off|sign[-_]?out|sign[-_]?off|delete|destroy|remove|unsubscribe)$/i;

function hasUnsafeSegment(pathname: string): boolean {
  return pathname.split('/').some((segment) => UNSAFE_SEGMENT.test(segment));
}

function hasStaticExtension(pathname: string): boolean {
  const lastSegment = pathname.split('/').pop() ?? '';
  const dotIndex = lastSegment.lastIndexOf('.');
  if (dotIndex <= 0) {
    return false;
  }
  const ext = lastSegment.slice(dotIndex).toLowerCase();
  return STATIC_ASSET_EXTENSIONS.has(ext);
}

export function normalizeCrawledPathname(pathname: string): string {
  const normalized = normalizeRoute(pathname);
  if (normalized.length > 1) {
    return normalized.replace(/\/+$/, '') || '/';
  }
  return normalized;
}

export function extractSameOriginRoutes(
  pageUrl: string,
  rawHrefs: string[],
  options: { baseOrigin?: string; maxRoutes?: number } = {},
): string[] {
  const current = new URL(pageUrl);
  const targetOrigin = options.baseOrigin ?? current.origin;
  const maxRoutes = options.maxRoutes ?? Number.POSITIVE_INFINITY;

  const routes: string[] = [];
  const seen = new Set<string>();

  for (const rawHref of rawHrefs) {
    const trimmed = rawHref.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#') || SKIPPED_SCHEMES.test(trimmed)) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(trimmed, current);
    } catch {
      continue;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      continue;
    }
    if (resolved.origin !== targetOrigin) {
      continue;
    }

    const pathname = normalizeCrawledPathname(resolved.pathname);
    if (hasStaticExtension(pathname) || hasUnsafeSegment(pathname)) {
      continue;
    }

    if (!seen.has(pathname)) {
      seen.add(pathname);
      routes.push(pathname);
      if (routes.length >= maxRoutes) {
        break;
      }
    }
  }

  return routes;
}

export function normalizeMaxRoutes(maxRoutes: number | undefined): number {
  if (maxRoutes === undefined) {
    return DEFAULT_MAX_ROUTES;
  }
  if (!Number.isSafeInteger(maxRoutes) || maxRoutes <= 0) {
    throw new Error(`Invalid maxRoutes value "${String(maxRoutes)}". Provide a positive integer.`);
  }
  return maxRoutes;
}

export async function discoverRoutes(
  baseUrl: string,
  options: DiscoverRoutesOptions = {},
): Promise<string[]> {
  const { url: validatedBaseUrl, httpCredentials } = splitUrlCredentials(
    validateTargetUrl(baseUrl, 'target'),
  );
  const baseOrigin = new URL(validatedBaseUrl).origin;
  const maxRoutes = normalizeMaxRoutes(options.maxRoutes);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const folder = targetFolder(validatedBaseUrl);
  // The address decides whether two routes are the same page, not the way they are written.
  const pageKey = (route: string) => {
    const { pathname, search, hash } = new URL(resolveRouteUrl(validatedBaseUrl, route));
    return normalizeCrawledPathname(pathname) + search + hash;
  };

  const rawSeeds = options.seedRoutes && options.seedRoutes.length > 0 ? options.seedRoutes : ['/'];
  const discovered: string[] = [];
  const seen = new Set<string>();
  const queue: string[] = [];

  for (const rawSeed of rawSeeds) {
    const normalized = normalizeRoute(rawSeed);
    const key = pageKey(normalized);
    if (!seen.has(key)) {
      seen.add(key);
      discovered.push(normalized);
      queue.push(normalized);
      if (discovered.length >= maxRoutes) {
        return discovered;
      }
    }
  }

  const ownsBrowser = options.browser === undefined;
  const browser = options.browser ?? (await launchReviewBrowser());
  const hasHeaders = options.headers !== undefined && Object.keys(options.headers).length > 0;

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
      ...(hasHeaders ? { extraHTTPHeaders: options.headers } : {}),
      ...(httpCredentials ? { httpCredentials } : {}),
    });

    try {
      let page = await context.newPage();
      /** Goes on in a new page. A script that never yields would also hold the next address. */
      const giveUp = async (route: string) => {
        options.onIncomplete?.(route);
        void page.close().catch(() => undefined);
        page = await context.newPage();
      };

      while (queue.length > 0 && discovered.length < maxRoutes) {
        const currentRoute = queue.shift();
        if (currentRoute === undefined) {
          break;
        }

        const targetUrl = resolveRouteUrl(validatedBaseUrl, currentRoute);
        try {
          await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        } catch (error) {
          // Propagate navigation failure on the initial seed route; skip broken secondary links.
          if (currentRoute === discovered[0]) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Failed to navigate to ${targetUrl}: ${message}`, { cause: error });
          }
          await giveUp(currentRoute);
          continue;
        }

        await page
          .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 2000) })
          .catch(() => undefined);

        const rawHrefs = await answerWithin(
          page.evaluate(() =>
            Array.from(
              new Set(
                Array.from(document.querySelectorAll('a[href]')).map((anchor) => {
                  const href = anchor.getAttribute('href')?.trim();
                  return href && !href.startsWith('#') && anchor instanceof HTMLAnchorElement
                    ? anchor.href
                    : (href ?? '');
                }),
              ),
            ),
          ),
          timeoutMs,
        );
        if (!rawHrefs) {
          await giveUp(currentRoute);
          continue;
        }

        const foundRoutes = extractSameOriginRoutes(page.url(), rawHrefs, { baseOrigin });
        for (const found of foundRoutes) {
          const route = routeInFolder(found, folder);
          if (route === undefined || seen.has(pageKey(route))) {
            continue;
          }
          seen.add(pageKey(route));
          discovered.push(route);
          queue.push(route);
          if (discovered.length >= maxRoutes) {
            break;
          }
        }
      }
    } finally {
      await closeContext(context);
    }
  } finally {
    if (ownsBrowser) {
      await browser.close();
    }
  }

  return discovered;
}
