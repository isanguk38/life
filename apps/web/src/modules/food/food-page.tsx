'use client';

import { Pencil, Plus, Refrigerator } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { expiryState, FOOD_STORAGE_LABEL, FoodStorages, type FoodBatchDto, type FoodStorage } from '@life-os/contracts';
import { errMsg, ExpiryBadge, ListBox, ModuleHeader, RowsSkeleton, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useFoodBatches, useFoodMutations, useItems } from '@/lib/life-queries';
import { cn, relativeTime } from '@/lib/utils';

type Tab = 'ACTIVE' | 'CLOSED';

export function FoodPage() {
  const { workspace, can } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const [tab, setTab] = useState<Tab>('ACTIVE');
  const [storage, setStorage] = useState<FoodStorage | ''>('');
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<{ batch: FoodBatchDto; mode: 'use' | 'discard' | 'edit' } | null>(null);
  const writable = can('data.write');
  const { data, isLoading, error, refetch } = useFoodBatches(workspace.id, tab);
  const list = useMemo(() => (data ?? []).filter((b) => !storage || b.storage === storage), [data, storage]);

  const counts = useMemo(() => {
    let expired = 0;
    let soon = 0;
    for (const b of tab === 'ACTIVE' ? (data ?? []) : []) {
      const { state } = expiryState(b.expiresOn, today);
      if (state === 'expired') expired++;
      else if (state === 'today' || state === 'soon') soon++;
    }
    return { expired, soon };
  }, [data, tab, today]);

  return (
    <div className="flex flex-col gap-5">
      <ModuleHeader
        title="냉장고"
        description="구매 단위(배치)별 소비기한과 보관 상태"
        actions={
          writable && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus /> 식재료 넣기
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="보기" className="inline-flex rounded-md bg-surface-2 p-1">
          {(
            [
              ['ACTIVE', '보관 중'],
              ['CLOSED', '지난 기록'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              type="button"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn('h-8 rounded-sm px-3 text-[13px] font-medium', tab === key ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted')}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="보관 방법">
          {(['', ...FoodStorages] as const).map((s) => (
            <button
              key={s || 'all'}
              type="button"
              aria-pressed={storage === s}
              onClick={() => setStorage(s)}
              className={cn(
                'h-8 rounded-full border px-3 text-[13px]',
                storage === s ? 'border-accent bg-accent-soft text-accent' : 'border-border text-fg-muted hover:bg-surface-2',
              )}
            >
              {s ? FOOD_STORAGE_LABEL[s] : '전체'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'ACTIVE' && (counts.expired > 0 || counts.soon > 0) && (
        <p className="text-[13px] text-fg-muted" role="status">
          {counts.expired > 0 && <span className="font-medium text-danger">소비기한 지남 {counts.expired}개</span>}
          {counts.expired > 0 && counts.soon > 0 && ' · '}
          {counts.soon > 0 && <span className="font-medium">3일 안에 끝나는 것 {counts.soon}개</span>}
        </p>
      )}

      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !list.length ? (
        <EmptyState
          icon={Refrigerator}
          title={tab === 'ACTIVE' ? '보관 중인 식재료가 없습니다' : '지난 기록이 없습니다'}
          description={tab === 'ACTIVE' ? '장을 보고 식재료를 넣으면 소비기한이 가까운 순서로 보여 줍니다. 장보기에서 구매 완료해도 자동으로 들어옵니다.' : undefined}
          action={tab === 'ACTIVE' && writable && <Button size="sm" onClick={() => setAdding(true)}>식재료 넣기</Button>}
        />
      ) : (
        <ListBox>
          {list.map((b) => (
            <li key={b.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium">{b.name}</span>
                  <Badge>{FOOD_STORAGE_LABEL[b.storage]}</Badge>
                  {b.fromShopping && <Badge tone="accent">장보기</Badge>}
                  {b.status === 'DISCARDED' && <Badge tone="danger">폐기</Badge>}
                  {b.status === 'CONSUMED' && <Badge>다 먹음</Badge>}
                </div>
                <p className="mt-0.5 text-[12px] text-fg-muted tabular">
                  {b.status === 'ACTIVE' ? `${b.quantity} / ${b.initialQuantity}${b.unit} 남음` : `${b.initialQuantity}${b.unit} 중 ${b.discardedQuantity}${b.unit} 폐기`}
                  {b.openedOn && ` · ${b.openedOn} 개봉`}
                  {b.status !== 'ACTIVE' && ` · ${relativeTime(b.createdAt)} 넣음`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {b.status === 'ACTIVE' && <ExpiryBadge expiresOn={b.expiresOn} today={today} />}
                {b.status === 'ACTIVE' && writable && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setAction({ batch: b, mode: 'use' })}>
                      사용
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setAction({ batch: b, mode: 'discard' })}>
                      폐기
                    </Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`${b.name} 수정`} onClick={() => setAction({ batch: b, mode: 'edit' })}>
                      <Pencil />
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ListBox>
      )}

      {adding && <AddFoodDialog onClose={() => setAdding(false)} />}
      {action && (action.mode === 'edit' ? <EditBatchDialog batch={action.batch} onClose={() => setAction(null)} /> : <UseDialog batch={action.batch} discard={action.mode === 'discard'} onClose={() => setAction(null)} />)}
    </div>
  );
}

function UseDialog({ batch, discard, onClose }: { batch: FoodBatchDto; discard: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useFoodMutations(workspace.id);
  const [qty, setQty] = useState(discard ? String(batch.quantity) : '1');
  const n = Number(qty);
  const valid = Number.isInteger(n) && n >= 1 && n <= batch.quantity;
  const submit = () =>
    valid &&
    m.use.mutate(
      { id: batch.id, quantity: n, discard },
      {
        onSuccess: (b) => {
          toast.success(b.status === 'ACTIVE' ? `${b.quantity}${b.unit} 남았습니다` : `${b.name}을(를) ${discard ? '폐기했습니다' : '다 사용했습니다'}`);
          onClose();
        },
        onError: (e) => toast.error(errMsg(e, '처리하지 못했습니다')),
      },
    );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={`${batch.name} ${discard ? '폐기' : '사용'}`}
        description={`남은 수량 ${batch.quantity}${batch.unit}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button variant={discard ? 'danger' : 'primary'} onClick={submit} loading={m.use.isPending} disabled={!valid}>
              {discard ? '폐기' : '사용'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label={`${discard ? '폐기할' : '사용한'} 수량 (${batch.unit})`} error={qty && !valid ? `1~${batch.quantity} 사이로 입력하세요` : undefined}>
            {(p) => <Input {...p} type="number" min={1} max={batch.quantity} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditBatchDialog({ batch, onClose }: { batch: FoodBatchDto; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const m = useFoodMutations(workspace.id);
  const [storage, setStorage] = useState<FoodStorage>(batch.storage);
  const [expiresOn, setExpiresOn] = useState(batch.expiresOn ?? '');
  const [openedOn, setOpenedOn] = useState(batch.openedOn ?? '');
  const submit = () =>
    m.update.mutate(
      { id: batch.id, storage, expiresOn: expiresOn || null, openedOn: openedOn || null },
      { onSuccess: () => (toast.success('저장했습니다'), onClose()), onError: (e) => toast.error(errMsg(e, '저장하지 못했습니다')) },
    );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={`${batch.name} 수정`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.update.isPending}>
              저장
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <StorageSelect value={storage} onChange={setStorage} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="소비기한">{(p) => <Input {...p} type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />}</Field>
            <Field label="개봉일">
              {(p) => (
                <div className="flex gap-1">
                  <Input {...p} type="date" max={today} value={openedOn} onChange={(e) => setOpenedOn(e.target.value)} />
                  {!openedOn && (
                    <Button type="button" variant="secondary" onClick={() => setOpenedOn(today)}>
                      오늘
                    </Button>
                  )}
                </div>
              )}
            </Field>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StorageSelect({ value, onChange }: { value: FoodStorage; onChange: (v: FoodStorage) => void }) {
  return (
    <Field label="보관">
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value as FoodStorage)}>
          {FoodStorages.map((s) => (
            <option key={s} value={s}>
              {FOOD_STORAGE_LABEL[s]}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** 식재료 넣기. 이름이 기존 식재료와 같으면 그 물건에 새 배치를 추가한다. 빠른 기록에서도 재사용 */
export function AddFoodDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useFoodMutations(workspace.id);
  const existing = useItems(workspace.id, { kind: 'FOOD' });
  const foods = existing.data?.pages.flatMap((p) => p.items) ?? [];
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('개');
  const [storage, setStorage] = useState<FoodStorage>('FRIDGE');
  const [expiresOn, setExpiresOn] = useState('');
  const [error, setError] = useState<string>();
  const match = foods.find((f) => f.name === name.trim());

  const submit = () => {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) return setError('수량은 1 이상의 정수입니다');
    m.create.mutate(
      match
        ? { itemId: match.id, quantity: qty, storage, expiresOn: expiresOn || null }
        : { name: name.trim(), unit: unit.trim() || '개', quantity: qty, storage, expiresOn: expiresOn || null },
      { onSuccess: (b) => (toast.success(`${b.name}을(를) 넣었습니다`), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="식재료 넣기"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.create.isPending} disabled={!name.trim()}>
              넣기
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="이름" hint={match ? `기존 '${match.name}'에 추가합니다 (현재 ${match.quantity}${match.unit})` : undefined}>
            {(p) => (
              <>
                <Input {...p} list="food-names" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 우유, 계란" autoFocus />
                <datalist id="food-names">
                  {foods.map((f) => (
                    <option key={f.id} value={f.name} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="수량">{(p) => <Input {...p} type="number" min={1} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
            <Field label="단위" hint={match ? '기존 식재료 단위 사용' : undefined}>
              {(p) => <Input {...p} value={match ? match.unit : unit} onChange={(e) => setUnit(e.target.value)} maxLength={10} disabled={Boolean(match)} />}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <StorageSelect value={storage} onChange={setStorage} />
            <Field label="소비기한">{(p) => <Input {...p} type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />}</Field>
          </div>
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
