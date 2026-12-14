'use client';

import { GripVertical, LayoutGrid, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from 'react-grid-layout';
import { toast } from 'sonner';
import {
  GRID_COLS,
  WIDGET_REGISTRY,
  WIDGETS_BY_TYPE,
  type DashboardDto,
  type DashboardWidgetDto,
  type WidgetType,
} from '@life-os/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { PlannedBadge } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { isApiError } from '@/lib/api';
import { useIsMobile } from '@/lib/hooks';
import { useSaveDashboard } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { WIDGET_COMPONENTS } from './widgets';

type Bp = 'lg' | 'sm';
const ROW_HEIGHT = 64;

function nextY(widgets: DashboardWidgetDto[], bp: Bp): number {
  return widgets.reduce((max, w) => Math.max(max, w.layouts[bp].y + w.layouts[bp].h), 0);
}

/**
 * 위젯 대시보드. "편집" 모드에서만 드래그·크기 조절이 가능하고(모바일 스크롤 충돌 방지),
 * "완료" 시 서버에 저장한다. 다른 기기에서 먼저 저장했다면 409 → 최신 배치로 되돌린다.
 */
export function DashboardGrid({ dashboard, onConflict }: { dashboard: DashboardDto; onConflict: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const mobile = useIsMobile();
  const bp: Bp = mobile ? 'sm' : 'lg';
  const { width, containerRef, mounted } = useContainerWidth();
  const save = useSaveDashboard(workspace.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DashboardWidgetDto[]>(dashboard.widgets);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(dashboard.widgets);
  }, [dashboard, editing]);

  const enabledModules = useMemo(() => new Set(modules.filter((m) => m.enabled).map((m) => m.key)), [modules]);
  // 비활성 모듈의 위젯은 숨긴다 (배치는 보존되어 재활성화 시 복원)
  const visible = draft.filter((w) => enabledModules.has(WIDGETS_BY_TYPE[w.type].moduleKey));

  const layout: Layout = visible.map((w) => {
    const min = WIDGETS_BY_TYPE[w.type].minSize[bp];
    return { i: w.id, ...w.layouts[bp], minW: min.w, minH: min.h, static: !editing };
  });

  function onLayoutChange(next: Layout) {
    if (!editing) return;
    setDraft((prev) =>
      prev.map((w) => {
        const item = next.find((l) => l.i === w.id);
        return item ? { ...w, layouts: { ...w.layouts, [bp]: { x: item.x, y: item.y, w: item.w, h: item.h } } } : w;
      }),
    );
  }

  function addWidget(type: WidgetType) {
    const m = WIDGETS_BY_TYPE[type];
    setDraft((prev) => [
      ...prev,
      {
        id: `new-${type}`,
        type,
        settings: {},
        layouts: {
          lg: { x: 0, y: nextY(prev, 'lg'), ...m.defaultSize.lg },
          sm: { x: 0, y: nextY(prev, 'sm'), ...m.defaultSize.sm },
        },
      },
    ]);
    setPickerOpen(false);
  }

  function finish() {
    save.mutate(
      {
        version: dashboard.version,
        widgets: draft.map((w) => ({ id: w.id.startsWith('new-') ? undefined : w.id, type: w.type, layouts: w.layouts, settings: w.settings })),
      },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success('대시보드 배치를 저장했습니다');
        },
        onError: (err) => {
          if (isApiError(err) && err.code === 'DASHBOARD_VERSION_CONFLICT') {
            toast.error(err.message);
            setEditing(false);
            onConflict();
          } else {
            toast.error(isApiError(err) ? err.message : '저장하지 못했습니다');
          }
        },
      },
    );
  }

  const present = new Set(draft.map((w) => w.type));

  return (
    <section aria-label="대시보드">
      <div className="mb-3 flex items-center justify-end gap-2">
        {editing ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>
              <Plus /> 위젯 추가
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(dashboard.widgets);
                setEditing(false);
              }}
            >
              취소
            </Button>
            <Button size="sm" onClick={finish} loading={save.isPending}>
              완료
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <LayoutGrid /> 편집
          </Button>
        )}
      </div>

      <div ref={containerRef} className={cn('-mx-2', editing && 'is-editing rounded-lg bg-surface-2/60')}>
        {visible.length === 0 ? (
          <EmptyState
            icon={LayoutGrid}
            title="대시보드가 비어 있습니다"
            description="편집을 눌러 필요한 위젯을 추가하세요."
            action={!editing && <Button size="sm" variant="secondary" onClick={() => { setEditing(true); setPickerOpen(true); }}>위젯 추가</Button>}
          />
        ) : (
          mounted && (
            <ReactGridLayout
              width={width}
              layout={layout}
              gridConfig={{ cols: GRID_COLS[bp], rowHeight: ROW_HEIGHT, margin: [16, 16], containerPadding: [8, 8] }}
              dragConfig={{ enabled: editing, handle: '.widget-drag-handle' }}
              resizeConfig={{ enabled: editing && !mobile }}
              compactor={verticalCompactor}
              onLayoutChange={onLayoutChange}
            >
              {visible.map((w) => {
                const manifest = WIDGETS_BY_TYPE[w.type];
                const Comp = WIDGET_COMPONENTS[w.type];
                // 인사 위젯은 내용 자체가 제목 역할을 하므로 보기 모드에서 헤더를 숨긴다
                const headless = w.type === 'core.welcome' && !editing;
                return (
                  <div key={w.id} className="flex flex-col overflow-hidden rounded-md border border-border bg-surface" data-widget={w.type}>
                    <div className={cn('flex h-10 shrink-0 items-center gap-1 px-4', headless && 'sr-only')}>
                      {editing && (
                        <span className="widget-drag-handle -ml-2 cursor-grab touch-none rounded-sm p-1 text-fg-subtle hover:bg-surface-2 active:cursor-grabbing" aria-label="위젯 이동">
                          <GripVertical className="size-4" />
                        </span>
                      )}
                      <h2 className="text-caption flex-1 truncate text-fg-muted">{manifest.title}</h2>
                      {editing && (
                        <button
                          type="button"
                          onClick={() => setDraft((prev) => prev.filter((x) => x.id !== w.id))}
                          className="rounded-sm p-1 text-fg-subtle hover:bg-danger-soft hover:text-danger"
                          aria-label={`${manifest.title} 위젯 삭제`}
                        >
                          <X className="size-4" />
                        </button>
                      )}
                    </div>
                    <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 pb-4', headless && 'pt-3', editing && 'pointer-events-none select-none')}>
                      {Comp ? <Comp /> : null}
                    </div>
                  </div>
                );
              })}
            </ReactGridLayout>
          )
        )}
      </div>

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent title="위젯 추가" description="모듈이 구현되면 해당 위젯을 추가할 수 있습니다.">
          <ul className="-mx-1 flex flex-col">
            {WIDGET_REGISTRY.map((m) => {
              const moduleOff = !enabledModules.has(m.moduleKey);
              const planned = m.status === 'planned';
              const added = m.singleton && present.has(m.type);
              const disabled = planned || added || moduleOff;
              return (
                <li key={m.type}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => addWidget(m.type)}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left hover:bg-surface-2 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm font-medium', disabled && 'text-fg-muted')}>{m.title}</span>
                      <span className="block truncate text-[12px] leading-4 text-fg-subtle">{m.description}</span>
                    </span>
                    {planned ? (
                      // 위젯은 모듈과 일정이 다르다 (모듈 단계를 쓰면 이미 끝난 단계가 '예정'으로 보인다)
                      <PlannedBadge />
                    ) : added ? (
                      <span className="text-[12px] text-fg-subtle">추가됨</span>
                    ) : moduleOff ? (
                      <span className="text-[12px] text-fg-subtle">모듈 꺼짐</span>
                    ) : (
                      <Plus className="size-4 text-accent" aria-hidden />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </section>
  );
}
