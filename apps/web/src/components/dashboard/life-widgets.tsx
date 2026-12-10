'use client';

import { CheckCircle2, PackageCheck, PiggyBank, Refrigerator, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { expiryState, monthIn, type WidgetType } from '@life-os/contracts';
import { BudgetBar, errMsg, ExpiryBadge, Money, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useFinanceSummary, useFoodBatches, useItems, useShoppingItems, useShoppingMutations } from '@/lib/life-queries';
import { AddForm } from '@/modules/shopping/shopping-page';

function Loading() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}

function MoreLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mt-2 inline-block text-[12px] text-accent underline-offset-2 hover:underline">
      {label}
    </Link>
  );
}

function MonthlySpendingWidget() {
  const { workspace, base } = useWorkspaceContext();
  const month = monthIn(workspace.timezone);
  const { data, isLoading, error, refetch } = useFinanceSummary(workspace.id, month);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState message={error?.message} onRetry={() => void refetch()} className="py-4" />;
  const diff = data.expense - data.previousMonthExpense;
  return (
    <div className="flex h-full flex-col">
      <p className="text-caption text-fg-subtle">이번 달 지출</p>
      <p className="mt-1 text-[24px] font-semibold">
        <Money value={data.expense} />
      </p>
      <p className="mt-0.5 text-[12px] text-fg-muted">
        {data.previousMonthExpense === 0 ? '지난달 기록 없음' : (
          <>
            지난달보다 <Money value={Math.abs(diff)} /> {diff > 0 ? '더 씀' : diff < 0 ? '덜 씀' : '같음'}
          </>
        )}
      </p>
      <dl className="mt-auto grid grid-cols-2 gap-2 border-t border-border pt-2 text-[13px]">
        <div>
          <dt className="text-fg-subtle">수입</dt>
          <dd>
            <Money value={data.income} />
          </dd>
        </div>
        <div>
          <dt className="text-fg-subtle">남은 돈</dt>
          <dd className={data.net < 0 ? 'text-danger' : undefined}>
            <Money value={data.net} />
          </dd>
        </div>
      </dl>
      <MoreLink href={`${base}/m/finance`} label="재정 열기" />
    </div>
  );
}

function BudgetWidget() {
  const { workspace, base } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useFinanceSummary(workspace.id, monthIn(workspace.timezone));
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState message={error?.message} onRetry={() => void refetch()} className="py-4" />;
  const rows = data.byCategory.filter((c) => c.budget !== null);
  if (!rows.length) {
    return (
      <EmptyState
        icon={PiggyBank}
        title="설정한 예산이 없습니다"
        description="재정 › 예산·카테고리에서 카테고리별 월 예산을 정하세요."
        action={<MoreLink href={`${base}/m/finance`} label="예산 설정하기" />}
        className="h-full py-2"
      />
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((c) => (
        <li key={c.categoryId ?? 'none'} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="truncate font-medium">{c.name}</span>
            <span className="shrink-0 text-fg-muted">
              <Money value={c.expense} className="text-fg" /> / <Money value={c.budget!} />
            </span>
          </div>
          <BudgetBar expense={c.expense} budget={c.budget} />
        </li>
      ))}
    </ul>
  );
}

function ExpiringWidget() {
  const { workspace, base } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const { data, isLoading, error, refetch } = useFoodBatches(workspace.id, 'ACTIVE');
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const urgent = (data ?? []).filter((b) => ['expired', 'today', 'soon'].includes(expiryState(b.expiresOn, today).state));
  if (!urgent.length) {
    return <EmptyState icon={Refrigerator} title="급한 식재료가 없습니다" description="3일 안에 소비기한이 끝나는 식재료가 여기에 표시됩니다." className="h-full py-2" />;
  }
  return (
    <div>
      <ul className="flex flex-col">
        {urgent.slice(0, 8).map((b) => (
          <li key={b.id} className="flex items-center gap-2 border-b border-border py-2 text-[13px] last:border-0">
            <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
            <span className="text-fg-muted tabular">
              {b.quantity}
              {b.unit}
            </span>
            <ExpiryBadge expiresOn={b.expiresOn} today={today} />
          </li>
        ))}
      </ul>
      <MoreLink href={`${base}/m/food`} label={urgent.length > 8 ? `${urgent.length - 8}개 더 보기` : '냉장고 열기'} />
    </div>
  );
}

function LowStockWidget() {
  const { workspace, base } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useItems(workspace.id, { lowStock: true });
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  if (!items.length) {
    return <EmptyState icon={PackageCheck} title="부족한 재고가 없습니다" description="최소 재고를 정한 물건이 그 이하가 되면 표시됩니다." className="h-full py-2" />;
  }
  return (
    <ul className="flex flex-col">
      {items.slice(0, 8).map((i) => (
        <li key={i.id}>
          <Link href={`${base}/m/inventory?item=${i.id}`} className="flex items-center gap-2 border-b border-border py-2 text-[13px] last:border-0 hover:text-accent">
            <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
            <span className="tabular text-warning">
              {i.quantity}
              {i.unit}
            </span>
            <span className="text-fg-subtle tabular">/ 최소 {i.minQuantity}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ShoppingListWidget() {
  const { workspace, can, base } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useShoppingItems(workspace.id);
  const m = useShoppingMutations(workspace.id);
  const writable = can('data.write');
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const open = (data ?? []).filter((i) => i.status === 'OPEN');
  return (
    <div className="flex h-full flex-col gap-2">
      {writable && <AddForm compact />}
      {!open.length ? (
        <EmptyState icon={ShoppingCart} title="살 것이 없습니다" className="flex-1 py-2" />
      ) : (
        <ul className="flex flex-col">
          {open.slice(0, 8).map((i) => (
            <li key={i.id} className="flex items-center gap-2 border-b border-border py-1.5 text-[13px] last:border-0">
              <button
                type="button"
                disabled={!writable || m.purchase.isPending}
                aria-label={`${i.name} 구매 완료 (금액 없이)`}
                title="구매 완료 (금액·소비기한은 장보기 화면에서 입력)"
                onClick={() =>
                  m.purchase.mutate(
                    { id: i.id },
                    { onSuccess: () => toast.success(`${i.name} 구매 완료`), onError: (e) => toast.error(errMsg(e, '처리하지 못했습니다')) },
                  )
                }
                className="text-fg-subtle hover:text-accent disabled:opacity-50"
              >
                <CheckCircle2 className="size-5" strokeWidth={1.5} />
              </button>
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              <span className="text-fg-muted tabular">
                {i.quantity}
                {i.unit}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open.length > 8 && <MoreLink href={`${base}/m/shopping`} label={`${open.length - 8}개 더 보기`} />}
    </div>
  );
}

export const LIFE_WIDGET_COMPONENTS: Partial<Record<WidgetType, () => React.ReactElement>> = {
  'finance.monthly-spending': MonthlySpendingWidget,
  'finance.budget': BudgetWidget,
  'food.expiring': ExpiringWidget,
  'inventory.low-stock': LowStockWidget,
  'shopping.list': ShoppingListWidget,
};
