'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Skeleton } from '@/components/ui/misc';
import { api, isApiError } from '@/lib/api';
import type { MeDto, WorkspaceDto } from '@life-os/contracts';

/** 진입점: 로그인 상태면 마지막 공간으로, 아니면 로그인 화면으로 */
export default function EntryPage() {
  const router = useRouter();
  useEffect(() => {
    (async () => {
      try {
        const me = await api<MeDto>('/me');
        if (me.lastWorkspaceId) return router.replace(`/w/${me.lastWorkspaceId}`);
        const workspaces = await api<WorkspaceDto[]>('/workspaces');
        router.replace(workspaces[0] ? `/w/${workspaces[0].id}` : '/login');
      } catch (error) {
        router.replace(isApiError(error) && error.status === 401 ? '/login' : '/login?error=network');
      }
    })();
  }, [router]);

  return (
    <main className="flex min-h-dvh items-center justify-center" aria-busy="true">
      <Skeleton className="h-6 w-32" />
    </main>
  );
}
