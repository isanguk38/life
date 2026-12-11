'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { forwardRef, useEffect, useMemo, type InputHTMLAttributes, type ReactNode } from 'react';
import { budgetState, ENTITY_META, expiryState, formatMoney, previousMonth, todayIn, type EntityType } from '@life-os/contracts';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { isApiError } from '@/lib/api';
import { useNow } from '@/lib/hooks';
import { cn } from '@/lib/utils';

export const errMsg = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

/** 모듈 화면 상단: 제목·설명 + 오른쪽 주요 동작 */
export function ModuleHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-title">{title}</h1>
        {description && <p className="mt-0.5 text-[13px] text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Workspace 시간대 기준 오늘 (YYYY-MM-DD) — 자정이 지나면 갱신 */
export function useWorkspaceToday(): string {
  const { workspace } = useWorkspaceContext();
  const now = useNow();
  return useMemo(() => todayIn(workspace.timezone, now), [workspace.timezone, now]);
}

export function Money({ value, className, signed }: { value: number; className?: string; signed?: 'income' | 'expense' }) {
  const { workspace } = useWorkspaceContext();
  const text = formatMoney(value, workspace.currency);
  return (
    <span className={cn('tabular', signed === 'income' && 'text-accent', className)}>
      {signed === 'income' ? '+' : signed === 'expense' ? '−' : ''}
      {text}
    </span>
  );
}

/**
 * 금액 입력 (표시 단위). 값은 문자열로 두고 제출 시 parseMoneyInput으로 최소 화폐 단위 정수로 바꾼다.
 * 입력 중 천 단위 구분 기호를 넣어 읽기 쉽게 한다.
 */
export const MoneyInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onValueChange: (v: string) => void;
}>(({ value, onValueChange, ...props }, ref) => (
  <div className="relative">
    <Input
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.]/g, '');
        const [whole = '', frac] = raw.split('.');
        const grouped = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        onValueChange(frac !== undefined ? `${grouped}.${frac}` : grouped);
      }}
      className="pr-8 text-right tabular"
      {...props}
    />
    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-fg-subtle">원</span>
  </div>
));
MoneyInput.displayName = 'MoneyInput';

/** 최소 화폐 단위 정수 → 입력용 문자열 */
export function moneyToInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  return String(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function ExpiryBadge({ expiresOn, today }: { expiresOn: string | null; today: string }) {
  const { state, daysLeft } = expiryState(expiresOn, today);
  if (state === 'none') return <span className="text-[12px] text-fg-subtle">기한 없음</span>;
  if (state === 'expired') return <Badge tone="danger">{-daysLeft!}일 지남</Badge>;
  if (state === 'today') return <Badge tone="danger">오늘까지</Badge>;
  if (state === 'soon') return <Badge tone="warning">D-{daysLeft}</Badge>;
  return <span className="text-[12px] text-fg-muted tabular">D-{daysLeft}</span>;
}

/** 예산 사용률 막대 */
export function BudgetBar({ expense, budget }: { expense: number; budget: number | null }) {
  const { state, ratio } = budgetState(expense, budget);
  if (state === 'none' || ratio === null) return null;
  const pct = Math.min(100, Math.round(ratio * 100));
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
      aria-label="예산 사용률"
    >
      <div
        className={cn('h-full rounded-full', state === 'exceeded' ? 'bg-danger' : state === 'warning' ? 'bg-warning' : 'bg-accent')}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-');
  return `${y}년 ${Number(m)}월`;
}

export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function MonthSwitcher({ month, onChange, max }: { month: string; onChange: (m: string) => void; max: string }) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label="이전 달" onClick={() => onChange(previousMonth(month))}>
        <ChevronLeft />
      </Button>
      <span className="min-w-24 text-center text-sm font-medium tabular" aria-live="polite">
        {monthLabel(month)}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="다음 달" disabled={month >= max} onClick={() => onChange(nextMonth(month))}>
        <ChevronRight />
      </Button>
    </div>
  );
}

/** YYYY-MM-DD → 12월 10일 (수) */
export function shortDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' }).format(d);
}

/** 목록 영역의 로딩 줄 */
export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="불러오는 중">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-md bg-surface-3" />
      ))}
    </div>
  );
}

/** 구분선 있는 목록 컨테이너 */
export function ListBox({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('divide-y divide-border rounded-md border border-border bg-surface', className)}>{children}</ul>;
}

/**
 * 다른 화면(검색·연결)에서 `?open=<id>`로 들어오면 그 항목을 한 번 연다. 연 뒤에는 주소에서 지운다.
 */
export function useOpenParam(onOpen: (id: string) => void, ready: boolean): void {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const id = params.get('open');
  useEffect(() => {
    if (!id || !ready) return;
    onOpen(id);
    router.replace(pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소의 id가 바뀔 때만
  }, [id, ready]);
}

/** 'YYYY-MM-DD' 기준 남은 일수 표시 */
export function dueLabel(date: string, today: string): { text: string; tone: 'danger' | 'warning' | 'neutral' } {
  const diff = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (diff < 0) return { text: `${-diff}일 지남`, tone: 'danger' };
  if (diff === 0) return { text: '오늘', tone: 'warning' };
  if (diff === 1) return { text: '내일', tone: 'neutral' };
  return { text: diff <= 7 ? `${diff}일 남음` : shortDate(date), tone: 'neutral' };
}

/** 엔티티 화면 주소 (검색·연결에서 이동). 물건은 ?item=, 할 일·일정·유지보수·구독은 ?open=으로 바로 연다 */
export function entityHref(base: string, type: EntityType, id: string): string {
  const mod = ENTITY_META[type].module;
  if (type === 'item') return `${base}/m/inventory?item=${id}`;
  if (type === 'transaction' || type === 'space') return `${base}/m/${mod}`;
  return `${base}/m/${mod}?open=${id}`;
}
