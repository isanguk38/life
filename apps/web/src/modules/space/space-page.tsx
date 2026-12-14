'use client';

import { ChevronRight, House, Map as MapIcon, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { MAX_SPACE_DEPTH, SPACE_KIND_LABEL, SpaceKinds, depthOf, spacePath, subtreeHeight, wouldCreateCycle, type SpaceDto, type SpaceKind } from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useItems, useSpaceMutations, useSpaces } from '@/lib/life-queries';
import { cn } from '@/lib/utils';

/** 배치도 편집기 (Konva, 브라우저 전용) */
const LayoutEditor = dynamic(() => import('./layout-editor'), { ssr: false, loading: () => <Skeleton className="h-72" /> });

type DialogState = { mode: 'create'; parentId: string | null } | { mode: 'edit'; space: SpaceDto } | null;

export function SpacePage() {
  const { workspace, can } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useSpaces(workspace.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const writable = can('data.write');
  const spaces = useMemo(() => data ?? [], [data]);
  const selected = spaces.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <ModuleHeader
        title="우리 집"
        description="집 › 방 › 수납장 › 서랍처럼 실제 공간을 나누고 물건의 위치로 사용합니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setDialog({ mode: 'create', parentId: null })}>
              <Plus /> 장소 추가
            </Button>
          )
        }
      />
      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !spaces.length ? (
        <EmptyState
          icon={House}
          title="아직 등록한 장소가 없습니다"
          description="먼저 '우리 집'처럼 가장 큰 장소를 만들고, 그 안에 방과 수납장을 추가하세요."
          action={writable && <Button size="sm" onClick={() => setDialog({ mode: 'create', parentId: null })}>첫 장소 만들기</Button>}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <SpaceTree spaces={spaces} selectedId={selectedId} onSelect={setSelectedId} />
          {selected ? (
            <SpaceDetail
              space={selected}
              spaces={spaces}
              writable={writable}
              onAddChild={() => setDialog({ mode: 'create', parentId: selected.id })}
              onEdit={() => setDialog({ mode: 'edit', space: selected })}
              onDeleted={() => setSelectedId(selected.parentId)}
            />
          ) : (
            <p className="hidden rounded-md border border-dashed border-border p-6 text-center text-[13px] text-fg-muted lg:block">
              왼쪽에서 장소를 선택하면 하위 장소와 보관 중인 물건을 볼 수 있습니다.
            </p>
          )}
        </div>
      )}
      {dialog && <SpaceDialog state={dialog} spaces={spaces} onClose={() => setDialog(null)} onSaved={(s) => setSelectedId(s.id)} />}
    </div>
  );
}

function SpaceTree({ spaces, selectedId, onSelect }: { spaces: SpaceDto[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const children = useMemo(() => {
    const map = new Map<string | null, SpaceDto[]>();
    for (const s of spaces) map.set(s.parentId, [...(map.get(s.parentId) ?? []), s]);
    return map;
  }, [spaces]);

  const render = (parentId: string | null, depth: number): React.ReactNode =>
    (children.get(parentId) ?? []).map((s) => {
      const kids = children.get(s.id)?.length ?? 0;
      return (
        <li key={s.id}>
          <button
            type="button"
            onClick={() => onSelect(s.id)}
            aria-current={selectedId === s.id ? 'true' : undefined}
            className={cn(
              'flex w-full items-center gap-2 py-2.5 pr-3 text-left text-sm hover:bg-surface-2',
              selectedId === s.id && 'bg-accent-soft text-accent hover:bg-accent-soft',
            )}
            style={{ paddingLeft: 12 + depth * 20 }}
          >
            {depth > 0 && <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />}
            <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
            <span className="text-[12px] text-fg-subtle">{SPACE_KIND_LABEL[s.kind]}</span>
            {kids > 0 && <span className="text-[12px] text-fg-subtle tabular">{kids}</span>}
          </button>
          {kids > 0 && <ul>{render(s.id, depth + 1)}</ul>}
        </li>
      );
    });

  return (
    <nav aria-label="장소 목록" className="min-w-0">
      <ul className="overflow-hidden rounded-md border border-border bg-surface py-1">{render(null, 0)}</ul>
    </nav>
  );
}

function SpaceDetail({
  space,
  spaces,
  writable,
  onAddChild,
  onEdit,
  onDeleted,
}: {
  space: SpaceDto;
  spaces: SpaceDto[];
  writable: boolean;
  onAddChild: () => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { workspace, modules, base } = useWorkspaceContext();
  const inventoryOn = modules.some((m) => m.key === 'inventory' && m.enabled);
  const items = useItems(workspace.id, { spaceId: space.id }, inventoryOn);
  const { remove } = useSpaceMutations(workspace.id);
  const path = spacePath(spaces, space.id);
  const childCount = spaces.filter((s) => s.parentId === space.id).length;
  const canAddChild = depthOf(spaces, space.id) < MAX_SPACE_DEPTH;
  const list = items.data?.pages.flatMap((p) => p.items) ?? [];
  const [showLayout, setShowLayout] = useState(false);

  return (
    <section aria-labelledby="space-detail" className="min-w-0">
      <p className="text-[12px] text-fg-subtle">{path.join(' › ')}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <h2 id="space-detail" className="text-heading">
          {space.name}
        </h2>
        <Badge>{SPACE_KIND_LABEL[space.kind]}</Badge>
      </div>
      {writable && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={onAddChild} disabled={!canAddChild} title={canAddChild ? undefined : `최대 ${MAX_SPACE_DEPTH}단계`}>
            <Plus /> 하위 장소
          </Button>
          <Button size="sm" variant="secondary" onClick={onEdit}>
            <Pencil /> 수정·이동
          </Button>
          <Button
            size="sm"
            variant="danger-ghost"
            loading={remove.isPending}
            onClick={() => {
              if (childCount > 0) return toast.error('하위 장소가 있어 삭제할 수 없습니다. 먼저 옮기거나 삭제하세요.');
              if (!confirm(`'${space.name}'을(를) 삭제할까요? 이곳의 물건은 '위치 없음'이 됩니다.`)) return;
              remove.mutate(space.id, {
                onSuccess: () => (toast.success('삭제했습니다'), onDeleted()),
                onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')),
              });
            }}
          >
            <Trash2 /> 삭제
          </Button>
        </div>
      )}

      <div className="mb-2 mt-6 flex items-center gap-2">
        <h3 className="text-caption text-fg-subtle">배치도</h3>
        <Button size="sm" variant="ghost" onClick={() => setShowLayout((v) => !v)} aria-expanded={showLayout}>
          <MapIcon /> {showLayout ? '접기' : '열기'}
        </Button>
      </div>
      {showLayout && <LayoutEditor key={space.id} space={space} spaces={spaces} writable={writable} />}

      <h3 className="mb-2 mt-6 text-caption text-fg-subtle">보관 중인 물건</h3>
      {!inventoryOn ? (
        <p className="text-[13px] text-fg-muted">물건 모듈을 켜면 이 장소에 보관 중인 물건을 볼 수 있습니다.</p>
      ) : items.isLoading ? (
        <RowsSkeleton rows={2} />
      ) : !list.length ? (
        <EmptyState icon={Package} title="이곳에 등록된 물건이 없습니다" className="py-6" />
      ) : (
        <ListBox>
          {list.map((i) => (
            <li key={i.id}>
              <Link href={`${base}/m/inventory?item=${i.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
                <span className="text-[13px] text-fg-muted tabular">
                  {i.quantity}
                  {i.unit}
                </span>
              </Link>
            </li>
          ))}
        </ListBox>
      )}
    </section>
  );
}

function SpaceDialog({ state, spaces, onClose, onSaved }: { state: NonNullable<DialogState>; spaces: SpaceDto[]; onClose: () => void; onSaved: (s: SpaceDto) => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useSpaceMutations(workspace.id);
  const editing = state.mode === 'edit' ? state.space : null;
  const [name, setName] = useState(editing?.name ?? '');
  const [kind, setKind] = useState<SpaceKind>(editing?.kind ?? (state.mode === 'create' && !state.parentId ? 'HOME' : 'ROOM'));
  const [parentId, setParentId] = useState<string>(editing ? (editing.parentId ?? '') : state.mode === 'create' ? (state.parentId ?? '') : '');
  const [error, setError] = useState<string>();

  useEffect(() => setError(undefined), [name, kind, parentId]);

  // 이동 가능한 상위 장소: 자기 자신·하위가 아니고 깊이 제한을 넘지 않는 곳
  const parentOptions = useMemo(() => {
    const height = editing ? subtreeHeight(spaces, editing.id) : 1;
    return spaces.filter((s) => (!editing || !wouldCreateCycle(spaces, editing.id, s.id)) && depthOf(spaces, s.id) + height <= MAX_SPACE_DEPTH);
  }, [spaces, editing]);

  const submit = () => {
    const done = {
      onSuccess: (s: SpaceDto) => {
        toast.success(editing ? '저장했습니다' : '장소를 추가했습니다');
        onSaved(s);
        onClose();
      },
      onError: (e: unknown) => setError(errMsg(e, '저장하지 못했습니다')),
    };
    if (editing) m.update.mutate({ id: editing.id, name: name.trim(), kind, parentId: parentId || null }, done);
    else m.create.mutate({ name: name.trim(), kind, parentId: parentId || null }, done);
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={editing ? '장소 수정·이동' : '장소 추가'}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.create.isPending || m.update.isPending} disabled={!name.trim()}>
              저장
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="이름" error={error}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="예: 주방, 상부장, 첫째 서랍" autoFocus />}
          </Field>
          <Field label="종류">
            {(p) => (
              <Select {...p} value={kind} onChange={(e) => setKind(e.target.value as SpaceKind)}>
                {SpaceKinds.map((k) => (
                  <option key={k} value={k}>
                    {SPACE_KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="상위 장소" hint={editing ? '자기 자신이나 하위 장소로는 옮길 수 없습니다' : undefined}>
            {(p) => (
              <Select {...p} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">최상위</option>
                {parentOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {spacePath(spaces, s.id).join(' › ')}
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

