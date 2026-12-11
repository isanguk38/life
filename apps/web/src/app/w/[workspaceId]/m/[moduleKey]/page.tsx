'use client';

import { CircleDashed, Lock } from 'lucide-react';
import { MODULE_VISIBILITY_LABEL } from '@life-os/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { toast } from 'sonner';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { PlannedBadge } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { isApiError } from '@/lib/api';
import { ModuleIcon } from '@/lib/icons';
import { useSetModule } from '@/lib/queries';
import { MODULE_PAGES } from '@/modules/module-pages';

/**
 * 모듈 페이지 진입점.
 * - 구현된 모듈 + 켜져 있음 → 모듈 화면 (MODULE_PAGES)
 * - 꺼져 있음 → 켜기 안내 / planned 모듈 → 구현 예정 범위 안내
 */
export default function ModulePage() {
  const { moduleKey } = useParams<{ moduleKey: string }>();
  const { allModules: modules, workspace, can, base } = useWorkspaceContext();
  const setModule = useSetModule(workspace.id);
  const mod = modules.find((m) => m.key === moduleKey);

  if (!mod || mod.isCore) {
    return <EmptyState icon={CircleDashed} title="알 수 없는 모듈입니다" action={<Button asChild variant="secondary" size="sm"><Link href={`${base}/modules`}>모듈 목록</Link></Button>} />;
  }

  // 공개 범위 밖 (Phase 5): 켜져 있어도 이 역할은 볼 수 없다
  if (mod.enabled && !mod.visible) {
    return (
      <EmptyState
        icon={Lock}
        title={`${mod.name}은(는) 볼 수 없습니다`}
        description={`이 공간에서 ${MODULE_VISIBILITY_LABEL[mod.minRole as keyof typeof MODULE_VISIBILITY_LABEL] ?? '일부 멤버'}만 볼 수 있도록 설정되어 있습니다. 필요하면 관리자에게 요청하세요.`}
      />
    );
  }

  const Page = MODULE_PAGES[mod.key];
  if (Page && mod.status === 'available' && mod.enabled) {
    return (
      <>
        <Suspense>
          <Page />
        </Suspense>
        {mod.plannedFeatures.length > 0 && (
          <aside className="mt-10 border-t border-border pt-4" aria-label="예정 기능">
            <p className="text-caption text-fg-subtle">앞으로 추가될 기능</p>
            <p className="mt-1 text-[12px] leading-5 text-fg-muted">{mod.plannedFeatures.join(' · ')}</p>
          </aside>
        )}
      </>
    );
  }

  return (
    <div className="max-w-3xl">
      <header className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-surface-2">
          <ModuleIcon name={mod.icon} className="size-6 text-accent" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-title">{mod.name}</h1>
            {mod.status === 'planned' && <PlannedBadge phase={mod.phase} />}
          </div>
          <p className="mt-0.5 text-fg-muted">{mod.description}</p>
        </div>
      </header>

      {!mod.enabled && (
        <div className="mt-6 flex flex-col gap-3 rounded-md border border-border bg-surface p-4 sm:flex-row sm:items-center">
          <p className="flex-1 text-[13px] text-fg-muted">이 공간에서 꺼져 있는 모듈입니다.</p>
          {can('modules.manage') ? (
            <Button
              size="sm"
              loading={setModule.isPending}
              onClick={() =>
                setModule.mutate(
                  { key: mod.key, enabled: true, includeDependencies: true },
                  { onSuccess: () => toast.success(`${mod.name} 모듈을 켰습니다`), onError: (e) => toast.error(isApiError(e) ? e.message : '켜지 못했습니다') },
                )
              }
            >
              모듈 켜기
            </Button>
          ) : (
            <p className="text-[12px] text-fg-subtle">관리자에게 요청하세요.</p>
          )}
        </div>
      )}

      {mod.status === 'planned' && (
        <section className="mt-8" aria-labelledby="planned-title">
          <h2 id="planned-title" className="text-heading">
            Phase {mod.phase}에서 제공될 기능
          </h2>
          <p className="mt-1 text-[13px] text-fg-muted">
            아직 이 모듈의 데이터 기능은 구현되지 않았습니다. 지금 켜 두면 기능이 추가되는 즉시 메뉴와 대시보드에서 사용할 수 있습니다.
          </p>
          <ul className="mt-4 divide-y divide-border border-y border-border">
            {mod.plannedFeatures.map((f) => (
              <li key={f} className="flex items-center gap-3 py-3 text-sm">
                <CircleDashed className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                {f}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
