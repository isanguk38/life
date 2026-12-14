'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * 작은 단일 계열 차트 (dataviz 규칙): 한 계열이라 범례 없음, 2px 선·4px 둥근 막대 끝, 표면색 2px 간격,
 * 텍스트는 글자 토큰, 모든 마크에 호버 툴팁. 색은 --accent (라이트·다크 각각 고른 단계).
 */

export interface SeriesPoint {
  label: string;
  value: number;
}

/** 추세 스파크라인: 2px 선 + 마지막 점. 마우스를 올리면 가장 가까운 날의 값 */
export function Sparkline({
  points,
  format,
  height = 40,
  className,
  ariaLabel,
}: {
  points: SeriesPoint[];
  format: (v: number) => string;
  height?: number;
  className?: string;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 160;
  const pad = 4;
  if (points.length === 0) return <div style={{ height }} className={cn('text-[12px] text-fg-subtle', className)} aria-label={ariaLabel} />;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => (points.length === 1 ? width / 2 : pad + (i * (width - pad * 2)) / (points.length - 1));
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const last = points.length - 1;
  const active = hover ?? null;

  return (
    <div className={cn('relative', className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="block h-10 w-full overflow-visible"
        role="img"
        aria-label={ariaLabel}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const rx = ((e.clientX - rect.left) / rect.width) * width;
          let best = 0;
          points.forEach((_, i) => {
            if (Math.abs(x(i) - rx) < Math.abs(x(best) - rx)) best = i;
          });
          setHover(best);
        }}
      >
        <path d={d} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {active !== null && <line x1={x(active)} x2={x(active)} y1={0} y2={height} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        <circle cx={x(active ?? last)} cy={y(points[active ?? last]!.value)} r={3.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      {active !== null && (
        <div
          className={cn(
            'pointer-events-none absolute -top-8 z-10 whitespace-nowrap rounded-md border border-border bg-surface px-2 py-1 text-[12px] shadow-sm',
            x(active) < width / 3 ? '' : x(active) > (width * 2) / 3 ? '-translate-x-full' : '-translate-x-1/2',
          )}
          style={{ left: `${(x(active) / width) * 100}%` }}
        >
          <span className="text-fg-muted">{points[active]!.label}</span> <span className="font-medium tabular">{format(points[active]!.value)}</span>
        </div>
      )}
    </div>
  );
}

/** 월별 합계 막대 (한 계열). 툴팁에 내역을 보여 준다 */
export function MonthBars({
  bars,
  format,
  detail,
  ariaLabel,
}: {
  bars: { label: string; value: number }[];
  format: (v: number) => string;
  /** 툴팁 추가 줄 (예: 주유 3만 원 · 정비 0원) */
  detail?: (index: number) => string | null;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const max = Math.max(...bars.map((b) => b.value), 1);
  const height = 120;

  return (
    <div className="relative" role="img" aria-label={ariaLabel} aria-describedby={`${id}-sr`}>
      <div className="flex items-end gap-[2px]" style={{ height }} onMouseLeave={() => setHover(null)}>
        {bars.map((b, i) => (
          <button
            key={b.label}
            type="button"
            className="group relative flex h-full flex-1 items-end focus-visible:outline-2 focus-visible:outline-accent"
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            aria-label={`${b.label} ${format(b.value)}`}
          >
            <span
              className={cn('block w-full rounded-t-[4px] bg-accent transition-opacity', hover !== null && hover !== i && 'opacity-50', b.value === 0 && 'bg-transparent')}
              style={{ height: b.value === 0 ? 0 : Math.max(2, (b.value / max) * height) }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1 flex border-t border-border pt-1 text-[11px] text-fg-subtle">
        {bars.map((b, i) => (
          <span key={b.label} className="flex-1 text-center tabular">
            {i % 3 === 0 || i === bars.length - 1 ? b.label : ''}
          </span>
        ))}
      </div>
      {hover !== null && (
        <div
          className={cn(
            'pointer-events-none absolute -top-2 z-10 -translate-y-full whitespace-nowrap rounded-md border border-border bg-surface px-2 py-1 text-[12px] shadow-sm',
            // 막대 위에 띄우되 양 끝에서는 차트 밖으로 넘치지 않게
            hover < bars.length / 3 ? '' : hover > (bars.length * 2) / 3 ? '-translate-x-full' : '-translate-x-1/2',
          )}
          style={{ left: `${((hover + (hover < bars.length / 3 ? 0 : hover > (bars.length * 2) / 3 ? 1 : 0.5)) / bars.length) * 100}%` }}
        >
          <div>
            <span className="text-fg-muted">{bars[hover]!.label}</span> <span className="font-medium tabular">{format(bars[hover]!.value)}</span>
          </div>
          {detail?.(hover) && <div className="text-fg-muted">{detail(hover)}</div>}
        </div>
      )}
      <p id={`${id}-sr`} className="sr-only">
        {bars.map((b) => `${b.label} ${format(b.value)}`).join(', ')}
      </p>
    </div>
  );
}
