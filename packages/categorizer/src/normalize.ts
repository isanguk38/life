/** 결제 대행사(PG)·간편결제 접두어: 실제 가게 이름 앞에 붙어 오는 경우가 많다 */
const PG_PREFIX_RE =
  /^(네이버페이|naverpay|npay|카카오페이|kakaopay|토스페이먼츠|토스페이|토스|tosspayments|kcp|kicc|nice|나이스페이|이니시스|inicis|kg이니시스|다날|danal|페이코|payco|한국정보통신|스마트로|ksnet)\s*[*_:\-·|]?\s*/i;
const CORP_RE = /\(주\)|㈜|주식회사|\(유\)|유한회사|\(사\)|\(재\)|co\.,?\s*ltd\.?|inc\.?|corp\.?/gi;
/** "강남역점", "본점", "2호점", "서초지점" 같은 지점 표기 (가게 이름 뒤 별도 단어일 때만) */
const BRANCH_RE = /^([가-힣A-Za-z0-9]{1,12}(역점|지점|호점|점)|본점|직영점)$/;

/**
 * 비교·학습용 정규화. 원래 이름은 그대로 저장하고 이 결과는 분류에만 쓴다.
 * NFKC → 법인 표기·PG 접두어 제거 → 지점 단어 제거 → 소문자 → 기호를 공백으로.
 */
export function normalizeMerchant(raw: string): string {
  let s = raw.normalize('NFKC').replace(CORP_RE, ' ').trim();
  for (let i = 0; i < 2; i++) s = s.replace(PG_PREFIX_RE, '').trim();
  s = s
    .toLowerCase()
    .replace(/[^0-9a-z가-힣&+'%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = s.split(' ').filter(Boolean);
  while (tokens.length > 1 && BRANCH_RE.test(tokens[tokens.length - 1]!)) tokens.pop();
  return tokens.join(' ');
}
