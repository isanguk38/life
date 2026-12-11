import { AUTO_CONFIRM_THRESHOLD, defaultCategorizer, guessIncomeLabel, shouldAutoConfirm } from './categorize';
import { Dictionary } from './dictionary';
import { extractMerchant } from './extract';
import { EXPENSE_LABELS } from './labels';
import { MODEL } from './generated/model';
import { normalizeMerchant } from './normalize';

describe('normalizeMerchant', () => {
  it('removes corporate marks, PG prefixes and branch words', () => {
    expect(normalizeMerchant('(주)스타벅스코리아 강남역점')).toBe('스타벅스코리아');
    expect(normalizeMerchant('네이버페이 * 행복약국')).toBe('행복약국');
    expect(normalizeMerchant('KCP 쿠팡(주)')).toBe('쿠팡');
    expect(normalizeMerchant('STARBUCKS')).toBe('starbucks');
    // 한 단어뿐이면 "…점"이어도 지우지 않는다 (이름 자체일 수 있음)
    expect(normalizeMerchant('정육점')).toBe('정육점');
  });
});

describe('Dictionary', () => {
  const dict = new Dictionary([
    ['KT', '통신', 'H'],
    ['공차', '식비', 'H'],
    ['스타벅스', '식비', 'H'],
    ['쿠팡', '생활용품', 'L'],
  ]);

  it('matches long Korean names anywhere, short or Latin names only as whole words', () => {
    expect(dict.lookup('스타벅스 강남역점')?.label).toBe('식비');
    expect(dict.lookup('(주)스타벅스코리아')?.label).toBe('식비');
    expect(dict.lookup('KT')?.label).toBe('통신');
    expect(dict.lookup('KTX 서울역')).toBeNull();
    expect(dict.lookup('공차 홍대점')?.label).toBe('식비');
    expect(dict.lookup('공차장')).toBeNull();
  });

  it('keeps low-confidence brands as suggestions only', () => {
    const g = defaultCategorizer().guess('쿠팡');
    expect(g).toMatchObject({ label: '생활용품', source: 'DICTIONARY' });
    expect(shouldAutoConfirm(g!)).toBe(false);
  });
});

describe('Categorizer (trained model + full dictionary)', () => {
  const c = defaultCategorizer();

  it('model has one weight column per label', () => {
    expect(MODEL.labels).toEqual([...EXPENSE_LABELS]);
    expect(MODEL.version).not.toBe('untrained');
    for (const w of Object.values(MODEL.weights).slice(0, 50)) expect(w).toHaveLength(EXPENSE_LABELS.length);
  });

  it.each([
    ['스타벅스 역삼역점', '식비', 'DICTIONARY'],
    ['이마트 성수점', '장보기', 'DICTIONARY'],
    ['카카오T', '교통', 'DICTIONARY'],
    ['SK텔레콤', '통신', 'DICTIONARY'],
    ['넷플릭스', '문화·여가', 'DICTIONARY'],
  ])('known brand %s → %s', (merchant, label, source) => {
    expect(c.guess(merchant)).toMatchObject({ label, source });
  });

  // 사전에 없는 동네 가게: 업종 끝말로 모델이 맞힌다
  it.each([
    ['새솔약국', '의료'],
    ['다온이비인후과의원', '의료'],
    ['청기와정육점', '장보기'],
    ['소담칼국수', '식비'],
    ['늘찬셀프주유소', '교통'],
    ['미래영어학원', '기타'],
    ['별하노래연습장', '문화·여가'],
  ])('unknown shop %s → %s', (merchant, label) => {
    const g = c.guess(merchant);
    expect(g).toMatchObject({ label, source: 'MODEL' });
  });

  it('never auto-confirms model guesses for names without Korean letters', () => {
    const g = c.guess('ZXQ TRADING');
    if (g) {
      expect(g.source).toBe('MODEL');
      expect(g.confidence).toBeLessThan(AUTO_CONFIRM_THRESHOLD.MODEL);
      expect(shouldAutoConfirm(g)).toBe(false);
    }
  });

  it('returns null for empty merchants', () => {
    expect(c.guess('')).toBeNull();
    expect(c.guess(null)).toBeNull();
  });

  it('guesses salary for income only by keyword', () => {
    expect(guessIncomeLabel('(주)라이프 급여 3,000,000원 입금')).toBe('급여');
    expect(guessIncomeLabel('김민수 50,000원 입금')).toBeNull();
  });
});

describe('extractMerchant (synthetic notification formats)', () => {
  it.each([
    ['신한카드(1234)승인 홍*동 12,000원(일시불)12/11 13:05 스타벅스 강남역점 누적1,234,000원', '스타벅스 강남역점'],
    ['KB국민카드1234승인\n홍*동\n8,500원 일시불\n12/11 09:12\n김밥천국 역삼점\n누적 320,000원', '김밥천국 역삼점'],
    ['현대카드 M 승인\n김*수\n45,000원 일시불\n12/11 19:40\n이마트 성수점\n누적 1,000,000원', '이마트 성수점'],
    ['[삼성카드] 12/11 08:15 카카오T 15,300원 일시불 승인', '카카오T'],
    ['GS25 역삼점에서 3,200원 결제했어요', 'GS25 역삼점'],
    ['12,000원 결제 | 올리브영 홍대점', '올리브영 홍대점'],
    ['[KB]12/11 13:05\n123***45\n김민수\n입금\n50,000\n잔액1,250,000', '김민수'],
    ['이서연님이 30,000원을 보냈어요', '이서연'],
  ])('%s', (text, merchant) => {
    expect(extractMerchant(text)).toBe(merchant);
  });

  it('returns null when nothing but amounts and payment words remain', () => {
    expect(extractMerchant('[신한카드] 12/11 13:05 12,000원 승인')).toBeNull();
  });
});
