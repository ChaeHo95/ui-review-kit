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
import { addressRemover } from './own-address.js';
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
    // The part before the colon can also be a user name, so the text does not name it.
    expect(() => validateTargetUrl('javascript:alert(1)', 'head')).toThrow(
      'Invalid head URL. Provide a full http:// or https:// URL.',
    );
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
  it('classifies hydration warnings and leaves query strings and line numbers out', () => {
    const message = (query: string, position: string) =>
      `Hydration failed because the server-rendered HTML did not match at /assets/app.js?t=${query}:${position}`;
    const source = classifyConsoleSource('console', message('123', '45:12'));
    expect(source).toBe('hydration');
    expect(normalizeConsoleFingerprint(source, message('123', '45:12'))).toBe(
      normalizeConsoleFingerprint(source, message('999', '88:4')),
    );
  });

  const error = (message: string) => ({
    level: 'error' as const,
    source: 'console' as const,
    message,
  });
  const newErrors = (base: string[], head: string[], targets = ['http://a:1/', 'http://b:2/']) => {
    const [baseUrl = '', headUrl = ''] = targets;
    const own = { base: addressRemover(baseUrl), head: addressRemover(headUrl) };
    const { newConsoleIssues } = diffConsoleIssues(base.map(error), head.map(error), own);
    return newConsoleIssues.map(({ message }) => message);
  };

  it.each([
    [
      'a failed WebSocket',
      ['http://127.0.0.1:4101/', 'http://127.0.0.1:4102/'],
      (port: string) =>
        `WebSocket connection to 'ws://127.0.0.1:${port}/_next/hmr?id=${port}a' failed: Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE`,
      ['4101', '4102'],
    ],
    [
      'other names of the local host',
      ['http://localhost:4101/', 'http://127.0.0.1:4102/'],
      (port: string) =>
        `[vite] failed to connect to websocket. (browser) localhost:${port}/ <--[HTTP]--> 127.0.0.1:${port}/ (server) [::1]:${port}`,
      ['4101', '4102'],
    ],
    [
      'the host of a preview',
      ['https://pr-1.example.com/', 'https://pr-2.example.com/'],
      (name: string) => `Refused by ${name}.example.com. See https://${name}.example.com:443/help`,
      ['pr-1', 'pr-2'],
    ],
    [
      'the folder of a preview',
      ['http://h/pr-1/', 'http://h/pr-2/index.html'],
      (folder: string) => `Cannot load /${folder}/a.js in http://h/${folder}/ or "/${folder}"`,
      ['pr-1', 'pr-2'],
    ],
    [
      'a service of its own on each side',
      ['http://localhost:3000/', 'http://localhost:3001/'],
      (port: string) => `GET http://localhost:${port}/users 500`,
      ['4000', '4001'],
    ],
  ])('matches a message that names %s', (_name, targets, message, [base = '', head = '']) => {
    expect(newErrors([message(base)], [message(head)], targets)).toEqual([]);
  });

  it.each([
    [
      'another local service',
      'connect ECONNREFUSED 127.0.0.1:5432',
      'connect ECONNREFUSED 127.0.0.1:6379',
    ],
    ['the same path of another service', 'No http://h:4001/health', 'No http://h:4002/health'],
    ['a longer port', 'No answer from localhost:41', 'No answer from localhost:4102'],
    ['a longer host name', 'No answer from localhost:41', 'No answer from api.localhost:41'],
    ['another path', "WebSocket 'ws://localhost:41/chat'", "WebSocket 'ws://localhost:41/feed'"],
    ['another number', 'Retry:4101', 'Retry:4102'],
  ])('reports a new error about %s', (_name, known, added) => {
    const targets = ['http://localhost:41/', 'http://localhost:41/'];
    expect(newErrors([known], [known, added], targets)).toEqual([added]);
  });

  it.each([
    [
      'http://localhost:41/',
      'at localhost:4102, http://[::1]:41/a and 0.0.0.0:41',
      'at localhost:4102, /a and ',
    ],
    ['https://a.io/', 'b.a.io a.io.b a.io:81 -a.io', 'b.a.io a.io.b a.io:81 -a.io'],
    ['https://a.io/', 'to a.io:443, WSS://A.io/x and https://a.io.', 'to , /x and .'],
    ['http://h/pr-1', '/pr-1/a h/pr-1?b "/pr-1" /pr-10/a /x/pr-1/a', '/a ?b "" /pr-10/a /x/pr-1/a'],
  ])('removes the address %s from "%s"', (target, text, expected) => {
    expect(addressRemover(target)(text)).toBe(expected);
  });

  it('removes the address of the captured page when the site moved the visitor to it', () => {
    const removeAddress = addressRemover('http://localhost:41/pr-1/', 'https://login.a.io/start');
    expect(removeAddress('localhost:41 //login.a.io/x /pr-1/y a.io')).toBe(' /x /y a.io');
    expect(
      addressRemover('http://localhost:41/', 'about:blank')('http://localhost:41/a http://b'),
    ).toBe('/a http://b');
  });

  it('matches a message about another server only once', () => {
    const failed = (port: number) => `No http://h:${port}/health`;
    expect(newErrors([failed(5)], [failed(6), failed(7)])).toEqual([failed(7)]);
  });

  it('reports an error about a local service that replaces one about another', () => {
    const refused = (port: number) => `connect ECONNREFUSED 127.0.0.1:${port}`;
    expect(newErrors([refused(5432)], [refused(6379)])).toEqual([refused(6379)]);
  });

  it('separates new console issues from known ones and keeps the fingerprint free of the server', () => {
    const deprecated = (port: number) => ({
      level: 'warning' as const,
      source: 'console' as const,
      message: `Deprecated API at http://localhost:${port}/main.js:10:2`,
    });
    const { newConsoleIssues, existingConsoleIssues } = diffConsoleIssues(
      [deprecated(4101)],
      [deprecated(4102), error('Pricing tier sync failed')],
      {
        base: addressRemover('http://localhost:4101/'),
        head: addressRemover('http://localhost:4102/'),
      },
    );
    expect(existingConsoleIssues).toEqual([
      { ...deprecated(4102), fingerprint: 'console:Deprecated API at /main.js' },
    ]);
    expect(newConsoleIssues).toEqual([
      {
        ...error('Pricing tier sync failed'),
        fingerprint: 'console:Pricing tier sync failed',
      },
    ]);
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

  it('matches a broken image of the site itself, however its address is written', () => {
    const image = (src: string) => ({
      type: 'broken-image' as const,
      selector: 'img',
      detail: `Broken image: ${src}`,
    });
    const own = {
      base: addressRemover('http://localhost:4101/pr-1/'),
      head: addressRemover('http://localhost:4102/pr-2/'),
    };
    const base = ['http://localhost:4101/a.png', '//localhost:4101/b.png', '/pr-1/c.png'];
    const head = ['http://localhost:4102/a.png', 'HTTP://LOCALHOST:4102/b.png', '/pr-2/c.png'];
    const other = 'http://localhost:9/a.png';
    const diff = diffLayoutIssues(base.map(image), [...head, other].map(image), own);
    expect(diff.existingLayoutIssues).toEqual(head.map(image));
    expect(diff.newLayoutIssues).toEqual([image(other)]);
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

it('finds a regression of a request below the folders of two previews', () => {
  const request = (path: string, status: number) => ({ method: 'GET', path, status });
  const own = {
    base: addressRemover('http://h/pr-1/'),
    head: addressRemover('http://h/pr-2/'),
  };
  const { added, removed, statusChanged } = diffNetworkRequests(
    [request('/pr-1/api/users', 200), request('/api/shared', 200)],
    [request('/pr-2/api/users', 503), request('/api/shared', 200)],
    own,
  );
  expect([added, removed]).toEqual([[], []]);
  expect(statusChanged).toEqual([
    {
      method: 'GET',
      path: '/pr-2/api/users',
      baseStatus: 200,
      headStatus: 503,
      isRegression: true,
    },
  ]);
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
