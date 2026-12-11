'use client';

import { CalendarDays, ListChecks, Repeat, Workflow, Wrench } from 'lucide-react';
import Link from 'next/link';
import { addDays, type WidgetType } from '@life-os/contracts';
import { dueLabel, Money, shortDate, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Badge, Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useAgenda, useMaintenance, useSubscriptionSummary, useTasks } from '@/lib/connected-queries';
import { AgendaList } from '@/modules/calendar/calendar-page';
import { TaskList } from '@/modules/tasks/tasks-page';
import { useAutomationRuns } from '@/lib/automation-queries';
import { RunRows } from '@/modules/automation/automation-page';

/** Phase 3 대시보드 위젯: 오늘의 일정, 오늘의 할 일, 예정된 정기결제, 유지보수 예정 */

function Loading() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}

function MoreLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mt-2 inline-block text-[12px] text-accent underline-offset-2 hover:underline">
      {label}
    </Link>
  );
}

function CalendarTodayWidget() {
  const { workspace, base } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const { data, isLoading, error, refetch } = useAgenda(workspace.id, today, today);
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  return (
    <div className="flex h-full flex-col gap-2">
      <p className="text-caption text-fg-subtle">{shortDate(today)}</p>
      {!data?.length ? (
        <EmptyState icon={CalendarDays} title="오늘 일정이 없습니다" className="flex-1 py-2" />
      ) : (
        <AgendaList entries={data.slice(0, 6)} />
      )}
      <MoreLink href={`${base}/m/calendar`} label={data && data.length > 6 ? `${data.length - 6}개 더 보기` : '달력 열기'} />
    </div>
  );
}

function TasksTodayWidget() {
  const { workspace, base, can } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useTasks(workspace.id, { view: 'today' });
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  return (
    <div className="flex h-full flex-col gap-2">
      {!data?.length ? (
        <EmptyState icon={ListChecks} title="오늘까지 할 일이 없습니다" className="flex-1 py-2" />
      ) : (
        <TaskList tasks={data.slice(0, 6)} writable={can('data.write')} compact />
      )}
      <MoreLink href={`${base}/m/tasks`} label={data && data.length > 6 ? `${data.length - 6}개 더 보기` : '할 일 전체'} />
    </div>
  );
}

function SubscriptionUpcomingWidget() {
  const { workspace, base } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const { data, isLoading, error, refetch } = useSubscriptionSummary(workspace.id);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState message={error?.message} onRetry={() => void refetch()} className="py-4" />;
  return (
    <div className="flex h-full flex-col gap-2">
      <div>
        <p className="text-caption text-fg-subtle">월 환산 합계 · {data.activeCount}개</p>
        <Money value={data.monthlyTotal} className="text-[20px] font-semibold" />
      </div>
      {!data.upcoming.length ? (
        <EmptyState icon={Repeat} title="2주 안 결제 예정이 없습니다" className="flex-1 py-2" />
      ) : (
        <ul className="flex flex-col">
          {data.upcoming.slice(0, 5).map((s) => (
            <li key={s.id} className="flex items-center gap-2 border-b border-border py-1.5 text-[13px] last:border-0">
              <Link href={`${base}/m/subscription?open=${s.id}`} className="min-w-0 flex-1 truncate hover:underline">
                {s.name}
              </Link>
              <Badge tone={s.nextBillingOn === today ? 'warning' : 'neutral'}>{dueLabel(s.nextBillingOn, today).text}</Badge>
              <Money value={s.amount} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MaintenanceUpcomingWidget() {
  const { workspace, base } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const { data, isLoading, error, refetch } = useMaintenance(workspace.id);
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const horizon = addDays(today, 14);
  const soon = (data ?? []).filter((r) => !r.archived && r.nextDueOn <= horizon);
  return (
    <div className="flex h-full flex-col gap-2">
      {!soon.length ? (
        <EmptyState icon={Wrench} title="2주 안에 할 관리가 없습니다" className="flex-1 py-2" />
      ) : (
        <ul className="flex flex-col">
          {soon.slice(0, 6).map((r) => {
            const due = dueLabel(r.nextDueOn, today);
            return (
              <li key={r.id} className="flex items-center gap-2 border-b border-border py-1.5 text-[13px] last:border-0">
                <Link href={`${base}/m/maintenance?open=${r.id}`} className="min-w-0 flex-1 truncate hover:underline">
                  {r.name}
                </Link>
                <Badge tone={due.tone}>{due.text}</Badge>
              </li>
            );
          })}
        </ul>
      )}
      <MoreLink href={`${base}/m/maintenance`} label="유지보수 전체" />
    </div>
  );
}

/** Phase 4: 최근 자동화 실행 (실패는 목록 위에 개수 표시) */
function AutomationRunsWidget() {
  const { workspace, base } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useAutomationRuns(workspace.id, { limit: 20 });
  const fmt = new Intl.DateTimeFormat('ko-KR', { timeZone: workspace.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  if (isLoading) return <Loading />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  const failed = (data ?? []).filter((r) => r.status === 'FAILED').length;
  return (
    <div className="flex h-full flex-col gap-2">
      {failed > 0 && <Badge tone="danger" className="w-fit">최근 실패 {failed}건</Badge>}
      {!data?.length ? (
        <EmptyState icon={Workflow} title="아직 실행된 자동화가 없습니다" className="flex-1 py-2" />
      ) : (
        <RunRows runs={data.slice(0, 5)} dt={(iso) => fmt.format(new Date(iso))} compact />
      )}
      <MoreLink href={`${base}/m/automation`} label="자동화 열기" />
    </div>
  );
}

export const CONNECTED_WIDGET_COMPONENTS: Partial<Record<WidgetType, () => React.ReactElement>> = {
  'calendar.today': CalendarTodayWidget,
  'tasks.today': TasksTodayWidget,
  'subscription.upcoming': SubscriptionUpcomingWidget,
  'maintenance.upcoming': MaintenanceUpcomingWidget,
  'automation.runs': AutomationRunsWidget,
};
