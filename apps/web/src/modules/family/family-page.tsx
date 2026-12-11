'use client';

import { ListChecks, Users } from 'lucide-react';
import Link from 'next/link';
import { MODULE_VISIBILITY_LABEL, ROLE_LABEL, type FamilyMemberLoadDto, type ModuleVisibilityRoles } from '@life-os/contracts';
import { ListBox, ModuleHeader, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Avatar, Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useFamily } from '@/lib/shared-queries';
import { cn } from '@/lib/utils';

function LoadBar({ row, max }: { row: FamilyMemberLoadDto; max: number }) {
  const pct = max > 0 ? Math.round((row.openTasks / max) * 100) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-surface-3" aria-hidden>
      <div className={cn('h-full rounded-full', row.overdueTasks > 0 ? 'bg-warning' : 'bg-accent')} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** 가족 (Phase 5): 멤버별 집안일 분담 현황 + 함께 쓰기 설정 안내. 데이터는 할 일·멤버에서 모은다 */
export function FamilyPage() {
  const { workspace, base, can, allModules } = useWorkspaceContext();
  const family = useFamily(workspace.id);
  const rows = family.data?.members ?? [];
  const max = Math.max(0, ...rows.map((r) => r.openTasks));
  const restricted = allModules.filter((m) => !m.isCore && m.minRole !== 'VIEWER');

  return (
    <div className="flex flex-col gap-6">
      <ModuleHeader
        title="가족"
        description="누가 어떤 집안일을 맡고 있는지 한눈에 봅니다. 할 일의 담당자를 기준으로 셉니다."
        actions={
          <Button asChild size="sm" variant="secondary">
            <Link href={`${base}/m/tasks`}>
              <ListChecks /> 할 일
            </Link>
          </Button>
        }
      />

      {workspace.type === 'PERSONAL' && (
        <p className="rounded-md border border-border bg-surface p-3 text-[13px] text-fg-muted">
          개인 공간은 나만 씁니다. 가족과 함께 쓰려면 공간 전환 메뉴에서 가족 공간을 만들고 초대하세요.
        </p>
      )}

      <section aria-labelledby="load-title" className="flex flex-col gap-2">
        <h2 id="load-title" className="text-heading">
          집안일 분담
        </h2>
        {family.isLoading ? (
          <RowsSkeleton rows={3} />
        ) : family.error ? (
          <ErrorState message={family.error.message} onRetry={() => void family.refetch()} />
        ) : !family.data?.tasksEnabled ? (
          <EmptyState icon={ListChecks} title="할 일 모듈을 볼 수 없습니다" description="할 일 모듈이 꺼져 있거나 공개 범위 밖이라 분담 현황을 셀 수 없습니다." />
        ) : rows.every((r) => r.openTasks === 0 && r.completedThisWeek === 0) ? (
          <EmptyState
            icon={Users}
            title="아직 맡은 집안일이 없습니다"
            description="할 일을 만들 때 담당자를 정하면 여기에서 멤버별로 보입니다."
            action={
              can('data.write') && (
                <Button asChild size="sm">
                  <Link href={`${base}/m/tasks`}>할 일 만들기</Link>
                </Button>
              )
            }
          />
        ) : (
          <ListBox>
            {rows.map((r) => (
              <li key={r.userId ?? 'none'} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4" data-member={r.userId ?? 'none'}>
                <div className="flex min-w-0 items-center gap-3 sm:w-56">
                  {r.userId ? <Avatar name={r.displayName} /> : <span className="flex size-8 items-center justify-center rounded-full bg-surface-3 text-[12px] text-fg-subtle">—</span>}
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium">{r.displayName}</p>
                    {r.role && <p className="text-[12px] text-fg-subtle">{ROLE_LABEL[r.role]}</p>}
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <LoadBar row={r} max={max} />
                  <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
                    <span>남은 일 {r.openTasks}</span>
                    <span>이번 주 {r.dueThisWeek}</span>
                    <span>최근 7일 완료 {r.completedThisWeek}</span>
                    {r.overdueTasks > 0 && <Badge tone="warning">기한 지남 {r.overdueTasks}</Badge>}
                  </p>
                </div>
              </li>
            ))}
          </ListBox>
        )}
      </section>

      <section aria-labelledby="share-title" className="flex flex-col gap-2">
        <h2 id="share-title" className="text-heading">
          함께 쓰기 설정
        </h2>
        <ul className="flex flex-col gap-1.5 text-[13px] text-fg-muted">
          <li>
            역할·초대·소유권 넘기기는{' '}
            <Link href={`${base}/settings`} className="text-accent hover:underline">
              공간 설정
            </Link>
            에서 합니다.
          </li>
          <li>
            재정처럼 민감한 모듈은{' '}
            <Link href={`${base}/modules`} className="text-accent hover:underline">
              모듈 관리
            </Link>
            의 공개 범위로 관리자만 보게 할 수 있습니다.
            {restricted.length > 0 && (
              <span className="ml-1">
                지금 제한된 모듈: {restricted.map((m) => `${m.name}(${MODULE_VISIBILITY_LABEL[m.minRole as (typeof ModuleVisibilityRoles)[number]] ?? m.minRole})`).join(', ')}
              </span>
            )}
          </li>
          <li>다른 사람이 바꾼 내용은 새로고침 없이 바로 반영됩니다.</li>
        </ul>
      </section>
    </div>
  );
}
