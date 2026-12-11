'use client';

import { Command } from 'cmdk';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Blocks, CircleUser, Home, LogOut, Monitor, Moon, Search, Settings, Sun } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { ENTITY_META } from '@life-os/contracts';
import { entityHref } from '@/components/life/shared';
import { useSearch } from '@/lib/connected-queries';
import { useDebounced } from '@/lib/hooks';
import { ModuleIcon } from '@/lib/icons';
import { useLogout, useWorkspaces } from '@/lib/queries';
import { useWorkspaceContext } from './workspace-context';

function Item({ onSelect, icon, children, hint, value, keywords }: { onSelect: () => void; icon: ReactNode; children: ReactNode; hint?: string; value?: string; keywords?: string[] }) {
  return (
    <Command.Item
      onSelect={onSelect}
      value={value}
      keywords={keywords}
      className="flex h-10 cursor-pointer items-center gap-3 rounded-sm px-3 text-sm aria-selected:bg-surface-2 [&_svg]:size-4 [&_svg]:text-fg-subtle"
    >
      {icon}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-[12px] text-fg-subtle">{hint}</span>}
    </Command.Item>
  );
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Command.Group heading={heading} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:text-fg-subtle">
      {children}
    </Command.Group>
  );
}

/**
 * Command Palette (⌘K / Ctrl+K). 화면 이동·공간 전환·테마·로그아웃 + (Phase 3) 켜진 모듈의 생활 데이터 통합 검색.
 * 검색 결과는 서버가 이미 걸러 보내므로 cmdk 자체 필터에 걸리지 않도록 검색어를 keywords로 붙인다.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const { base, modules, workspace } = useWorkspaceContext();
  const { data: workspaces = [] } = useWorkspaces();
  const { setTheme } = useTheme();
  const logout = useLogout();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 200);
  const search = useSearch(workspace.id, open ? debounced : '');
  const hits = debounced && search.data?.query === debounced ? search.data.hits : [];

  const run = (fn: () => void) => {
    onOpenChange(false);
    setQuery('');
    fn();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/30" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[12vh] z-50 w-[min(560px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-surface shadow-pop">
          <DialogPrimitive.Title className="sr-only">명령 검색</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">화면 이동, 공간 전환, 테마 변경과 생활 데이터를 검색합니다</DialogPrimitive.Description>
          <Command label="명령 검색" loop>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 text-fg-subtle" aria-hidden />
              <Command.Input autoFocus value={query} onValueChange={setQuery} placeholder="화면, 명령, 물건·할 일·일정 등을 검색하세요" className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-subtle" />
            </div>
            <Command.List className="max-h-[50vh] overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-8 text-center text-[13px] text-fg-muted">일치하는 항목이 없습니다</Command.Empty>
              {hits.length > 0 && (
                <Group heading="생활 데이터">
                  {hits.map((h) => (
                    <Item
                      key={`${h.type}:${h.id}`}
                      value={`hit:${h.type}:${h.id}`}
                      keywords={[debounced]}
                      icon={<ModuleIcon name={modules.find((m) => m.key === h.module)?.icon ?? 'circle'} />}
                      hint={[ENTITY_META[h.type].label, h.subtitle].filter(Boolean).join(' · ')}
                      onSelect={() => run(() => router.push(entityHref(base, h.type, h.id)))}
                    >
                      {h.title}
                    </Item>
                  ))}
                </Group>
              )}
              {debounced && search.isFetching && !hits.length && (
                <p className="px-3 py-2 text-[12px] text-fg-subtle">생활 데이터 검색 중…</p>
              )}
              <Group heading="이동">
                <Item icon={<Home />} onSelect={() => run(() => router.push(base))}>홈</Item>
                {modules
                  .filter((m) => m.enabled && !m.isCore)
                  .map((m) => (
                    <Item key={m.key} icon={<ModuleIcon name={m.icon} />} onSelect={() => run(() => router.push(`${base}/m/${m.key}`))}>
                      {m.name}
                    </Item>
                  ))}
                <Item icon={<Blocks />} onSelect={() => run(() => router.push(`${base}/modules`))}>모듈 관리</Item>
                <Item icon={<Settings />} onSelect={() => run(() => router.push(`${base}/settings`))}>공간 설정</Item>
                <Item icon={<CircleUser />} onSelect={() => run(() => router.push(`${base}/me`))}>내 정보</Item>
              </Group>
              {workspaces.length > 1 && (
                <Group heading="공간 전환">
                  {workspaces
                    .filter((w) => w.id !== workspace.id)
                    .map((w) => (
                      <Item key={w.id} icon={<span className="size-4 rounded-[4px] bg-surface-3 text-center text-[10px] leading-4">{w.name.charAt(0)}</span>} onSelect={() => run(() => router.push(`/w/${w.id}`))}>
                        {w.name}
                      </Item>
                    ))}
                </Group>
              )}
              <Group heading="화면">
                <Item icon={<Sun />} onSelect={() => run(() => setTheme('light'))}>라이트 모드</Item>
                <Item icon={<Moon />} onSelect={() => run(() => setTheme('dark'))}>다크 모드</Item>
                <Item icon={<Monitor />} onSelect={() => run(() => setTheme('system'))}>시스템 설정 따르기</Item>
              </Group>
              <Group heading="계정">
                <Item icon={<LogOut />} onSelect={() => run(() => logout.mutate(undefined, { onSettled: () => router.replace('/login') }))}>로그아웃</Item>
              </Group>
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
