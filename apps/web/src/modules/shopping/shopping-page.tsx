'use client';

import { Check, Plus, ShoppingCart, Undo2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FOOD_STORAGE_LABEL, FoodStorages, parseMoneyInput, type FoodStorage, type ShoppingItemDto } from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, Money, MoneyInput, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useAccounts, useCategories, useItems, useShoppingItems, useShoppingMutations } from '@/lib/life-queries';
import { relativeTime } from '@/lib/utils';

export function ShoppingPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const { data, isLoading, error, refetch } = useShoppingItems(workspace.id);
  const m = useShoppingMutations(workspace.id);
  const [buying, setBuying] = useState<ShoppingItemDto | null>(null);
  const open = (data ?? []).filter((i) => i.status === 'OPEN');
  const purchased = (data ?? []).filter((i) => i.status === 'PURCHASED');

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader title="장보기" description="함께 쓰는 장보기 목록. 구매 완료하면 재고·냉장고·지출에 함께 반영됩니다" />
      {writable && <AddForm />}

      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : (
        <>
          <section aria-labelledby="open-title">
            <h2 id="open-title" className="mb-2 text-heading">
              살 것 <span className="text-fg-subtle tabular">{open.length}</span>
            </h2>
            {!open.length ? (
              <EmptyState icon={ShoppingCart} title="살 것이 없습니다" description={writable ? '위 입력창에 필요한 물건을 추가하세요.' : undefined} className="py-8" />
            ) : (
              <ListBox>
                {open.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-3 py-2.5">
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() => setBuying(i)}
                      aria-label={`${i.name} 구매 완료`}
                      className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border-strong hover:border-accent disabled:opacity-50"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        <span className="truncate">{i.name}</span>
                        {i.itemKind && <Badge tone="accent">{i.itemKind === 'FOOD' ? '냉장고 연동' : '재고 연동'}</Badge>}
                      </span>
                      {i.note && <span className="block truncate text-[12px] text-fg-muted">{i.note}</span>}
                    </span>
                    <span className="text-[13px] text-fg-muted tabular">
                      {i.quantity}
                      {i.unit}
                    </span>
                    {writable && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${i.name} 삭제`}
                        onClick={() => m.remove.mutate(i.id, { onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) })}
                      >
                        <X />
                      </Button>
                    )}
                  </li>
                ))}
              </ListBox>
            )}
          </section>

          {purchased.length > 0 && (
            <section aria-labelledby="done-title">
              <h2 id="done-title" className="mb-2 text-heading">
                최근 구매
              </h2>
              <ListBox>
                {purchased.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
                      <Check className="size-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg-muted line-through">{i.name}</span>
                      <span className="block truncate text-[12px] text-fg-subtle">
                        {i.purchasedByName ?? '알 수 없음'} · {i.purchasedAt && relativeTime(i.purchasedAt)}
                        {i.stockedQuantity ? (i.foodBatchId ? ' · 냉장고에 넣음' : ' · 재고 입고') : ''}
                      </span>
                    </span>
                    {i.purchaseAmount !== null && <Money value={i.purchaseAmount} className="text-[13px]" />}
                    {writable && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={m.revert.isPending && m.revert.variables === i.id}
                        onClick={() => {
                          if (!confirm(`'${i.name}' 구매를 취소할까요? 입고한 재고와 기록한 지출이 함께 되돌려집니다.`)) return;
                          m.revert.mutate(i.id, { onSuccess: () => toast.success('구매를 취소했습니다'), onError: (e) => toast.error(errMsg(e, '취소하지 못했습니다')) });
                        }}
                      >
                        <Undo2 /> 취소
                      </Button>
                    )}
                  </li>
                ))}
              </ListBox>
            </section>
          )}
        </>
      )}
      {buying && <PurchaseDialog item={buying} onClose={() => setBuying(null)} />}
    </div>
  );
}

/** 이름 입력 + 수량. 이름이 등록된 물건과 같으면 그 물건과 연결해 구매 시 재고에 반영한다 */
export function AddForm({ compact }: { compact?: boolean }) {
  const { workspace, modules } = useWorkspaceContext();
  const inventoryOn = modules.some((mod) => mod.key === 'inventory' && mod.enabled);
  const items = useItems(workspace.id, {}, inventoryOn);
  const known = useMemo(() => items.data?.pages.flatMap((p) => p.items) ?? [], [items.data]);
  const m = useShoppingMutations(workspace.id);
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const match = known.find((k) => k.name === name.trim());

  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const quantity = Number(qty) || 1;
        if (!name.trim()) return;
        m.create.mutate(match ? { itemId: match.id, quantity } : { name: name.trim(), quantity }, {
          onSuccess: () => {
            setName('');
            setQty('1');
          },
          onError: (err) => toast.error(errMsg(err, '추가하지 못했습니다')),
        });
      }}
    >
      <div className="min-w-0 flex-1">
        <Input list="shopping-known-items" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="무엇을 살까요?" aria-label="살 것" />
        <datalist id="shopping-known-items">
          {known.map((k) => (
            <option key={k.id} value={k.name} />
          ))}
        </datalist>
      </div>
      {!compact && <Input type="number" min={1} max={100000} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className="w-20" aria-label="수량" />}
      <Button type="submit" loading={m.create.isPending} disabled={!name.trim()} size={compact ? 'sm' : 'md'}>
        <Plus /> 추가
      </Button>
    </form>
  );
}

function PurchaseDialog({ item, onClose }: { item: ShoppingItemDto; onClose: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const financeOn = modules.some((mod) => mod.key === 'finance' && mod.enabled);
  const categories = useCategories(workspace.id, financeOn);
  const accounts = useAccounts(workspace.id);
  const m = useShoppingMutations(workspace.id);
  const expenseCats = (categories.data ?? []).filter((c) => c.kind === 'EXPENSE');
  const defaultCat = expenseCats.find((c) => c.name === '장보기')?.id ?? '';
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState('');
  const [addToInventory, setAddToInventory] = useState(true);
  const [storage, setStorage] = useState<FoodStorage>('FRIDGE');
  const [expiresOn, setExpiresOn] = useState('');
  const [error, setError] = useState<string>();
  const isFood = item.itemKind === 'FOOD';

  const submit = () => {
    const minor = amount ? parseMoneyInput(amount, workspace.currency) : null;
    if (amount && !minor) return setError('금액을 확인하세요');
    m.purchase.mutate(
      {
        id: item.id,
        amount: minor,
        categoryId: minor ? (categoryId ?? defaultCat) || null : null,
        accountId: minor ? accountId || null : null,
        addToInventory,
        storage: isFood ? storage : undefined,
        expiresOn: isFood ? expiresOn || null : undefined,
      },
      {
        onSuccess: (r) => {
          toast.success(r.alreadyProcessed ? '이미 다른 사람이 구매 완료했습니다' : `${item.name} 구매 완료`);
          onClose();
        },
        onError: (e) => setError(errMsg(e, '처리하지 못했습니다')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={`${item.name} 구매 완료`}
        description={`${item.quantity}${item.unit}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.purchase.isPending}>
              <Check /> 구매 완료
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          {financeOn ? (
            <>
              <Field label="결제 금액" hint="입력하면 재정에 지출로 기록됩니다. 비워 두면 기록하지 않습니다.">
                {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} placeholder="선택" autoFocus />}
              </Field>
              {amount && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="카테고리">
                    {(p) => (
                      <Select {...p} value={categoryId ?? defaultCat} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">미분류</option>
                        {expenseCats.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="카드·통장">
                    {(p) => (
                      <Select {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                        <option value="">선택 안 함</option>
                        {(accounts.data ?? [])
                          .filter((a) => !a.archived)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </Select>
                    )}
                  </Field>
                </div>
              )}
            </>
          ) : (
            <p className="text-[13px] text-fg-muted">재정 모듈을 켜면 결제 금액을 지출로 함께 기록할 수 있습니다.</p>
          )}

          {item.itemId ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={addToInventory} onChange={(e) => setAddToInventory(e.target.checked)} className="size-4 accent-[var(--accent)]" />
              {isFood ? '냉장고에 넣기' : `재고에 ${item.quantity}${item.unit} 입고`}
            </label>
          ) : (
            <p className="text-[13px] text-fg-muted">등록된 물건과 연결되지 않은 항목이라 재고에는 반영하지 않습니다.</p>
          )}

          {isFood && addToInventory && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="보관">
                {(p) => (
                  <Select {...p} value={storage} onChange={(e) => setStorage(e.target.value as FoodStorage)}>
                    {FoodStorages.map((s) => (
                      <option key={s} value={s}>
                        {FOOD_STORAGE_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="소비기한">{(p) => <Input {...p} type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />}</Field>
            </div>
          )}
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
