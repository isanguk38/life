'use client';

import { Check, Plus, Trash2, Wrench } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  INTERVAL_UNIT_LABEL,
  IntervalUnits,
  MAINTENANCE_BASIS_LABEL,
  MaintenanceBases,
  parseMoneyInput,
  type IntervalUnit,
  type MaintenanceBasis,
  type MaintenanceRuleDto,
} from '@life-os/contracts';
import { LinksPanel } from '@/components/life/links-panel';
import { dueLabel, errMsg, ListBox, ModuleHeader, Money, MoneyInput, RowsSkeleton, shortDate, useOpenParam, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useMaintenance, useMaintenanceHistory, useMaintenanceMutations } from '@/lib/connected-queries';
import { useMembers } from '@/lib/queries';

const every = (r: Pick<MaintenanceRuleDto, 'intervalCount' | 'intervalUnit'>) => `${r.intervalCount}${INTERVAL_UNIT_LABEL[r.intervalUnit]}마다`;

export function MaintenancePage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const { data, isLoading, error, refetch } = useMaintenance(workspace.id);
  const [editing, setEditing] = useState<MaintenanceRuleDto | 'new' | null>(null);
  const [completing, setCompleting] = useState<MaintenanceRuleDto | null>(null);
  useOpenParam((id) => {
    const r = data?.find((x) => x.id === id);
    if (r) setEditing(r);
  }, !!data);
  const active = (data ?? []).filter((r) => !r.archived);
  const archived = (data ?? []).filter((r) => r.archived);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader
        title="유지보수"
        description="필터 교체·청소처럼 주기적으로 하는 일. 완료하면 다음 예정일이 자동으로 계산됩니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> 항목 추가
            </Button>
          )
        }
      />
      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !active.length && !archived.length ? (
        <EmptyState
          icon={Wrench}
          title="관리할 항목이 없습니다"
          description="정수기 필터, 에어컨 청소, 차량 점검처럼 주기적으로 해야 하는 일을 추가하세요."
          action={writable ? <Button size="sm" onClick={() => setEditing('new')}><Plus /> 항목 추가</Button> : undefined}
        />
      ) : (
        <>
          <RuleList rules={active} writable={writable} onOpen={setEditing} onComplete={setCompleting} />
          {archived.length > 0 && (
            <section aria-labelledby="archived-title">
              <h2 id="archived-title" className="mb-2 text-[13px] font-medium text-fg-muted">
                보관됨
              </h2>
              <RuleList rules={archived} writable={false} onOpen={setEditing} onComplete={setCompleting} />
            </section>
          )}
        </>
      )}
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} writable={writable} onClose={() => setEditing(null)} />}
      {completing && <CompleteDialog rule={completing} onClose={() => setCompleting(null)} />}
    </div>
  );
}

export function RuleList({
  rules,
  writable,
  onOpen,
  onComplete,
}: {
  rules: MaintenanceRuleDto[];
  writable: boolean;
  onOpen?: (r: MaintenanceRuleDto) => void;
  onComplete?: (r: MaintenanceRuleDto) => void;
}) {
  const today = useWorkspaceToday();
  return (
    <ListBox>
      {rules.map((r) => {
        const due = dueLabel(r.nextDueOn, today);
        return (
          <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen?.(r)} disabled={!onOpen}>
              <span className="block truncate text-sm font-medium">{r.name}</span>
              <span className="block truncate text-[12px] text-fg-muted">
                {[every(r), r.lastDoneOn && `최근 ${shortDate(r.lastDoneOn)}`, r.assigneeName && `담당 ${r.assigneeName}`].filter(Boolean).join(' · ')}
              </span>
            </button>
            {!r.archived && <Badge tone={r.daysLeft < 0 ? 'danger' : r.daysLeft <= 3 ? 'warning' : 'neutral'}>{due.text}</Badge>}
            {writable && !r.archived && onComplete && (
              <Button variant="secondary" size="sm" onClick={() => onComplete(r)} aria-label={`${r.name} 완료`}>
                <Check /> 완료
              </Button>
            )}
          </li>
        );
      })}
    </ListBox>
  );
}

/** 빠른 기록 '유지보수 완료': 완료할 항목을 고른 뒤 CompleteDialog로 넘긴다 */
export function CompletePickerDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useMaintenance(workspace.id);
  const [picked, setPicked] = useState<MaintenanceRuleDto | null>(null);
  if (picked) return <CompleteDialog rule={picked} onClose={onClose} />;
  const active = (data ?? []).filter((r) => !r.archived).sort((a, b) => a.daysLeft - b.daysLeft);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title="유지보수 완료" description="완료한 항목을 고르세요. 다음 예정일이 자동으로 계산됩니다.">
        {isLoading ? (
          <RowsSkeleton />
        ) : error ? (
          <ErrorState message={error.message} onRetry={() => void refetch()} />
        ) : !active.length ? (
          <EmptyState icon={Wrench} title="관리할 항목이 없습니다" description="유지보수 화면에서 필터 교체·청소 같은 항목을 먼저 추가하세요." />
        ) : (
          <RuleList rules={active} writable onComplete={setPicked} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CompleteDialog({ rule, onClose }: { rule: MaintenanceRuleDto; onClose: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const financeOn = modules.some((mod) => mod.key === 'finance' && mod.enabled);
  const today = useWorkspaceToday();
  const m = useMaintenanceMutations(workspace.id);
  const [doneOn, setDoneOn] = useState(today);
  const [note, setNote] = useState('');
  const [cost, setCost] = useState('');
  const [error, setError] = useState<string>();

  const submit = () => {
    const minor = cost ? parseMoneyInput(cost, workspace.currency) : null;
    if (cost && !minor) return setError('금액을 확인하세요');
    m.complete.mutate(
      { id: rule.id, version: rule.version, doneOn, note: note.trim() || null, cost: minor },
      {
        onSuccess: (r) => (toast.success(`완료 · 다음 예정일 ${shortDate(r.nextDueOn)}`), onClose()),
        onError: (e) => setError(errMsg(e, '완료하지 못했습니다')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={`${rule.name} 완료`}
        description={`${every(rule)} · ${MAINTENANCE_BASIS_LABEL[rule.basis]}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.complete.isPending}>
              <Check /> 완료
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="완료한 날">{(p) => <Input {...p} type="date" value={doneOn} max={today} onChange={(e) => setDoneOn(e.target.value)} />}</Field>
          <Field label="메모">{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="선택" />}</Field>
          {financeOn ? (
            <Field label="비용" hint="입력하면 재정에 지출로 기록됩니다">
              {(p) => <MoneyInput {...p} value={cost} onValueChange={setCost} placeholder="선택" />}
            </Field>
          ) : (
            <p className="text-[13px] text-fg-muted">재정 모듈을 켜면 비용을 지출로 함께 기록할 수 있습니다.</p>
          )}
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RuleDialog({ rule, writable, onClose }: { rule: MaintenanceRuleDto | null; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const members = useMembers(workspace.id);
  const history = useMaintenanceHistory(workspace.id, rule?.id ?? null);
  const m = useMaintenanceMutations(workspace.id);
  const [name, setName] = useState(rule?.name ?? '');
  const [intervalCount, setIntervalCount] = useState(String(rule?.intervalCount ?? 3));
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>(rule?.intervalUnit ?? 'MONTH');
  const [basis, setBasis] = useState<MaintenanceBasis>(rule?.basis ?? 'COMPLETION');
  const [nextDueOn, setNextDueOn] = useState(rule?.nextDueOn ?? '');
  const [assigneeId, setAssigneeId] = useState(rule?.assigneeId ?? '');
  const [notes, setNotes] = useState(rule?.notes ?? '');
  const [error, setError] = useState<string>();
  const editable = writable && !rule?.archived;

  const submit = () => {
    const count = Number(intervalCount);
    if (!name.trim()) return setError('이름을 입력하세요');
    if (!Number.isInteger(count) || count < 1 || count > 365) return setError('주기는 1~365 사이로 입력하세요');
    m.save.mutate(
      { id: rule?.id, name: name.trim(), intervalCount: count, intervalUnit, basis, nextDueOn: nextDueOn || undefined, assigneeId: assigneeId || null, notes: notes.trim() || null },
      { onSuccess: () => (toast.success(rule ? '저장했습니다' : '추가했습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={rule ? rule.name : '유지보수 항목 추가'}
        footer={
          writable ? (
            <>
              {rule && (
                <Button
                  variant="danger-ghost"
                  className="mr-auto"
                  loading={m.remove.isPending}
                  onClick={() => {
                    if (!confirm(`'${rule.name}'을(를) 삭제할까요? 완료 기록도 함께 삭제됩니다. (기록한 지출은 재정에 남습니다)`)) return;
                    m.remove.mutate(rule.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
              )}
              {rule && (
                <Button
                  variant="secondary"
                  onClick={() => m.save.mutate({ id: rule.id, archived: !rule.archived }, { onSuccess: () => (toast.success(rule.archived ? '다시 사용합니다' : '보관했습니다'), onClose()) })}
                >
                  {rule.archived ? '보관 해제' : '보관'}
                </Button>
              )}
              {editable && (
                <Button onClick={submit} loading={m.save.isPending}>
                  저장
                </Button>
              )}
            </>
          ) : (
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
          )
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <fieldset disabled={!editable} className="flex flex-col gap-4">
            <Field label="이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="예: 정수기 필터 교체" autoFocus={!rule} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="주기">
                {(p) => (
                  <div className="flex gap-2">
                    <Input {...p} type="number" min={1} max={365} inputMode="numeric" value={intervalCount} onChange={(e) => setIntervalCount(e.target.value)} className="w-20" />
                    <Select value={intervalUnit} onChange={(e) => setIntervalUnit(e.target.value as IntervalUnit)} aria-label="주기 단위">
                      {IntervalUnits.map((u) => (
                        <option key={u} value={u}>
                          {INTERVAL_UNIT_LABEL[u]}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
              </Field>
              <Field label="다음 예정일 계산">
                {(p) => (
                  <Select {...p} value={basis} onChange={(e) => setBasis(e.target.value as MaintenanceBasis)}>
                    {MaintenanceBases.map((b) => (
                      <option key={b} value={b}>
                        {MAINTENANCE_BASIS_LABEL[b]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={rule ? '다음 예정일' : '첫 예정일'} hint={rule ? undefined : '비우면 오늘부터 주기만큼 뒤'}>
                {(p) => <Input {...p} type="date" value={nextDueOn} onChange={(e) => setNextDueOn(e.target.value)} />}
              </Field>
              <Field label="담당자">
                {(p) => (
                  <Select {...p} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                    <option value="">없음</option>
                    {(members.data ?? []).map((mem) => (
                      <option key={mem.userId} value={mem.userId}>
                        {mem.displayName}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Field label="메모">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="선택 (모델명, 구입처 등)" />}</Field>
          </fieldset>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
        {rule && (
          <div className="mt-5 flex flex-col gap-5 border-t border-border pt-4">
            <section aria-label="완료 기록">
              <h3 className="mb-2 text-[13px] font-medium text-fg-muted">완료 기록</h3>
              {history.isLoading ? (
                <p className="text-[13px] text-fg-subtle">불러오는 중…</p>
              ) : !history.data?.length ? (
                <p className="text-[13px] text-fg-subtle">아직 완료한 기록이 없습니다.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-[13px]">
                  {history.data.map((h) => (
                    <li key={h.id} className="flex items-center gap-2">
                      <span className="tabular">{shortDate(h.doneOn)}</span>
                      <span className="min-w-0 flex-1 truncate text-fg-muted">{[h.doneByName, h.note].filter(Boolean).join(' · ')}</span>
                      {h.cost !== null && <Money value={h.cost} />}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <LinksPanel entity={{ type: 'maintenance_rule', id: rule.id }} writable={writable} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
