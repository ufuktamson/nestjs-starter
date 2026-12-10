import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReadinessRegistry } from './readiness-registry.js';

describe('ReadinessRegistry', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names failing and hanging checks', async () => {
    vi.useFakeTimers();
    const registry = new ReadinessRegistry();
    registry.register('ok', () => Promise.resolve());
    registry.register('broken', () => Promise.reject(new Error('down')));
    registry.register('hanging', () => new Promise(() => undefined));
    const result = registry.failing();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toEqual(['broken', 'hanging']);
    expect(registry.names()).toEqual(['ok', 'broken', 'hanging']);
  });
});
