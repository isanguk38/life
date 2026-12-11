/**
 * 정규화된 상호명 → 특징 문자열 목록 (학습 스크립트와 실행 시 같은 함수를 쓴다).
 * - 글자 1~3-gram (앞뒤 표시 ^ $, 공백은 _): "행복약국" → "약국$" 같은 업종 끝말을 잡는다
 * - 단어: 띄어 쓴 단어 전체
 * - 끝 2·3글자: 공백을 뺀 이름의 끝 (업종 단어가 붙어 쓰인 경우)
 */
export function featurize(normalized: string): string[] {
  const out = new Set<string>();
  const padded = `^${normalized.replace(/ /g, '_')}$`;
  const chars = Array.from(padded);
  for (let n = 1; n <= 3; n++) {
    for (let i = 0; i + n <= chars.length; i++) {
      const g = chars.slice(i, i + n).join('');
      if (g === '^' || g === '$') continue;
      out.add(`g:${g}`);
    }
  }
  for (const w of normalized.split(' ')) if (w) out.add(`w:${w}`);
  const compact = Array.from(normalized.replace(/ /g, ''));
  if (compact.length >= 2) out.add(`s2:${compact.slice(-2).join('')}`);
  if (compact.length >= 3) out.add(`s3:${compact.slice(-3).join('')}`);
  return [...out];
}
