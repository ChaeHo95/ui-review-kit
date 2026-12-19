import { describe, expect, it } from 'vitest';
import { CLI_VERSION, formatVersion } from './index.js';

describe('ui-review-kit CLI scaffold', () => {
  it('formats the CLI version string with schema version', () => {
    expect(CLI_VERSION).toBe('0.1.0');
    expect(formatVersion()).toBe('ui-review-kit v0.1.0 (schema 0.1)');
  });
});
