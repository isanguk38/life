// 학습 데이터 생성: data/*.txt (직접 작성) → src/generated/dictionary.ts + data/generated/{train,val,test,notifications}.jsonl
// 결과가 매번 같도록 고정 시드 난수를 쓴다. 실제 사용자 데이터는 쓰지 않는다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LABELS = ['식비', '장보기', '생활용품', '주거·관리비', '교통', '통신', '의료', '문화·여가', '기타'];
const SEED = 20261211;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const lines = (file) =>
  readFileSync(join(root, 'data', file), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

/* ───── 원본 읽기·검증 ───── */
const brands = lines('brands.txt').map((l, i) => {
  const [label, conf, names] = l.split('|');
  if (!LABELS.includes(label) || !['H', 'L'].includes(conf) || !names) throw new Error(`brands.txt ${i + 1}: ${l}`);
  return { id: i, label, conf, aliases: names.split(',').map((s) => s.trim()).filter(Boolean) };
});
const keywords = Object.fromEntries(LABELS.map((l) => [l, []]));
for (const l of lines('keywords.txt')) {
  const [label, words] = l.split('|');
  if (!LABELS.includes(label)) throw new Error(`keywords.txt: ${l}`);
  keywords[label].push(...words.split(',').map((s) => s.trim()).filter(Boolean));
}
const prefixes = lines('prefixes.txt');

/* ───── 분리: 브랜드는 라벨별로, 접두어는 전체에서 70/15/15 ───── */
function split3(items) {
  const s = shuffle(items);
  const a = Math.round(s.length * 0.7);
  const b = Math.round(s.length * 0.85);
  return { train: s.slice(0, a), val: s.slice(a, b), test: s.slice(b) };
}
const brandSplit = { train: [], val: [], test: [] };
for (const label of LABELS) {
  const sp = split3(brands.filter((b) => b.label === label));
  for (const k of Object.keys(brandSplit)) brandSplit[k].push(...sp[k]);
}
const prefixSplit = split3(prefixes);

/* ───── 합성 상호 ───── */
const PG = ['네이버페이', '카카오페이', 'KCP', '토스페이먼츠', '이니시스'];
const BRANCH = ['점', '역점', '지점'];
function brandVariants(alias, pfx) {
  const out = new Set([alias, `${alias} ${pick(pfx)}${pick(BRANCH)}`, `${alias} ${pick(pfx)}${pick(BRANCH)}`, `(주)${alias}`, `${pick(PG)} ${alias}`, alias.replace(/\s/g, '')]);
  if (/[A-Za-z]/.test(alias)) {
    out.add(alias.toUpperCase());
    out.add(alias.toLowerCase());
  }
  return [...out];
}
function genericName(label, pfx) {
  const kw = pick(keywords[label]);
  const head = rand() < 0.2 ? `${pick(pfx)}${pick(pfx)}` : pick(pfx);
  let name = `${head}${rand() < 0.65 ? '' : ' '}${kw}`;
  if (rand() < 0.25) name += ` ${pick(pfx)}${pick(BRANCH)}`;
  return name;
}
const GENERIC_PER_LABEL = { train: 3000, val: 300, test: 300 };
const sets = {};
for (const part of ['train', 'val', 'test']) {
  const rows = [];
  for (const b of brandSplit[part]) for (const a of b.aliases) for (const text of brandVariants(a, prefixSplit[part])) rows.push({ text, label: b.label, kind: 'brand', brand: b.id });
  for (const label of LABELS) {
    const seen = new Set();
    let guard = 0;
    while (seen.size < GENERIC_PER_LABEL[part] && guard++ < GENERIC_PER_LABEL[part] * 20) seen.add(genericName(label, prefixSplit[part]));
    for (const text of seen) rows.push({ text, label, kind: 'generic' });
  }
  sets[part] = shuffle(rows);
}

/* ───── 알림 문형 (평가용 결제한 곳·사람 이름으로 채움) ───── */
const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임'];
const GIVEN = ['민수', '서연', '지훈', '하은', '도윤', '지우', '현우', '수빈', '예준', '유진'];
const amount = () => (Math.floor(rand() * 2000) * 100 + 1000).toLocaleString('en-US');
const pad = (n) => String(n).padStart(2, '0');
const testMerchants = [...brandSplit.test.flatMap((b) => b.aliases), ...sets.test.filter((r) => r.kind === 'generic').map((r) => r.text)];
const notifications = [];
for (const l of lines('notifications.txt')) {
  const [app, title, body] = l.split('|').length === 3 ? l.split('|') : [l.split('|')[0], l.split('|')[1], l.split('|').slice(2).join('|')];
  for (let i = 0; i < 40; i++) {
    const person = `${pick(SURNAMES)}${pick(GIVEN)}`;
    const merchant = body.includes('{P}') ? person : pick(testMerchants);
    const masked = `${pick(SURNAMES)}*${pick(GIVEN)[1]}`;
    const text = body
      .replaceAll('\\n', '\n')
      .replaceAll('{M}', merchant)
      .replaceAll('{P}', person)
      .replaceAll('{A}', amount())
      .replaceAll('{B}', amount())
      .replaceAll('{N}', masked)
      .replaceAll('{C}', String(Math.floor(rand() * 9000) + 1000))
      .replaceAll('{D}', `${pad(Math.floor(rand() * 12) + 1)}/${pad(Math.floor(rand() * 28) + 1)}`)
      .replaceAll('{T}', `${pad(Math.floor(rand() * 24))}:${pad(Math.floor(rand() * 60))}`);
    notifications.push({ app, title, text, merchant, template: body });
  }
}

/* ───── 쓰기 ───── */
const gen = join(root, 'data', 'generated');
mkdirSync(gen, { recursive: true });
for (const [part, rows] of Object.entries(sets)) writeFileSync(join(gen, `${part}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n'));
writeFileSync(join(gen, 'notifications.jsonl'), notifications.map((r) => JSON.stringify(r)).join('\n'));
writeFileSync(
  join(gen, 'split.json'),
  JSON.stringify({ trainBrands: brandSplit.train.map((b) => b.id), valBrands: brandSplit.val.map((b) => b.id), testBrands: brandSplit.test.map((b) => b.id) }),
);

const dictRows = brands.flatMap((b) => b.aliases.map((a) => [a, b.label, b.conf]));
mkdirSync(join(root, 'src', 'generated'), { recursive: true });
writeFileSync(
  join(root, 'src', 'generated', 'dictionary.ts'),
  `// 생성 파일: scripts/build-data.mjs (원본 data/brands.txt). 직접 고치지 않는다.\nimport type { DictionaryRow } from '../dictionary';\n\nexport const DICTIONARY_ROWS: readonly DictionaryRow[] = ${JSON.stringify(dictRows)};\n`,
);
const modelFile = join(root, 'src', 'generated', 'model.ts');
if (!existsSync(modelFile)) {
  writeFileSync(
    modelFile,
    `// 생성 파일: scripts/train.mjs. 아직 학습 전 자리표시.\nimport type { LinearModel } from '../model';\n\nexport const MODEL: LinearModel = ${JSON.stringify({ version: 'untrained', labels: LABELS, temperature: 1, bias: LABELS.map(() => 0), weights: {} })};\n`,
  );
}

const count = (rows, kind) => rows.filter((r) => r.kind === kind).length;
console.log(`brands ${brands.length} (aliases ${dictRows.length}), keywords ${Object.values(keywords).flat().length}, prefixes ${prefixes.length}`);
for (const [part, rows] of Object.entries(sets)) console.log(`${part}: ${rows.length} (brand ${count(rows, 'brand')}, generic ${count(rows, 'generic')})`);
console.log(`notifications: ${notifications.length}`);
