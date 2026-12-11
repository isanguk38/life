'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MODULE_VISIBILITY_LABEL, ModuleVisibilityRoles, MODULES_BY_KEY, type ModuleKey, type WorkspaceModuleDto } from '@life-os/contracts';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Badge, PlannedBadge, Switch } from '@/components/ui/misc';
import { isApiError } from '@/lib/api';
import { ModuleIcon } from '@/lib/icons';
import { useSetModule } from '@/lib/queries';
import { useSetModuleVisibility } from '@/lib/shared-queries';
import { Select } from '@/components/ui/form';

const CATEGORY_LABEL: Record<string, string> = {
  core: '기본',
  life: '생활',
  home: '우리 집',
  people: '사람',
  system: '시스템',
};
const CATEGORY_ORDER = ['life', 'home', 'people', 'system', 'core'];

interface PendingChange {
  key: ModuleKey;
  enabled: boolean;
  related: ModuleKey[];
}

const names = (keys: ModuleKey[]) => keys.map((k) => MODULES_BY_KEY[k]?.name ?? k).join(', ');

export default function ModulesPage() {
  const { workspace, allModules: modules, can, base } = useWorkspaceContext();
  const setModule = useSetModule(workspace.id);
  const setVisibility = useSetModuleVisibility(workspace.id);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [busyKey, setBusyKey] = useState<ModuleKey | null>(null);
  const manage = can('modules.manage');

  function apply(key: ModuleKey, enabled: boolean, opts: { includeDependencies?: boolean; cascade?: boolean } = {}) {
    setBusyKey(key);
    setModule.mutate(
      { key, enabled, ...opts },
      {
        onSuccess: (r) => {
          setPending(null);
          const changed = enabled ? r.enabled : r.disabled;
          if (changed.length) toast.success(`${names(changed)} 모듈을 ${enabled ? '켰습니다' : '껐습니다'}`);
        },
        onError: (err) => {
          if (isApiError(err) && err.code === 'MODULE_DEPENDENCY_MISSING') {
            setPending({ key, enabled, related: (err.details?.missing as ModuleKey[]) ?? [] });
          } else if (isApiError(err) && err.code === 'MODULE_HAS_DEPENDENTS') {
            setPending({ key, enabled, related: (err.details?.dependents as ModuleKey[]) ?? [] });
          } else {
            toast.error(isApiError(err) ? err.message : '변경하지 못했습니다');
          }
        },
        onSettled: () => setBusyKey(null),
      },
    );
  }

  const grouped = CATEGORY_ORDER.map((cat) => ({ cat, items: modules.filter((m) => m.category === cat) })).filter((g) => g.items.length);

  return (
    <div className="max-w-3xl">
      <header className="mb-6">
        <h1 className="text-title">생활 모듈</h1>
        <p className="mt-1 text-fg-muted">
          필요한 기능만 켜서 사용하세요. 모듈을 꺼도 데이터는 삭제되지 않습니다.
          {!manage && ' 모듈 변경은 관리자 이상만 할 수 있습니다.'}
          {manage && ' 공개 범위로 재정처럼 민감한 모듈을 관리자만 보게 할 수 있습니다 (소유자는 항상 봅니다).'}
        </p>
      </header>

      {grouped.map(({ cat, items }) => (
        <section key={cat} className="mb-8" aria-labelledby={`cat-${cat}`}>
          <h2 id={`cat-${cat}`} className="mb-1 text-caption text-fg-subtle">
            {CATEGORY_LABEL[cat]}
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {items.map((m: WorkspaceModuleDto) => (
              <li key={m.key} className="flex items-center gap-4 py-3.5" data-module={m.key}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-2">
                  <ModuleIcon name={m.icon} className="size-5 text-fg-muted" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {m.enabled && !m.isCore ? (
                      <Link href={`${base}/m/${m.key}`} className="text-sm font-medium hover:underline">
                        {m.name}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium">{m.name}</span>
                    )}
                    {m.isCore && <Badge>기본</Badge>}
                    {m.status === 'planned' && <PlannedBadge phase={m.phase} />}
                  </div>
                  <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">{m.description}</p>
                  {m.dependencies.length > 0 && <p className="mt-0.5 text-[12px] leading-4 text-fg-subtle">필요한 모듈: {names(m.dependencies)}</p>}
                  {!m.isCore && m.status === 'available' && manage && (
                    <label className="mt-1.5 flex items-center gap-2 text-[12px] text-fg-muted">
                      공개 범위
                      <Select
                        value={m.minRole === 'OWNER' ? 'ADMIN' : m.minRole}
                        disabled={setVisibility.isPending}
                        onChange={(e) => {
                          const minRole = e.target.value as (typeof ModuleVisibilityRoles)[number];
                          setVisibility.mutate(
                            { key: m.key, minRole },
                            {
                              onSuccess: () => toast.success(`${m.name}: ${MODULE_VISIBILITY_LABEL[minRole]}`),
                              onError: (err) => toast.error(isApiError(err) ? err.message : '바꾸지 못했습니다'),
                            },
                          );
                        }}
                        className="h-7 w-40 text-[12px]"
                        aria-label={`${m.name} 공개 범위`}
                      >
                        {ModuleVisibilityRoles.map((r) => (
                          <option key={r} value={r}>
                            {MODULE_VISIBILITY_LABEL[r]}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                  {!m.isCore && !manage && m.minRole !== 'VIEWER' && (
                    <p className="mt-0.5 text-[12px] leading-4 text-fg-subtle">공개 범위: {MODULE_VISIBILITY_LABEL[m.minRole as (typeof ModuleVisibilityRoles)[number]] ?? m.minRole}</p>
                  )}
                </div>
                <Switch
                  checked={m.enabled}
                  disabled={!manage || m.isCore || busyKey === m.key}
                  onCheckedChange={(v) => apply(m.key, v)}
                  label={`${m.name} 모듈 ${m.enabled ? '끄기' : '켜기'}`}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}

      <Dialog open={!!pending} onOpenChange={(v) => !v && setPending(null)}>
        {pending && (
          <DialogContent
            title={pending.enabled ? '함께 켜야 하는 모듈이 있습니다' : '함께 꺼지는 모듈이 있습니다'}
            description={
              pending.enabled
                ? `${MODULES_BY_KEY[pending.key].name} 모듈은 ${names(pending.related)} 모듈이 필요합니다. 함께 켤까요?`
                : `${names(pending.related)} 모듈이 ${MODULES_BY_KEY[pending.key].name} 모듈을 사용합니다. 함께 끌까요? 데이터는 삭제되지 않습니다.`
            }
            footer={
              <>
                <Button variant="secondary" onClick={() => setPending(null)}>
                  취소
                </Button>
                <Button
                  loading={setModule.isPending}
                  onClick={() => apply(pending.key, pending.enabled, pending.enabled ? { includeDependencies: true } : { cascade: true })}
                >
                  {pending.enabled ? '함께 켜기' : '함께 끄기'}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </div>
  );
}
