'use client';

import { CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { addDays, addMonths, daysInMonth, RECURRENCE_LABEL, Recurrences, type AgendaEntryDto, type CalendarEventDto, type Recurrence } from '@life-os/contracts';
import { LinksPanel } from '@/components/life/links-panel';
import { errMsg, ModuleHeader, RowsSkeleton, shortDate, useOpenParam, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useAgenda, useCalendarEvent, useCalendarMutations } from '@/lib/connected-queries';
import { cn } from '@/lib/utils';

const SOURCE_LABEL: Record<AgendaEntryDto['source'], string> = { event: '일정', task: '할 일', maintenance: '유지보수', subscription: '결제', vehicle: '자동차', document: '문서' };
const SOURCE_MODULE: Record<AgendaEntryDto['source'], string> = { event: 'calendar', task: 'tasks', maintenance: 'maintenance', subscription: 'subscription', vehicle: 'vehicle', document: 'documents' };
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 그 달 달력 칸: 첫 주 일요일부터 마지막 주 토요일까지 */
function monthGrid(month: string): { from: string; to: string; days: string[] } {
  const first = `${month}-01`;
  const lead = new Date(`${first}T00:00:00Z`).getUTCDay();
  const from = addDays(first, -lead);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = `${month}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
  const to = addDays(last, 6 - new Date(`${last}T00:00:00Z`).getUTCDay());
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return { from, to, days };
}

export function CalendarPage() {
  const { workspace, can, base } = useWorkspaceContext();
  const router = useRouter();
  const writable = can('data.write');
  const today = useWorkspaceToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const grid = useMemo(() => monthGrid(month), [month]);
  const { data, isLoading, error, refetch } = useAgenda(workspace.id, grid.from, grid.to);
  const [editing, setEditing] = useState<{ id: string | null; date: string } | null>(null);
  useOpenParam((id) => setEditing({ id, date: today }), true);

  const byDay = useMemo(() => {
    const map = new Map<string, AgendaEntryDto[]>();
    for (const e of data ?? []) {
      for (let d = e.startsOn; d <= e.endsOn; d = addDays(d, 1)) map.set(d, [...(map.get(d) ?? []), e]);
    }
    return map;
  }, [data]);
  const selectedEntries = byDay.get(selected) ?? [];

  const openEntry = (e: AgendaEntryDto) => {
    if (e.source === 'event') setEditing({ id: e.id, date: e.startsOn });
    else router.push(`${base}/m/${SOURCE_MODULE[e.source]}?open=${e.id}`);
  };

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <ModuleHeader
        title="일정"
        description="직접 만든 일정과 할 일 마감·유지보수·정기결제 날짜를 한 달력에서"
        actions={
          writable && (
            <Button size="sm" onClick={() => setEditing({ id: null, date: selected })}>
              <Plus /> 일정 추가
            </Button>
          )
        }
      />
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label="이전 달" onClick={() => setMonth(addMonths(`${month}-01`, -1).slice(0, 7))}>
          <ChevronLeft />
        </Button>
        <h2 className="min-w-28 text-center text-heading tabular">{`${month.slice(0, 4)}년 ${Number(month.slice(5))}월`}</h2>
        <Button variant="ghost" size="icon-sm" aria-label="다음 달" onClick={() => setMonth(addMonths(`${month}-01`, 1).slice(0, 7))}>
          <ChevronRight />
        </Button>
        {month !== today.slice(0, 7) && (
          <Button variant="secondary" size="sm" onClick={() => (setMonth(today.slice(0, 7)), setSelected(today))}>
            오늘
          </Button>
        )}
      </div>

      {error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="overflow-hidden rounded-md border border-border" role="grid" aria-label="달력">
            <div className="grid grid-cols-7 border-b border-border bg-surface-2 text-center text-[12px] text-fg-muted" role="row">
              {WEEKDAYS.map((w, i) => (
                <div key={w} role="columnheader" className={cn('py-1.5', i === 0 && 'text-danger')}>
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7" role="rowgroup">
              {grid.days.map((d) => {
                const entries = byDay.get(d) ?? [];
                const inMonth = d.startsWith(month);
                return (
                  <button
                    key={d}
                    type="button"
                    role="gridcell"
                    aria-selected={d === selected}
                    aria-label={`${shortDate(d)} ${entries.length}건`}
                    onClick={() => setSelected(d)}
                    onDoubleClick={() => writable && setEditing({ id: null, date: d })}
                    className={cn(
                      'flex min-h-14 flex-col items-stretch gap-0.5 border-b border-r border-border p-1 text-left last:border-r-0 sm:min-h-20 [&:nth-child(7n)]:border-r-0',
                      !inMonth && 'bg-surface-2/50 text-fg-subtle',
                      d === selected && 'bg-accent/10',
                    )}
                  >
                    <span className={cn('flex size-6 items-center justify-center rounded-full text-[12px] tabular', d === today && 'bg-accent font-semibold text-accent-fg')}>
                      {Number(d.slice(8))}
                    </span>
                    {entries.slice(0, 2).map((e) => (
                      <span key={e.key} className={cn('hidden truncate rounded-[3px] px-1 text-[11px] leading-4 sm:block', e.source === 'event' ? 'bg-accent/15' : 'bg-surface-3', e.done && 'line-through opacity-60')}>
                        {e.title}
                      </span>
                    ))}
                    {entries.length > 0 && (
                      <span className="text-[11px] leading-4 text-fg-subtle sm:hidden" aria-hidden>
                        ●{entries.length > 1 ? entries.length : ''}
                      </span>
                    )}
                    {entries.length > 2 && <span className="hidden text-[11px] leading-4 text-fg-subtle sm:block">+{entries.length - 2}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <section aria-labelledby="day-title" className="flex flex-col gap-2">
            <h2 id="day-title" className="text-heading">
              {shortDate(selected)}
            </h2>
            {isLoading ? (
              <RowsSkeleton rows={3} />
            ) : !selectedEntries.length ? (
              <EmptyState icon={CalendarDays} title="일정이 없습니다" description={writable ? '날짜를 두 번 누르거나 일정 추가를 누르세요.' : undefined} className="py-8" />
            ) : (
              <AgendaList entries={selectedEntries} onOpen={openEntry} />
            )}
          </section>
        </div>
      )}
      {editing && <EventDialog id={editing.id} date={editing.date} writable={writable} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function AgendaList({ entries, onOpen }: { entries: AgendaEntryDto[]; onOpen?: (e: AgendaEntryDto) => void }) {
  return (
    <ul className="flex flex-col gap-1">
      {entries.map((e) => (
        <li key={e.key}>
          <button
            type="button"
            disabled={!onOpen}
            onClick={() => onOpen?.(e)}
            className="flex w-full items-center gap-2.5 rounded-md border border-border bg-surface px-3 py-2 text-left hover:bg-surface-2"
          >
            <span className="w-11 shrink-0 text-[12px] text-fg-muted tabular">{e.startTime ?? '종일'}</span>
            <span className="min-w-0 flex-1">
              <span className={cn('block truncate text-sm', e.done && 'text-fg-muted line-through')}>{e.title}</span>
              {e.detail && <span className="block truncate text-[12px] text-fg-muted">{e.detail}</span>}
            </span>
            {e.source !== 'event' && <Badge>{SOURCE_LABEL[e.source]}</Badge>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function EventDialog({ id, date, writable, onClose }: { id: string | null; date: string; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const existing = useCalendarEvent(workspace.id, id);
  const failed = !!id && !!existing.error;
  useEffect(() => {
    if (!failed) return;
    toast.error('일정을 찾지 못했습니다');
    onClose();
  }, [failed, onClose]);
  if (id && (existing.isLoading || failed)) return null;
  return <EventForm key={existing.data?.id ?? 'new'} event={existing.data ?? null} date={date} writable={writable} onClose={onClose} />;
}

function EventForm({
  event,
  date,
  writable,
  onClose,
}: {
  event: CalendarEventDto | null;
  date: string;
  writable: boolean;
  onClose: () => void;
}) {
  const { workspace } = useWorkspaceContext();
  const m = useCalendarMutations(workspace.id);
  const [title, setTitle] = useState(event?.title ?? '');
  const [startsOn, setStartsOn] = useState(event?.startsOn ?? date);
  const [endsOn, setEndsOn] = useState(event?.endsOn ?? date);
  const [allDay, setAllDay] = useState(event ? !event.startTime : true);
  const [startTime, setStartTime] = useState(event?.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(event?.endTime ?? '10:00');
  const [location, setLocation] = useState(event?.location ?? '');
  const [notes, setNotes] = useState(event?.notes ?? '');
  const [recurrence, setRecurrence] = useState<Recurrence>(event?.recurrence ?? 'NONE');
  const [until, setUntil] = useState(event?.recurrenceUntil ?? '');
  const [error, setError] = useState<string>();

  const submit = () => {
    if (!title.trim()) return setError('제목을 입력하세요');
    m.save.mutate(
      {
        id: event?.id,
        title: title.trim(),
        startsOn,
        endsOn: endsOn < startsOn ? startsOn : endsOn,
        startTime: allDay ? null : startTime,
        endTime: allDay ? null : endTime || null,
        location: location.trim() || null,
        notes: notes.trim() || null,
        recurrence,
        recurrenceUntil: recurrence === 'NONE' ? null : until || null,
      },
      { onSuccess: () => (toast.success(event ? '저장했습니다' : '일정을 추가했습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={event ? '일정' : '일정 추가'}
        description={event && event.recurrence !== 'NONE' ? `${RECURRENCE_LABEL[event.recurrence]} 반복 · 수정하면 모든 회차에 적용됩니다` : undefined}
        footer={
          writable ? (
            <>
              {event && (
                <Button
                  variant="danger-ghost"
                  className="mr-auto"
                  loading={m.remove.isPending}
                  onClick={() => {
                    if (!confirm(event.recurrence !== 'NONE' ? '반복 일정의 모든 회차를 삭제할까요?' : `'${event.title}' 일정을 삭제할까요?`)) return;
                    m.remove.mutate(event.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
              )}
              <Button variant="secondary" onClick={onClose}>
                취소
              </Button>
              <Button onClick={submit} loading={m.save.isPending}>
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
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <fieldset disabled={!writable} className="flex flex-col gap-4">
            <Field label="제목">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus={!event} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="시작 날짜">{(p) => <Input {...p} type="date" value={startsOn} onChange={(e) => (setStartsOn(e.target.value), endsOn < e.target.value && setEndsOn(e.target.value))} />}</Field>
              <Field label="끝 날짜">{(p) => <Input {...p} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-4 accent-[var(--accent)]" />
              하루 종일
            </label>
            {!allDay && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="시작 시각">{(p) => <Input {...p} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />}</Field>
                <Field label="끝 시각">{(p) => <Input {...p} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="반복">
                {(p) => (
                  <Select {...p} value={recurrence} onChange={(e) => setRecurrence(e.target.value as Recurrence)}>
                    {Recurrences.map((r) => (
                      <option key={r} value={r}>
                        {RECURRENCE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {recurrence !== 'NONE' && <Field label="반복 종료일" hint="비우면 계속">{(p) => <Input {...p} type="date" value={until} min={startsOn} onChange={(e) => setUntil(e.target.value)} />}</Field>}
            </div>
            <Field label="장소">{(p) => <Input {...p} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="선택" />}</Field>
            <Field label="메모">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="선택" />}</Field>
          </fieldset>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
        {event && <div className="mt-5 border-t border-border pt-4"><LinksPanel entity={{ type: 'calendar_event', id: event.id }} writable={writable} /></div>}
      </DialogContent>
    </Dialog>
  );
}
