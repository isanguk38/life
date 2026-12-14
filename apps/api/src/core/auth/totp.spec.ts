import { parseMfaCode } from '@life-os/contracts';
import { base32Decode, base32Encode, generateRecoveryCode, generateTotpSecret, hotp, otpauthUrl, totpStep, verifyTotp } from './totp';

// RFC 6238 부록 B (SHA1): 비밀 키 "12345678901234567890"
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_B32 = base32Encode(RFC_SECRET);

describe('totp', () => {
  it('RFC 6238 부록 B 값과 같다 (8자리 → 끝 6자리)', () => {
    const cases: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
    ];
    for (const [t, code8] of cases) {
      expect(hotp(RFC_SECRET, totpStep(t * 1000), 8)).toBe(code8);
      expect(hotp(RFC_SECRET, totpStep(t * 1000))).toBe(code8.slice(2));
    }
  });

  it('base32 왕복, RFC 4648 예시', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb-oi').toString()).toBe('foobar');
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
  });

  it('앞뒤 1구간까지 맞은 구간 번호를 돌려주고 그 밖은 거절', () => {
    const now = 1_765_000_000_000;
    const step = totpStep(now);
    const at = (d: number) => hotp(RFC_SECRET, step + d);
    expect(verifyTotp(RFC_B32, at(0), now)).toBe(step);
    expect(verifyTotp(RFC_B32, at(-1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_B32, at(1), now)).toBe(step + 1);
    expect(verifyTotp(RFC_B32, at(2), now)).toBeNull();
    expect(verifyTotp(RFC_B32, at(-2), now)).toBeNull();
    expect(verifyTotp(RFC_B32, '12345', now)).toBeNull();
    expect(verifyTotp(RFC_B32, 'abcdef', now)).toBeNull();
  });

  it('otpauth 주소', () => {
    const url = otpauthUrl('JBSWY3DPEHPK3PXP', 'a@b.com');
    expect(url.startsWith('otpauth://totp/Life%20OS%3Aa%40b.com?')).toBe(true);
    const q = new URLSearchParams(url.split('?')[1]);
    expect(q.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(q.get('issuer')).toBe('Life OS');
    expect(q.get('digits')).toBe('6');
    expect(q.get('period')).toBe('30');
  });

  it('복구 코드 형식과 입력 정리', () => {
    const codes = new Set(Array.from({ length: 50 }, generateRecoveryCode));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(parseMfaCode('123 456')).toEqual({ kind: 'totp', code: '123456' });
    expect(parseMfaCode('ABCD-EFGH')).toEqual({ kind: 'recovery', code: 'abcd-efgh' });
    expect(parseMfaCode('abcdefgh')).toEqual({ kind: 'recovery', code: 'abcd-efgh' });
    expect(parseMfaCode('12345')).toBeNull();
    expect(parseMfaCode('abc')).toBeNull();
  });
});
