'use client';

import { FlaskConical, History, Play, Plus, RotateCcw, Trash2, Workflow, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  AUTOMATION_ACTIONS,
  AUTOMATION_TEMPLATES,
  AUTOMATION_TRIGGER_EVENTS,
  AutomationActionTypes,
  AutomationTriggerEvents,
  CONDITION_OP_LABEL,
  describeTrigger,
  OPS_BY_TYPE,
  parseMoneyInput,
  RECIPIENT_LABEL,
  Recipients,
  RUN_STATUS_LABEL,
  SKIP_REASON_LABEL,
  TASK_PRIORITY_LABEL,
  TaskPriorities,
  triggerEventMeta,
  WEEKDAY_LABEL,
  type AutomationAction,
  type AutomationActionType,
  type AutomationDryRunDto,
  type AutomationRuleDto,
  type AutomationRunDto,
  type AutomationRunStatus,
  type AutomationTemplate,
  type AutomationTriggerEvent,
  type Comparison,
  type Condition,
  type ConditionOp,
  type ModuleKey,
  type ScheduleFrequency,
  type TriggerField,
} from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Switch } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useAutomationMutations, useAutomationRun, useAutomationRuns, useAutomations, type DefinitionInput } from '@/lib/automation-queries';
import { cn } from '@/lib/utils';

const STATUS_TONE: Record<AutomationRunStatus, 'neutral' | 'accent' | 'warning' | 'danger'> = {
  PENDING: 'neutral',
  RUNNING: 'neutral',
  SUCCEEDED: 'accent',
  FAILED: 'danger',
  SKIPPED: 'warning',
};

export function RunStatusBadge({ status }: { status: AutomationRunStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{RUN_STATUS_LABEL[status]}</Badge>;
}

function useDateTime() {
  const { workspace } = useWorkspaceContext();
  const fmt = new Intl.DateTimeFormat('ko-KR', { timeZone: workspace.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return (iso: string) => fmt.format(new Date(iso));
}

/** 규칙에 필요한 모듈 중 꺼진 것 */
function useMissingModules() {
  const { modules } = useWorkspaceContext();
  const on = new Set(modules.filter((m) => m.enabled).map((m) => m.key));
  const name = new Map(modules.map((m) => [m.key, m.name]));
  return (def: { trigger: DefinitionInput['trigger']; actions: { type: AutomationActionType }[] }): string[] => {
    const keys = new Set<ModuleKey>();
    if (def.trigger.type === 'event') keys.add(triggerEventMeta(def.trigger.event)!.module);
    for (const a of def.actions) keys.add(AUTOMATION_ACTIONS[a.type].module);
    return [...keys].filter((k) => !on.has(k)).map((k) => name.get(k) ?? k);
  };
}

const actionsSummary = (actions: AutomationAction[]) => actions.map((a) => AUTOMATION_ACTIONS[a.type].label).join(', ');

type Editing = { rule: AutomationRuleDto } | { template: AutomationTemplate | null };

export function AutomationPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const [tab, setTab] = useState<'rules' | 'runs'>('rules');
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [runId, setRunId] = useState<string | null>(null);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader
        title="자동화"
        description="언제(WHEN) · 어떤 조건이면(IF) · 무엇을 할지(THEN) 정해 두면 반복되는 일을 대신 처리합니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setPicking(true)}>
              <Plus /> 규칙 추가
            </Button>
          )
        }
      />
      <div role="tablist" aria-label="보기" className="flex w-fit rounded-md bg-surface-2 p-0.5">
        {(
          [
            ['rules', '규칙'],
            ['runs', '실행 이력'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={tab === v}
            onClick={() => setTab(v)}
            className={cn('h-8 rounded-sm px-3 text-[13px]', tab === v ? 'bg-surface font-medium shadow-sm' : 'text-fg-muted hover:text-fg')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'rules' ? (
        <RuleList writable={writable} onOpen={(rule) => setEditing({ rule })} onAdd={() => setPicking(true)} onRun={setRunId} />
      ) : (
        <RunList onOpen={setRunId} />
      )}

      {picking && (
        <TemplatePicker
          onClose={() => setPicking(false)}
          onPick={(template) => {
            setPicking(false);
            setEditing({ template });
          }}
        />
      )}
      {editing && (
        <RuleEditor
          key={'rule' in editing ? editing.rule.id : (editing.template?.key ?? 'blank')}
          rule={'rule' in editing ? editing.rule : null}
          template={'template' in editing ? editing.template : null}
          writable={writable}
          onClose={() => setEditing(null)}
          onRun={(id) => {
            setEditing(null);
            setRunId(id);
          }}
        />
      )}
      {runId && <RunDetailDialog runId={runId} writable={writable} onClose={() => setRunId(null)} />}
      <p className="text-[12px] text-fg-subtle">
        {workspace.name}의 규칙은 저장한 사람의 권한으로 실행되며, 그 사람이 멤버가 아니거나 보기 권한으로 바뀌면 실행하지 않습니다.
      </p>
    </div>
  );
}

/* ───────────── 규칙 목록 ───────────── */

function RuleList({ writable, onOpen, onAdd, onRun }: { writable: boolean; onOpen: (r: AutomationRuleDto) => void; onAdd: () => void; onRun: (runId: string) => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useAutomations(workspace.id);
  const m = useAutomationMutations(workspace.id);
  const dt = useDateTime();

  if (isLoading) return <RowsSkeleton />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data?.length) {
    return (
      <EmptyState
        icon={Workflow}
        title="아직 자동화 규칙이 없습니다"
        description="'재고 부족 → 장보기 추가', '소비기한 3일 전 알림' 같은 템플릿으로 바로 시작할 수 있습니다."
        action={writable ? <Button size="sm" onClick={onAdd}><Plus /> 템플릿에서 만들기</Button> : undefined}
      />
    );
  }

  const toggle = (r: AutomationRuleDto, enabled: boolean) =>
    m.save.mutate(
      { id: r.id, version: r.version, enabled },
      { onSuccess: () => toast.success(enabled ? `'${r.name}' 켜짐` : `'${r.name}' 꺼짐`), onError: (e) => toast.error(errMsg(e, '바꾸지 못했습니다')) },
    );

  return (
    <ListBox>
      {data.map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
          <Switch checked={r.enabled} onCheckedChange={(v) => toggle(r, v)} disabled={!writable || m.save.isPending} label={`${r.name} ${r.enabled ? '끄기' : '켜기'}`} />
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(r)}>
            <span className={cn('block truncate text-sm font-medium', !r.enabled && 'text-fg-muted')}>{r.name}</span>
            <span className="block truncate text-[12px] text-fg-muted">
              {describeTrigger(r.definition.trigger)} → {actionsSummary(r.definition.actions)}
              {r.nextRunAt && ` · 다음 ${dt(r.nextRunAt)}`}
            </span>
          </button>
          {r.lastRun && (
            <button type="button" onClick={() => onRun(r.lastRun!.id)} aria-label={`${r.name} 최근 실행 보기`} className="shrink-0">
              <RunStatusBadge status={r.lastRun.status} />
            </button>
          )}
        </li>
      ))}
    </ListBox>
  );
}

/* ───────────── 실행 이력 ───────────── */

function RunList({ onOpen }: { onOpen: (id: string) => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useAutomationRuns(workspace.id);
  const dt = useDateTime();
  if (isLoading) return <RowsSkeleton />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!data?.length) return <EmptyState icon={History} title="아직 실행된 자동화가 없습니다" description="규칙이 실행되면 결과와 실패 원인이 여기에 남습니다." />;
  return <RunRows runs={data} onOpen={onOpen} dt={dt} />;
}

export function RunRows({ runs, onOpen, dt, compact }: { runs: AutomationRunDto[]; onOpen?: (id: string) => void; dt: (iso: string) => string; compact?: boolean }) {
  return (
    <ListBox>
      {runs.map((r) => (
        <li key={r.id}>
          <button type="button" className={cn('flex w-full items-center gap-3 px-3 text-left', compact ? 'py-2' : 'py-2.5')} onClick={() => onOpen?.(r.id)} disabled={!onOpen}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{r.ruleName}</span>
              <span className="block truncate text-[12px] text-fg-muted">
                {dt(r.createdAt)} · {r.triggerLabel}
                {r.skipReason && ` · ${SKIP_REASON_LABEL[r.skipReason]}`}
                {r.status === 'FAILED' && r.lastError && ` · ${r.lastError}`}
                {r.status === 'PENDING' && r.attempts > 0 && ` · ${r.attempts}번 실패, 다시 시도 예정`}
              </span>
            </span>
            <RunStatusBadge status={r.status} />
          </button>
        </li>
      ))}
    </ListBox>
  );
}

/** 실행 기록의 트리거 값 표시: 모든 트리거 이벤트의 필드 이름·선택지로 바꿔 보여 준다 */
const FIELD_BY_KEY = new Map<string, TriggerField>(Object.values(AUTOMATION_TRIGGER_EVENTS).flatMap((e) => e.fields.map((f) => [f.key, f] as const)));
function contextLabel(key: string): string {
  return key === 'today' ? '실행일' : (FIELD_BY_KEY.get(key)?.label ?? key);
}
function contextValue(key: string, v: unknown): string {
  const f = FIELD_BY_KEY.get(key);
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (f?.type === 'enum' && typeof v === 'string') return f.options?.[v] ?? v;
  if (f?.type === 'money' && typeof v === 'number') return v.toLocaleString('ko-KR');
  return String(v);
}

function stepResultText(type: AutomationActionType, result: Record<string, unknown> | null): string | null {
  if (!result) return null;
  if (type === 'notification.create') return `${String(result.notified ?? 0)}명에게 알림`;
  if (type === 'tasks.create_task') return '할 일을 만들었습니다';
  if (type === 'shopping.add_item') return result.skipped ? '이미 장보기 목록에 있어 추가하지 않음' : '장보기 목록에 추가했습니다';
  return null;
}

function RunDetailDialog({ runId, writable, onClose }: { runId: string; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error } = useAutomationRun(workspace.id, runId);
  const m = useAutomationMutations(workspace.id);
  const dt = useDateTime();
  const contextRows = Object.entries(data?.context ?? {}).filter(([k, v]) => !k.endsWith('Id') && v !== null && typeof v !== 'object');

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={data ? data.ruleName : '자동화 실행'}
        description={data ? `${dt(data.createdAt)} · ${data.triggerLabel}` : undefined}
        footer={
          <>
            {writable && data?.status === 'FAILED' && (
              <Button
                variant="secondary"
                loading={m.retry.isPending}
                onClick={() => m.retry.mutate(runId, { onSuccess: () => toast.success('다시 시도합니다'), onError: (e) => toast.error(errMsg(e, '다시 시도하지 못했습니다')) })}
              >
                <RotateCcw /> 실패한 단계부터 다시 시도
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
          </>
        }
      >
        {isLoading ? (
          <RowsSkeleton rows={2} />
        ) : error || !data ? (
          <ErrorState message={error?.message} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <RunStatusBadge status={data.status} />
              {data.skipReason && <span className="text-[13px] text-fg-muted">{SKIP_REASON_LABEL[data.skipReason]}</span>}
              {data.attempts > 0 && <span className="text-[13px] text-fg-muted">시도 {data.attempts}번</span>}
            </div>
            {data.steps.length > 0 && (
              <section aria-label="단계">
                <h3 className="mb-1.5 text-[13px] font-medium text-fg-muted">단계</h3>
                <ol className="flex flex-col gap-1.5">
                  {data.steps.map((s) => (
                    <li key={s.position} className="rounded-md border border-border px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">
                          {s.position + 1}. {AUTOMATION_ACTIONS[s.actionType]?.label ?? s.actionType}
                        </span>
                        <Badge tone={s.status === 'SUCCEEDED' ? 'accent' : s.status === 'FAILED' ? 'danger' : 'neutral'} className="ml-auto">
                          {s.status === 'SUCCEEDED' ? '성공' : s.status === 'FAILED' ? '실패' : '대기'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-fg-muted">{String(s.params.title ?? s.params.name ?? '')}</p>
                      {s.status === 'SUCCEEDED' && <p className="text-[12px] text-fg-muted">{stepResultText(s.actionType, s.result)}</p>}
                      {s.error && (
                        <p className="text-[12px] text-danger" role="alert">
                          {s.error}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {contextRows.length > 0 && (
              <section aria-label="트리거 값">
                <h3 className="mb-1.5 text-[13px] font-medium text-fg-muted">트리거 값</h3>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
                  {contextRows.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-fg-subtle">{contextLabel(k)}</dt>
                      <dd className="min-w-0 truncate">{contextValue(k, v)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── 템플릿 ───────────── */

function TemplatePicker({ onPick, onClose }: { onPick: (t: AutomationTemplate | null) => void; onClose: () => void }) {
  const missing = useMissingModules();
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title="규칙 추가" description="템플릿을 고르면 내용을 채워 둡니다. 저장 전에 고칠 수 있습니다">
        <ul className="flex flex-col gap-2">
          {AUTOMATION_TEMPLATES.map((t) => {
            const need = missing({ trigger: t.definition.trigger, actions: t.definition.actions });
            return (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() => onPick(t)}
                  className="w-full rounded-md border border-border px-3 py-2.5 text-left hover:border-border-strong hover:bg-surface-2"
                >
                  <span className="block text-sm font-medium">{t.name}</span>
                  <span className="block text-[12px] text-fg-muted">{t.description}</span>
                  {need.length > 0 && <span className="mt-1 block text-[12px] text-warning">{need.join(', ')} 모듈을 켜야 저장할 수 있습니다</span>}
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => onPick(null)} className="w-full rounded-md border border-dashed border-border px-3 py-2.5 text-left text-sm hover:bg-surface-2">
              빈 규칙에서 시작
            </button>
          </li>
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── 편집기 (WHEN → IF → THEN) ───────────── */

type TriggerKind = 'event' | 'schedule' | 'manual';
interface Row {
  field: string;
  op: ConditionOp;
  value: string;
}

/** 편집기는 평평한 all/any 조건만 다룬다. 더 복잡한 조건(API로 만든 것)은 그대로 보존 */
function splitCondition(c: Condition | null | undefined): { match: 'all' | 'any'; rows: Row[]; locked: Condition | null } {
  const toRow = (x: Condition): Row | null => ('field' in x ? { field: x.field, op: x.op, value: x.value === undefined || x.value === null ? '' : String(x.value) } : null);
  if (!c) return { match: 'all', rows: [], locked: null };
  if ('field' in c) return { match: 'all', rows: [toRow(c)!], locked: null };
  const list = 'all' in c ? c.all : 'any' in c ? c.any : null;
  if (list && list.every((x) => 'field' in x)) return { match: 'all' in c ? 'all' : 'any', rows: list.map((x) => toRow(x)!), locked: null };
  return { match: 'all', rows: [], locked: c };
}

function rowToComparison(row: Row, field: TriggerField | undefined, currency: string): Comparison | string {
  if (!field) return '조건의 값을 고르세요';
  if (row.op === 'exists') return { field: row.field, op: row.op };
  if (field.type === 'number') {
    const n = Number(row.value);
    return row.value.trim() !== '' && Number.isFinite(n) ? { field: row.field, op: row.op, value: n } : `'${field.label}'에 숫자를 입력하세요`;
  }
  if (field.type === 'money') {
    const n = parseMoneyInput(row.value, currency);
    return n !== null ? { field: row.field, op: row.op, value: n } : `'${field.label}'에 금액을 입력하세요`;
  }
  if (field.type === 'boolean') return { field: row.field, op: row.op, value: row.value === 'true' };
  return row.value.trim() ? { field: row.field, op: row.op, value: row.value.trim() } : `'${field.label}' 값을 입력하세요`;
}

const defaultParams = (type: AutomationActionType): AutomationAction => {
  if (type === 'notification.create') return { type, params: { recipients: 'all', title: '' } };
  if (type === 'tasks.create_task') return { type, params: { title: '', dueInDays: 0, priority: 'NORMAL', assignee: 'none' } };
  return { type, params: { name: '', quantity: 1, linkItem: true } };
};

function RuleEditor({
  rule,
  template,
  writable,
  onClose,
  onRun,
}: {
  rule: AutomationRuleDto | null;
  template: AutomationTemplate | null;
  writable: boolean;
  onClose: () => void;
  onRun: (runId: string) => void;
}) {
  const { workspace, modules } = useWorkspaceContext();
  const m = useAutomationMutations(workspace.id);
  const enabledModules = new Set(modules.filter((x) => x.enabled).map((x) => x.key));
  const source = rule?.definition ?? template?.definition;
  const initialCondition = splitCondition((source?.condition ?? null) as Condition | null);

  const [name, setName] = useState(rule?.name ?? template?.name ?? '');
  const [kind, setKind] = useState<TriggerKind>(source?.trigger.type ?? 'event');
  const [event, setEvent] = useState<AutomationTriggerEvent>(source?.trigger.type === 'event' ? source.trigger.event : 'inventory.changed');
  const sched = source?.trigger.type === 'schedule' ? source.trigger.schedule : null;
  const [frequency, setFrequency] = useState<ScheduleFrequency>(sched?.frequency ?? 'daily');
  const [time, setTime] = useState(sched?.time ?? '09:00');
  const [weekday, setWeekday] = useState(sched?.weekday ?? 6);
  const [day, setDay] = useState(sched?.day ?? 1);
  const [match, setMatch] = useState(initialCondition.match);
  const [rows, setRows] = useState<Row[]>(initialCondition.rows);
  const [locked, setLocked] = useState<Condition | null>(initialCondition.locked);
  const [actions, setActions] = useState<AutomationAction[]>(
    (source?.actions as AutomationAction[] | undefined)?.map((a) => ({ ...defaultParams(a.type), ...a, params: { ...defaultParams(a.type).params, ...a.params } }) as AutomationAction) ?? [
      defaultParams('notification.create'),
    ],
  );
  const [error, setError] = useState<string>();
  const [dry, setDry] = useState<AutomationDryRunDto | null>(null);

  const fields = kind === 'event' ? (triggerEventMeta(event)?.fields ?? []) : [];
  const fieldMap = new Map(fields.map((f) => [f.key, f]));
  const variables = ['today', ...fields.map((f) => f.key)];
  const hasItem = kind === 'event' && (event === 'inventory.changed' || event === 'food.expiring');
  const readOnly = !writable;

  const build = (): DefinitionInput | string => {
    const trigger: DefinitionInput['trigger'] =
      kind === 'event'
        ? { type: 'event', event }
        : kind === 'schedule'
          ? { type: 'schedule', schedule: { frequency, time, ...(frequency === 'weekly' ? { weekday } : {}), ...(frequency === 'monthly' ? { day } : {}) } }
          : { type: 'manual' };
    let condition: Condition | null = null;
    if (kind === 'event') {
      if (locked) condition = locked;
      else {
        const parsed = rows.map((r) => rowToComparison(r, fieldMap.get(r.field), workspace.currency));
        const bad = parsed.find((x): x is string => typeof x === 'string');
        if (bad) return bad;
        const list = parsed as Comparison[];
        condition = list.length === 0 ? null : list.length === 1 ? list[0]! : match === 'all' ? { all: list } : { any: list };
      }
    }
    for (const a of actions) {
      const text = a.type === 'shopping.add_item' ? a.params.name : a.params.title;
      if (!text.trim()) return `'${AUTOMATION_ACTIONS[a.type].label}'의 내용을 입력하세요`;
    }
    if (!actions.length) return '할 일을 하나 이상 추가하세요';
    return { trigger, condition, actions };
  };

  const save = () => {
    if (!name.trim()) return setError('이름을 입력하세요');
    const def = build();
    if (typeof def === 'string') return setError(def);
    setError(undefined);
    m.save.mutate(
      rule ? { id: rule.id, version: rule.version, name: name.trim(), definition: def } : { name: name.trim(), definition: def },
      { onSuccess: () => (toast.success(rule ? '규칙을 저장했습니다' : '규칙을 만들었습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  const dryRun = () => {
    const def = build();
    if (typeof def === 'string') return setError(def);
    setError(undefined);
    m.dryRun.mutate(def, { onSuccess: setDry, onError: (e) => setError(errMsg(e, '미리 실행하지 못했습니다')) });
  };

  const remove = () => {
    if (!rule || !window.confirm(`'${rule.name}' 규칙을 삭제할까요? 실행 이력도 함께 삭제됩니다.`)) return;
    m.remove.mutate(rule.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
  };

  const runNow = () => {
    if (!rule) return;
    m.runNow.mutate(rule.id, { onSuccess: (run) => (toast.success('실행을 시작했습니다'), onRun(run.id)), onError: (e) => setError(errMsg(e, '실행하지 못했습니다')) });
  };

  /** 값 칩을 누르면 마지막으로 누른 입력칸(없으면 첫 할 일의 제목) 끝에 {{변수}}를 넣는다 */
  const [focus, setFocus] = useState<{ i: number; key: 'title' | 'body' | 'name' }>({ i: 0, key: 'title' });
  const insertVariable = (name: string) =>
    setActions((list) =>
      list.map((a, j) => {
        if (j !== focus.i) return a;
        const key = a.type === 'shopping.add_item' ? 'name' : focus.key === 'body' && a.type === 'notification.create' ? 'body' : 'title';
        const params = a.params as Record<string, unknown>;
        return { ...a, params: { ...params, [key]: `${String(params[key] ?? '')}{{${name}}}` } } as AutomationAction;
      }),
    );
  const setAction = (i: number, next: AutomationAction) => setActions((list) => list.map((a, j) => (j === i ? next : a)));
  const setParams = <T extends AutomationAction>(i: number, a: T, patch: Partial<T['params']>) => setAction(i, { ...a, params: { ...a.params, ...patch } } as AutomationAction);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={rule ? rule.name : '새 자동화 규칙'}
        description={rule?.ownerName ? `${rule.ownerName}님 권한으로 실행` : undefined}
        className="md:w-[min(640px,calc(100vw-32px))]"
        footer={
          writable ? (
            <>
              {rule && (
                <Button variant="danger-ghost" onClick={remove} loading={m.remove.isPending} className="mr-auto" aria-label="규칙 삭제">
                  <Trash2 />
                </Button>
              )}
              {rule && rule.definition.trigger.type !== 'event' && rule.enabled && (
                <Button variant="secondary" onClick={runNow} loading={m.runNow.isPending}>
                  <Play /> 지금 실행
                </Button>
              )}
              <Button variant="secondary" onClick={dryRun} loading={m.dryRun.isPending}>
                <FlaskConical /> 미리 실행
              </Button>
              <Button onClick={save} loading={m.save.isPending}>
                저장
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={onClose}>
              닫기
            </Button>
          )
        }
      >
        <fieldset disabled={readOnly} className="flex flex-col gap-5">
          <Field label="이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 휴지 떨어지면 장보기" />}</Field>

          <Step label="WHEN" title="언제">
            <Select aria-label="트리거 종류" value={kind} onChange={(e) => (setKind(e.target.value as TriggerKind), setDry(null))}>
              <option value="event">이런 일이 생기면</option>
              <option value="schedule">정해진 시간에</option>
              <option value="manual">직접 실행할 때</option>
            </Select>
            {kind === 'event' && (
              <Select
                aria-label="이벤트"
                value={event}
                onChange={(e) => {
                  setEvent(e.target.value as AutomationTriggerEvent);
                  setRows([]);
                  setLocked(null);
                  setDry(null);
                }}
              >
                {AutomationTriggerEvents.map((ev) => {
                  const meta = triggerEventMeta(ev)!;
                  const off = !enabledModules.has(meta.module);
                  return (
                    <option key={ev} value={ev}>
                      {meta.label}
                      {off ? ' (모듈 꺼짐)' : ''}
                    </option>
                  );
                })}
              </Select>
            )}
            {kind === 'schedule' && (
              <div className="flex flex-wrap gap-2">
                <Select aria-label="반복" value={frequency} onChange={(e) => setFrequency(e.target.value as ScheduleFrequency)} className="w-28">
                  <option value="daily">매일</option>
                  <option value="weekly">매주</option>
                  <option value="monthly">매월</option>
                </Select>
                {frequency === 'weekly' && (
                  <Select aria-label="요일" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} className="w-28">
                    {WEEKDAY_LABEL.map((w, i) => (
                      <option key={w} value={i}>
                        {w}요일
                      </option>
                    ))}
                  </Select>
                )}
                {frequency === 'monthly' && (
                  <Select aria-label="날짜" value={day} onChange={(e) => setDay(Number(e.target.value))} className="w-28">
                    {Array.from({ length: 31 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}일{i + 1 >= 29 ? ' (없으면 말일)' : ''}
                      </option>
                    ))}
                  </Select>
                )}
                <Input aria-label="시각" type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-32" />
                <p className="w-full text-[12px] text-fg-subtle">{workspace.timezone} 기준</p>
              </div>
            )}
          </Step>

          {kind === 'event' && (
            <Step label="IF" title="조건 (없으면 항상)">
              {locked ? (
                <div className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-fg-muted">
                  여러 단계로 묶인 조건이 있습니다 (그대로 유지).
                  <Button variant="ghost" size="sm" onClick={() => setLocked(null)} className="ml-auto">
                    지우고 새로 만들기
                  </Button>
                </div>
              ) : (
                <>
                  {rows.length > 1 && (
                    <Select aria-label="조건 결합" value={match} onChange={(e) => setMatch(e.target.value as 'all' | 'any')} className="w-56">
                      <option value="all">아래 조건을 모두 만족하면</option>
                      <option value="any">아래 조건 중 하나라도 만족하면</option>
                    </Select>
                  )}
                  {rows.map((row, i) => (
                    <ConditionRow
                      key={i}
                      row={row}
                      fields={fields}
                      onChange={(next) => setRows((list) => list.map((r, j) => (j === i ? next : r)))}
                      onRemove={() => setRows((list) => list.filter((_, j) => j !== i))}
                    />
                  ))}
                  {rows.length < 10 && fields.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-fit"
                      onClick={() => {
                        const f = fields[0]!;
                        setRows((list) => [...list, { field: f.key, op: OPS_BY_TYPE[f.type][0]!, value: f.type === 'boolean' ? 'true' : f.type === 'enum' ? Object.keys(f.options ?? {})[0]! : '' }]);
                      }}
                    >
                      <Plus /> 조건 추가
                    </Button>
                  )}
                </>
              )}
            </Step>
          )}

          <Step label="THEN" title="할 일">
            <div className="flex flex-wrap items-center gap-1.5" aria-label="넣을 수 있는 값">
              <span className="text-[12px] text-fg-subtle">값 넣기</span>
              {variables.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => insertVariable(v)}
                  className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-[12px] text-fg-muted hover:bg-surface-3 hover:text-fg"
                  title={`{{${v}}}`}
                >
                  {v === 'today' ? '오늘 날짜' : (fieldMap.get(v)?.label ?? v)}
                </button>
              ))}
            </div>
            {actions.map((a, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-md border border-border p-3">
                <div className="flex items-center gap-2">
                  <Select aria-label={`${i + 1}번째 할 일 종류`} value={a.type} onChange={(e) => setAction(i, defaultParams(e.target.value as AutomationActionType))} className="flex-1">
                    {AutomationActionTypes.map((t) => (
                      <option key={t} value={t}>
                        {AUTOMATION_ACTIONS[t].label}
                        {AUTOMATION_ACTIONS[t].module !== 'automation' && !enabledModules.has(AUTOMATION_ACTIONS[t].module) ? ' (모듈 꺼짐)' : ''}
                      </option>
                    ))}
                  </Select>
                  {actions.length > 1 && (
                    <Button variant="ghost" size="icon-sm" onClick={() => setActions((list) => list.filter((_, j) => j !== i))} aria-label={`${i + 1}번째 할 일 빼기`}>
                      <X />
                    </Button>
                  )}
                </div>
                {a.type === 'notification.create' && (
                  <>
                    <Input aria-label="알림 제목" onFocus={() => setFocus({ i, key: 'title' })} value={a.params.title} onChange={(e) => setParams(i, a, { title: e.target.value })} maxLength={120} placeholder="예: {{itemName}} 소비기한 임박" />
                    <Input aria-label="알림 내용" onFocus={() => setFocus({ i, key: 'body' })} value={a.params.body ?? ''} onChange={(e) => setParams(i, a, { body: e.target.value })} maxLength={500} placeholder="내용 (선택)" />
                    <Select aria-label="받는 사람" value={a.params.recipients} onChange={(e) => setParams(i, a, { recipients: e.target.value as (typeof Recipients)[number] })}>
                      {Recipients.map((r) => (
                        <option key={r} value={r}>
                          {RECIPIENT_LABEL[r]}
                        </option>
                      ))}
                    </Select>
                  </>
                )}
                {a.type === 'tasks.create_task' && (
                  <>
                    <Input aria-label="할 일 제목" onFocus={() => setFocus({ i, key: 'title' })} value={a.params.title} onChange={(e) => setParams(i, a, { title: e.target.value })} maxLength={120} placeholder="예: {{name}}" />
                    <div className="grid grid-cols-3 gap-2">
                      <Select
                        aria-label="마감"
                        value={a.params.dueInDays === null ? 'none' : String(a.params.dueInDays)}
                        onChange={(e) => setParams(i, a, { dueInDays: e.target.value === 'none' ? null : Number(e.target.value) })}
                      >
                        <option value="none">마감 없음</option>
                        <option value="0">당일</option>
                        {[1, 2, 3, 7, 14, 30].map((d) => (
                          <option key={d} value={d}>
                            {d}일 뒤
                          </option>
                        ))}
                      </Select>
                      <Select aria-label="우선순위" value={a.params.priority} onChange={(e) => setParams(i, a, { priority: e.target.value as (typeof TaskPriorities)[number] })}>
                        {TaskPriorities.map((pr) => (
                          <option key={pr} value={pr}>
                            {TASK_PRIORITY_LABEL[pr]}
                          </option>
                        ))}
                      </Select>
                      <Select aria-label="담당" value={a.params.assignee} onChange={(e) => setParams(i, a, { assignee: e.target.value as 'none' | 'owner' })}>
                        <option value="none">담당 없음</option>
                        <option value="owner">규칙 저장한 사람</option>
                      </Select>
                    </div>
                  </>
                )}
                {a.type === 'shopping.add_item' && (
                  <>
                    <div className="grid grid-cols-[1fr_96px] gap-2">
                      <Input aria-label="장보기 항목" onFocus={() => setFocus({ i, key: 'name' })} value={a.params.name} onChange={(e) => setParams(i, a, { name: e.target.value })} maxLength={60} placeholder="예: {{itemName}}" />
                      <Input aria-label="수량" type="number" min={1} max={999} value={a.params.quantity} onChange={(e) => setParams(i, a, { quantity: Math.max(1, Number(e.target.value) || 1) })} />
                    </div>
                    {hasItem && (
                      <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                        <input type="checkbox" checked={a.params.linkItem} onChange={(e) => setParams(i, a, { linkItem: e.target.checked })} className="size-4 accent-[var(--accent)]" />
                        해당 물건에 연결 (구매하면 재고에 입고)
                      </label>
                    )}
                  </>
                )}
              </div>
            ))}
            {actions.length < 5 && (
              <Button variant="ghost" size="sm" className="w-fit" onClick={() => setActions((list) => [...list, defaultParams('notification.create')])}>
                <Plus /> 할 일 추가
              </Button>
            )}
          </Step>
        </fieldset>

        {dry && <DryRunResult result={dry} />}
        {error && (
          <p className="mt-4 text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Step({ label, title, children }: { label: string; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={`${label} ${title}`}>
      <h3 className="flex items-baseline gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-accent">{label}</span>
        <span className="text-sm font-medium">{title}</span>
      </h3>
      {children}
    </section>
  );
}

function ConditionRow({ row, fields, onChange, onRemove }: { row: Row; fields: TriggerField[]; onChange: (r: Row) => void; onRemove: () => void }) {
  const field = fields.find((f) => f.key === row.field) ?? fields[0]!;
  const ops = OPS_BY_TYPE[field.type];
  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-2 sm:grid-cols-[1.2fr_0.9fr_1fr_auto]">
      <Select
        aria-label="조건 값"
        value={field.key}
        onChange={(e) => {
          const f = fields.find((x) => x.key === e.target.value)!;
          onChange({ field: f.key, op: OPS_BY_TYPE[f.type][0]!, value: f.type === 'boolean' ? 'true' : f.type === 'enum' ? Object.keys(f.options ?? {})[0]! : '' });
        }}
        className="max-sm:col-span-2"
      >
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </Select>
      <Select aria-label="비교" value={row.op} onChange={(e) => onChange({ ...row, op: e.target.value as ConditionOp })}>
        {ops.map((op) => (
          <option key={op} value={op}>
            {CONDITION_OP_LABEL[op]}
          </option>
        ))}
      </Select>
      {row.op === 'exists' ? (
        <span className="max-sm:hidden" />
      ) : field.type === 'boolean' ? (
        <Select aria-label="비교할 값" value={row.value} onChange={(e) => onChange({ ...row, value: e.target.value })} className="max-sm:col-start-1">
          <option value="true">예</option>
          <option value="false">아니오</option>
        </Select>
      ) : field.type === 'enum' ? (
        <Select aria-label="비교할 값" value={row.value} onChange={(e) => onChange({ ...row, value: e.target.value })} className="max-sm:col-start-1">
          {Object.entries(field.options ?? {}).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          aria-label="비교할 값"
          value={row.value}
          inputMode={field.type === 'string' ? 'text' : 'numeric'}
          onChange={(e) => onChange({ ...row, value: e.target.value })}
          placeholder={field.type === 'money' ? '금액' : field.type === 'number' ? '숫자' : '값'}
          className="max-sm:col-start-1"
        />
      )}
      <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label="조건 빼기" className="mt-1">
        <X />
      </Button>
    </div>
  );
}

function DryRunResult({ result }: { result: AutomationDryRunDto }) {
  const source = result.source === 'event' ? '최근 실제 이벤트로 시험' : result.source === 'sample' ? '최근 이벤트가 없어 예시 값으로 시험' : '트리거 값 없이 시험';
  return (
    <section aria-label="미리 실행 결과" className="mt-5 rounded-md bg-surface-2 p-3">
      <div className="flex items-center gap-2">
        <FlaskConical className="size-4 text-fg-subtle" aria-hidden />
        <span className="text-sm font-medium">미리 실행 결과</span>
        <Badge tone={result.matched ? 'accent' : 'warning'} className="ml-auto">
          {result.matched ? '조건 충족 · 실행됨' : '조건 불충족 · 실행 안 됨'}
        </Badge>
      </div>
      <p className="mt-1 text-[12px] text-fg-muted">{source} · 실제로는 아무것도 바뀌지 않았습니다</p>
      <ol className="mt-2 flex flex-col gap-1 text-[13px]">
        {result.actions.map((a) => (
          <li key={a.position} className={cn(!a.available && 'text-fg-subtle')}>
            {a.position + 1}. {a.label}: {String(a.params.title ?? a.params.name ?? '')}
            {a.params.body ? ` — ${String(a.params.body)}` : ''}
            {a.unavailableReason && <span className="text-warning"> ({a.unavailableReason})</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
