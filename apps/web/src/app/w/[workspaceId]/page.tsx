'use client';

import { DashboardGrid } from '@/components/dashboard/dashboard-grid';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { useDashboard } from '@/lib/queries';

export default function DashboardPage() {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useDashboard(workspace.id);

  return (
    <>
      <h1 className="sr-only">홈 대시보드</h1>
      {isLoading ? (
        <div className="grid grid-cols-12 gap-4 pt-11" aria-busy="true">
          <Skeleton className="col-span-12 h-[128px] md:col-span-8" />
          <Skeleton className="col-span-12 h-[128px] md:col-span-4" />
          <Skeleton className="col-span-12 h-[272px] md:col-span-6" />
          <Skeleton className="col-span-12 h-[272px] md:col-span-6" />
        </div>
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : data ? (
        <DashboardGrid dashboard={data} onConflict={() => void refetch()} />
      ) : null}
    </>
  );
}
