'use client';

import { HeartPulse, Lock, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatHealthValue, HEALTH_METRIC_META, HealthMetrics, type HealthMetric, type HealthRecordDto } from '@life-os/contracts';
import { Sparkline } from '@/components/life/charts';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton, shortDate, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Skeleton, Switch } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useHealthMutations, useHealthRecords, useHealthSharers, useHealthSummary } from '@/lib/advanced-queries';
import { cn } from '@/lib/utils';

const changeText = (metric: HealthMetric, change: number | null) => {
  if (change === null || change === 0) return null;
  return `${change > 0 ? '+' : '−'}${formatHealthValue(metric, Math.abs(change))}`;
};

/** 건강: 내 기록은 나만 보고, 공유를 켠 기록만 같은 공간 멤버가 본다 */
export function HealthPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const [person, setPerson] = useState<string | null>(null);
  const [metric, setMetric] = useState<HealthMetric | null>(null);
  const [adding, setAdding] = useState<HealthMetric | 'any' | null>(null);
  const sharers = useHealthSharers(workspace.id);
  const summary = useHealthSummary(workspace.id, person);
  const records = useHealthRecords(workspace.id, person, metric);
  const mine = person === null;

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <ModuleHeader
        title="건강"
        description="체중·수면·물·걸음·운동 기록. 기본은 나만 보고, 공유를 켠 기록만 같은 공간 멤버가 볼 수 있습니다"
        actions={
          writable &&
          mine && (
            <Button size="sm" onClick={() => setAdding('any')}>
              <Plus /> 기록
            </Button>
          )
        }
      />

      {(sharers.data?.length ?? 0) > 0 && (
        <div className="flex items-center gap-2">
          <Users className="size-4 text-fg-muted" aria-hidden />
          <Select value={person ?? ''} onChange={(e) => (setPerson(e.target.value || null), setMetric(null))} aria-label="누구의 기록" className="w-auto">
            <option value="">나</option>
            {sharers.data!.map((s) => (
              <option key={s.userId} value={s.userId}>
                {s.name} (공유한 기록)
              </option>
            ))}
          </Select>
        </div>
      )}

      {summary.isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {HealthMetrics.map((m) => (
            <Skeleton key={m} className="h-28" />
          ))}
        </div>
      ) : summary.error ? (
        <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />
      ) : (
        <section aria-label="최근 30일 요약" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {summary.data!.metrics.map((s) => {
            const meta = HEALTH_METRIC_META[s.metric];
            const selected = metric === s.metric;
            const change = changeText(s.metric, s.change);
            return (
              <div key={s.metric} className={cn('flex flex-col gap-1 rounded-lg border bg-surface p-3', selected ? 'border-accent' : 'border-border')}>
                <div className="flex items-center justify-between gap-2">
                  <button type="button" className="text-left text-[13px] font-medium text-fg-muted hover:text-fg" onClick={() => setMetric(selected ? null : s.metric)} aria-pressed={selected}>
                    {meta.label}
                  </button>
                  {writable && mine && (
                    <button type="button" className="rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-fg" onClick={() => setAdding(s.metric)} aria-label={`${meta.label} 기록`}>
                      <Plus className="size-4" />
                    </button>
                  )}
                </div>
                {s.latest ? (
                  <>
                    <p className="text-lg font-semibold tabular">{formatHealthValue(s.metric, s.latest.value)}</p>
                    <p className="text-[12px] text-fg-muted">
                      {[shortDate(s.latest.date), meta.daily === 'sum' && s.average !== null ? `평균 ${formatHealthValue(s.metric, s.average)}` : null, change && `30일 ${change}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <Sparkline
                      className="mt-1"
                      points={s.series.map((p) => ({ label: shortDate(p.date), value: p.value }))}
                      format={(v) => formatHealthValue(s.metric, v)}
                      ariaLabel={`${meta.label} 최근 30일 추세, 최근 ${formatHealthValue(s.metric, s.latest.value)}`}
                    />
                  </>
                ) : (
                  <p className="py-3 text-[13px] text-fg-subtle">최근 30일 기록 없음</p>
                )}
              </div>
            );
          })}
        </section>
      )}

      <section aria-labelledby="health-records">
        <div className="mb-2 flex items-center gap-2">
          <h2 id="health-records" className="text-[13px] font-medium text-fg-muted">
            {metric ? `${HEALTH_METRIC_META[metric].label} 기록` : '최근 기록'}
          </h2>
          {metric && (
            <button type="button" className="text-[12px] text-accent hover:underline" onClick={() => setMetric(null)}>
              전체 보기
            </button>
          )}
        </div>
        {records.isLoading ? (
          <RowsSkeleton />
        ) : records.error ? (
          <ErrorState message={records.error.message} onRetry={() => void records.refetch()} />
        ) : !records.data!.length ? (
          <EmptyState
            icon={HeartPulse}
            title={mine ? '아직 기록이 없습니다' : '공유한 기록이 없습니다'}
            description={mine ? '오늘 체중이나 수면 시간부터 기록해 보세요. 기록은 나만 봅니다.' : undefined}
            action={writable && mine ? <Button size="sm" onClick={() => setAdding('any')}><Plus /> 기록</Button> : undefined}
          />
        ) : (
          <RecordList records={records.data!} />
        )}
      </section>

      {adding && <RecordDialog initial={adding === 'any' ? 'WEIGHT' : adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function RecordList({ records }: { records: HealthRecordDto[] }) {
  const { workspace } = useWorkspaceContext();
  const m = useHealthMutations(workspace.id);
  return (
    <ListBox>
      {records.map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm">
              <span className="font-medium">{HEALTH_METRIC_META[r.metric].label}</span>
              <span className="tabular">{formatHealthValue(r.metric, r.value)}</span>
            </p>
            <p className="truncate text-[12px] text-fg-muted">{[shortDate(r.recordedOn), r.activity, r.note, !r.mine && r.userName].filter(Boolean).join(' · ')}</p>
          </div>
          {r.mine ? (
            <>
              <Badge tone={r.shared ? 'accent' : 'neutral'}>{r.shared ? '공유' : '나만'}</Badge>
              <Switch
                checked={r.shared}
                label={`${HEALTH_METRIC_META[r.metric].label} ${shortDate(r.recordedOn)} 기록 공유`}
                onCheckedChange={(shared) => m.share.mutate({ id: r.id, shared }, { onError: (e) => toast.error(errMsg(e, '바꾸지 못했습니다')) })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label="기록 삭제"
                onClick={() => {
                  if (!confirm('이 기록을 삭제할까요?')) return;
                  m.remove.mutate(r.id, { onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
                }}
              >
                <Trash2 />
              </Button>
            </>
          ) : null}
        </li>
      ))}
    </ListBox>
  );
}

/** 화면 단위 입력 → 저장 단위 정수 */
function toStored(metric: HealthMetric, a: string, b: string): number | null {
  const n = Number(a.replace(',', '.'));
  if (metric === 'SLEEP') {
    const h = Number(a || 0);
    const min = Number(b || 0);
    if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
    return Math.round(h * 60 + min);
  }
  if (!a.trim() || !Number.isFinite(n)) return null;
  return Math.round(n * HEALTH_METRIC_META[metric].scale);
}

export function RecordDialog({ initial, onClose }: { initial: HealthMetric; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const m = useHealthMutations(workspace.id);
  const [metric, setMetric] = useState<HealthMetric>(initial);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [recordedOn, setRecordedOn] = useState(today);
  const [activity, setActivity] = useState('');
  const [note, setNote] = useState('');
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string>();
  const meta = HEALTH_METRIC_META[metric];

  const submit = () => {
    const value = toStored(metric, a, b);
    if (value === null || value < meta.min || value > meta.max) return setError(`${meta.label} 값을 확인하세요`);
    m.create.mutate(
      { metric, value, recordedOn, activity: metric === 'WORKOUT' ? activity.trim() || null : null, note: note.trim() || null, shared },
      { onSuccess: () => (toast.success('기록했습니다'), onClose()), onError: (e) => setError(errMsg(e, '기록하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="건강 기록"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.create.isPending}>
              기록
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="종류">
              {(p) => (
                <Select {...p} value={metric} onChange={(e) => (setMetric(e.target.value as HealthMetric), setA(''), setB(''))}>
                  {HealthMetrics.map((k) => (
                    <option key={k} value={k}>
                      {HEALTH_METRIC_META[k].label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="날짜">{(p) => <Input {...p} type="date" value={recordedOn} max={today} onChange={(e) => setRecordedOn(e.target.value)} />}</Field>
          </div>
          {metric === 'SLEEP' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="시간">{(p) => <Input {...p} type="number" inputMode="numeric" min={0} max={24} value={a} onChange={(e) => setA(e.target.value)} placeholder="7" autoFocus />}</Field>
              <Field label="분">{(p) => <Input {...p} type="number" inputMode="numeric" min={0} max={59} value={b} onChange={(e) => setB(e.target.value)} placeholder="30" />}</Field>
            </div>
          ) : (
            <Field label={`${meta.label} (${meta.unit})`}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  inputMode="decimal"
                  step={meta.scale > 1 ? 0.1 : 1}
                  value={a}
                  onChange={(e) => setA(e.target.value)}
                  placeholder={metric === 'WEIGHT' ? '68.5' : metric === 'BODY_FAT' ? '21.3' : metric === 'WATER' ? '500' : metric === 'STEPS' ? '8000' : '30'}
                  autoFocus
                />
              )}
            </Field>
          )}
          {metric === 'WORKOUT' && (
            <Field label="운동 종류">{(p) => <Input {...p} value={activity} onChange={(e) => setActivity(e.target.value)} maxLength={40} placeholder="예: 달리기" />}</Field>
          )}
          <Field label="메모">{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="선택" />}</Field>
          <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5">
            <span className="flex items-center gap-2 text-sm">
              <Lock className="size-4 text-fg-muted" aria-hidden />
              같은 공간 멤버에게 보여 주기
            </span>
            <Switch checked={shared} onCheckedChange={setShared} label="같은 공간 멤버에게 보여 주기" />
          </label>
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
