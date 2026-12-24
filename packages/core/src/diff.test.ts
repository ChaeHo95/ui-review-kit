import { describe, expect, it } from 'vitest';
import {
  normalizeRoute,
  planRoutes,
  resolveRouteUrl,
  splitUrlCredentials,
  validateTargetUrl,
} from './collect.js';
import {
  classifyConsoleSource,
  computeSummary,
  diffConsoleIssues,
  diffLayoutIssues,
  diffNetworkRequests,
  normalizeConsoleFingerprint,
  mergeCaptureWarnings,
} from './diff.js';
import type { RouteDiffResult } from './types.js';

function makeRouteResult(overrides: Partial<RouteDiffResult> = {}): RouteDiffResult {
  return {
    route: '/',
    viewport: 'desktop',
    baseUrl: 'http://127.0.0.1:4101/',
    headUrl: 'http://127.0.0.1:4102/',
    screenshots: {
      baseDataUrl: 'data:image/png;base64,AAAA',
      headDataUrl: 'data:image/png;base64,AAAA',
      diffDataUrl: 'data:image/png;base64,AAAA',
      width: 100,
      height: 100,
      diffPixels: 0,
      diffRatio: 0,
    },
    newLayoutIssues: [],
    existingLayoutIssues: [],
    newConsoleIssues: [],
    existingConsoleIssues: [],
    networkDiff: {
      added: [],
      removed: [],
      statusChanged: [],
      responseKeysChanged: [],
    },
    ...overrides,
  };
}

// Built from parts so that no address with a sign-in appears as text in the repository.
const signedIn = (login: string, rest: string, scheme = 'http') =>
  scheme + '://' + login + '@' + rest;

describe('URL validation and route normalization', () => {
  it('accepts http and https URLs and rejects unsupported protocols', () => {
    expect(validateTargetUrl('http://localhost:3000', 'base')).toBe('http://localhost:3000/');
    expect(validateTargetUrl('https://example.com/app', 'head')).toBe('https://example.com/app');
    expect(() => validateTargetUrl('file:///etc/passwd', 'base')).toThrow(/Unsupported protocol/);
    expect(() => validateTargetUrl('javascript:alert(1)', 'head')).toThrow(/Unsupported protocol/);
    expect(() => validateTargetUrl('not-a-url', 'base')).toThrow(/Invalid base URL/);
  });

  it('moves URL credentials into browser sign-in options and out of the reported URL', () => {
    // Each row lists the address, then the user name, secret and origin the browser receives.
    const parts = (login: string, rest: string, scheme?: string) => {
      const { url, httpCredentials: found } = splitUrlCredentials(signedIn(login, rest, scheme));
      return [url, found?.username, found?.password, found?.origin];
    };
    expect(parts('member:p%40ss', 'localhost:3000/app?tab=1#top')).toEqual([
      'http://localhost:3000/app?tab=1#top',
      'member',
      'p@ss',
      'http://localhost:3000',
    ]);
    expect(parts('token', 'example.com/', 'https')).toEqual([
      'https://example.com/',
      'token',
      '',
      'https://example.com',
    ]);
    expect(parts('member:100%', 'localhost/')[2]).toBe('100%');
    expect(splitUrlCredentials('http://localhost:3000/app')).toEqual({
      url: 'http://localhost:3000/app',
    });
  });

  it('keeps URL credentials out of validation errors', () => {
    const messages = [
      signedIn('member:hidden-value', 'example.com/', 'ftp'),
      signedIn('member:hidden-value', ''),
    ]
      .map((url) => {
        try {
          validateTargetUrl(url, 'base');
        } catch (error) {
          return (error as Error).message;
        }
        return '';
      })
      .join(' ');
    expect(messages).toMatch(/Unsupported protocol "ftp:" for base URL "ftp:\/\/example\.com\/"/);
    expect(messages).toMatch(/Invalid base URL "http:\/\/"/);
    expect(messages).not.toMatch(/hidden-value|member/);
  });

  it('normalizes routes to always start with a slash', () => {
    expect(normalizeRoute('')).toBe('/');
    expect(normalizeRoute('pricing')).toBe('/pricing');
    expect(normalizeRoute('/pricing')).toBe('/pricing');
    expect(resolveRouteUrl('http://localhost:3000', 'pricing')).toBe(
      'http://localhost:3000/pricing',
    );
  });

  it.each([
    ['http://h/pr-1/', '/pricing', 'http://h/pr-1/pricing'],
    ['http://h/pr-1', '/pricing?plan=pro#top', 'http://h/pr-1/pricing?plan=pro#top'],
    ['http://h/pr-1/', '#/settings', 'http://h/pr-1/#/settings'],
    // The route "/" is the target as it was given.
    ['http://h/pr-1/', '/', 'http://h/pr-1/'],
    ['http://h/pricing?plan=pro', '/', 'http://h/pricing?plan=pro'],
    // A route that already starts with the path of the target is not put below it again.
    ['http://h/app/', '/app/settings', 'http://h/app/settings'],
    ['http://h/pricing', '/pricing?plan=pro', 'http://h/pricing?plan=pro'],
    ['http://h/%EA%B0%80/', '/가/b', 'http://h/%EA%B0%80/b'],
    ['http://h/app', '/apple', 'http://h/app/apple'],
    // A target can name the file of its start page. The routes are next to that file.
    ['http://h/pr-1/index.html', '/', 'http://h/pr-1/index.html'],
    ['http://h/pr-1/index.html', '/about.html', 'http://h/pr-1/about.html'],
    ['http://h/index.htm?v=2', '/pr-1/index.htm', 'http://h/pr-1/index.htm'],
    ['http://h/shop/start.php', '/cart.php?id=1', 'http://h/shop/cart.php?id=1'],
    ['http://h/v1.2', '/intro', 'http://h/v1.2/intro'],
    // A route never leads to another host.
    ['http://h/', '//other.example/x', 'http://h//other.example/x'],
    ['http://h/', '/\\\\other.example', 'http://h///other.example'],
  ])('opens %s with the route %s at %s', (target, route, expected) => {
    expect(resolveRouteUrl(target, route)).toBe(expected);
  });

  it('keeps the sign-in of a target on its routes', () => {
    expect(resolveRouteUrl(signedIn('member:pw', 'h/pr-1/'), '/pricing')).toBe(
      signedIn('member:pw', 'h/pr-1/pricing'),
    );
  });

  it('takes the page from the targets when no route is listed', () => {
    const plan = (targets: string[], listed?: string[]) => {
      const { routes, siteOf } = planRoutes(targets, listed);
      return [routes, targets.map(siteOf)];
    };
    expect(plan(['http://a', 'http://b/'])).toEqual([['/'], ['http://a/', 'http://b/']]);
    expect(plan(['http://a/pricing?plan=pro'])).toEqual([['/pricing?plan=pro'], ['http://a/']]);
    expect(plan(['http://a/app/#/x', 'http://b/app/#/x'], [])).toEqual([
      ['/app/#/x'],
      ['http://a/', 'http://b/'],
    ]);
    // Two previews on one host differ only in their path.
    const previews = ['http://h/pr-1/', 'http://h/pr-2/'];
    expect(plan(previews)).toEqual([['/'], previews]);
    expect(plan(previews, ['pricing', '/'])).toEqual([['/pricing', '/'], previews]);
    expect(plan(['http://a/app'], ['/settings'])).toEqual([['/settings'], ['http://a/app']]);
  });

  it('refuses a full address as a route without repeating it', () => {
    expect(() => normalizeRoute(signedIn('member:hidden-value', 'example.com/pricing'))).toThrow(
      /^Use a path such as "\/pricing", not a full address\.$/,
    );
  });
});

describe('console classification and fingerprinting', () => {
  it('classifies hydration warnings and normalizes origins, query strings, and line numbers', () => {
    const hydrationMessage =
      'Hydration failed because the server-rendered HTML did not match at http://localhost:4101/assets/app.js?t=123:45:12';
    const source = classifyConsoleSource('console', hydrationMessage);
    expect(source).toBe('hydration');

    const baseFp = normalizeConsoleFingerprint(source, hydrationMessage);
    const headFp = normalizeConsoleFingerprint(
      source,
      'Hydration failed because the server-rendered HTML did not match at http://localhost:4102/assets/app.js?t=999:88:4',
    );
    expect(baseFp).toBe(headFp);
  });

  it.each([
    [
      'a failed WebSocket',
      (port: number) =>
        `WebSocket connection to 'ws://127.0.0.1:${port}/_next/hmr?id=${port}a' failed: Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE`,
    ],
    [
      'a local address without a scheme',
      (port: number) =>
        `[vite] failed to connect to websocket. (browser) localhost:${port}/ <--[HTTP]--> 127.0.0.1:${port}/ (server) [::1]:${port}`,
    ],
  ])('matches %s of two servers that differ in their port', (_name, message) => {
    expect(normalizeConsoleFingerprint('console', message(4101))).toBe(
      normalizeConsoleFingerprint('console', message(4102)),
    );
  });

  it('keeps the path of a failed WebSocket and other numbers apart', () => {
    const socket = (path: string) =>
      normalizeConsoleFingerprint('console', `WebSocket connection to 'ws://h:1${path}' failed`);
    expect(socket('/chat')).not.toBe(socket('/feed'));
    expect(normalizeConsoleFingerprint('console', 'Retry:4101')).not.toBe(
      normalizeConsoleFingerprint('console', 'Retry:4102'),
    );
  });

  it('separates new console issues from pre-existing base noise', () => {
    const baseIssues = [
      {
        level: 'warning' as const,
        source: 'console' as const,
        message: 'Deprecated API at http://localhost:4101/main.js:10:2',
        fingerprint: normalizeConsoleFingerprint(
          'console',
          'Deprecated API at http://localhost:4101/main.js:10:2',
        ),
      },
    ];
    const headIssues = [
      {
        level: 'warning' as const,
        source: 'console' as const,
        message: 'Deprecated API at http://localhost:4102/main.js:10:2',
        fingerprint: normalizeConsoleFingerprint(
          'console',
          'Deprecated API at http://localhost:4102/main.js:10:2',
        ),
      },
      {
        level: 'error' as const,
        source: 'console' as const,
        message: 'Pricing tier sync failed',
        fingerprint: normalizeConsoleFingerprint('console', 'Pricing tier sync failed'),
      },
    ];

    const diff = diffConsoleIssues(baseIssues, headIssues);
    expect(diff.existingConsoleIssues).toHaveLength(1);
    expect(diff.newConsoleIssues).toHaveLength(1);
    expect(diff.newConsoleIssues[0]?.message).toBe('Pricing tier sync failed');
  });
});

describe('layout deduplication', () => {
  it('deduplicates layout issues by type and selector', () => {
    const base = [
      { type: 'horizontal-overflow' as const, selector: 'div.legacy', detail: 'old overflow' },
    ];
    const head = [
      { type: 'horizontal-overflow' as const, selector: 'div.legacy', detail: 'old overflow' },
      { type: 'horizontal-overflow' as const, selector: 'div.pricing-wide', detail: '520px' },
      { type: 'broken-image' as const, selector: 'img.badge', detail: '/missing-badge.png' },
      { type: 'broken-image' as const, selector: 'img.badge', detail: '/missing-badge.png' },
    ];

    const diff = diffLayoutIssues(base, head);
    expect(diff.existingLayoutIssues).toHaveLength(1);
    expect(diff.newLayoutIssues).toHaveLength(2);
  });
});

describe('network diffing', () => {
  it('detects added, removed, status regressions, and response key changes', () => {
    const base = [
      {
        method: 'get',
        path: '/api/plans',
        status: 200,
        contentType: 'application/json',
        responseKeys: ['plans', 'currency'],
      },
      {
        method: 'get',
        path: '/api/legacy',
        status: 200,
      },
    ];
    const head = [
      {
        method: 'GET',
        path: '/api/plans',
        status: 500,
        contentType: 'application/json',
        responseKeys: ['error'],
      },
      {
        method: 'POST',
        path: '/api/telemetry',
        status: 201,
      },
    ];

    const diff = diffNetworkRequests(base, head);
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]?.path).toBe('/api/telemetry');
    expect(diff.removed).toHaveLength(1);
    expect(diff.removed[0]?.path).toBe('/api/legacy');
    expect(diff.statusChanged).toEqual([
      {
        method: 'GET',
        path: '/api/plans',
        baseStatus: 200,
        headStatus: 500,
        isRegression: true,
      },
    ]);
    expect(diff.responseKeysChanged).toEqual([
      {
        method: 'GET',
        path: '/api/plans',
        addedKeys: ['error'],
        removedKeys: ['currency', 'plans'],
      },
    ]);
  });
});

describe('summary status scoring', () => {
  it('returns pass when no visual, console, layout, or network changes occur', () => {
    const summary = computeSummary([makeRouteResult()]);
    expect(summary).toEqual({
      totalChecks: 1,
      visualChanges: 0,
      newConsoleErrors: 0,
      newLayoutIssues: 0,
      networkRegressions: 0,
      status: 'pass',
    });
  });

  it('returns warn when only visual or non-regression network changes occur', () => {
    const visualOnly = computeSummary([
      makeRouteResult({
        screenshots: {
          ...makeRouteResult().screenshots,
          diffPixels: 25,
          diffRatio: 0.0025,
        },
      }),
    ]);
    expect(visualOnly.status).toBe('warn');
    expect(visualOnly.visualChanges).toBe(1);

    const networkAddedOnly = computeSummary([
      makeRouteResult({
        networkDiff: {
          added: [{ method: 'GET', path: '/api/new', status: 200 }],
          removed: [],
          statusChanged: [],
          responseKeysChanged: [],
        },
      }),
    ]);
    expect(networkAddedOnly.status).toBe('warn');
  });

  it('returns fail on console error, hydration warning, layout issue, or network regression', () => {
    const hydrationFail = computeSummary([
      makeRouteResult({
        newConsoleIssues: [
          {
            level: 'warning',
            source: 'hydration',
            message: 'Hydration warning',
            fingerprint: 'hydration:Hydration warning',
          },
        ],
      }),
    ]);
    expect(hydrationFail.status).toBe('fail');
    expect(hydrationFail.newConsoleErrors).toBe(1);

    const warningOnly = computeSummary([
      makeRouteResult({
        newConsoleIssues: [
          {
            level: 'warning',
            source: 'console',
            message: 'Minor warning',
            fingerprint: 'console:Minor warning',
          },
        ],
      }),
    ]);
    expect(warningOnly.status).toBe('pass');
    expect(warningOnly.newConsoleErrors).toBe(0);
  });
});

it('keeps the strongest message and counts escalation once', () => {
  const warning = {
    level: 'warning',
    source: 'console',
    message: 'Cart',
    fingerprint: 'console:Cart',
  } as const;
  const error = { ...warning, level: 'error' } as const;
  for (const messages of [
    [warning, error],
    [error, warning],
  ]) {
    expect(diffConsoleIssues([], messages).newConsoleIssues).toEqual([error]);
    expect(diffConsoleIssues([warning], messages).newConsoleIssues).toEqual([error]);
    expect(diffConsoleIssues(messages, [warning]).newConsoleIssues).toEqual([]);
  }
});
it('separates broken resources with the same selector', () => {
  const a = { type: 'broken-image', selector: 'img.card', detail: 'Broken image: /a.png' } as const;
  const b = { ...a, detail: 'Broken image: /b.png' };
  expect(diffLayoutIssues([a], [a, b, b]).newLayoutIssues).toEqual([b]);
});
it('requires hydration context for mismatch warnings', () => {
  expect(classifyConsoleSource('console', 'Search did not match any products')).toBe('console');
  expect(
    classifyConsoleSource('console', 'Warning: Text content did not match. Server: A Client: B'),
  ).toBe('hydration');
});

describe('capture warnings', () => {
  it('labels a warning that only one side raised and keeps shared warnings as they are', () => {
    expect(mergeCaptureWarnings([], [])).toEqual([]);
    expect(mergeCaptureWarnings(['same'], ['same'])).toEqual(['same']);
    expect(mergeCaptureWarnings(['same', 'old'], ['new', 'same', 'new'])).toEqual([
      'Head only: new',
      'same',
      'Base only: old',
    ]);

    const warning = (px: number) =>
      `Inner scroll container "div#list" holds ${px}px of content, but only the visible 800px was captured and compared.`;
    expect(mergeCaptureWarnings([warning(3000)], [warning(3050)])).toEqual([
      `${warning(3050)} Base holds 3000px in the same container.`,
    ]);
    expect(mergeCaptureWarnings([], [warning(3050)])).toEqual([`Head only: ${warning(3050)}`]);
  });
});

describe('network key coverage', () => {
  const response = { method: 'GET', path: '/data', status: 200, contentType: 'application/json' };
  const complete = { ...response, responseKeys: ['id', 'price'] };
  it('does not infer removed or added keys from an unavailable response body', () => {
    for (const [base, head] of [
      [[complete], [response]],
      [[response], [complete]],
    ]) {
      expect(diffNetworkRequests(base, head).responseKeysChanged).toEqual([]);
    }
  });
  it('skips partial key unions for repeated requests and keeps HTTP regressions', () => {
    const partial = { ...response, responseKeys: ['id'] };
    const failed = { ...response, status: 503 };
    for (const head of [
      [partial, failed],
      [failed, partial],
    ]) {
      const diff = diffNetworkRequests([complete], head);
      expect(diff.responseKeysChanged).toEqual([]);
      expect(diff.statusChanged).toMatchObject([{ headStatus: 503, isRegression: true }]);
    }
  });
  it('reports real key removals when both sides provided objects', () => {
    const empty = { ...response, responseKeys: [] };
    expect(diffNetworkRequests([complete], [empty]).responseKeysChanged).toMatchObject([
      { removedKeys: ['id', 'price'] },
    ]);
    expect(diffNetworkRequests([empty], [complete]).responseKeysChanged).toMatchObject([
      { addedKeys: ['id', 'price'] },
    ]);
  });
});
