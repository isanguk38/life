// 분류 모델 학습·평가: data/generated/*.jsonl → src/generated/model.ts + reports/eval.md
// 모델: 글자 n-gram 특징의 다항 로지스틱 회귀 (AdaGrad SGD), 온도 보정은 검증셋으로.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Categorizer, Dictionary, EXPENSE_LABELS, extractMerchant, featurize, normalizeMerchant, predict, AUTO_CONFIRM_THRESHOLD, shouldAutoConfirm } from '../dist/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LABELS = [...EXPENSE_LABELS];
const K = LABELS.length;
const load = (name) => readFileSync(join(root, 'data', 'generated', name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const train = load('train.jsonl');
const val = load('val.jsonl');
const test = load('test.jsonl');
const notifications = load('notifications.jsonl');
const split = JSON.parse(readFileSync(join(root, 'data', 'generated', 'split.json'), 'utf8'));

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

/* ───── 특징 사전 (학습셋에서 2번 이상 나온 것만) ───── */
const featsOf = (text) => featurize(normalizeMerchant(text));
const counts = new Map();
for (const r of train) for (const f of featsOf(r.text)) counts.set(f, (counts.get(f) ?? 0) + 1);
const vocab = [...counts].filter(([, c]) => c >= 2).map(([f]) => f);
const index = new Map(vocab.map((f, i) => [f, i]));
const encode = (rows) => rows.map((r) => ({ x: featsOf(r.text).map((f) => index.get(f)).filter((i) => i !== undefined), y: LABELS.indexOf(r.label) }));
const Xtr = encode(train);

/* ───── 학습 ───── */
const F = vocab.length;
const W = new Float64Array(F * K);
const G = new Float64Array(F * K).fill(1e-8);
const b = new Float64Array(K);
const Gb = new Float64Array(K).fill(1e-8);
const labelCount = LABELS.map((_, c) => Xtr.filter((s) => s.y === c).length);
const classWeight = labelCount.map((n) => Math.min(3, Xtr.length / (K * Math.max(1, n))));
const LR = 0.5;
const L2 = 1e-6;
const EPOCHS = 12;

function logits(x) {
  const z = Array.from(b);
  for (const i of x) for (let c = 0; c < K; c++) z[c] += W[i * K + c];
  return z;
}
function softmax(z, T = 1) {
  const s = z.map((v) => v / T);
  const m = Math.max(...s);
  const e = s.map((v) => Math.exp(v - m));
  const sum = e.reduce((a, v) => a + v, 0);
  return e.map((v) => v / sum);
}
const order = Xtr.map((_, i) => i);
for (let epoch = 0; epoch < EPOCHS; epoch++) {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  let loss = 0;
  for (const n of order) {
    const { x, y } = Xtr[n];
    const p = softmax(logits(x));
    loss -= Math.log(Math.max(p[y], 1e-12));
    const cw = classWeight[y];
    for (let c = 0; c < K; c++) {
      const g = (p[c] - (c === y ? 1 : 0)) * cw;
      Gb[c] += g * g;
      b[c] -= (LR * g) / Math.sqrt(Gb[c]);
      for (const i of x) {
        const k = i * K + c;
        const gw = g + L2 * W[k];
        G[k] += gw * gw;
        W[k] -= (LR * gw) / Math.sqrt(G[k]);
      }
    }
  }
  console.log(`epoch ${epoch + 1}: loss ${(loss / order.length).toFixed(4)}`);
}

/* ───── 가지치기 → 모델 ───── */
const weights = {};
for (let i = 0; i < F; i++) {
  const row = Array.from(W.subarray(i * K, i * K + K));
  if (Math.max(...row.map(Math.abs)) < 0.15) continue;
  weights[vocab[i]] = row.map((v) => Math.round(v * 100) / 100);
}
const bias = Array.from(b).map((v) => Math.round(v * 1000) / 1000);
const draft = { version: '', labels: LABELS, temperature: 1, bias, weights };

/* ───── 온도 보정 (검증셋 NLL 최소) ───── */
function nll(model, rows) {
  let s = 0;
  for (const r of rows) {
    const p = predict(model, normalizeMerchant(r.text));
    s -= Math.log(Math.max(p ? p.probabilities[LABELS.indexOf(r.label)] : 1 / K, 1e-12));
  }
  return s / rows.length;
}
let bestT = 1;
let bestLoss = Infinity;
for (let T = 0.5; T <= 4.0001; T += 0.05) {
  const l = nll({ ...draft, temperature: T }, val);
  if (l < bestLoss) [bestT, bestLoss] = [Math.round(T * 100) / 100, l];
}
const model = { ...draft, temperature: bestT, version: `ngram-softmax-v1-${Object.keys(weights).length}f` };

/* ───── 평가 ───── */
const pct = (a, n) => (n ? `${((100 * a) / n).toFixed(1)}%` : '-');
function evalModel(rows) {
  let ok = 0;
  let hi = 0;
  let hiOk = 0;
  const confusion = LABELS.map(() => LABELS.map(() => 0));
  for (const r of rows) {
    const p = predict(model, normalizeMerchant(r.text));
    const y = LABELS.indexOf(r.label);
    const guess = p ? LABELS.indexOf(p.label) : K - 1;
    confusion[y][guess]++;
    if (guess === y) ok++;
    if (p && p.probability >= AUTO_CONFIRM_THRESHOLD.MODEL) {
      hi++;
      if (guess === y) hiOk++;
    }
  }
  return { n: rows.length, ok, hi, hiOk, confusion };
}
// 전체 흐름 평가: 평가 브랜드는 사전에서 빼고(처음 보는 가게 흉내) 사전 → 모델 순으로 맞춘다
const allBrands = readFileSync(join(root, 'data', 'brands.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const testIds = new Set(split.testBrands);
const dictWithoutTest = allBrands.flatMap((l, i) => {
  if (testIds.has(i)) return [];
  const [label, conf, names] = l.split('|');
  return names.split(',').map((a) => [a.trim(), label, conf]);
});
const pipeline = new Categorizer(new Dictionary(dictWithoutTest), model);
function evalPipeline(rows) {
  let ok = 0;
  let answered = 0;
  let auto = 0;
  let autoOk = 0;
  const bySource = { DICTIONARY: [0, 0], MODEL: [0, 0] };
  for (const r of rows) {
    const g = pipeline.guess(r.text);
    if (!g) continue;
    answered++;
    const good = g.label === r.label;
    if (good) ok++;
    bySource[g.source][0]++;
    if (good) bySource[g.source][1]++;
    if (shouldAutoConfirm(g)) {
      auto++;
      if (good) autoOk++;
    }
  }
  return { n: rows.length, ok, answered, auto, autoOk, bySource };
}
const testBrand = test.filter((r) => r.kind === 'brand');
const testGeneric = test.filter((r) => r.kind === 'generic');
const mBrand = evalModel(testBrand);
const mGeneric = evalModel(testGeneric);
const mAll = evalModel(test);
const pAll = evalPipeline(test);
const pBrand = evalPipeline(testBrand);

let exOk = 0;
const exFail = [];
const byTemplate = new Map();
for (const r of notifications) {
  const got = extractMerchant(r.text);
  const good = got !== null && normalizeMerchant(got) === normalizeMerchant(r.merchant);
  if (good) exOk++;
  else if (exFail.length < 15) exFail.push({ text: r.text.replace(/\n/g, '⏎'), want: r.merchant, got });
  const t = byTemplate.get(r.template) ?? [0, 0];
  t[0]++;
  if (good) t[1]++;
  byTemplate.set(r.template, t);
}

/* ───── 쓰기 ───── */
writeFileSync(
  join(root, 'src', 'generated', 'model.ts'),
  `// 생성 파일: scripts/train.mjs (pnpm --filter @life-os/categorizer train). 직접 고치지 않는다.\n// 평가 결과: reports/eval.md\nimport type { LinearModel } from '../model';\n\nexport const MODEL: LinearModel = ${JSON.stringify(model)};\n`,
);
const confTable = (m) =>
  [`| 정답 \\ 예측 | ${LABELS.join(' | ')} |`, `| --- |${LABELS.map(() => ' ---:').join(' |')} |`, ...m.confusion.map((row, i) => `| ${LABELS[i]} | ${row.join(' | ')} |`)].join('\n');
const report = `# 분류 모델 평가 (자동 생성: scripts/train.mjs)

- 모델: \`${model.version}\` · 특징 ${Object.keys(weights).length}개 (학습 어휘 ${F}개 중 가지치기 후) · 온도 ${model.temperature} · 학습 ${EPOCHS}회
- 데이터: 학습 ${train.length} · 검증 ${val.length} · 평가 ${test.length}줄. **모두 직접 작성·합성한 데이터** (data/LABELING.md). 평가셋 브랜드·접두어는 학습에 없다.
- 자동 확인 기준 확신도: 사전 ${AUTO_CONFIRM_THRESHOLD.DICTIONARY} · 모델 ${AUTO_CONFIRM_THRESHOLD.MODEL} (한글 없는 이름은 모델 결과를 제안만)

## 1. 모델만 (사전 없이)

| 평가셋 | 정확도 | 확신도 ≥ ${AUTO_CONFIRM_THRESHOLD.MODEL} 비율 | 그중 정확도 |
| --- | ---: | ---: | ---: |
| 처음 보는 동네 가게 (접두어 + 업종 단어) | ${pct(mGeneric.ok, mGeneric.n)} | ${pct(mGeneric.hi, mGeneric.n)} | ${pct(mGeneric.hiOk, mGeneric.hi)} |
| 처음 보는 브랜드 | ${pct(mBrand.ok, mBrand.n)} | ${pct(mBrand.hi, mBrand.n)} | ${pct(mBrand.hiOk, mBrand.hi)} |
| 전체 | ${pct(mAll.ok, mAll.n)} | ${pct(mAll.hi, mAll.n)} | ${pct(mAll.hiOk, mAll.hi)} |

처음 보는 브랜드는 이름에 업종 단어가 없으면(예: 외래어 브랜드명) 모델이 알 방법이 없다. 그래서 브랜드는 사전으로 맞추고, 모델은 동네 가게용이다.

## 2. 전체 흐름 (사전 → 모델, 평가 브랜드는 사전에서 뺀 상태)

| 평가셋 | 답한 비율 | 답한 것 중 정확도 | 자동 확인 비율 | 자동 확인 중 틀린 비율 |
| --- | ---: | ---: | ---: | ---: |
| 전체 | ${pct(pAll.answered, pAll.n)} | ${pct(pAll.ok, pAll.answered)} | ${pct(pAll.auto, pAll.n)} | ${pct(pAll.auto - pAll.autoOk, pAll.auto)} |
| 처음 보는 브랜드 | ${pct(pBrand.answered, pBrand.n)} | ${pct(pBrand.ok, pBrand.answered)} | ${pct(pBrand.auto, pBrand.n)} | ${pct(pBrand.auto - pBrand.autoOk, pBrand.auto)} |

출처별(전체): 사전 ${pAll.bySource.DICTIONARY[0]}건 중 ${pct(pAll.bySource.DICTIONARY[1], pAll.bySource.DICTIONARY[0])} 정확, 모델 ${pAll.bySource.MODEL[0]}건 중 ${pct(pAll.bySource.MODEL[1], pAll.bySource.MODEL[0])} 정확.
실제 서비스에서는 사전에 모든 브랜드가 들어 있고, 공간의 기억(사람이 고른 값)이 먼저 적용된다.

## 3. 혼동 행렬 (모델만, 평가셋 전체)

${confTable(mAll)}

## 4. 결제한 곳 추출 (합성 알림 ${notifications.length}건, 형식 ${byTemplate.size}개)

정확도 **${pct(exOk, notifications.length)}**

| 형식 | 정확도 |
| --- | ---: |
${[...byTemplate].map(([t, [n, ok]]) => `| \`${t.replace(/\|/g, '\\|')}\` | ${pct(ok, n)} |`).join('\n')}

${exFail.length ? `틀린 예 (최대 15개):\n\n${exFail.map((f) => `- \`${f.text}\` → 기대 \`${f.want}\`, 결과 \`${f.got}\``).join('\n')}` : '틀린 예 없음.'}

## 5. 한계

- 알림 형식은 알려진 형태를 참고해 직접 만든 것이라 실제 금융사 알림과 다를 수 있다. 실제 알림으로 다시 확인해야 한다 (docs/AI_CATEGORIZATION.md §4).
- 합성 상호는 "접두어 + 업종 단어" 형태라 실제 상호보다 규칙적이다. 실제 정확도는 이보다 낮을 수 있다.
`;
writeFileSync(join(root, 'reports', 'eval.md'), report);
console.log(report.split('## 3.')[0]);
console.log(`extraction ${pct(exOk, notifications.length)}`);
console.log(exFail.slice(0, 10));
