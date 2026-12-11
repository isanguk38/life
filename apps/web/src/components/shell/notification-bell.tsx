'use client';

import { Bell, CheckCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { NotificationDto } from '@life-os/contracts';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/menu';
import { Skeleton } from '@/components/ui/misc';
import { useNotificationMutations, useNotifications } from '@/lib/automation-queries';
import { cn } from '@/lib/utils';
import { useWorkspaceContext } from './workspace-context';

function timeAgo(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** 앱 안 알림 (자동화 규칙이 만든 알림). 30초마다 새로 읽는다 */
export function NotificationBell() {
  const { workspace, base } = useWorkspaceContext();
  const router = useRouter();
  const { data, isLoading, error } = useNotifications(workspace.id);
  const m = useNotificationMutations(workspace.id);
  const unread = data?.unreadCount ?? 0;

  const open = (n: NotificationDto) => {
    if (!n.readAt) m.read.mutate(n.id);
    if (n.link) router.push(`${base}${n.link}`);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={unread ? `알림 ${unread}개 읽지 않음` : '알림'} className="relative">
          <Bell />
          {unread > 0 && (
            <span className="absolute right-1 top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(360px,calc(100vw-24px))] p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-medium">알림</span>
          {unread > 0 && (
            <Button variant="ghost" size="sm" onClick={() => m.readAll.mutate()} loading={m.readAll.isPending}>
              <CheckCheck /> 모두 읽음
            </Button>
          )}
        </div>
        <DropdownMenuSeparator />
        <div className="max-h-[60dvh] overflow-y-auto p-1">
          {isLoading ? (
            <div className="flex flex-col gap-2 p-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : error ? (
            <p className="px-3 py-6 text-center text-[13px] text-danger">알림을 불러오지 못했습니다</p>
          ) : !data?.items.length ? (
            <div className="px-3 py-6 text-center">
              <p className="text-sm text-fg-muted">알림이 없습니다</p>
              <p className="mt-1 text-[12px] text-fg-subtle">자동화 규칙에서 &lsquo;알림 보내기&rsquo;를 추가하면 여기로 옵니다</p>
            </div>
          ) : (
            data.items.map((n) => (
              <DropdownMenuItem key={n.id} onSelect={() => open(n)} className="h-auto items-start gap-2 py-2">
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-accent')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-sm leading-5', n.readAt ? 'text-fg-muted' : 'font-medium text-fg')}>{n.title}</span>
                  {n.body && <span className="block text-[12px] leading-4 text-fg-muted">{n.body}</span>}
                  <span className="mt-0.5 block text-[11px] text-fg-subtle">
                    {timeAgo(n.createdAt)}
                    {!n.readAt && <span className="sr-only"> · 읽지 않음</span>}
                  </span>
                </span>
              </DropdownMenuItem>
            ))
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
