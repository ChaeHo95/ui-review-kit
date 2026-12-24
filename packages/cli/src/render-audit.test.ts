import { describe, expect, it } from 'vitest';
import type { AuditReport } from './audit.js';
import { renderAuditSummary } from './render-audit.js';

function check(violations: number, incomplete: number, design: number, warning?: string) {
  return {
    viewport: { name: 'mobile', width: 375, height: 812 },
    accessibility: {
      violations: Array(violations).fill({}),
      incomplete: Array(incomplete).fill({}),
    },
    design: Array(design).fill({}),
    ...(warning ? { warning } : {}),
  };
}

describe('renderAuditSummary', () => {
  it('prints one line per viewport with a word that fits each count', () => {
    const report = {
      checks: [check(1, 1, 1, 'An image could not load.'), check(0, 2, 3)],
      reportHtmlPath: '/tmp/audit.html',
    } as unknown as AuditReport;
    expect(renderAuditSummary(report)).toBe(
      [
        'mobile | 1 violation, 1 incomplete rule, 1 design observation | An image could not load.',
        'mobile | 0 violations, 2 incomplete rules, 3 design observations',
        '/tmp/audit.html',
      ].join('\n'),
    );
  });
});
