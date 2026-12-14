'use client';

import { Check, ListChecks, Plus, Repeat, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { RECURRENCE_LABEL, Recurrences, TASK_PRIORITY_LABEL, TaskPriorities, type Recurrence, type TaskDto, type TaskPriority } from '@life-os/contracts';
import { LinksPanel } from '@/components/life/links-panel';
import { dueLabel, errMsg, ListBox, ModuleHeader, RowsSkeleton, useOpenParam, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useTaskMutations, useTasks } from '@/lib/connected-queries';
import { useMembers } from '@/lib/queries';
import { cn, relativeTime } from '@/lib/utils';

type View = 'today' | 'open' | 'done';
const VIEW_LABEL: Record<View, string> = { today: '오늘까지', open: '전체', done: '완료' };

export function TasksPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const [view, setView] = useState<View>('open');
  const [mine, setMine] = useState(false);
  const { data, isLoading, error, refetch } = useTasks(workspace.id, { view, assignee: mine ? 'me' : 'all' });
  const [editing, setEditing] = useState<TaskDto | 'new' | null>(null);
  useOpenParam((id) => {
    const t = data?.find((x) => x.id === id);
    if (t) setEditing(t);
    else toast.message('할 일 목록에서 찾지 못했습니다 (완료 탭을 확인하세요)');
  }, !!data);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader
        title="할 일"
        description="함께 하는 할 일. 반복 할 일은 완료하면 다음 할 일이 자동으로 생깁니다"
        actions={
          writable && (
            <Button size="sm" variant="secondary" onClick={() => setEditing('new')}>
              <Plus /> 자세히 추가
            </Button>
          )
        }
      />
      {writable && <QuickAdd />}

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="보기" className="flex rounded-md bg-surface-2 p-0.5">
          {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn('h-8 rounded-sm px-3 text-[13px]', view === v ? 'bg-surface font-medium shadow-sm' : 'text-fg-muted hover:text-fg')}
            >
              {VIEW_LABEL[v]}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-[13px] text-fg-muted">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4 accent-[var(--accent)]" />내 담당만
        </label>
      </div>

      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data?.length ? (
        <EmptyState
          icon={ListChecks}
          title={view === 'done' ? '완료한 할 일이 없습니다' : view === 'today' ? '오늘까지 할 일이 없습니다' : '할 일이 없습니다'}
          description={writable && view !== 'done' ? '위 입력창에 할 일을 적어 보세요.' : undefined}
          className="py-10"
        />
      ) : (
        <TaskList tasks={data} writable={writable} onOpen={setEditing} />
      )}
      {editing && <TaskDialog task={editing === 'new' ? null : editing} writable={writable} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function TaskList({ tasks, writable, onOpen, compact }: { tasks: TaskDto[]; writable: boolean; onOpen?: (t: TaskDto) => void; compact?: boolean }) {
  const { workspace } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const m = useTaskMutations(workspace.id);
  return (
    <ListBox>
      {tasks.map((t) => {
        const due = t.dueOn ? dueLabel(t.dueOn, today) : null;
        const done = t.status === 'DONE';
        return (
          <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
            <button
              type="button"
              disabled={!writable || m.complete.isPending}
              aria-label={done ? `${t.title} 완료 취소` : `${t.title} 완료`}
              onClick={() =>
                done
                  ? m.reopen.mutate(t.id, { onError: (e) => toast.error(errMsg(e, '되돌리지 못했습니다')) })
                  : m.complete.mutate(t.id, {
                      onSuccess: (r) => toast.success(r.alreadyDone ? '이미 완료된 할 일입니다' : r.next ? `완료 · 다음 할 일 ${r.next.dueOn ?? ''}` : '완료했습니다'),
                      onError: (e) => toast.error(errMsg(e, '완료하지 못했습니다')),
                    })
              }
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border-2 disabled:opacity-50',
                done ? 'border-accent bg-accent text-accent-fg' : 'border-border-strong hover:border-accent',
              )}
            >
              {done && <Check className="size-3.5" aria-hidden />}
            </button>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen?.(t)} disabled={!onOpen}>
              <span className={cn('flex items-center gap-1.5 text-sm', done ? 'text-fg-muted line-through' : 'font-medium')}>
                <span className="truncate">{t.title}</span>
                {t.recurrence !== 'NONE' && <Repeat className="size-3.5 shrink-0 text-fg-subtle" aria-label={RECURRENCE_LABEL[t.recurrence]} />}
                {t.priority === 'HIGH' && !done && <Badge tone="danger">높음</Badge>}
              </span>
              {!compact && (
                <span className="block truncate text-[12px] text-fg-muted">
                  {done
                    ? `${t.completedByName ?? '알 수 없음'} · ${t.completedAt ? relativeTime(t.completedAt) : ''}`
                    : [t.assigneeName && `담당 ${t.assigneeName}`, t.notes].filter(Boolean).join(' · ')}
                </span>
              )}
            </button>
            {due && !done && <Badge tone={due.tone}>{due.text}</Badge>}
          </li>
        );
      })}
    </ListBox>
  );
}

function QuickAdd() {
  const { workspace } = useWorkspaceContext();
  const today = useWorkspaceToday();
  const m = useTaskMutations(workspace.id);
  const [title, setTitle] = useState('');
  const [dueToday, setDueToday] = useState(false);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        m.save.mutate(
          { title: title.trim(), dueOn: dueToday ? today : null },
          { onSuccess: () => setTitle(''), onError: (err) => toast.error(errMsg(err, '추가하지 못했습니다')) },
        );
      }}
    >
      <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="할 일을 입력하세요" aria-label="할 일" className="flex-1" />
      <label className="flex shrink-0 items-center gap-1.5 text-[13px] text-fg-muted">
        <input type="checkbox" checked={dueToday} onChange={(e) => setDueToday(e.target.checked)} className="size-4 accent-[var(--accent)]" />
        오늘
      </label>
      <Button type="submit" loading={m.save.isPending} disabled={!title.trim()}>
        <Plus /> 추가
      </Button>
    </form>
  );
}

export function TaskDialog({ task, writable, onClose }: { task: TaskDto | null; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const members = useMembers(workspace.id);
  const m = useTaskMutations(workspace.id);
  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [dueOn, setDueOn] = useState(task?.dueOn ?? '');
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'NORMAL');
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [recurrence, setRecurrence] = useState<Recurrence>(task?.recurrence ?? 'NONE');
  const [error, setError] = useState<string>();

  const submit = () => {
    if (!title.trim()) return setError('할 일을 입력하세요');
    m.save.mutate(
      { id: task?.id, title: title.trim(), notes: notes.trim() || null, dueOn: dueOn || null, priority, assigneeId: assigneeId || null, recurrence },
      { onSuccess: () => (toast.success(task ? '저장했습니다' : '추가했습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={task ? '할 일' : '할 일 추가'}
        footer={
          writable ? (
            <>
              {task && (
                <Button
                  variant="danger-ghost"
                  className="mr-auto"
                  loading={m.remove.isPending}
                  onClick={() => {
                    if (!confirm(`'${task.title}'을(를) 삭제할까요?`)) return;
                    m.remove.mutate(task.id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
              )}
              {task?.status === 'DONE' && (
                <Button variant="secondary" onClick={() => m.reopen.mutate(task.id, { onSuccess: onClose })}>
                  <Undo2 /> 다시 열기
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
            <Field label="할 일">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus={!task} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="마감일">{(p) => <Input {...p} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />}</Field>
              <Field label="반복" hint={recurrence !== 'NONE' && !dueOn ? '마감일이 없으면 완료한 날 기준' : undefined}>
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
              <Field label="우선순위">
                {(p) => (
                  <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                    {TaskPriorities.map((r) => (
                      <option key={r} value={r}>
                        {TASK_PRIORITY_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                )}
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
            <Field label="메모">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="선택" />}</Field>
          </fieldset>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
        {task && <div className="mt-5 border-t border-border pt-4"><LinksPanel entity={{ type: 'task', id: task.id }} writable={writable} /></div>}
      </DialogContent>
    </Dialog>
  );
}
