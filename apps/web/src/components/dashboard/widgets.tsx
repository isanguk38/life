'use client';

import { Activity, Blocks } from 'lucide-react';
import Link from 'next/link';
import { AUDIT_ACTION_LABEL, MODULES_BY_KEY, ROLE_LABEL, WORKSPACE_TYPE_LABEL, type ActivityDto, type ModuleKey, type WidgetType } from '@life-os/contracts';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { useNow } from '@/lib/hooks';
import { ModuleIcon } from '@/lib/icons';
import { useActivity } from '@/lib/queries';
import { formatLongDate, greeting, hourIn, relativeTime } from '@/lib/utils';
import { LIFE_WIDGET_COMPONENTS } from './life-widgets';
import { CONNECTED_WIDGET_COMPONENTS } from './connected-widgets';

function WelcomeWidget() {
  const { me, workspace } = useWorkspaceContext();
  const now = useNow();
  return (
    <div className="flex h-full flex-col justify-center">
      <p className="text-[13px] text-fg-muted tabular">{formatLongDate(now, me.timezone)}</p>
      <p className="text-display mt-1">
        {greeting(hourIn(now, me.timezone))}, {me.displayName}님
      </p>
      <p className="mt-1 text-[13px] text-fg-muted">
        {workspace.name} · {WORKSPACE_TYPE_LABEL[workspace.type]}
      </p>
    </div>
  );
}

function SummaryWidget() {
  const { workspace, modules } = useWorkspaceContext();
  const enabled = modules.filter((m) => m.enabled).length;
  const stats = [
    { label: '멤버', value: `${workspace.memberCount}명` },
    { label: '내 역할', value: ROLE_LABEL[workspace.myRole] },
    { label: '켜진 모듈', value: `${enabled} / ${modules.length}` },
  ];
  return (
    <dl className="grid h-full grid-cols-3 items-center gap-2">
      {stats.map((s) => (
        <div key={s.label}>
          <dt className="text-caption text-fg-subtle">{s.label}</dt>
          <dd className="mt-1 text-[18px] font-semibold tabular">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ModulesWidget() {
  const { modules, base, can } = useWorkspaceContext();
  const enabled = modules.filter((m) => m.enabled && !m.isCore);
  if (!enabled.length) {
    return (
      <EmptyState
        icon={Blocks}
        title="켜진 생활 모듈이 없습니다"
        description={can('modules.manage') ? '재정, 냉장고, 장보기처럼 필요한 기능만 켜서 사용하세요.' : '공간 관리자가 모듈을 켜면 여기에 표시됩니다.'}
        action={
          can('modules.manage') && (
            <Button asChild size="sm" variant="secondary">
              <Link href={`${base}/modules`}>모듈 관리</Link>
            </Button>
          )
        }
        className="h-full py-4"
      />
    );
  }
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
      {enabled.map((m) => (
        <li key={m.key}>
          <Link href={`${base}/m/${m.key}`} className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2.5 hover:border-border-strong hover:bg-surface-2">
            <ModuleIcon name={m.icon} className="size-4 text-accent" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{m.name}</span>
            {m.status === 'planned' && <span className="text-[10px] text-fg-subtle">예정</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function describeActivity(item: ActivityDto): string {
  const label = AUDIT_ACTION_LABEL[item.action] ?? item.action;
  const moduleKey = item.metadata.module as ModuleKey | undefined;
  if (moduleKey && MODULES_BY_KEY[moduleKey]) return `${MODULES_BY_KEY[moduleKey].name} ${label}`;
  if (item.action === 'member.role_changed') {
    const to = item.metadata.to as keyof typeof ROLE_LABEL | undefined;
    return to ? `멤버 역할을 ${ROLE_LABEL[to]}(으)로 변경했습니다` : label;
  }
  // 생활 모듈 기록은 대상 이름을 함께 표시 (예: 식재료를 넣었습니다 (우유))
  const name = typeof item.metadata.name === 'string' ? item.metadata.name : null;
  return name ? `${label} (${name})` : label;
}

function ActivityWidget() {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useActivity(workspace.id);
  useNow();
  if (isLoading) {
    return (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} className="py-4" />;
  if (!data?.items.length) return <EmptyState icon={Activity} title="아직 활동이 없습니다" description="모듈을 켜거나 멤버를 초대하면 기록됩니다." className="h-full py-4" />;
  return (
    <ol className="flex flex-col">
      {data.items.map((item) => (
        <li key={item.id} className="flex items-start gap-3 border-b border-border py-2.5 last:border-0">
          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
          <span className="min-w-0 flex-1 text-[13px] leading-5">
            {item.metadata.automatic ? (
              <span className="text-fg-muted">
                <span className="font-medium text-fg">자동</span>으로 {describeActivity(item)}
              </span>
            ) : (
              <>
                <span className="font-medium">{item.actorName ?? '탈퇴한 사용자'}</span>
                <span className="text-fg-muted">님이 {describeActivity(item)}</span>
              </>
            )}
          </span>
          <time dateTime={item.createdAt} className="shrink-0 text-[12px] text-fg-subtle tabular">
            {relativeTime(item.createdAt)}
          </time>
        </li>
      ))}
    </ol>
  );
}

export const WIDGET_COMPONENTS: Partial<Record<WidgetType, () => React.ReactElement>> = {
  'core.welcome': WelcomeWidget,
  'core.workspace-summary': SummaryWidget,
  'core.modules': ModulesWidget,
  'core.activity': ActivityWidget,
  ...LIFE_WIDGET_COMPONENTS,
  ...CONNECTED_WIDGET_COMPONENTS,
};

