'use client';

import { Archive, ArchiveRestore, BellRing, Plus, Receipt, Settings2, Trash2, Wallet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  CATEGORY_SOURCE_LABEL,
  FINANCE_ACCOUNT_TYPE_LABEL,
  FinanceAccountTypes,
  monthIn,
  parseMoneyInput,
  type FinanceAccountType,
  type TransactionDto,
  type TransactionKind,
} from '@life-os/contracts';
import {
  BudgetBar,
  errMsg,
  ListBox,
  ModuleHeader,
  monthLabel,
  Money,
  MoneyInput,
  moneyToInput,
  MonthSwitcher,
  RowsSkeleton,
  shortDate,
  useWorkspaceToday,
} from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import {
  useAccounts,
  useCategories,
  useCategoryMutations,
  useDeleteAccount,
  useDeleteTransaction,
  useFinanceSummary,
  useMerchants,
  useSaveAccount,
  useSaveTransaction,
  useTransactions,
} from '@/lib/life-queries';
import { CaptureSection } from './capture-section';
import { cn } from '@/lib/utils';

export function FinancePage() {
  const { workspace, can } = useWorkspaceContext();
  const current = monthIn(workspace.timezone);
  const [month, setMonth] = useState(current);
  const [editing, setEditing] = useState<TransactionDto | 'new' | null>(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [reviewOnly, setReviewOnly] = useState(false);
  const writable = can('data.write');

  return (
    <div className="flex flex-col gap-6">
      <ModuleHeader
        title="재정"
        description="수입·지출과 카테고리별 예산, 카드·통장별 사용 내역"
        actions={
          <>
            <MonthSwitcher month={month} onChange={setMonth} max={current} />
            {writable && (
              <Button size="sm" onClick={() => setEditing('new')}>
                <Plus /> 거래 기록
              </Button>
            )}
          </>
        }
      />
      <SummaryStats month={month} />
      <PendingBanner month={month} reviewOnly={reviewOnly} onToggle={() => setReviewOnly((v) => !v)} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <TransactionList month={month} review={reviewOnly} onEdit={writable ? setEditing : undefined} />
        <div className="flex flex-col gap-6">
          <CategoryBreakdown month={month} onManage={writable ? () => setBudgetOpen(true) : undefined} />
          <Accounts month={month} writable={writable} />
          <CaptureSection writable={writable} />
        </div>
      </div>
      {editing && <TransactionDialog transaction={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <BudgetDialog open={budgetOpen} onOpenChange={setBudgetOpen} />
    </div>
  );
}

function SummaryStats({ month }: { month: string }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useFinanceSummary(workspace.id, month);
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const diff = data ? data.expense - data.previousMonthExpense : 0;
  const stats = [
    { label: '수입', value: data && <Money value={data.income} /> },
    { label: '지출', value: data && <Money value={data.expense} /> },
    { label: '남은 돈', value: data && <Money value={data.net} className={data.net < 0 ? 'text-danger' : undefined} /> },
    {
      label: '지난달 대비 지출',
      value: data && (data.previousMonthExpense === 0 ? <span className="text-[14px] font-normal text-fg-subtle">지난달 기록 없음</span> : (
        <span className={diff > 0 ? 'text-danger' : 'text-accent'}>
          {diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : ''}
          <Money value={Math.abs(diff)} />
        </span>
      )),
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-border py-4 md:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label}>
          <dt className="text-caption text-fg-subtle">{s.label}</dt>
          <dd className="mt-1 text-[20px] font-semibold">{isLoading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-surface-3" /> : s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 결제 알림으로 들어와 아직 확인하지 않은 거래 안내 (월 무관) */
function PendingBanner({ month, reviewOnly, onToggle }: { month: string; reviewOnly: boolean; onToggle: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data } = useFinanceSummary(workspace.id, month);
  const count = data?.pendingReviewCount ?? 0;
  if (!count && !reviewOnly) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning-soft px-4 py-3" role="status">
      <BellRing className="size-4 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">
        {count ? (
          <>
            결제 알림으로 들어온 <strong>확인 전 거래 {count}건</strong>이 있습니다. 결제한 곳과 카테고리를 확인하세요.
          </>
        ) : (
          '확인 전 거래를 모두 확인했습니다.'
        )}
      </p>
      <Button size="sm" variant={reviewOnly ? 'secondary' : 'primary'} onClick={onToggle}>
        {reviewOnly ? '전체 거래 보기' : '확인하기'}
      </Button>
    </div>
  );
}

/** 결제 알림 거래가 아닌 다른 모듈(장보기 등)이 만든 거래는 그 모듈에서만 취소한다 */
const isManaged = (t: TransactionDto) => Boolean(t.sourceType) && t.sourceType !== 'notification';

function TransactionList({ month, review, onEdit }: { month: string; review: boolean; onEdit?: (t: TransactionDto) => void }) {
  const { workspace } = useWorkspaceContext();
  const [kind, setKind] = useState<TransactionKind | ''>('');
  const query = useTransactions(workspace.id, review ? { review: 'PENDING', kind: kind || undefined } : { month, kind: kind || undefined });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const groups = useMemo(() => {
    const map = new Map<string, TransactionDto[]>();
    for (const t of items) map.set(t.occurredOn, [...(map.get(t.occurredOn) ?? []), t]);
    return [...map.entries()];
  }, [items]);

  return (
    <section aria-labelledby="tx-title" className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="tx-title" className="text-heading">
          {review ? '확인 전 거래' : '거래 내역'}
        </h2>
        <Select value={kind} onChange={(e) => setKind(e.target.value as TransactionKind | '')} className="h-8 w-28 text-[13px]" aria-label="종류 필터">
          <option value="">전체</option>
          <option value="EXPENSE">지출</option>
          <option value="INCOME">수입</option>
        </Select>
      </div>
      {query.isLoading ? (
        <RowsSkeleton />
      ) : query.error ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !items.length ? (
        <EmptyState
          icon={Receipt}
          title={review ? '확인할 거래가 없습니다' : '이 달의 거래가 없습니다'}
          description={review ? undefined : onEdit ? '거래 기록 버튼으로 수입·지출을 남기세요.' : undefined}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map(([date, txs]) => (
            <div key={date}>
              <p className="mb-1.5 text-caption text-fg-subtle">{shortDate(date)}</p>
              <ListBox>
                {txs.map((t) => {
                  const managed = isManaged(t);
                  const pending = t.reviewStatus === 'PENDING';
                  const clickable = onEdit && !managed && !t.voided;
                  const Row = clickable ? 'button' : 'div';
                  return (
                    <li key={t.id}>
                      <Row
                        {...(clickable ? { type: 'button' as const, onClick: () => onEdit(t) } : {})}
                        className={cn('flex w-full items-center gap-3 px-4 py-3 text-left', clickable && 'hover:bg-surface-2')}
                      >
                        <span className="min-w-0 flex-1">
                          <span className={cn('flex items-center gap-1.5 text-sm font-medium', t.voided && 'text-fg-subtle line-through')}>
                            {t.merchant ?? t.categoryName ?? '미분류'}
                            {managed && <Badge>장보기</Badge>}
                            {pending && <Badge tone="warning">확인 전</Badge>}
                            {isAutoCategorized(t) && (
                              <span title={autoCategoryReason(t)}>
                                <Badge tone="accent">자동 분류</Badge>
                              </span>
                            )}
                            {t.capture?.possibleDuplicate && <Badge tone="danger">중복 의심</Badge>}
                            {t.capture?.isCancel && <Badge>취소·환불</Badge>}
                            {t.voided && <Badge tone="warning">취소됨</Badge>}
                          </span>
                          <span className="block truncate text-[12px] text-fg-muted">
                            {[t.merchant ? (t.categoryName ?? '미분류') : null, t.memo, t.accountName, t.capture ? `${t.capture.appName} 알림` : null]
                              .filter(Boolean)
                              .join(' · ') || ' '}
                          </span>
                        </span>
                        <Money
                          value={t.amount}
                          signed={t.kind === 'INCOME' ? 'income' : 'expense'}
                          className={cn('text-sm font-semibold', t.voided && 'text-fg-subtle line-through')}
                        />
                      </Row>
                    </li>
                  );
                })}
              </ListBox>
            </div>
          ))}
          {query.hasNextPage && (
            <Button variant="secondary" size="sm" className="self-center" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              더 보기
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function CategoryBreakdown({ month, onManage }: { month: string; onManage?: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading } = useFinanceSummary(workspace.id, month);
  return (
    <section aria-labelledby="cat-title">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="cat-title" className="text-heading">
          카테고리별 지출
        </h2>
        {onManage && (
          <Button variant="ghost" size="sm" onClick={onManage}>
            <Settings2 /> 예산·카테고리
          </Button>
        )}
      </div>
      {isLoading ? (
        <RowsSkeleton rows={3} />
      ) : !data?.byCategory.length ? (
        <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-[13px] text-fg-muted">이 달의 지출이 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.byCategory.map((c) => (
            <li key={c.categoryId ?? 'none'} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="font-medium">{c.name}</span>
                <span className="text-fg-muted">
                  <Money value={c.expense} className="text-fg" />
                  {c.budget !== null && (
                    <>
                      {' / '}
                      <Money value={c.budget} />
                    </>
                  )}
                </span>
              </div>
              <BudgetBar expense={c.expense} budget={c.budget} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Accounts({ month, writable }: { month: string; writable: boolean }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error } = useAccounts(workspace.id);
  const summary = useFinanceSummary(workspace.id, month);
  const flow = new Map((summary.data?.byAccount ?? []).map((r) => [r.accountId, r]));
  const save = useSaveAccount(workspace.id);
  const remove = useDeleteAccount(workspace.id);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const visible = (data ?? []).filter((a) => showArchived || !a.archived);
  const archivedCount = (data ?? []).filter((a) => a.archived).length;

  return (
    <section aria-labelledby="acc-title">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="acc-title" className="text-heading">
          카드·통장 <span className="text-[12px] font-normal text-fg-subtle">{monthLabel(month)}</span>
        </h2>
        {writable && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus /> 추가
          </Button>
        )}
      </div>
      {isLoading ? (
        <RowsSkeleton rows={2} />
      ) : error ? (
        <p className="text-[13px] text-danger">{error.message}</p>
      ) : !visible.length ? (
        <EmptyState icon={Wallet} title="등록된 카드·통장이 없습니다" description="쓰는 카드와 통장을 추가하면 거래를 기록할 때 골라서 어디서 쓴 돈인지 구분할 수 있습니다." className="py-6" />
      ) : (
        <ListBox>
          {visible.map((a) => (
            <li key={a.id} className="flex items-center gap-2 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className={cn('block break-keep text-sm font-medium [overflow-wrap:anywhere]', a.archived && 'text-fg-subtle')}>{a.name}</span>
                <span className="text-[12px] text-fg-muted">{FINANCE_ACCOUNT_TYPE_LABEL[a.type]}{a.archived ? ' · 보관됨' : ''}</span>
              </span>
              <AccountFlow type={a.type} income={flow.get(a.id)?.income ?? 0} expense={flow.get(a.id)?.expense ?? 0} />
              {writable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={a.archived ? `${a.name} 보관 해제` : `${a.name} 보관`}
                  title={a.archived ? '보관 해제' : '보관 (새 거래에서 숨김)'}
                  onClick={() =>
                    save.mutate(
                      { id: a.id, archived: !a.archived },
                      { onError: (e) => toast.error(errMsg(e, '변경하지 못했습니다')) },
                    )
                  }
                >
                  {a.archived ? <ArchiveRestore /> : <Archive />}
                </Button>
              )}
              {writable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${a.name} 삭제`}
                  title="삭제 (기록한 거래는 남습니다)"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (!confirm(`'${a.name}'을(를) 삭제할까요? 이 카드·통장으로 기록한 거래는 그대로 남고 연결만 해제됩니다.`)) return;
                    remove.mutate(a.id, {
                      onSuccess: () => toast.success('삭제했습니다'),
                      onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')),
                    });
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ListBox>
      )}
      {archivedCount > 0 && (
        <button type="button" className="mt-2 text-[12px] text-fg-muted underline-offset-2 hover:underline" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? '보관된 계정 숨기기' : `보관된 계정 ${archivedCount}개 보기`}
        </button>
      )}
      <AccountDialog open={adding} onOpenChange={setAdding} />
    </section>
  );
}

/** 계정별 이번 달 흐름: 수입은 +, 지출은 −. 카드는 지출만 */
function AccountFlow({ type, income, expense }: { type: string; income: number; expense: number }) {
  const showIncome = type !== 'CARD' && income > 0;
  if (!showIncome && expense === 0) return <span className="shrink-0 text-[12px] text-fg-subtle">기록 없음</span>;
  return (
    <span className="flex shrink-0 flex-col items-end text-[13px] font-medium tabular">
      {showIncome && (
        <span className="text-accent">
          +<Money value={income} />
        </span>
      )}
      {expense > 0 && (
        <span>
          −<Money value={expense} />
        </span>
      )}
    </span>
  );
}

function AccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { workspace } = useWorkspaceContext();
  const save = useSaveAccount(workspace.id);
  const [name, setName] = useState('');
  const [type, setType] = useState<FinanceAccountType>('BANK');
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (open) {
      setName('');
      setType('BANK');
      setError(undefined);
    }
  }, [open]);

  const submit = () => {
    save.mutate(
      { name: name.trim(), type },
      { onSuccess: () => (toast.success('추가했습니다'), onOpenChange(false)), onError: (e) => setError(errMsg(e, '추가하지 못했습니다')) },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="카드·통장 추가"
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button onClick={submit} loading={save.isPending} disabled={!name.trim()}>
              추가
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="이름" error={error}>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="예: 신한카드, 국민 생활비 통장" autoFocus />}</Field>
          <Field label="종류">
            {(p) => (
              <Select {...p} value={type} onChange={(e) => setType(e.target.value as FinanceAccountType)}>
                {FinanceAccountTypes.map((t) => (
                  <option key={t} value={t}>
                    {FINANCE_ACCOUNT_TYPE_LABEL[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 거래 기록·수정. 빠른 기록에서도 재사용한다 */
/** 사람이 아니라 기억·사전·AI 모델이 카테고리를 정한 거래 */
function isAutoCategorized(t: TransactionDto): boolean {
  return t.categoryId !== null && t.categorySource !== null && t.categorySource !== 'MANUAL';
}
function autoCategoryReason(t: TransactionDto): string {
  if (!t.categorySource) return '';
  const label = CATEGORY_SOURCE_LABEL[t.categorySource];
  return t.categoryConfidence !== null && t.categorySource !== 'MEMORY' ? `${label} (확신도 ${t.categoryConfidence}%)` : label;
}

export function TransactionDialog({ transaction, onClose, defaultKind = 'EXPENSE' }: { transaction: TransactionDto | null; onClose: () => void; defaultKind?: TransactionKind }) {
  const { workspace } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const categories = useCategories(workspace.id);
  const accounts = useAccounts(workspace.id);
  const save = useSaveTransaction(workspace.id);
  const remove = useDeleteTransaction(workspace.id);
  const merchants = useMerchants(workspace.id);
  const pending = transaction?.reviewStatus === 'PENDING';

  const [kind, setKind] = useState<TransactionKind>(transaction?.kind ?? defaultKind);
  const [amount, setAmount] = useState(moneyToInput(transaction?.amount));
  const [occurredOn, setOccurredOn] = useState(transaction?.occurredOn ?? today);
  const [categoryId, setCategoryId] = useState(transaction?.categoryId ?? '');
  const [accountId, setAccountId] = useState(transaction?.accountId ?? '');
  const [memo, setMemo] = useState(transaction?.memo ?? '');
  const [merchant, setMerchant] = useState(transaction?.merchant ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const kindCategories = (categories.data ?? []).filter((c) => c.kind === kind);
  const usableAccounts = (accounts.data ?? []).filter((a) => !a.archived || a.id === transaction?.accountId);

  /** 이전에 같은 곳을 어떤 카테고리로 정했는지 기억해 두었다가 비어 있으면 채운다 */
  const onMerchantChange = (value: string) => {
    setMerchant(value);
    if (categoryId) return;
    const known = merchants.data?.find((m) => m.merchant === value.trim());
    if (known && kindCategories.some((c) => c.id === known.categoryId)) setCategoryId(known.categoryId);
  };

  const submit = () => {
    const minor = parseMoneyInput(amount, workspace.currency);
    if (!minor) return setErrors({ amount: '0보다 큰 금액을 입력하세요' });
    save.mutate(
      {
        id: transaction?.id,
        kind,
        amount: minor,
        occurredOn,
        categoryId: categoryId || null,
        accountId: accountId || null,
        memo: memo.trim() || null,
        merchant: merchant.trim() || null,
        ...(pending ? { confirm: true as const } : {}),
      },
      {
        onSuccess: () => {
          toast.success(pending ? '확인했습니다' : transaction ? '거래를 수정했습니다' : `${kind === 'EXPENSE' ? '지출' : '수입'}을 기록했습니다`);
          onClose();
        },
        onError: (e) => setErrors({ form: errMsg(e, '저장하지 못했습니다') }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={pending ? '결제 알림 확인' : transaction ? '거래 수정' : '거래 기록'}
        footer={
          <>
            {transaction && (
              <Button
                variant="danger-ghost"
                className="mr-auto"
                loading={remove.isPending}
                onClick={() => {
                  if (!confirm(pending ? '중복이거나 필요 없는 알림이면 삭제하세요. 같은 알림이 다시 와도 다시 등록하지 않습니다. 삭제할까요?' : '이 거래를 삭제할까요?')) return;
                  remove.mutate(transaction.id, {
                    onSuccess: () => (toast.success('삭제했습니다'), onClose()),
                    onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')),
                  });
                }}
              >
                <Trash2 /> 삭제
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={save.isPending}>
              {pending ? '확인' : '저장'}
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          {transaction?.capture && (
            <div className="rounded-md bg-surface-2 px-3 py-2.5 text-[13px]">
              <p className="mb-1 flex items-center gap-1.5 font-medium">
                {transaction.capture.appName} 알림
                {transaction.capture.possibleDuplicate && <Badge tone="danger">중복 의심</Badge>}
                {transaction.capture.isCancel && <Badge>취소·환불</Badge>}
              </p>
              <p className="whitespace-pre-line break-words text-fg-muted">{transaction.capture.text}</p>
              {transaction.capture.possibleDuplicate && (
                <p className="mt-1.5 text-[12px] text-fg-subtle">같은 금액이 2분 안에 다른 알림으로도 들어왔습니다. 같은 결제라면 하나를 삭제하세요.</p>
              )}
              {isAutoCategorized(transaction) && (
                <p className="mt-1.5 text-[12px] text-fg-subtle">
                  자동 분류: {transaction.categoryName} · {autoCategoryReason(transaction)}. 다른 카테고리를 고르면 다음부터 이 곳은 고른 값으로 채웁니다.
                </p>
              )}
            </div>
          )}
          <div role="radiogroup" aria-label="종류" className="grid grid-cols-2 gap-1 rounded-md bg-surface-2 p-1">
            {(['EXPENSE', 'INCOME'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => {
                  setKind(k);
                  setCategoryId('');
                }}
                className={cn('h-8 rounded-sm text-[13px] font-medium', kind === k ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted')}
              >
                {k === 'EXPENSE' ? '지출' : '수입'}
              </button>
            ))}
          </div>
          <Field label="금액" error={errors.amount}>
            {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} autoFocus={!pending} placeholder="0" />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="날짜">{(p) => <Input {...p} type="date" value={occurredOn} max={today} onChange={(e) => setOccurredOn(e.target.value)} required />}</Field>
            <Field label="카테고리">
              {(p) => (
                <Select {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">미분류</option>
                  {kindCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="카드·통장" hint={usableAccounts.length ? undefined : '재정 화면에서 쓰는 카드·통장을 추가하면 골라서 기록할 수 있습니다'}>
            {(p) => (
              <Select {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">선택 안 함</option>
                {usableAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="결제한 곳" hint={merchants.data?.length ? '전에 입력한 곳을 고르면 카테고리를 자동으로 채웁니다' : undefined}>
            {(p) => (
              <>
                <Input {...p} value={merchant} onChange={(e) => onMerchantChange(e.target.value)} maxLength={60} placeholder="예: 스타벅스, 관리비" list="merchant-options" autoComplete="off" autoFocus={pending} />
                <datalist id="merchant-options">
                  {merchants.data?.map((m) => <option key={m.merchant} value={m.merchant} />)}
                </datalist>
              </>
            )}
          </Field>
          <Field label="메모">{(p) => <Input {...p} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} placeholder="예: 점심, 관리비" />}</Field>
          {errors.form && (
            <p className="text-[13px] text-danger" role="alert">
              {errors.form}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BudgetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { workspace } = useWorkspaceContext();
  const { data } = useCategories(workspace.id, open);
  const m = useCategoryMutations(workspace.id);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<TransactionKind>('EXPENSE');

  useEffect(() => {
    if (open && data) setDrafts(Object.fromEntries(data.map((c) => [c.id, moneyToInput(c.budget)])));
  }, [open, data]);

  const saveBudget = (categoryId: string, current: number | null) => {
    const text = drafts[categoryId] ?? '';
    const amount = text ? parseMoneyInput(text, workspace.currency) : null;
    if (text && !amount) return toast.error('예산은 0보다 큰 금액이어야 합니다');
    if (amount === current) return;
    m.setBudget.mutate({ categoryId, amount }, { onSuccess: () => toast.success('예산을 저장했습니다'), onError: (e) => toast.error(errMsg(e, '저장하지 못했습니다')) });
  };

  const groups: [TransactionKind, string][] = [
    ['EXPENSE', '지출 카테고리 · 월 예산'],
    ['INCOME', '수입 카테고리'],
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="예산·카테고리" description="지출 카테고리마다 매월 같은 예산이 적용됩니다. 비워 두면 예산 없음.">
        <div className="flex flex-col gap-6">
          {groups.map(([kind, label]) => (
            <section key={kind}>
              <h3 className="mb-2 text-caption text-fg-subtle">{label}</h3>
              <ul className="flex flex-col gap-2">
                {(data ?? [])
                  .filter((c) => c.kind === kind)
                  .map((c) => (
                    <li key={c.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                      {kind === 'EXPENSE' && (
                        <div className="w-36">
                          <MoneyInput
                            aria-label={`${c.name} 월 예산`}
                            value={drafts[c.id] ?? ''}
                            onValueChange={(v) => setDrafts((d) => ({ ...d, [c.id]: v }))}
                            onBlur={() => saveBudget(c.id, c.budget)}
                            placeholder="예산 없음"
                            className="h-8"
                          />
                        </div>
                      )}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${c.name} 카테고리 삭제`}
                        onClick={() => {
                          if (!confirm(`'${c.name}' 카테고리를 삭제할까요? 기존 거래는 미분류가 됩니다.`)) return;
                          m.remove.mutate(c.id, { onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          <form
            className="flex items-end gap-2 border-t border-border pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              m.create.mutate(
                { kind: newKind, name: newName.trim() },
                { onSuccess: () => setNewName(''), onError: (err) => toast.error(errMsg(err, '추가하지 못했습니다')) },
              );
            }}
          >
            <Select value={newKind} onChange={(e) => setNewKind(e.target.value as TransactionKind)} className="w-24" aria-label="새 카테고리 종류">
              <option value="EXPENSE">지출</option>
              <option value="INCOME">수입</option>
            </Select>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={30} placeholder="새 카테고리 이름" aria-label="새 카테고리 이름" />
            <Button type="submit" variant="secondary" loading={m.create.isPending} disabled={!newName.trim()}>
              추가
            </Button>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
