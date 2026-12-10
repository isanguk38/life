import { randomToken, safeEqual, sha256 } from './crypto';

describe('crypto helpers', () => {
  it('randomToken is url-safe and unique', () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });
  it('sha256 returns 64 hex chars', () => {
    expect(sha256('x')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('safeEqual handles different lengths without throwing', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
