import { normalizeMerchant } from './normalize';

/** [사전 이름(정규화 전), 라벨, 확신도 H|L]. 만들 때 정규화한다 */
export type DictionaryRow = readonly [alias: string, label: string, confidence: 'H' | 'L'];

export interface DictionaryHit {
  label: string;
  confidence: 'H' | 'L';
  /** 맞은 사전 이름 (근거 표시용) */
  alias: string;
}

/**
 * 사전 찾기. 정규화된 상호 안에서 가장 긴 사전 이름을 찾는다.
 * - 한글 3글자 이상 이름: 상호 안 어디에 있어도 맞음 ("스타벅스 강남역점", "스타벅스코리아")
 * - 그보다 짧거나 영문·숫자 이름: 띄어 쓴 단어와 정확히 같을 때만 ("KT"가 "KTX"에, "공차"가 "공차장"에 맞지 않게)
 */
export class Dictionary {
  private readonly exact = new Map<string, DictionaryRow>();
  private readonly substrings: DictionaryRow[];

  constructor(rows: readonly DictionaryRow[]) {
    const sub: DictionaryRow[] = [];
    for (const raw of rows) {
      const row: DictionaryRow = [normalizeMerchant(raw[0]), raw[1], raw[2]];
      if (!row[0]) continue;
      if (!this.exact.has(row[0])) this.exact.set(row[0], row);
      if (/^[가-힣]{3,}$/.test(row[0].replace(/ /g, ''))) sub.push(row);
    }
    this.substrings = sub.sort((a, b) => b[0].length - a[0].length);
  }

  lookup(raw: string): DictionaryHit | null {
    const name = normalizeMerchant(raw);
    if (!name) return null;
    const whole = this.exact.get(name);
    if (whole) return hit(whole);
    const compact = name.replace(/ /g, '');
    for (const row of this.substrings) {
      if (compact.includes(row[0].replace(/ /g, ''))) return hit(row);
    }
    const tokens = name.split(' ');
    for (let len = tokens.length; len >= 1; len--) {
      for (let i = 0; i + len <= tokens.length; i++) {
        const row = this.exact.get(tokens.slice(i, i + len).join(' '));
        if (row) return hit(row);
      }
    }
    return null;
  }
}

function hit(row: DictionaryRow): DictionaryHit {
  return { label: row[1], confidence: row[2], alias: row[0] };
}
