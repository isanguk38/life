'use client';

import { Plus, Repeat, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  BILLING_CYCLE_LABEL,
  BillingCycles,
  parseMoneyInput,
  SUBSCRIPTION_STATUS_LABEL,
  SubscriptionStatuses,
  type BillingCycle,
  type SubscriptionDto,
  type SubscriptionStatus,
  type SubscriptionSuggestionDto,
} from '@life-os/contracts';
import { LinksPanel } from '@/components/life/links-panel';
import { dueLabel, errMsg, ListBox, ModuleHeader, Money, MoneyInput, moneyToInput, RowsSkeleton, shortDate, useOpenParam, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useSubscriptionMutations, useSubscriptionPayments, useSubscriptions, useSubscriptionSuggestions, useSubscriptionSummary } from '@/lib/connected-queries';
import { useCategories } from '@/lib/life-queries';

type Draft = Partial<Pick<SubscriptionDto, 'name' | 'merchant' | 'amount' | 'billingDay'>>;

export function SubscriptionPage() {
  const { workspace, can, modules } = useWorkspaceContext();
  const writable = can('data.write');
  const financeOn = modules.some((mod) => mod.key === 'finance' && mod.enabled);
  const { data, isLoading, error, refetch } = useSubscriptions(workspace.id);
  const summary = useSubscriptionSummary(workspace.id);
  const suggestions = useSubscriptionSuggestions(workspace.id, financeOn && writable);
  const [editing, setEditing] = useState<{ sub: SubscriptionDto | null; draft?: Draft } | null>(null);
  useOpenParam((id) => {
    const s = data?.find((x) => x.id === id);
    if (s) setEditing({ sub: s });
  }, !!data);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader
        title="구독"
        description="정기결제와 다음 결제일. 결제한 곳이 같은 지출이 기록되면 결제로 자동 연결됩니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setEditing({ sub: null })}>
              <Plus /> 구독 추가
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-md border border-border p-3">
          <p className="text-caption text-fg-muted">월 환산 합계</p>
          {summary.isLoading ? <Skeleton className="mt-1 h-7 w-28" /> : <Money value={summary.data?.monthlyTotal ?? 0} className="mt-0.5 block text-title" />}
        </div>
        <div className="rounded-md border border-border p-3">
          <p className="text-caption text-fg-muted">이용 중</p>
          {summary.isLoading ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="mt-0.5 text-title tabular">{summary.data?.activeCount ?? 0}개</p>}
        </div>
      </div>

      {(suggestions.data?.length ?? 0) > 0 && <Suggestions items={suggestions.data!} onPick={(s) => setEditing({ sub: null, draft: { name: s.merchant, merchant: s.merchant, amount: s.amount, billingDay: s.billingDay } })} />}

      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data?.length ? (
        <EmptyState
          icon={Repeat}
          title="등록한 구독이 없습니다"
          description="OTT, 음악, 클라우드, 통신비처럼 정기적으로 나가는 결제를 추가하세요."
          action={writable ? <Button size="sm" onClick={() => setEditing({ sub: null })}><Plus /> 구독 추가</Button> : undefined}
        />
      ) : (
        <SubscriptionList subs={data} onOpen={(s) => setEditing({ sub: s })} />
      )}
      {editing && <SubscriptionDialog sub={editing.sub} draft={editing.draft} writable={writable} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Suggestions({ items, onPick }: { items: SubscriptionSuggestionDto[]; onPick: (s: SubscriptionSuggestionDto) => void }) {
  return (
    <section aria-labelledby="suggest-title" className="rounded-md border border-dashed border-border p-3">
      <h2 id="suggest-title" className="flex items-center gap-1.5 text-[13px] font-medium">
        <Sparkles className="size-3.5 text-accent" aria-hidden /> 정기결제로 보이는 지출
      </h2>
      <p className="mt-0.5 text-[12px] text-fg-muted">최근 몇 달 같은 곳에서 비슷한 금액이 나갔습니다. 구독으로 등록하면 다음 결제일을 알려 드립니다.</p>
      <ul className="mt-2 flex flex-col gap-1">
        {items.map((s) => (
          <li key={s.merchant} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{s.merchant}</span>
            <span className="text-[12px] text-fg-muted">매월 {s.billingDay}일쯤</span>
            <Money value={s.amount} className="text-[13px]" />
            <Button variant="secondary" size="sm" onClick={() => onPick(s)}>
              등록
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SubscriptionList({ subs, onOpen }: { subs: SubscriptionDto[]; onOpen?: (s: SubscriptionDto) => void }) {
  const today = useWorkspaceToday();
  return (
    <ListBox>
      {subs.map((s) => {
        const due = s.nextBillingOn ? dueLabel(s.nextBillingOn, today) : null;
        return (
          <li key={s.id}>
            <button type="button" disabled={!onOpen} onClick={() => onOpen?.(s)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <span className="truncate">{s.name}</span>
                  {s.status !== 'ACTIVE' && <Badge>{SUBSCRIPTION_STATUS_LABEL[s.status]}</Badge>}
                </span>
                <span className="block truncate text-[12px] text-fg-muted">
                  {BILLING_CYCLE_LABEL[s.cycle]} {s.cycle === 'YEARLY' ? `${s.billingMonth}월 ` : ''}
                  {s.billingDay}일{s.lastPaidOn ? ` · 최근 결제 ${shortDate(s.lastPaidOn)}` : ''}
                </span>
              </span>
              {due && <Badge tone={due.tone === 'danger' ? 'neutral' : due.tone}>{due.text}</Badge>}
              <Money value={s.amount} className="text-sm" />
            </button>
          </li>
        );
      })}
    </ListBox>
  );
}

function SubscriptionDialog({ sub, draft, writable, onClose }: { sub: SubscriptionDto | null; draft?: Draft; writable: boolean; onClose: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const financeOn = modules.some((mod) => mod.key === 'finance' && mod.enabled);
  const categories = useCategories(workspace.id, financeOn);
  const payments = useSubscriptionPayments(workspace.id, sub?.id ?? null);
  const m = useSubscriptionMutations(workspace.id);
  const [name, setName] = useState(sub?.name ?? draft?.name ?? '');
  const [merchant, setMerchant] = useState(sub?.merchant ?? draft?.merchant ?? '');
  const [amount, setAmount] = useState(moneyToInput(sub?.amount ?? draft?.amount));
  const [cycle, setCycle] = useState<BillingCycle>(sub?.cycle ?? 'MONTHLY');
  const [billingDay, setBillingDay] = useState(String(sub?.billingDay ?? draft?.billingDay ?? 1));
  const [billingMonth, setBillingMonth] = useState(String(sub?.billingMonth ?? 1));
  const [categoryId, setCategoryId] = useState(sub?.categoryId ?? '');
  const [status, setStatus] = useState<SubscriptionStatus>(sub?.status ?? 'ACTIVE');
  const [memo, setMemo] = useState(sub?.memo ?? '');
  const [error, setError] = useState<string>();

  const submit = () => {
    const minor = parseMoneyInput(amount, workspace.currency);
    const day = Number(billingDay);
    if (!name.trim()) return setError('이름을 입력하세요');
    if (!minor) return setError('금액을 확인하세요');
    if (!Number.isInteger(day) || day < 1 || day > 31) return setError('결제일은 1~31 사이로 입력하세요');
    m.save.mutate(
      {
        id: sub?.id,
        name: name.trim(),
        merchant: merchant.trim() || null,
        amount: minor,
        cycle,
        billingDay: day,
        billingMonth: cycle === 'YEARLY' ? Number(billingMonth) : null,
        categoryId: categoryId || null,
        memo: memo.trim() || null,
        ...(sub ? { status } : {}),
      },
      { onSuccess: () => (toast.success(sub ? '저장했습니다' : '구독을 추가했습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={sub ? sub.name : '구독 추가'}
        footer={
          writable ? (
            <>
              {sub && (
                <Button
                  variant="danger-ghost"
                  className="mr-auto"
                  loading={m.remove.isPending}
                  onClick={() => {
                    if (!confirm(`'${sub.name}'을(를) 삭제할까요? 결제 기록 연결도 지워집니다. (재정의 지출은 남습니다)`)) return;
                    m.remove.mutate(sub.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
              )}
              <Button variant="secondary" onClick={onClose}>
                취소
              </Button>
              <Button onClick={submit} loading={m.save.isPending}>
                저장
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
          )
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <fieldset disabled={!writable} className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 넷플릭스" autoFocus={!sub} />}</Field>
              <Field label="금액">{(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}</Field>
              <Field label="결제 주기">
                {(p) => (
                  <Select {...p} value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
                    {BillingCycles.map((c) => (
                      <option key={c} value={c}>
                        {BILLING_CYCLE_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="결제일" hint="그 달에 없는 날이면 말일">
                {(p) => (
                  <div className="flex gap-2">
                    {cycle === 'YEARLY' && (
                      <Select value={billingMonth} onChange={(e) => setBillingMonth(e.target.value)} aria-label="결제 월" className="w-20">
                        {Array.from({ length: 12 }, (_, i) => (
                          <option key={i + 1} value={i + 1}>
                            {i + 1}월
                          </option>
                        ))}
                      </Select>
                    )}
                    <Input {...p} type="number" min={1} max={31} inputMode="numeric" value={billingDay} onChange={(e) => setBillingDay(e.target.value)} />
                  </div>
                )}
              </Field>
            </div>
            {financeOn && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="결제한 곳" hint="재정 거래의 '결제한 곳'과 같으면 자동 연결">
                  {(p) => <Input {...p} value={merchant} onChange={(e) => setMerchant(e.target.value)} maxLength={60} placeholder="예: NETFLIX" />}
                </Field>
                <Field label="카테고리">
                  {(p) => (
                    <Select {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="">미분류</option>
                      {(categories.data ?? [])
                        .filter((c) => c.kind === 'EXPENSE')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </Select>
                  )}
                </Field>
              </div>
            )}
            {sub && (
              <Field label="상태">
                {(p) => (
                  <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}>
                    {SubscriptionStatuses.map((s) => (
                      <option key={s} value={s}>
                        {SUBSCRIPTION_STATUS_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field label="메모">{(p) => <Input {...p} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} placeholder="선택" />}</Field>
          </fieldset>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
        {sub && (
          <div className="mt-5 flex flex-col gap-5 border-t border-border pt-4">
            <section aria-label="결제 기록">
              <h3 className="mb-2 text-[13px] font-medium text-fg-muted">연결된 결제</h3>
              {payments.isLoading ? (
                <p className="text-[13px] text-fg-subtle">불러오는 중…</p>
              ) : !payments.data?.length ? (
                <p className="text-[13px] text-fg-subtle">
                  {financeOn ? '아직 연결된 결제가 없습니다. 결제한 곳이 같은 지출이 기록되면 자동으로 연결됩니다.' : '재정 모듈을 켜면 지출이 결제로 자동 연결됩니다.'}
                </p>
              ) : (
                <ul className="flex flex-col gap-1 text-[13px]">
                  {payments.data.map((pay) => (
                    <li key={pay.id} className="flex items-center justify-between">
                      <span className="tabular">{shortDate(pay.paidOn)}</span>
                      <Money value={pay.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <LinksPanel entity={{ type: 'subscription', id: sub.id }} writable={writable} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
