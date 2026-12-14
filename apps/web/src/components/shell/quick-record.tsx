'use client';

import { Banknote, Calendar, CheckSquare, Dumbbell, Package, PiggyBank, Refrigerator, ShoppingCart, Wrench, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useWorkspaceToday } from '@/components/life/shared';
import { MODULES_BY_KEY, type ModuleKey } from '@life-os/contracts';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { PlannedBadge } from '@/components/ui/misc';
import { EventDialog } from '@/modules/calendar/calendar-page';
import { TransactionDialog } from '@/modules/finance/finance-page';
import { AddFoodDialog } from '@/modules/food/food-page';
import { RecordDialog } from '@/modules/health/health-page';
import { ItemFormDialog } from '@/modules/inventory/inventory-page';
import { CompletePickerDialog } from '@/modules/maintenance/maintenance-page';
import { AddForm } from '@/modules/shopping/shopping-page';
import { TaskDialog } from '@/modules/tasks/tasks-page';
import { cn } from '@/lib/utils';

type RecordKind = 'expense' | 'income' | 'item' | 'food' | 'shopping' | 'task' | 'event' | 'maintenance' | 'workout';

const RECORD_TYPES: { label: string; description: string; icon: LucideIcon; module: ModuleKey; kind?: RecordKind }[] = [
  { label: '지출', description: '재정에 지출 기록', icon: Banknote, module: 'finance', kind: 'expense' },
  { label: '수입', description: '재정에 수입 기록', icon: PiggyBank, module: 'finance', kind: 'income' },
  { label: '물건', description: '위치·보증기간과 함께 물건 등록', icon: Package, module: 'inventory', kind: 'item' },
  { label: '식재료', description: '냉장고에 소비기한과 함께 넣기', icon: Refrigerator, module: 'food', kind: 'food' },
  { label: '장보기', description: '함께 쓰는 장보기 목록에 추가', icon: ShoppingCart, module: 'shopping', kind: 'shopping' },
  { label: '할 일', description: '마감일·담당자와 함께 추가', icon: CheckSquare, module: 'tasks', kind: 'task' },
  { label: '일정', description: '개인 또는 공유 일정 추가', icon: Calendar, module: 'calendar', kind: 'event' },
  { label: '유지보수 완료', description: '완료 기록 후 다음 예정일 자동 계산', icon: Wrench, module: 'maintenance', kind: 'maintenance' },
  { label: '운동', description: '건강에 운동 기록 (나만 보기 기본)', icon: Dumbbell, module: 'health', kind: 'workout' },
];

/**
 * 빠른 기록 진입점. 각 모듈의 기록 화면(같은 폼)을 바로 연다.
 * 모듈이 꺼져 있거나 쓰기 권한이 없으면 이유를 표시하고, 모듈이 아직 없으면(status 'planned') '예정'으로 둔다.
 */
export function QuickRecordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { modules, can } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const [active, setActive] = useState<RecordKind | null>(null);
  const writable = can('data.write');
  const enabled = new Set(modules.filter((m) => m.enabled).map((m) => m.key));

  const start = (kind: RecordKind) => {
    onOpenChange(false);
    setActive(kind);
  };
  const close = () => setActive(null);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent title="빠른 기록" description="한 번의 입력으로 관련 모듈에 기록됩니다.">
          <ul className="-mx-1 flex flex-col">
            {RECORD_TYPES.map(({ label, description, icon: Icon, module, kind }) => {
              const manifest = MODULES_BY_KEY[module];
              const planned = manifest.status === 'planned' || !kind;
              const off = !planned && !enabled.has(module);
              const ready = !planned && !off && writable;
              const reason = planned ? null : off ? `${manifest.name} 모듈 꺼짐` : !writable ? '보기 전용' : null;
              return (
                <li key={label}>
                  <button
                    type="button"
                    disabled={!ready}
                    onClick={() => kind && start(kind)}
                    className={cn('flex w-full items-center gap-3 rounded-md px-1 py-2.5 text-left', ready && 'hover:bg-surface-2')}
                  >
                    <span className={cn('flex size-9 items-center justify-center rounded-md', ready ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-fg-subtle')}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm font-medium', !ready && 'text-fg-muted')}>{label}</span>
                      <span className="block truncate text-[12px] leading-4 text-fg-subtle">{description}</span>
                    </span>
                    {planned ? <PlannedBadge phase={manifest.phase} /> : reason && <span className="shrink-0 text-[11px] text-fg-subtle">{reason}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>

      {(active === 'expense' || active === 'income') && (
        <TransactionDialog transaction={null} defaultKind={active === 'income' ? 'INCOME' : 'EXPENSE'} onClose={close} />
      )}
      {active === 'item' && <ItemFormDialog item={null} onClose={close} />}
      {active === 'task' && <TaskDialog task={null} writable onClose={close} />}
      {active === 'event' && <EventDialog id={null} date={today} writable onClose={close} />}
      {active === 'maintenance' && <CompletePickerDialog onClose={close} />}
      {active === 'workout' && <RecordDialog initial="WORKOUT" onClose={close} />}
      {active === 'food' && <AddFoodDialog onClose={close} />}
      {active === 'shopping' && (
        <Dialog open onOpenChange={(v) => !v && close()}>
          <DialogContent title="장보기 추가" description="추가한 뒤 계속 입력할 수 있습니다.">
            <AddForm />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
