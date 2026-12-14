/**
 * Prometheus 텍스트 형식 (v0.0.4) 만들기. 외부 라이브러리 없이 필요한 counter·gauge·histogram만.
 * 프레임워크 없는 순수 함수 — 단위 테스트 대상.
 */
export type Labels = Record<string, string>;

export const DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

export function labelKey(labels: Labels): string {
  const keys = Object.keys(labels).sort();
  return keys.length ? `{${keys.map((k) => `${k}="${esc(labels[k]!)}"`).join(',')}}` : '';
}

export interface MetricFamily {
  name: string;
  help: string;
  type: 'counter' | 'gauge' | 'histogram';
  samples: { suffix?: string; labels: Labels; value: number }[];
}

export function renderPrometheus(families: MetricFamily[]): string {
  const lines: string[] = [];
  for (const f of families) {
    lines.push(`# HELP ${f.name} ${f.help.replace(/\n/g, ' ')}`, `# TYPE ${f.name} ${f.type}`);
    for (const s of f.samples) lines.push(`${f.name}${s.suffix ?? ''}${labelKey(s.labels)} ${Number.isFinite(s.value) ? s.value : 0}`);
  }
  return `${lines.join('\n')}\n`;
}

/** 누적 히스토그램 (버킷별 누적 개수 + sum + count) */
export class Histogram {
  private readonly series = new Map<string, { labels: Labels; buckets: number[]; sum: number; count: number }>();
  constructor(private readonly bounds: number[] = DURATION_BUCKETS) {}

  observe(labels: Labels, value: number): void {
    const key = labelKey(labels);
    let s = this.series.get(key);
    if (!s) {
      s = { labels, buckets: this.bounds.map(() => 0), sum: 0, count: 0 };
      this.series.set(key, s);
    }
    this.bounds.forEach((b, i) => {
      if (value <= b) s!.buckets[i]!++;
    });
    s.sum += value;
    s.count++;
  }

  samples(): MetricFamily['samples'] {
    const out: MetricFamily['samples'] = [];
    for (const s of this.series.values()) {
      this.bounds.forEach((b, i) => out.push({ suffix: '_bucket', labels: { ...s.labels, le: String(b) }, value: s.buckets[i]! }));
      out.push({ suffix: '_bucket', labels: { ...s.labels, le: '+Inf' }, value: s.count });
      out.push({ suffix: '_sum', labels: s.labels, value: Number(s.sum.toFixed(6)) });
      out.push({ suffix: '_count', labels: s.labels, value: s.count });
    }
    return out;
  }
}

export class Counter {
  private readonly series = new Map<string, { labels: Labels; value: number }>();
  inc(labels: Labels, by = 1): void {
    const key = labelKey(labels);
    const s = this.series.get(key);
    if (s) s.value += by;
    else this.series.set(key, { labels, value: by });
  }
  samples(): MetricFamily['samples'] {
    return [...this.series.values()].map((s) => ({ labels: s.labels, value: s.value }));
  }
}

/** 경로의 id·숫자를 :id로 바꿔 라벨 수가 늘지 않게 한다 (라우트를 못 찾은 요청용) */
export function normalizePath(path: string): string {
  return path
    .split('?')[0]!
    .split('/')
    .map((seg) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) || /^\d+$/.test(seg) ? ':id' : seg))
    .join('/');
}
