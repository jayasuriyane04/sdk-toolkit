import { describe, expect, it } from 'vitest';
import { packageName } from './index.js';

describe('@voicelayer/client', () => {
  it('loads the package', () => {
    expect(packageName).toBe('@voicelayer/client');
  });
});
