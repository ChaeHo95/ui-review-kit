import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEWPORTS, SCHEMA_VERSION, VIEWPORT_PRESETS } from './index.js';

describe('@ui-review-kit/core contract constants', () => {
  it('exposes schema version 0.1 and desktop/mobile viewport presets', () => {
    expect(SCHEMA_VERSION).toBe('0.1');
    expect(VIEWPORT_PRESETS.desktop).toEqual({ name: 'desktop', width: 1440, height: 900 });
    expect(VIEWPORT_PRESETS.mobile).toEqual({ name: 'mobile', width: 375, height: 812 });
    expect(DEFAULT_VIEWPORTS).toEqual([VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile]);
  });
});
