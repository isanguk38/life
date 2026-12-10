'use client';

import { Bell, CircleUser, LogOut, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sun, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useState, type ReactNode } from 'react';
import { Logo } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/menu';
import { Avatar, Kbd, Tooltip } from '@/components/ui/misc';
import { useOnline } from '@/lib/hooks';
import { useLogout } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { CommandPalette } from './command-palette';
import { MobileTabBar, SidebarNav } from './nav';
import { QuickRecordDialog } from './quick-record';
import { useWorkspaceContext } from './workspace-context';
import { WorkspaceSwitcher } from './workspace-switcher';

function ProfileMenu() {
  const { me, base } = useWorkspaceContext();
  const { setTheme } = useTheme();
  const logout = useLogout();
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full" aria-label="프로필 메뉴">
        <Avatar name={me.displayName} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <span className="block text-sm font-medium text-fg">{me.displayName}</span>
          <span className="block truncate font-normal">{me.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(`${base}/me`)}><CircleUser /> 내 정보</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(`${base}/settings`)}><Settings /> 공간 설정</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setTheme('light')}><Sun /> 라이트</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme('dark')}><Moon /> 다크</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme('system')}><Monitor /> 시스템</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => logout.mutate(undefined, { onSettled: () => router.replace('/login') })}>
          <LogOut /> 로그아웃
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NotificationButton() {
  return (
    <Tooltip content="알림 센터는 자동화 엔진과 함께 Phase 4에서 제공됩니다">
      <span tabIndex={0} className="inline-flex">
        <Button variant="ghost" size="icon" disabled aria-label="알림 (Phase 4 예정)">
          <Bell />
        </Button>
      </span>
    </Tooltip>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { workspace } = useWorkspaceContext();
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const online = useOnline();

  useEffect(() => {
    setCollapsed(localStorage.getItem('lifeos:sidebar') === 'collapsed');
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleSidebar = () => {
    setCollapsed((v) => {
      localStorage.setItem('lifeos:sidebar', v ? 'expanded' : 'collapsed');
      return !v;
    });
  };

  return (
    <div className="min-h-dvh md:flex">
      {/* PC·태블릿 사이드바 */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface-2 md:flex',
          collapsed ? 'w-16' : 'w-[248px] max-lg:w-16',
        )}
      >
        <div className={cn('flex h-14 items-center px-4', collapsed ? 'justify-center px-0' : 'justify-between max-lg:justify-center max-lg:px-0')}>
          <Link href="/" className={cn(collapsed && 'hidden', 'max-lg:hidden')} aria-label="Life OS 홈">
            <Logo className="text-[14px]" />
          </Link>
          <Button variant="ghost" size="icon-sm" onClick={toggleSidebar} aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'} className="max-lg:hidden">
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>
        <div className="px-3 pb-2">
          <div className="max-lg:hidden">
            <WorkspaceSwitcher collapsed={collapsed} />
          </div>
          <div className="lg:hidden">
            <WorkspaceSwitcher collapsed />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          <div className="max-lg:hidden">
            <SidebarNav collapsed={collapsed} />
          </div>
          <div className="lg:hidden">
            <SidebarNav collapsed />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 상단 바 */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-bg/90 px-4 backdrop-blur md:px-6">
          <div className="min-w-0 flex-1 md:hidden">
            <WorkspaceSwitcher />
          </div>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden h-9 w-full max-w-sm items-center gap-2 rounded-md border border-border bg-surface px-3 text-[13px] text-fg-subtle hover:border-border-strong md:flex"
          >
            <Search className="size-4" aria-hidden />
            <span className="flex-1 text-left">화면·명령 검색</span>
            <Kbd>Ctrl K</Kbd>
          </button>
          <div className="flex flex-1 items-center justify-end gap-1">
            <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setPaletteOpen(true)} aria-label="검색">
              <Search />
            </Button>
            <Button size="sm" className="hidden md:inline-flex" onClick={() => setQuickOpen(true)}>
              <Plus /> 빠른 기록
            </Button>
            <NotificationButton />
            <ProfileMenu />
          </div>
        </header>

        {!online && (
          <div role="status" className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-[13px] md:px-6">
            <WifiOff className="size-4" aria-hidden /> 오프라인 상태입니다. 연결되면 최신 정보를 다시 불러옵니다.
          </div>
        )}

        <main id="main" className="mx-auto w-full max-w-[1280px] flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-6" data-workspace={workspace.id}>
          {children}
        </main>
      </div>

      {/* 모바일 빠른 기록 FAB + 하단 탭 */}
      <Button
        className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-30 size-14 rounded-full shadow-pop md:hidden [&_svg]:size-6"
        onClick={() => setQuickOpen(true)}
        aria-label="빠른 기록"
      >
        <Plus />
      </Button>
      <MobileTabBar />

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <QuickRecordDialog open={quickOpen} onOpenChange={setQuickOpen} />
    </div>
  );
}
