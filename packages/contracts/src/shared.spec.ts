import { actionPrefixesOfScope, canViewModule, liveScopeOfAction, qrCodeParamSchema, qrTargetPath, pushSubscriptionSchema } from './shared';

describe('Phase 5 공개 범위', () => {
  it('OWNER는 항상, 나머지는 최소 역할 이상만 본다', () => {
    expect(canViewModule('OWNER', 'ADMIN')).toBe(true);
    expect(canViewModule('ADMIN', 'ADMIN')).toBe(true);
    expect(canViewModule('MEMBER', 'ADMIN')).toBe(false);
    expect(canViewModule('VIEWER', 'MEMBER')).toBe(false);
    expect(canViewModule('VIEWER', 'VIEWER')).toBe(true);
  });
});

describe('실시간 변경 범위', () => {
  it('감사 로그 action 접두어를 모듈 범위로 바꾼다', () => {
    expect(liveScopeOfAction('finance.transaction_created')).toBe('finance');
    expect(liveScopeOfAction('item.created')).toBe('inventory');
    expect(liveScopeOfAction('inventory.changed')).toBe('inventory');
    expect(liveScopeOfAction('member.role_changed')).toBe('workspace');
    expect(liveScopeOfAction('notification')).toBe('notification');
    expect(liveScopeOfAction('auth.login')).toBe('activity');
  });
  it('범위 → 접두어 (활동 거르기)', () => {
    expect(actionPrefixesOfScope('inventory').sort()).toEqual(['inventory.', 'item.']);
    expect(actionPrefixesOfScope('finance')).toEqual(['finance.']);
  });
});

describe('Life QR', () => {
  it('코드 형식은 base64url 16자', () => {
    expect(qrCodeParamSchema.safeParse('AbCdEfGh_-123456').success).toBe(true);
    expect(qrCodeParamSchema.safeParse('short').success).toBe(false);
    expect(qrCodeParamSchema.safeParse('AbCdEfGh/-123456').success).toBe(false);
  });
  it('물건은 물건 화면, 장소는 그 장소의 물건 목록', () => {
    expect(qrTargetPath('item', 'x')).toBe('/m/inventory?item=x');
    expect(qrTargetPath('space', 'y')).toBe('/m/inventory?space=y');
  });
});

describe('Web Push 구독 검증', () => {
  const keys = { p256dh: 'BOr8xVq1uGQ9l2c3d4e5f6g7h8i9j0', auth: 'aBcDeFgHiJkL' };
  it('https 주소만 받는다', () => {
    expect(pushSubscriptionSchema.safeParse({ endpoint: 'https://push.example.com/abc', keys }).success).toBe(true);
    expect(pushSubscriptionSchema.safeParse({ endpoint: 'http://push.example.com/abc', keys }).success).toBe(false);
  });
});
