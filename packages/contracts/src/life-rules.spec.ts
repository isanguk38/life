import {
  budgetState,
  daysBetween,
  depthOf,
  expiryState,
  formatMoney,
  isLowStock,
  monthIn,
  monthRange,
  parseMoneyInput,
  previousMonth,
  spacePath,
  subtreeHeight,
  todayIn,
  wouldCreateCycle,
} from './life-rules';
import { createMovementSchema, createFoodBatchSchema, dateSchema } from './life';

describe('날짜 규칙', () => {
  it('시간대 기준 오늘 날짜를 계산한다', () => {
    const now = new Date('2026-12-31T16:30:00Z'); // 서울은 2027-01-01 01:30
    expect(todayIn('Asia/Seoul', now)).toBe('2027-01-01');
    expect(todayIn('UTC', now)).toBe('2026-12-31');
    expect(monthIn('Asia/Seoul', now)).toBe('2027-01');
  });

  it('월 범위와 이전 달을 계산한다 (연도 경계 포함)', () => {
    expect(monthRange('2026-12')).toEqual({ start: '2026-12-01', endExclusive: '2027-01-01' });
    expect(monthRange('2026-02')).toEqual({ start: '2026-02-01', endExclusive: '2026-03-01' });
    expect(previousMonth('2027-01')).toBe('2026-12');
    expect(previousMonth('2026-07')).toBe('2026-06');
  });

  it('일수 차이를 계산한다', () => {
    expect(daysBetween('2026-12-10', '2026-12-13')).toBe(3);
    expect(daysBetween('2026-12-10', '2026-12-09')).toBe(-1);
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1);
  });

  it('존재하지 않는 날짜를 거부한다', () => {
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(dateSchema.safeParse('2028-02-29').success).toBe(true);
  });
});

describe('소비기한 상태', () => {
  const today = '2026-12-10';
  it.each([
    [null, 'none', null],
    ['2026-12-09', 'expired', -1],
    ['2026-12-10', 'today', 0],
    ['2026-12-13', 'soon', 3],
    ['2026-12-14', 'ok', 4],
  ])('%s → %s', (expiresOn, state, daysLeft) => {
    expect(expiryState(expiresOn, today)).toEqual({ state, daysLeft });
  });
});

describe('재고 부족', () => {
  it('최소 재고 이하일 때만 부족이다', () => {
    expect(isLowStock(2, 2)).toBe(true);
    expect(isLowStock(3, 2)).toBe(false);
    expect(isLowStock(0, null)).toBe(false);
  });
});

describe('공간 계층', () => {
  // home > kitchen > cabinet > drawer, home > room
  const nodes = [
    { id: 'home', parentId: null, name: '집' },
    { id: 'kitchen', parentId: 'home', name: '주방' },
    { id: 'cabinet', parentId: 'kitchen', name: '상부장' },
    { id: 'drawer', parentId: 'cabinet', name: '서랍' },
    { id: 'room', parentId: 'home', name: '방' },
  ];

  it('자기 자신이나 자손 아래로 옮기면 순환이다', () => {
    expect(wouldCreateCycle(nodes, 'kitchen', 'kitchen')).toBe(true);
    expect(wouldCreateCycle(nodes, 'kitchen', 'drawer')).toBe(true);
    expect(wouldCreateCycle(nodes, 'home', 'room')).toBe(true);
  });

  it('형제·다른 가지·최상위로 옮기는 것은 허용한다', () => {
    expect(wouldCreateCycle(nodes, 'cabinet', 'room')).toBe(false);
    expect(wouldCreateCycle(nodes, 'drawer', null)).toBe(false);
  });

  it('손상된(이미 순환된) 데이터에서도 멈춘다', () => {
    const broken = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(wouldCreateCycle(broken, 'x', 'a')).toBe(true);
    expect(depthOf(broken, 'a')).toBe(2);
  });

  it('깊이·하위 높이·경로를 계산한다', () => {
    expect(depthOf(nodes, 'drawer')).toBe(4);
    expect(subtreeHeight(nodes, 'kitchen')).toBe(3);
    expect(subtreeHeight(nodes, 'room')).toBe(1);
    expect(spacePath(nodes, 'drawer')).toEqual(['집', '주방', '상부장', '서랍']);
  });
});

describe('금액', () => {
  it('KRW는 소수점 없이 표시한다', () => {
    expect(formatMoney(12000, 'KRW')).toBe('₩12,000');
  });

  it('입력 문자열을 최소 화폐 단위 정수로 바꾼다', () => {
    expect(parseMoneyInput('12,000', 'KRW')).toBe(12000);
    expect(parseMoneyInput('12.5', 'KRW')).toBeNull();
    expect(parseMoneyInput('12.5', 'USD')).toBe(1250);
    expect(parseMoneyInput('abc', 'KRW')).toBeNull();
  });

  it('예산 상태를 판단한다', () => {
    expect(budgetState(100, null).state).toBe('none');
    expect(budgetState(79, 100).state).toBe('ok');
    expect(budgetState(80, 100).state).toBe('warning');
    expect(budgetState(100, 100).state).toBe('warning');
    expect(budgetState(101, 100).state).toBe('exceeded');
  });
});

describe('입력 스키마', () => {
  it('재고 변동 사유와 방향이 맞아야 한다', () => {
    expect(createMovementSchema.safeParse({ reason: 'STOCK_IN', delta: 2 }).success).toBe(true);
    expect(createMovementSchema.safeParse({ reason: 'STOCK_IN', delta: -2 }).success).toBe(false);
    expect(createMovementSchema.safeParse({ reason: 'CONSUME', delta: 1 }).success).toBe(false);
    expect(createMovementSchema.safeParse({ reason: 'ADJUST', delta: -3 }).success).toBe(true);
    expect(createMovementSchema.safeParse({ reason: 'PURCHASE', delta: 1 }).success).toBe(false);
  });

  it('식재료 배치는 기존 물건 또는 새 이름 중 하나만 받는다', () => {
    const base = { quantity: 1, storage: 'FRIDGE' };
    expect(createFoodBatchSchema.safeParse({ ...base, name: '우유' }).success).toBe(true);
    expect(createFoodBatchSchema.safeParse(base).success).toBe(false);
    expect(
      createFoodBatchSchema.safeParse({ ...base, name: '우유', itemId: '6f1c1b8e-0a3b-4c1a-9f7e-2d2c3b4a5e6f' }).success,
    ).toBe(false);
  });
});
