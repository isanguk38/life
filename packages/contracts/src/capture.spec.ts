import { captureItemSchema, enrollDeviceSchema, maskSensitiveNumbers, parsePaymentNotification } from './capture';

describe('parsePaymentNotification', () => {
  it('카드 승인 알림 → 지출 금액', () => {
    const r = parsePaymentNotification('신한카드 승인', '신한카드(1234) 승인 이*욱 12,500원 일시불 12/10 13:05 스타벅스 누적 1,234,000원');
    expect(r).toEqual({ ignore: false, amount: 12500, kind: 'EXPENSE', isCancel: false });
  });

  it('잔액보다 거래 금액을 먼저 잡는다', () => {
    const r = parsePaymentNotification(null, '[KB] 12/10 출금 잔액 350,000원 출금액 30,000원');
    expect(r.amount).toBe(30000);
    expect(r.kind).toBe('EXPENSE');
  });

  it('입금 알림 → 수입', () => {
    const r = parsePaymentNotification('입금', '카카오뱅크 홍길동님이 50,000원을 입금했어요');
    expect(r).toMatchObject({ amount: 50000, kind: 'INCOME', isCancel: false });
  });

  it('₩ 표기 금액', () => {
    expect(parsePaymentNotification('결제 완료', '₩8,900 결제되었습니다').amount).toBe(8900);
  });

  it('취소·환불은 수입 + isCancel', () => {
    const r = parsePaymentNotification('승인취소', '현대카드 승인취소 23,000원');
    expect(r).toMatchObject({ amount: 23000, kind: 'INCOME', isCancel: true });
  });

  it('입금·출금 단어가 함께 있으면 지출로 둔다 (사람이 확인)', () => {
    expect(parsePaymentNotification(null, '이체 완료: 김철수님에게 10,000원 송금, 입금 예정').kind).toBe('EXPENSE');
  });

  it('인증번호 알림은 수집하지 않는다', () => {
    expect(parsePaymentNotification('[Web발신]', '인증번호 [123456]을 입력하세요').ignore).toBe(true);
  });

  it('금액이 없으면 null', () => {
    expect(parsePaymentNotification('토스', '이번 달 소비 리포트가 도착했어요').amount).toBeNull();
  });

  it('비정상적으로 큰 금액은 null', () => {
    expect(parsePaymentNotification(null, '9,999,999,999,999원 결제').amount).toBeNull();
  });
});

describe('maskSensitiveNumbers', () => {
  it('카드번호를 끝 4자리만 남긴다', () => {
    expect(maskSensitiveNumbers('카드 1234-5678-9012-3456 승인')).toBe('카드 ****-****-****-3456 승인');
  });
  it('계좌번호', () => {
    expect(maskSensitiveNumbers('110-123-456789 입금')).toBe('***-***-**6789 입금');
  });
  it('쉼표 금액·짧은 숫자는 그대로', () => {
    const s = '12,500원 12/10 13:05 (1234)';
    expect(maskSensitiveNumbers(s)).toBe(s);
  });
  it('이미 가려진 번호도 끝 4자리 외에는 가린다', () => {
    expect(maskSensitiveNumbers('5310-12**-****-4321')).toBe('****-****-****-4321');
  });
});

describe('스키마', () => {
  it('등록 코드는 대문자로 정규화하고 혼동 문자를 거부한다', () => {
    expect(enrollDeviceSchema.parse({ code: 'abcd2345', deviceName: '내 폰' }).code).toBe('ABCD2345');
    expect(enrollDeviceSchema.safeParse({ code: 'ABCD0000', deviceName: '내 폰' }).success).toBe(false);
  });
  it('수집 항목 검증', () => {
    const ok = captureItemSchema.safeParse({
      dedupKey: 'com.shinhan.sbanking_1733800000000_ab12cd34',
      packageName: 'com.shinhan.sbanking',
      appName: '신한 SOL',
      text: '12,000원 승인',
      postedAt: '2026-12-10T04:05:00.000Z',
    });
    expect(ok.success).toBe(true);
    expect(captureItemSchema.safeParse({ dedupKey: 'x', packageName: 'a', appName: 'a', text: 'a', postedAt: 'now' }).success).toBe(false);
  });
});
