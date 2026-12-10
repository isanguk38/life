'use client';

import { Blocks, Calendar, CircleUser, Home, LayoutGrid, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ModuleIcon } from '@/lib/icons';
import { cn } from '@/lib/utils';
import { useWorkspaceContext } from './workspace-context';

function NavLink({ href, active, icon, children, collapsed, trailing }: {
  href: string;
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
  collapsed?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? String(children) : undefined}
      className={cn(
        'group flex h-8 items-center gap-2.5 rounded-sm px-2 text-[13px] text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg [&_svg]:size-4',
        active && 'bg-surface-3 font-medium text-fg [&_svg]:text-accent',
        collapsed && 'justify-center px-0',
      )}
    >
      {icon}
      {!collapsed && <span className="min-w-0 flex-1 truncate">{children}</span>}
      {!collapsed && trailing}
    </Link>
  );
}

function SectionLabel({ children, collapsed }: { children: ReactNode; collapsed?: boolean }) {
  if (collapsed) return <div className="mx-2 my-2 h-px bg-border" />;
  return <p className="px-2 pb-1 pt-4 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{children}</p>;
}

/** PC 사이드바 내비게이션: Module Registry의 활성 모듈로 자동 구성 */
export function SidebarNav({ collapsed }: { collapsed?: boolean }) {
  const { base, modules } = useWorkspaceContext();
  const pathname = usePathname();
  const enabled = modules.filter((m) => m.enabled && !m.isCore);

  return (
    <nav aria-label="주 메뉴" className="flex flex-col gap-0.5">
      <NavLink href={base} active={pathname === base} icon={<Home />} collapsed={collapsed}>
        홈
      </NavLink>
      <SectionLabel collapsed={collapsed}>Workspace</SectionLabel>
      {enabled.length === 0 && !collapsed && (
        <Link href={`${base}/modules`} className="rounded-sm px-2 py-1.5 text-[12px] leading-4 text-fg-subtle hover:text-fg">
          켜진 생활 모듈이 없습니다. 모듈 관리에서 필요한 기능을 켜세요.
        </Link>
      )}
      {enabled.map((m) => (
        <NavLink
          key={m.key}
          href={`${base}/m/${m.key}`}
          active={pathname.startsWith(`${base}/m/${m.key}`)}
          icon={<ModuleIcon name={m.icon} />}
          collapsed={collapsed}
          trailing={m.status === 'planned' ? <span className="text-[10px] text-fg-subtle">예정</span> : undefined}
        >
          {m.name}
        </NavLink>
      ))}
      <SectionLabel collapsed={collapsed}>System</SectionLabel>
      <NavLink href={`${base}/modules`} active={pathname === `${base}/modules`} icon={<Blocks />} collapsed={collapsed}>
        모듈 관리
      </NavLink>
      <NavLink href={`${base}/settings`} active={pathname.startsWith(`${base}/settings`)} icon={<Settings />} collapsed={collapsed}>
        공간 설정
      </NavLink>
    </nav>
  );
}

/** 모바일 하단 탭바: 홈 · 일정 · 생활 · 내 정보 */
export function MobileTabBar() {
  const { base } = useWorkspaceContext();
  const pathname = usePathname();
  const tabs = [
    { href: base, label: '홈', icon: Home, active: pathname === base },
    { href: `${base}/m/calendar`, label: '일정', icon: Calendar, active: pathname.startsWith(`${base}/m/calendar`) },
    {
      href: `${base}/modules`,
      label: '생활',
      icon: LayoutGrid,
      active: pathname === `${base}/modules` || (pathname.startsWith(`${base}/m/`) && !pathname.startsWith(`${base}/m/calendar`)),
    },
    { href: `${base}/me`, label: '내 정보', icon: CircleUser, active: pathname.startsWith(`${base}/me`) || pathname.startsWith(`${base}/settings`) },
  ];
  return (
    <nav aria-label="하단 메뉴" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-safe backdrop-blur md:hidden">
      <ul className="grid h-16 grid-cols-4">
        {tabs.map(({ href, label, icon: Icon, active }) => (
          <li key={label}>
            <Link
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn('flex h-full flex-col items-center justify-center gap-1 text-[11px] text-fg-subtle', active && 'font-medium text-accent')}
            >
              <Icon className="size-5" strokeWidth={active ? 2 : 1.75} aria-hidden />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
