import { Dictionary, type DictionaryHit } from './dictionary';
import { DICTIONARY_ROWS } from './generated/dictionary';
import { MODEL } from './generated/model';
import { predict, type LinearModel } from './model';
import { normalizeMerchant } from './normalize';

export type CategorySource = 'DICTIONARY' | 'MODEL';

export interface CategoryGuess {
  /** 표준 라벨 (기본 카테고리 이름) */
  label: string;
  /** 0~1 */
  confidence: number;
  source: CategorySource;
  /** 근거: 사전이면 맞은 이름, 모델이면 모델 버전 */
  evidence: string;
}

/** 사전 확신도: H는 거의 확실, L은 무엇을 샀는지에 따라 달라 제안만 */
export const DICTIONARY_CONFIDENCE = { H: 0.97, L: 0.6 } as const;
/**
 * 출처별 자동 확인 기준 (reports/eval.md 평가로 정함): 이 확신도 이상이면 사람이 확인하지 않아도 되는 것으로 본다.
 * 모델은 처음 보는 브랜드에서 0.9~0.95 구간에 틀린 예가 있어 0.97로 둔다.
 */
export const AUTO_CONFIRM_THRESHOLD = { DICTIONARY: 0.95, MODEL: 0.97 } as const;
/** 한글이 없는 이름(영문 브랜드 등)은 모델이 업종을 알 단서가 거의 없어 제안까지만 한다 */
export const LATIN_ONLY_MODEL_CAP = 0.8;
/** 이보다 낮은 모델 결과는 버린다 (빈칸이 틀린 제안보다 낫다) */
export const MIN_SUGGEST_CONFIDENCE = 0.5;

export const MODEL_VERSION = MODEL.version;

export class Categorizer {
  constructor(
    private readonly dictionary: Dictionary,
    private readonly model: LinearModel,
  ) {}

  /** 지출 거래의 결제한 곳으로 표준 라벨 추측. 사전 → 모델 순. 모르면 null */
  guess(merchant: string | null | undefined): CategoryGuess | null {
    if (!merchant) return null;
    const hit: DictionaryHit | null = this.dictionary.lookup(merchant);
    if (hit) return { label: hit.label, confidence: DICTIONARY_CONFIDENCE[hit.confidence], source: 'DICTIONARY', evidence: hit.alias };
    const p = predict(this.model, normalizeMerchant(merchant));
    if (!p) return null;
    const confidence = /[가-힣]/.test(merchant) ? p.probability : Math.min(p.probability, LATIN_ONLY_MODEL_CAP);
    if (confidence < MIN_SUGGEST_CONFIDENCE) return null;
    return { label: p.label, confidence, source: 'MODEL', evidence: this.model.version };
  }
}

/** 사람 확인 없이 확정해도 되는 결과인지 */
export function shouldAutoConfirm(guess: CategoryGuess): boolean {
  return guess.confidence >= AUTO_CONFIRM_THRESHOLD[guess.source];
}

let defaultInstance: Categorizer | null = null;
/** 사전·모델을 처음 쓸 때 한 번만 읽는다 */
export function defaultCategorizer(): Categorizer {
  defaultInstance ??= new Categorizer(new Dictionary(DICTIONARY_ROWS), MODEL);
  return defaultInstance;
}

/** 수입은 학습 대상이 아니다. 급여 단어만 규칙으로 맞춘다 (기본 수입 카테고리 "급여") */
export function guessIncomeLabel(text: string): string | null {
  return /급여|월급|상여금|성과급/.test(text) ? '급여' : null;
}
