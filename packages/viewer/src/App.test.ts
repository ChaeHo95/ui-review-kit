import { describe, expect, it } from 'vitest';
import { getInjectedReport } from './App';

describe('@ui-review-kit/viewer scaffold', () => {
  it('returns undefined when no global report payload is injected', () => {
    expect(getInjectedReport()).toBeUndefined();
  });
});
