'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useRef, type ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { LiveSync } from '@/components/shell/live-sync';
import { WorkspaceProvider } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { ErrorState, PermissionDenied } from '@/components/ui/states';
import { isApiError } from '@/lib/api';
import { useMe, useModules, useUpdateMe, useWorkspace } from '@/lib/queries';

function ShellSkeleton() {
  return (
    <div className="flex min-h-dvh" aria-busy="true" aria-label="불러오는 중">
      <div className="hidden w-[248px] flex-col gap-3 border-r border-border bg-surface-2 p-4 md:flex">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-10 w-full" />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
      <div className="flex-1 p-6">
        <Skeleton className="mb-6 h-9 w-full max-w-sm" />
        <div className="grid grid-cols-12 gap-4">
          <Skeleton className="col-span-12 h-32 md:col-span-8" />
          <Skeleton className="col-span-12 h-32 md:col-span-4" />
          <Skeleton className="col-span-12 h-64 md:col-span-6" />
          <Skeleton className="col-span-12 h-64 md:col-span-6" />
        </div>
      </div>
    </div>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const me = useMe();
  const workspace = useWorkspace(workspaceId);
  const modules = useModules(workspaceId);
  const updateMe = useUpdateMe();
  const { setTheme } = useTheme();
  const themeApplied = useRef(false);

  // 서버에 저장된 테마 선호를 최초 1회 적용
  useEffect(() => {
    if (me.data && !themeApplied.current) {
      themeApplied.current = true;
      setTheme(me.data.themePreference.toLowerCase());
    }
  }, [me.data, setTheme]);

  // 마지막 사용 공간 기억 (다음 로그인 시 이동 위치)
  useEffect(() => {
    if (me.data && workspace.data && me.data.lastWorkspaceId !== workspace.data.id && !updateMe.isPending) {
      updateMe.mutate({ lastWorkspaceId: workspace.data.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data?.lastWorkspaceId, workspace.data?.id]);

  const error = me.error ?? workspace.error ?? modules.error;
  if (error) {
    const forbidden = isApiError(error) && (error.code === 'WORKSPACE_FORBIDDEN' || error.code === 'WORKSPACE_NOT_FOUND');
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center">
        {forbidden ? <PermissionDenied /> : <ErrorState message={error.message} onRetry={() => void Promise.all([me.refetch(), workspace.refetch(), modules.refetch()])} />}
        <Button asChild variant="secondary" size="sm">
          <Link href="/">내 공간으로 이동</Link>
        </Button>
      </main>
    );
  }
  if (!me.data || !workspace.data || !modules.data) return <ShellSkeleton />;

  return (
    <WorkspaceProvider me={me.data} workspace={workspace.data} modules={modules.data}>
      <LiveSync workspaceId={workspace.data.id} />
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
