import { featurize } from './features';

/** 다항 로지스틱 회귀(softmax) 가중치. scripts/train.mjs가 만든다 */
export interface LinearModel {
  version: string;
  labels: readonly string[];
  /** 온도 보정 (검증셋으로 맞춤). 확률 = softmax(logit / temperature) */
  temperature: number;
  bias: readonly number[];
  weights: Readonly<Record<string, readonly number[]>>;
}

export interface Prediction {
  label: string;
  probability: number;
  /** 라벨별 확률 (labels 순서) */
  probabilities: number[];
}

export function predict(model: LinearModel, normalized: string): Prediction | null {
  if (!normalized) return null;
  const k = model.labels.length;
  const logits = [...model.bias];
  let known = 0;
  for (const f of featurize(normalized)) {
    const w = model.weights[f];
    if (!w) continue;
    known++;
    for (let c = 0; c < k; c++) logits[c]! += w[c]!;
  }
  if (known === 0) return null;
  const scaled = logits.map((v) => v / model.temperature);
  const max = Math.max(...scaled);
  const exp = scaled.map((v) => Math.exp(v - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  const probabilities = exp.map((v) => v / sum);
  let best = 0;
  for (let c = 1; c < k; c++) if (probabilities[c]! > probabilities[best]!) best = c;
  return { label: model.labels[best]!, probability: probabilities[best]!, probabilities };
}
