import type { ReviewReport } from '@ui-review-kit/core/types';

const SAMPLE_BASE_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#f8fafc"/><rect x="32" y="28" width="736" height="64" rx="12" fill="#ffffff" stroke="#cbd5e1"/><rect x="56" y="132" width="320" height="36" rx="8" fill="#0f172a"/><rect x="56" y="188" width="440" height="18" rx="6" fill="#64748b"/><rect x="56" y="232" width="160" height="44" rx="8" fill="#2563eb"/></svg>',
  );

const SAMPLE_HEAD_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#f8fafc"/><rect x="32" y="28" width="736" height="64" rx="12" fill="#1e293b"/><rect x="56" y="132" width="320" height="36" rx="8" fill="#0f172a"/><rect x="56" y="188" width="440" height="18" rx="6" fill="#64748b"/><rect x="56" y="232" width="210" height="52" rx="26" fill="#ea580c"/></svg>',
  );

const SAMPLE_DIFF_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect x="32" y="28" width="736" height="64" rx="12" fill="#ec4899"/><rect x="56" y="232" width="210" height="52" rx="26" fill="#ec4899"/></svg>',
  );

export const SAMPLE_REPORT: ReviewReport = {
  schemaVersion: '0.1',
  createdAt: '2026-12-19T12:00:00.000Z',
  baseUrl: 'http://127.0.0.1:4173/',
  headUrl: 'http://127.0.0.1:4174/',
  routes: ['/', '/pricing'],
  viewports: [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 375, height: 812 },
  ],
  summary: {
    totalChecks: 2,
    visualChanges: 2,
    newConsoleErrors: 2,
    newLayoutIssues: 2,
    networkRegressions: 1,
    status: 'fail',
  },
  results: [
    {
      route: '/',
      viewport: 'desktop',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      screenshots: {
        baseDataUrl: SAMPLE_BASE_IMAGE,
        headDataUrl: SAMPLE_HEAD_IMAGE,
        diffDataUrl: SAMPLE_DIFF_IMAGE,
        width: 1440,
        height: 900,
        diffPixels: 18420,
        diffRatio: 0.0142,
        changed: true,
        regions: [
          { x: 58, y: 56, width: 1324, height: 128, pixels: 14200 },
          { x: 101, y: 464, width: 378, height: 104, pixels: 4220 },
        ],
        regionCount: 2,
        maxRegionPixels: 14200,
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
    },
    {
      route: '/pricing',
      viewport: 'mobile',
      baseUrl: 'http://127.0.0.1:4173/pricing',
      headUrl: 'http://127.0.0.1:4174/pricing',
      screenshots: {
        baseDataUrl: SAMPLE_BASE_IMAGE,
        headDataUrl: SAMPLE_HEAD_IMAGE,
        diffDataUrl: SAMPLE_DIFF_IMAGE,
        width: 375,
        height: 812,
        diffPixels: 29110,
        diffRatio: 0.0956,
        changed: true,
        regions: [
          { x: 15, y: 51, width: 345, height: 115, pixels: 22000 },
          { x: 26, y: 419, width: 99, height: 93, pixels: 7110 },
        ],
        regionCount: 2,
        maxRegionPixels: 22000,
      },
      newLayoutIssues: [
        {
          type: 'horizontal-overflow',
          selector: 'div.pricing-wide-banner',
          detail: 'Element right edge (540px) exceeds viewport width (375px; scrollWidth=540px)',
        },
        {
          type: 'broken-image',
          selector: 'img.pricing-badge',
          detail: 'Broken image: /missing-badge.png',
        },
      ],
      existingLayoutIssues: [
        {
          type: 'horizontal-overflow',
          selector: 'div.legacy-banner',
          detail: 'Pre-existing overflow on base',
        },
      ],
      newConsoleIssues: [
        {
          level: 'error',
          source: 'console',
          message: 'Pricing tier sync failed',
          fingerprint: 'console:Pricing tier sync failed',
        },
        {
          level: 'warning',
          source: 'hydration',
          message: 'Hydration failed because the server-rendered HTML did not match',
          fingerprint: 'hydration:Hydration failed because the server-rendered HTML did not match',
        },
      ],
      existingConsoleIssues: [
        {
          level: 'warning',
          source: 'console',
          message: 'Deprecated browser flag warning',
          fingerprint: 'console:Deprecated browser flag warning',
        },
      ],
      networkDiff: {
        added: [{ method: 'POST', path: '/api/events', status: 201 }],
        removed: [{ method: 'GET', path: '/api/legacy-tiers', status: 200 }],
        statusChanged: [
          {
            method: 'GET',
            path: '/api/plans',
            baseStatus: 200,
            headStatus: 500,
            isRegression: true,
          },
        ],
        responseKeysChanged: [
          {
            method: 'GET',
            path: '/api/plans',
            addedKeys: ['error'],
            removedKeys: ['currency', 'plans'],
          },
        ],
      },
    },
  ],
};
