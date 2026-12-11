/**
 * 결제 알림 본문에서 결제한 곳(입출금이면 상대방)을 뽑는다. 금융사별 규칙 대신 공통 규칙:
 * 금액·날짜·시각·가린 이름·카드번호·금융사 이름·결제 단어를 지우고 남은 글자를 결제한 곳으로 본다.
 * - 시각(13:05)이 있으면 그 뒤를 먼저 본다 (카드 승인 알림은 대부분 "… 날짜 시각 가게 누적…" 순서)
 * - 없거나 시각 뒤가 비면 줄마다 지우고 남은 첫 줄을 쓴다
 * 확실하지 않으면 null (사람이 입력).
 */
const ISSUERS = 'KB국민|국민|신한|현대|삼성|롯데|하나|우리|NH농협|농협|NH|BC|비씨|IBK|기업|씨티|SC제일|카카오뱅크|토스뱅크|케이뱅크|KB';
const ISSUER_WITH_SUFFIX_RE = new RegExp(`(${ISSUERS})\\s*(체크카드|카드|체크|은행|뱅크)`, 'gi');
const ISSUER_TOKEN_RE = new RegExp(`^(${ISSUERS})$`, 'i');
const TIME_RE = /\d{1,2}:\d{2}(?::\d{2})?/g;
const REMOVE_RES: RegExp[] = [
  /\[[^\]]*\]/g, // [신한카드], [KB]
  /(총\s*누적|누적|잔액|이용\s*가능\s*금액|이용가능|한도|남은\s*금액)\s*[:：]?\s*-?[\d,]+\s*원?/g,
  /\([^)]*(\d|일시불|할부)[^)]*\)/g, // (1234), (일시불)
  /-?[\d,]+\s*원(을|이|은|이에요)?/g,
  /\d{1,3}(,\d{3})+/g,
  /\d{1,2}월\s*\d{1,2}일/g,
  /\d{2,4}[/.-]\d{1,2}([/.-]\d{1,2})?/g,
  TIME_RE,
  /[가-힣A-Za-z]\*+[가-힣A-Za-z*]*/g, // 홍*동
  /[\d*]{3,}/g, // 카드·계좌번호 (가려진 것 포함)
  /\d+\s*개월/g,
];
const WORD_RE =
  /(일시불|할부|승인취소|승인|결제\s*완료|결제했어요|결제되었습니다|결제됐어요|결제|사용했어요|사용|완료|취소|환불|출금|입금|이체|송금|자동이체|보냈어요|받았어요|해외|체크|신용|되었습니다|했습니다|했어요|알림|거래)/g;
/** 금융사·결제 앱 이름처럼 보이는 단어 ("예시카드", "삼성페이", "OO뱅크")는 결제한 곳이 아니다 */
const PAYMENT_APP_TOKEN_RE = /(카드|체크카드|페이|pay|뱅크|은행|뱅킹)$/i;
const STOP_TOKENS = new Set(['을', '를', '이', '가', '은', '는', '의', '로', '으로', '님', '님이', '님께서', '원', '총', '잔액', '누적', '·', '|', '-', ':', '/']);

function cleanSegment(segment: string): string {
  let s = segment.replace(ISSUER_WITH_SUFFIX_RE, ' ');
  for (const re of REMOVE_RES) s = s.replace(re, ' ');
  s = s.replace(WORD_RE, ' ').replace(/[|·:/,]+/g, ' ');
  const tokens = s
    .split(/\s+/)
    .map((t) => t.replace(/(에서|님이|님께서|님)$/, '').trim())
    .filter(
      (t) =>
        t &&
        !STOP_TOKENS.has(t) &&
        !ISSUER_TOKEN_RE.test(t) &&
        !PAYMENT_APP_TOKEN_RE.test(t) &&
        !/^[A-Za-z]$/.test(t) &&
        !/^\d+$/.test(t),
    );
  return tokens.join(' ').trim();
}

function valid(name: string): boolean {
  const letters = name.replace(/[^가-힣A-Za-z]/g, '');
  return letters.length >= 2 && name.length <= 40;
}

function firstValid(lines: string[]): string | null {
  for (const line of lines) {
    const c = cleanSegment(line);
    if (valid(c)) return c;
  }
  return null;
}

export function extractMerchant(text: string): string | null {
  const body = text.normalize('NFKC').replace(/\r/g, '');
  const times = [...body.matchAll(TIME_RE)];
  const last = times[times.length - 1];
  if (last?.index !== undefined) {
    const after = firstValid(body.slice(last.index + last[0].length).split('\n'));
    if (after) return after;
  }
  return firstValid(body.split('\n'));
}
