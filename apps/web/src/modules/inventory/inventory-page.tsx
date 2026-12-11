'use client';

import { ImagePlus, Minus, Package, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ITEM_KIND_LABEL,
  MOVEMENT_REASON_LABEL,
  parseMoneyInput,
  spacePath,
  type ItemDto,
  type ItemKind,
} from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, Money, MoneyInput, moneyToInput, RowsSkeleton, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { LinksPanel } from '@/components/life/links-panel';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Switch } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { fileUrl, useItem, useItemMutations, useItems, useMovements, useSpaces, useUploadImage, type ItemFilter } from '@/lib/life-queries';
import { cn, relativeTime } from '@/lib/utils';

export function InventoryPage() {
  const { workspace, can } = useWorkspaceContext();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get('item');
  // 장소 QR(Phase 5)로 들어오면 그 장소의 물건만 본다
  const spaceFilter = params.get('space') ?? undefined;
  const spaceList = useSpaces(workspace.id, Boolean(spaceFilter));
  const spaceName = spaceList.data?.find((s) => s.id === spaceFilter)?.name;
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [lowStock, setLowStock] = useState(false);
  const [form, setForm] = useState<ItemDto | 'new' | null>(null);
  const writable = can('data.write');

  // 검색어 입력이 멈춘 뒤 조회 (매 글자마다 요청하지 않음)
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const filter: ItemFilter = { q: q || undefined, kind: kind || undefined, spaceId: spaceFilter, lowStock: lowStock || undefined };
  const query = useItems(workspace.id, filter);
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = Boolean(q || kind || lowStock || spaceFilter);

  const openItem = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('item', id);
    else next.delete('item');
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  return (
    <div className="flex flex-col gap-5">
      <ModuleHeader
        title="물건"
        description="물건·자산과 소모품의 위치, 수량, 입출고 이력"
        actions={
          writable && (
            <Button size="sm" onClick={() => setForm('new')}>
              <Plus /> 물건 등록
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative md:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="이름으로 검색" className="pl-9" aria-label="물건 검색" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')} className="h-9 w-32 text-[13px]" aria-label="종류 필터">
            <option value="">모든 종류</option>
            {(Object.keys(ITEM_KIND_LABEL) as ItemKind[]).map((k) => (
              <option key={k} value={k}>
                {ITEM_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Switch checked={lowStock} onCheckedChange={setLowStock} label="재고 부족만 보기" />
            재고 부족만
          </label>
          {spaceFilter && (
            <Badge tone="accent" className="gap-1">
              장소: {spaceName ?? '불러오는 중'}
              <button
                type="button"
                aria-label="장소 필터 지우기"
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete('space');
                  router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
                }}
              >
                <X className="size-3" />
              </button>
            </Badge>
          )}
        </div>
      </div>

      {query.isLoading ? (
        <RowsSkeleton />
      ) : query.error ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !items.length ? (
        <EmptyState
          icon={Package}
          title={filtered ? '조건에 맞는 물건이 없습니다' : '등록된 물건이 없습니다'}
          description={filtered ? '검색어나 필터를 바꿔 보세요.' : '가전·가구 같은 자산이나 휴지·세제 같은 소모품을 등록하세요. 식재료는 냉장고에서 넣습니다.'}
          action={!filtered && writable && <Button size="sm" onClick={() => setForm('new')}>물건 등록</Button>}
        />
      ) : (
        <>
          <ListBox>
            {items.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => openItem(i.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2">
                  <Thumb item={i} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      <span className="truncate">{i.name}</span>
                      {i.lowStock && <Badge tone="warning">재고 부족</Badge>}
                    </span>
                    <span className="block truncate text-[12px] text-fg-muted">
                      {[ITEM_KIND_LABEL[i.kind], i.category, i.spaceName].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="text-sm tabular">
                    {i.quantity}
                    <span className="text-fg-muted">{i.unit}</span>
                  </span>
                </button>
              </li>
            ))}
          </ListBox>
          {query.hasNextPage && (
            <Button variant="secondary" size="sm" className="self-center" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              더 보기
            </Button>
          )}
        </>
      )}

      {openId && <ItemSheet id={openId} onClose={() => openItem(null)} onEdit={(item) => setForm(item)} />}
      {form && <ItemFormDialog item={form === 'new' ? null : form} onClose={() => setForm(null)} onCreated={(item) => openItem(item.id)} />}
    </div>
  );
}

function Thumb({ item, size = 'sm' }: { item: ItemDto; size?: 'sm' | 'lg' }) {
  const { workspace } = useWorkspaceContext();
  const box = size === 'sm' ? 'size-10' : 'size-20';
  if (item.imageFileId) {
    // eslint-disable-next-line @next/next/no-img-element -- 인증 쿠키가 필요한 same-origin 이미지 (next/image 최적화 대상 아님)
    return <img src={fileUrl(workspace.id, item.imageFileId)} alt="" className={cn(box, 'shrink-0 rounded-md object-cover')} loading="lazy" />;
  }
  return (
    <span className={cn(box, 'flex shrink-0 items-center justify-center rounded-md bg-surface-2')}>
      <Package className="size-4 text-fg-subtle" aria-hidden />
    </span>
  );
}

const ADJUSTMENTS = [
  { reason: 'STOCK_IN', label: '입고', sign: 1 },
  { reason: 'CONSUME', label: '사용', sign: -1 },
  { reason: 'DISCARD', label: '폐기', sign: -1 },
] as const;

function ItemSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (item: ItemDto) => void }) {
  const { workspace, can, base } = useWorkspaceContext();
  const { data: item, isLoading, error } = useItem(workspace.id, id);
  const movements = useMovements(workspace.id, id);
  const m = useItemMutations(workspace.id);
  const [amount, setAmount] = useState('1');
  const writable = can('data.write');

  const adjust = (reason: (typeof ADJUSTMENTS)[number]['reason'], sign: 1 | -1) => {
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 1) return toast.error('1 이상의 정수를 입력하세요');
    m.move.mutate(
      { id, reason, delta: sign * n },
      { onSuccess: (it) => toast.success(`${MOVEMENT_REASON_LABEL[reason]} → 현재 ${it.quantity}${it.unit}`), onError: (e) => toast.error(errMsg(e, '변경하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={item?.name ?? '물건'} description={item ? ITEM_KIND_LABEL[item.kind] : undefined}>
        {isLoading ? (
          <RowsSkeleton rows={3} />
        ) : error || !item ? (
          <ErrorState message={error?.message ?? '물건을 찾을 수 없습니다'} />
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex gap-4">
              <Thumb item={item} size="lg" />
              <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                <div>
                  <dt className="text-fg-subtle">수량</dt>
                  <dd className="text-[18px] font-semibold tabular">
                    {item.quantity}
                    <span className="text-[13px] font-normal text-fg-muted">{item.unit}</span>
                    {item.lowStock && <Badge tone="warning" className="ml-1.5 align-middle">부족</Badge>}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-subtle">최소 재고</dt>
                  <dd className="tabular">{item.minQuantity ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-fg-subtle">위치</dt>
                  <dd className="truncate">{item.spaceName ?? '위치 없음'}</dd>
                </div>
                <div>
                  <dt className="text-fg-subtle">분류</dt>
                  <dd className="truncate">{item.category ?? '—'}</dd>
                </div>
                {item.purchasePrice !== null && (
                  <div>
                    <dt className="text-fg-subtle">구매 가격</dt>
                    <dd>
                      <Money value={item.purchasePrice} />
                    </dd>
                  </div>
                )}
                {item.warrantyUntil && (
                  <div>
                    <dt className="text-fg-subtle">보증 만료</dt>
                    <dd className="tabular">{item.warrantyUntil}</dd>
                  </div>
                )}
              </dl>
            </div>
            {item.memo && <p className="whitespace-pre-wrap rounded-md bg-surface-2 px-3 py-2 text-[13px]">{item.memo}</p>}

            {writable &&
              (item.kind === 'FOOD' ? (
                <p className="text-[13px] text-fg-muted">
                  식재료 수량은{' '}
                  <a href={`${base}/m/food`} className="text-accent underline-offset-2 hover:underline">
                    냉장고
                  </a>
                  에서 배치(구매 단위)별로 사용·폐기합니다.
                </p>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="수량 변경">
                    {(p) => <Input {...p} type="number" min={1} max={100000} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-24" />}
                  </Field>
                  {ADJUSTMENTS.map((a) => (
                    <Button key={a.reason} variant="secondary" size="md" loading={m.move.isPending && m.move.variables?.reason === a.reason} onClick={() => adjust(a.reason, a.sign)}>
                      {a.sign > 0 ? <Plus /> : <Minus />} {a.label}
                    </Button>
                  ))}
                </div>
              ))}

            <section aria-labelledby="mv-title">
              <h3 id="mv-title" className="mb-2 text-caption text-fg-subtle">
                최근 이력
              </h3>
              {movements.isLoading ? (
                <RowsSkeleton rows={2} />
              ) : !movements.data?.length ? (
                <p className="text-[13px] text-fg-muted">아직 이력이 없습니다.</p>
              ) : (
                <ol className="flex flex-col">
                  {movements.data.map((mv) => (
                    <li key={mv.id} className="flex items-center gap-3 border-b border-border py-2 text-[13px] last:border-0">
                      <span className={cn('w-12 text-right font-medium tabular', mv.delta > 0 ? 'text-accent' : 'text-fg')}>
                        {mv.delta > 0 ? '+' : ''}
                        {mv.delta}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {MOVEMENT_REASON_LABEL[mv.reason]}
                        <span className="text-fg-muted"> · {mv.actorName ?? '알 수 없음'}{mv.note ? ` · ${mv.note}` : ''}</span>
                      </span>
                      <span className="shrink-0 text-[12px] text-fg-subtle tabular">{relativeTime(mv.createdAt)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <div className="border-t border-border pt-4">
              <LinksPanel entity={{ type: 'item', id: item.id }} writable={writable} />
            </div>

            {writable && (
              <div className="flex justify-between gap-2 border-t border-border pt-4">
                <Button
                  variant="danger-ghost"
                  loading={m.remove.isPending}
                  onClick={() => {
                    if (!confirm(`'${item.name}'을(를) 삭제할까요? 이력${item.kind === 'FOOD' ? '과 냉장고 배치' : ''}도 함께 삭제됩니다.`)) return;
                    m.remove.mutate(item.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
                <Button variant="secondary" onClick={() => onEdit(item)}>
                  <Pencil /> 정보 수정
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 물건 등록·수정. 빠른 기록에서도 재사용한다 */
export function ItemFormDialog({ item, onClose, onCreated }: { item: ItemDto | null; onClose: () => void; onCreated?: (item: ItemDto) => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const spaceOn = modules.some((mod) => mod.key === 'space' && mod.enabled);
  const spaces = useSpaces(workspace.id, spaceOn);
  const m = useItemMutations(workspace.id);
  const upload = useUploadImage(workspace.id);
  const fileInput = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(item?.name ?? '');
  const [kind, setKind] = useState<'ASSET' | 'CONSUMABLE'>(item?.kind === 'ASSET' ? 'ASSET' : 'CONSUMABLE');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState(item?.unit ?? '개');
  const [minQuantity, setMinQuantity] = useState(item?.minQuantity?.toString() ?? '');
  const [category, setCategory] = useState(item?.category ?? '');
  const [spaceId, setSpaceId] = useState(item?.spaceId ?? '');
  const [purchasedOn, setPurchasedOn] = useState(item?.purchasedOn ?? '');
  const [price, setPrice] = useState(moneyToInput(item?.purchasePrice));
  const [warrantyUntil, setWarrantyUntil] = useState(item?.warrantyUntil ?? '');
  const [memo, setMemo] = useState(item?.memo ?? '');
  const [imageFileId, setImageFileId] = useState<string | null>(item?.imageFileId ?? null);
  const [error, setError] = useState<string>();

  const spaceOptions = useMemo(() => (spaces.data ?? []).map((s) => ({ id: s.id, label: spacePath(spaces.data ?? [], s.id).join(' › ') })), [spaces.data]);

  const submit = () => {
    const purchasePrice = price ? parseMoneyInput(price, workspace.currency) : null;
    if (price && !purchasePrice) return setError('구매 가격을 확인하세요');
    const min = minQuantity === '' ? null : Number(minQuantity);
    if (min !== null && (!Number.isInteger(min) || min < 0)) return setError('최소 재고는 0 이상의 정수입니다');
    const common = {
      name: name.trim(),
      unit: unit.trim() || '개',
      minQuantity: min,
      category: category.trim() || null,
      spaceId: spaceId || null,
      purchasedOn: purchasedOn || null,
      purchasePrice,
      warrantyUntil: warrantyUntil || null,
      memo: memo.trim() || null,
      imageFileId,
    };
    const onError = (e: unknown) => setError(errMsg(e, '저장하지 못했습니다'));
    if (item) {
      m.update.mutate({ id: item.id, version: item.version, ...common }, { onSuccess: () => (toast.success('저장했습니다'), onClose()), onError });
    } else {
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 0) return setError('수량은 0 이상의 정수입니다');
      m.create.mutate({ ...common, kind, quantity: qty }, { onSuccess: (created) => (toast.success('등록했습니다'), onClose(), onCreated?.(created)), onError });
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={item ? '물건 정보 수정' : '물건 등록'}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.create.isPending || m.update.isPending} disabled={!name.trim() || upload.isPending}>
              저장
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-border-strong bg-surface-2 hover:border-accent"
              aria-label={imageFileId ? '사진 바꾸기' : '사진 추가'}
            >
              {imageFileId ? (
                // eslint-disable-next-line @next/next/no-img-element -- 인증이 필요한 same-origin 이미지
                <img src={fileUrl(workspace.id, imageFileId)} alt="" className="size-full object-cover" />
              ) : (
                <ImagePlus className="size-5 text-fg-subtle" aria-hidden />
              )}
            </button>
            <div className="text-[12px] text-fg-muted">
              <p>JPG·PNG·WEBP, 5MB 이하</p>
              {upload.isPending && <p>올리는 중…</p>}
              {imageFileId && !upload.isPending && (
                <button type="button" className="mt-1 inline-flex items-center gap-1 text-danger hover:underline" onClick={() => setImageFileId(null)}>
                  <X className="size-3" /> 사진 빼기
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > 5 * 1024 * 1024) return toast.error('5MB 이하 이미지만 올릴 수 있습니다');
                upload.mutate(file, { onSuccess: (f) => setImageFileId(f.id), onError: (err) => toast.error(errMsg(err, '사진을 올리지 못했습니다')) });
              }}
            />
          </div>
          <Field label="이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 공기청정기, 휴지" autoFocus />}</Field>
          {!item && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="종류">
                {(p) => (
                  <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as 'ASSET' | 'CONSUMABLE')}>
                    <option value="CONSUMABLE">소모품</option>
                    <option value="ASSET">물건·자산</option>
                  </Select>
                )}
              </Field>
              <Field label="처음 수량">{(p) => <Input {...p} type="number" min={0} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="단위">{(p) => <Input {...p} value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={10} placeholder="개, 롤, 병" />}</Field>
            <Field label="최소 재고" hint="이하가 되면 재고 부족">
              {(p) => <Input {...p} type="number" min={0} inputMode="numeric" value={minQuantity} onChange={(e) => setMinQuantity(e.target.value)} placeholder="없음" />}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="분류">{(p) => <Input {...p} value={category} onChange={(e) => setCategory(e.target.value)} maxLength={30} placeholder="예: 욕실" />}</Field>
            <Field label="위치" hint={spaceOn ? undefined : '우리 집 모듈을 켜면 선택 가능'}>
              {(p) => (
                <Select {...p} value={spaceId} onChange={(e) => setSpaceId(e.target.value)} disabled={!spaceOn}>
                  <option value="">위치 없음</option>
                  {spaceOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="구매일">{(p) => <Input {...p} type="date" max={today} value={purchasedOn} onChange={(e) => setPurchasedOn(e.target.value)} />}</Field>
            <Field label="구매 가격">{(p) => <MoneyInput {...p} value={price} onValueChange={setPrice} placeholder="선택" />}</Field>
          </div>
          <Field label="보증 만료일">{(p) => <Input {...p} type="date" value={warrantyUntil} onChange={(e) => setWarrantyUntil(e.target.value)} />}</Field>
          <Field label="메모">
            {(p) => (
              <textarea
                {...p}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-sm border border-border bg-surface px-3 py-2 text-sm placeholder:text-fg-subtle hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            )}
          </Field>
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
