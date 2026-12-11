'use client';

import { Link2, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ENTITY_META, type EntityRef } from '@life-os/contracts';
import { entityHref, errMsg } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { useLinkMutations, useLinks, useSearch } from '@/lib/connected-queries';
import { useDebounced } from '@/lib/hooks';

/**
 * Life Graph 연결 목록 + 연결 추가 (통합 검색으로 상대 항목 찾기).
 * 자동 연결(예: 거래 → 구독 결제)은 표시만 하고 해제 버튼이 없다.
 */
export function LinksPanel({ entity, writable }: { entity: EntityRef; writable: boolean }) {
  const { workspace, base } = useWorkspaceContext();
  const router = useRouter();
  const links = useLinks(workspace.id, entity);
  const m = useLinkMutations(workspace.id);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const debounced = useDebounced(q.trim(), 250);
  const search = useSearch(workspace.id, adding ? debounced : '');
  const linkedIds = new Set((links.data ?? []).map((l) => l.other.id));
  const candidates = (search.data?.hits ?? []).filter((h) => !(h.type === entity.type && h.id === entity.id) && !linkedIds.has(h.id));

  return (
    <section aria-label="연결된 항목" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-fg-muted">
          <Link2 className="size-3.5" aria-hidden /> 연결된 항목
        </h3>
        {writable && !adding && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus /> 연결
          </Button>
        )}
      </div>
      {links.isLoading ? (
        <p className="text-[13px] text-fg-subtle">불러오는 중…</p>
      ) : links.error ? (
        <p className="text-[13px] text-danger">연결을 불러오지 못했습니다</p>
      ) : !links.data?.length && !adding ? (
        <p className="text-[13px] text-fg-subtle">다른 모듈의 물건·할 일·일정 등과 연결해 함께 볼 수 있습니다.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {links.data?.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-sm bg-surface-2 px-2.5 py-1.5 text-[13px]">
              <Badge>{ENTITY_META[l.other.type].label}</Badge>
              {l.other.available ? (
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => router.push(entityHref(base, l.other.type, l.other.id))}>
                  {l.other.title}
                  {l.other.subtitle && <span className="ml-1.5 text-fg-subtle">{l.other.subtitle}</span>}
                </button>
              ) : (
                <span className="min-w-0 flex-1 truncate text-fg-subtle">{l.other.title}</span>
              )}
              {l.automatic && <span className="text-[12px] text-fg-subtle">자동</span>}
              {writable && !l.automatic && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${l.other.title} 연결 해제`}
                  onClick={() => m.remove.mutate(l.id, { onError: (e) => toast.error(errMsg(e, '해제하지 못했습니다')) })}
                >
                  <X />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-2">
          <div className="flex gap-2">
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="연결할 항목 검색 (물건, 할 일, 일정…)" aria-label="연결할 항목 검색" maxLength={60} />
            <Button variant="secondary" size="sm" onClick={() => (setAdding(false), setQ(''))}>
              닫기
            </Button>
          </div>
          {debounced && (
            <ul className="flex max-h-48 flex-col overflow-y-auto">
              {search.isFetching && !search.data ? (
                <li className="px-2 py-1.5 text-[13px] text-fg-subtle">검색 중…</li>
              ) : !candidates.length ? (
                <li className="px-2 py-1.5 text-[13px] text-fg-subtle">찾은 항목이 없습니다</li>
              ) : (
                candidates.map((h) => (
                  <li key={`${h.type}:${h.id}`}>
                    <button
                      type="button"
                      disabled={m.create.isPending}
                      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[13px] hover:bg-surface-2"
                      onClick={() =>
                        m.create.mutate(
                          { source: entity, target: { type: h.type, id: h.id } },
                          { onSuccess: () => (setAdding(false), setQ('')), onError: (e) => toast.error(errMsg(e, '연결하지 못했습니다')) },
                        )
                      }
                    >
                      <Badge>{ENTITY_META[h.type].label}</Badge>
                      <span className="min-w-0 flex-1 truncate">{h.title}</span>
                      {h.subtitle && <span className="shrink-0 text-fg-subtle">{h.subtitle}</span>}
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
