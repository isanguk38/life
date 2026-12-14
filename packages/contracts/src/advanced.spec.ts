import {
  averageEconomy,
  createHealthRecordSchema,
  createVehicleLogSchema,
  customFieldSchema,
  customRecordTitle,
  documentExpiryState,
  formatHealthValue,
  fuelEconomyByLog,
  healthDailySeries,
  mergeCustomFields,
  saveLayoutSchema,
  summarizeHealthMetric,
  validateCustomRecord,
  type CustomField,
} from './advanced';
import { liveScopeOfAction } from './shared';

describe('건강 하루 값 묶기', () => {
  const rec = (recordedOn: string, value: number, createdAt: string) => ({ recordedOn, value, createdAt });

  it('합계 지표(물·걸음)는 같은 날 기록을 더한다', () => {
    const s = healthDailySeries('WATER', [rec('2026-12-01', 300, 'a1'), rec('2026-12-01', 500, 'a2'), rec('2026-12-02', 200, 'a3')]);
    expect(s).toEqual([
      { date: '2026-12-01', value: 800 },
      { date: '2026-12-02', value: 200 },
    ]);
  });

  it('마지막 값 지표(체중)는 그날 가장 늦게 만든 기록을 쓴다 (입력 순서 무관)', () => {
    const s = healthDailySeries('WEIGHT', [rec('2026-12-01', 70500, '2026-12-01T09:00'), rec('2026-12-01', 70100, '2026-12-01T07:00')]);
    expect(s).toEqual([{ date: '2026-12-01', value: 70500 }]);
  });

  it('날짜 오름차순으로 정렬한다', () => {
    const s = healthDailySeries('STEPS', [rec('2026-12-03', 1, 'x'), rec('2026-12-01', 2, 'y')]);
    expect(s.map((p) => p.date)).toEqual(['2026-12-01', '2026-12-03']);
  });

  it('요약: 평균·최근값, 변화량은 마지막 값 지표에만', () => {
    const w = summarizeHealthMetric('WEIGHT', [
      { date: '2026-12-01', value: 71000 },
      { date: '2026-12-10', value: 70000 },
    ]);
    expect(w.latest).toEqual({ date: '2026-12-10', value: 70000 });
    expect(w.average).toBe(70500);
    expect(w.change).toBe(-1000);
    const steps = summarizeHealthMetric('STEPS', [
      { date: '2026-12-01', value: 1000 },
      { date: '2026-12-02', value: 3000 },
    ]);
    expect(steps.change).toBeNull();
    expect(summarizeHealthMetric('SLEEP', [])).toMatchObject({ latest: null, average: null, change: null });
  });

  it('표시: 저장 단위 → 사람이 읽는 값', () => {
    expect(formatHealthValue('WEIGHT', 72350)).toBe('72.4kg');
    expect(formatHealthValue('BODY_FAT', 213)).toBe('21.3%');
    expect(formatHealthValue('SLEEP', 450)).toBe('7시간 30분');
    expect(formatHealthValue('SLEEP', 420)).toBe('7시간');
    expect(formatHealthValue('STEPS', 12000)).toBe('12,000걸음');
  });

  it('입력 검증: 지표별 범위, 운동 종류는 운동에만', () => {
    expect(createHealthRecordSchema.safeParse({ metric: 'WEIGHT', value: 500, recordedOn: '2026-12-01' }).success).toBe(false);
    expect(createHealthRecordSchema.safeParse({ metric: 'WEIGHT', value: 70000, recordedOn: '2026-12-01' }).success).toBe(true);
    expect(createHealthRecordSchema.safeParse({ metric: 'WATER', value: 300, recordedOn: '2026-12-01', activity: '달리기' }).success).toBe(false);
    const ok = createHealthRecordSchema.parse({ metric: 'WORKOUT', value: 30, recordedOn: '2026-12-01', activity: '달리기' });
    expect(ok.shared).toBe(false); // 기본은 나만 보기
  });
});

describe('자동차 연비', () => {
  const fuel = (id: string, odometer: number, liters: number, fullTank = true) => ({ id, kind: 'FUEL' as const, odometer, fuelAmount: liters * 1000, fullTank });

  it('가득 주유 사이 거리를 그 구간에 넣은 연료로 나눈다', () => {
    const m = fuelEconomyByLog([fuel('a', 10000, 40), fuel('b', 10500, 40)]);
    expect(m.get('a')).toBeUndefined(); // 첫 가득 주유는 기준점
    expect(m.get('b')).toBe(12.5);
  });

  it('부분 주유는 다음 가득 주유 구간에 합산한다', () => {
    const m = fuelEconomyByLog([fuel('a', 10000, 40), fuel('p', 10200, 10, false), fuel('b', 10600, 30)]);
    expect(m.get('p')).toBeUndefined();
    expect(m.get('b')).toBe(15); // 600km / (10+30)L
  });

  it('입력 순서와 무관하게 주행거리 순으로 계산하고, 정비·주행거리 없는 기록은 무시한다', () => {
    const m = fuelEconomyByLog([
      fuel('b', 10500, 50),
      { id: 's', kind: 'SERVICE', odometer: 10300, fuelAmount: null, fullTank: false },
      { id: 'n', kind: 'FUEL', odometer: null, fuelAmount: 20000, fullTank: true },
      fuel('a', 10000, 40),
    ]);
    expect([...m.entries()]).toEqual([['b', 10]]);
  });

  it('첫 가득 주유 전 부분 주유는 버린다', () => {
    const m = fuelEconomyByLog([fuel('p', 9000, 20, false), fuel('a', 10000, 40), fuel('b', 10400, 40)]);
    expect(m.get('b')).toBe(10);
  });

  it('평균은 최근 n 구간', () => {
    expect(averageEconomy([])).toBeNull();
    expect(averageEconomy([10, 12, 14])).toBe(12);
    expect(averageEconomy([100, 10, 12], 2)).toBe(11);
  });

  it('기록 검증: 비용·통화는 함께, 주유는 주유량 필요', () => {
    expect(createVehicleLogSchema.safeParse({ kind: 'FUEL', loggedOn: '2026-12-01', odometer: 100, fuelAmount: null }).success).toBe(false);
    expect(createVehicleLogSchema.safeParse({ kind: 'SERVICE', loggedOn: '2026-12-01', cost: 50000 }).success).toBe(true);
  });
});

describe('문서 만료 상태', () => {
  it('지남 / 30일 이내 / 여유 / 없음', () => {
    expect(documentExpiryState(null)).toBe('none');
    expect(documentExpiryState(-1)).toBe('expired');
    expect(documentExpiryState(0)).toBe('soon');
    expect(documentExpiryState(30)).toBe('soon');
    expect(documentExpiryState(31)).toBe('ok');
  });
});

describe('배치도 저장 검증', () => {
  const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'furniture', x: 0, y: 0, w: 100, h: 50, ...extra });

  it('정상 입력은 기본값을 채운다', () => {
    const v = saveLayoutSchema.parse({ width: 400, height: 300, version: 0, shapes: [shape('a')] });
    expect(v.shapes[0]).toMatchObject({ rotation: 0, label: '', color: 'neutral', itemId: null, spaceId: null });
  });

  it('도형 id 중복, 물건 표시에 물건 없음, 너무 작은 방은 거절', () => {
    expect(saveLayoutSchema.safeParse({ width: 400, height: 300, version: 0, shapes: [shape('a'), shape('a')] }).success).toBe(false);
    expect(saveLayoutSchema.safeParse({ width: 400, height: 300, version: 0, shapes: [shape('a', { kind: 'item' })] }).success).toBe(false);
    expect(
      saveLayoutSchema.safeParse({ width: 400, height: 300, version: 0, shapes: [shape('a', { itemId: '00000000-0000-4000-8000-000000000001' })] }).success,
    ).toBe(false);
    expect(saveLayoutSchema.safeParse({ width: 50, height: 300, version: 0, shapes: [] }).success).toBe(false);
  });

  it('도형 300개 초과는 거절', () => {
    const shapes = Array.from({ length: 301 }, (_, i) => shape(`s${i}`));
    expect(saveLayoutSchema.safeParse({ width: 400, height: 300, version: 0, shapes }).success).toBe(false);
  });
});

describe('나만의 모듈 칸 규칙', () => {
  let n = 0;
  const newKey = () => `f_new${++n}`;
  const prev: CustomField[] = [
    { key: 'f_aaaaaa', label: '제목', type: 'text', required: true, options: [] },
    { key: 'f_bbbbbb', label: '점수', type: 'number', required: false, options: [] },
  ];

  it('기존 칸은 키를 유지하고 새 칸은 새 키를 받는다', () => {
    const r = mergeCustomFields(prev, [
      { key: 'f_bbbbbb', label: '평점', type: 'number', required: true, options: [] },
      { label: '읽은 날', type: 'date', required: false, options: [] },
    ], newKey);
    expect('fields' in r).toBe(true);
    if ('fields' in r) {
      expect(r.fields.map((f) => f.key)).toEqual(['f_bbbbbb', 'f_new1']);
      expect(r.fields[0]!.label).toBe('평점'); // 이름·필수는 바꿀 수 있다
    }
  });

  it('칸 종류 변경과 모르는 키는 거절', () => {
    expect(mergeCustomFields(prev, [{ key: 'f_bbbbbb', label: '점수', type: 'text', required: false, options: [] }], newKey)).toHaveProperty('error');
    expect(mergeCustomFields(prev, [{ key: 'f_zzzzzz', label: '?', type: 'text', required: false, options: [] }], newKey)).toHaveProperty('error');
  });

  it('새 키가 기존 키와 겹치면 다시 뽑는다', () => {
    const keys = ['f_aaaaaa', 'f_cccccc'];
    const r = mergeCustomFields(prev, [{ label: '새 칸', type: 'text', required: false, options: [] }], () => keys.shift()!);
    expect('fields' in r && r.fields[0]!.key).toBe('f_cccccc');
  });

  it('선택 칸은 선택지 필요, 다른 칸은 선택지 금지', () => {
    expect(customFieldSchema.safeParse({ label: '상태', type: 'select', options: [] }).success).toBe(false);
    expect(customFieldSchema.safeParse({ label: '상태', type: 'select', options: ['a', 'a'] }).success).toBe(false);
    expect(customFieldSchema.safeParse({ label: '메모', type: 'text', options: ['a'] }).success).toBe(false);
  });

  const fields: CustomField[] = [
    { key: 'f_t', label: '제목', type: 'text', required: true, options: [] },
    { key: 'f_n', label: '점수', type: 'number', required: false, options: [] },
    { key: 'f_d', label: '날짜', type: 'date', required: false, options: [] },
    { key: 'f_c', label: '완료', type: 'checkbox', required: false, options: [] },
    { key: 'f_s', label: '상태', type: 'select', required: false, options: ['읽는 중', '다 읽음'] },
  ];

  it('기록 검증: 값을 정리하고 모르는 칸은 버린다', () => {
    const r = validateCustomRecord(fields, { f_t: '  책  ', f_n: 4.5, f_s: '다 읽음', unknown: 'x' });
    expect(r).toEqual({ data: { f_t: '책', f_n: 4.5, f_d: null, f_c: false, f_s: '다 읽음' } });
  });

  it('기록 검증: 필수 누락·종류 불일치·없는 선택지·잘못된 날짜 거절', () => {
    expect(validateCustomRecord(fields, { f_t: '' })).toHaveProperty('error');
    expect(validateCustomRecord(fields, { f_t: 'a', f_n: '5' })).toHaveProperty('error');
    expect(validateCustomRecord(fields, { f_t: 'a', f_s: '안 읽음' })).toHaveProperty('error');
    expect(validateCustomRecord(fields, { f_t: 'a', f_d: '2026-13-40' })).toHaveProperty('error');
    expect(validateCustomRecord(fields, { f_t: 'a', f_c: 'yes' })).toHaveProperty('error');
  });

  it('기록 제목은 첫 글 칸', () => {
    expect(customRecordTitle(fields, { f_t: '책' })).toBe('책');
    expect(customRecordTitle(fields, { f_t: null })).toBe('(제목 없음)');
  });
});

describe('Phase 6 실시간 범위', () => {
  it('자동차·문서·나만의 모듈 action을 모듈 범위로 바꾼다', () => {
    expect(liveScopeOfAction('vehicle.log_created')).toBe('vehicle');
    expect(liveScopeOfAction('document.version_uploaded')).toBe('documents');
    expect(liveScopeOfAction('custom.record_created')).toBe('custom');
  });
});
