import { describe, expect, it } from 'vitest';
import {
  discoverRoutes,
  DEFAULT_MAX_ROUTES,
  extractSameOriginRoutes,
  normalizeCrawledPathname,
  normalizeMaxRoutes,
} from './crawl.js';

describe('route discovery helpers', () => {
  it('extracts same-origin routes, strips query/hash, deduplicates, and filters static or non-http links', () => {
    const routes = extractSameOriginRoutes('http://127.0.0.1:4173/', [
      '/',
      '/pricing?plan=pro#faq',
      '/pricing/',
      'docs/getting-started#top',
      'http://127.0.0.1:4173/about?ref=nav',
      'https://example.com/external',
      'http://127.0.0.1:9999/other-port',
      'mailto:support@example.com',
      'tel:+123456789',
      'javascript:void(0)',
      '#section-only',
      '/images/logo.png',
      '/hero.jpg',
      '/icons/arrow.svg',
      '/brochure.pdf',
      '/archive.zip',
      '/assets/app.css',
      '/assets/app.js',
      '',
      '   ',
    ]);

    expect(routes).toEqual(['/', '/pricing', '/docs/getting-started', '/about']);
  });

  it('leaves out links that end the session or name a destructive action', () => {
    const routes = extractSameOriginRoutes('http://127.0.0.1:4173/app', [
      '/account',
      '/logout',
      '/auth/Sign-Out?next=%2F',
      '/users/log_off',
      '/account/delete',
      '/items/42/remove',
      '/sessions/destroy',
      '/newsletter/unsubscribe',
      '/blog/logout-patterns',
      '/deleted-items',
    ]);

    expect(routes).toEqual(['/account', '/blog/logout-patterns', '/deleted-items']);
  });

  it('enforces maxRoutes limit on extracted links', () => {
    const routes = extractSameOriginRoutes(
      'http://127.0.0.1:4173/',
      ['/a', '/b', '/c', '/d', '/e'],
      { maxRoutes: 3 },
    );

    expect(routes).toEqual(['/a', '/b', '/c']);
  });

  it('normalizes trailing slashes and validates maxRoutes', () => {
    expect(normalizeCrawledPathname('/')).toBe('/');
    expect(normalizeCrawledPathname('/pricing/')).toBe('/pricing');
    expect(normalizeCrawledPathname('docs///')).toBe('/docs');

    expect(normalizeMaxRoutes(undefined)).toBe(DEFAULT_MAX_ROUTES);
    expect(normalizeMaxRoutes(5)).toBe(5);
    expect(() => normalizeMaxRoutes(0)).toThrow(/positive integer/i);
    expect(() => normalizeMaxRoutes(-2)).toThrow(/positive integer/i);
    expect(() => normalizeMaxRoutes(1.5)).toThrow(/positive integer/i);
  });
});

it('keeps the original seed and spends the route budget on distinct paths', async () => {
  expect(
    await discoverRoutes('http://localhost', {
      seedRoutes: ['/docs/', '/docs', '/pricing'],
      maxRoutes: 2,
    }),
  ).toEqual(['/docs/', '/pricing']);
});

it('counts a seed as one page however its address is written', async () => {
  expect(
    await discoverRoutes('http://localhost/pr-2/', {
      seedRoutes: [
        '/',
        '/pr-2',
        '/가격',
        '/%EA%B0%80%EA%B2%A9/',
        '/pr-2/pricing',
        '/pricing',
        '/x',
      ],
      maxRoutes: 4,
    }),
  ).toEqual(['/', '/가격', '/pr-2/pricing', '/x']);
});
