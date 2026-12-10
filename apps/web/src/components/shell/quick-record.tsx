'use client';

import { Banknote, Calendar, CheckSquare, Dumbbell, Package, PiggyBank, Refrigerator, Wrench, type LucideIcon } from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { PlannedBadge } from '@/components/ui/misc';

const RECORD_TYPES: { label: string; description: string; icon: LucideIcon; phase: number }[] = [
  { label: '지출', description: '재정에 기록하고 물건·재고와 연결', icon: Banknote, phase: 2 },
  { label: '수입', description: '재정에 수입 기록', icon: PiggyBank, phase: 2 },
  { label: '물건', description: '구매한 물건을 위치·보증기간과 함께 등록', icon: Package, phase: 2 },
  { label: '식재료', description: '냉장고에 소비기한과 함께 등록', icon: Refrigerator, phase: 2 },
  { label: '할 일', description: '마감일·담당자와 함께 추가', icon: CheckSquare, phase: 3 },
  { label: '일정', description: '개인 또는 공유 일정 추가', icon: Calendar, phase: 3 },
  { label: '유지보수 완료', description: '완료 기록 후 다음 예정일 자동 계산', icon: Wrench, phase: 3 },
  { label: '운동', description: '운동 수행 기록', icon: Dumbbell, phase: 6 },
];

/**
 * 빠른 기록 진입점. 각 기록 유형은 해당 도메인 모듈이 구현되는 Phase에 연결된다.
 * Phase 1에서는 기록 유형과 제공 시점만 안내하며, 어떤 데이터도 저장하지 않는다.
 */
export function QuickRecordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="빠른 기록" description="한 번의 입력으로 관련 모듈에 함께 기록됩니다. 기록 기능은 각 모듈과 함께 순차적으로 제공됩니다.">
        <ul className="-mx-1 flex flex-col">
          {RECORD_TYPES.map(({ label, description, icon: Icon, phase }) => (
            <li key={label} className="flex items-center gap-3 rounded-md px-1 py-2.5" aria-disabled="true">
              <span className="flex size-9 items-center justify-center rounded-md bg-surface-2 text-fg-subtle">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg-muted">{label}</span>
                <span className="block truncate text-[12px] leading-4 text-fg-subtle">{description}</span>
              </span>
              <PlannedBadge phase={phase} />
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
