import { describe, expect, it } from 'vitest';

import { secureRandom } from './secure-random';

describe('secureRandom', () => {
  it('整数覆盖整个范围且大致均匀', () => {
    const counts = Array.from({ length: 9 }, () => 0);
    const draws = 18_000;
    for (let index = 0; index < draws; index += 1) {
      const value = secureRandom.integer(9);
      counts[value] = (counts[value] ?? 0) + 1;
    }
    expect(counts.reduce((total, count) => total + count, 0)).toBe(draws);
    // 2000 expected each, standard deviation about 42: this is over 7 sigma.
    for (const count of counts) {
      expect(count).toBeGreaterThan(1700);
      expect(count).toBeLessThan(2300);
    }
  });

  it('拒绝无效范围', () => {
    expect(() => secureRandom.integer(0)).toThrow(RangeError);
    expect(() => secureRandom.integer(1.5)).toThrow(RangeError);
  });

  it('凭证是 256 位且不重复', () => {
    const tokens = new Set(
      Array.from({ length: 200 }, () => secureRandom.token()),
    );
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(token).toMatch(/^[0-9a-f]{64}$/);
  });
});
