'use client';

import { ArrowDown, ArrowUp, Blocks, Download, Globe, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  CUSTOM_FIELD_TYPE_LABEL,
  CUSTOM_MAX_FIELDS,
  CustomFieldTypes,
  customRecordTitle,
  type CustomField,
  type CustomFieldType,
  type CustomModuleDto,
  type CustomRecordDto,
  type CustomValue,
  type ModuleTemplateDto,
} from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton, shortDate } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Switch } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useCustomModules, useCustomMutations, useCustomRecords, useTemplates } from '@/lib/advanced-queries';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/** 기록 값 → 표시 글자 */
function show(field: CustomField, v: CustomValue | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  if (field.type === 'checkbox') return v ? '예' : '아니오';
  if (field.type === 'date' && typeof v === 'string') return shortDate(v);
  if (field.type === 'number' && typeof v === 'number') return v.toLocaleString('ko-KR');
  return String(v);
}

/** 나만의 모듈: 칸을 직접 정의한 기록 목록 + 템플릿 공유 */
export function CustomPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const admin = can('modules.manage');
  const [tab, setTab] = useState<'mine' | 'gallery'>('mine');
  const { data, isLoading, error, refetch } = useCustomModules(workspace.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<CustomModuleDto | 'new' | null>(null);
  const active = (data ?? []).filter((m) => !m.archived);
  const archived = (data ?? []).filter((m) => m.archived);
  const selected = data?.find((m) => m.id === selectedId) ?? active[0] ?? null;

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <ModuleHeader
        title="나만의 모듈"
        description="필요한 칸을 직접 만들어 기록합니다. 잘 만든 구조는 템플릿으로 공개해 다른 공간에서도 쓸 수 있습니다"
        actions={
          writable &&
          tab === 'mine' && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> 모듈 만들기
            </Button>
          )
        }
      />
      <div className="flex gap-1 border-b border-border" role="tablist">
        {(
          [
            ['mine', '내 모듈'],
            ['gallery', '템플릿'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn('-mb-px border-b-2 px-3 py-2 text-sm', tab === key ? 'border-accent font-medium text-fg' : 'border-transparent text-fg-muted hover:text-fg')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'gallery' ? (
        <TemplateGallery admin={admin} onInstalled={(m) => (setTab('mine'), setSelectedId(m.id))} />
      ) : isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data!.length ? (
        <EmptyState
          icon={Blocks}
          title="만든 모듈이 없습니다"
          description="와인 목록, 독서 기록, 반려식물 물 주기처럼 기본 모듈에 없는 것을 칸을 정해 기록하세요. 템플릿에서 가져올 수도 있습니다."
          action={
            <div className="flex gap-2">
              {writable && (
                <Button size="sm" onClick={() => setEditing('new')}>
                  <Plus /> 모듈 만들기
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => setTab('gallery')}>
                템플릿 보기
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
          <nav aria-label="모듈 목록" className="flex flex-col gap-1">
            {[...active, ...archived].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedId(m.id)}
                aria-current={selected?.id === m.id}
                className={cn('flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm', selected?.id === m.id ? 'bg-accent-soft text-accent' : 'hover:bg-surface-2', m.archived && 'text-fg-subtle')}
              >
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="text-[12px] tabular text-fg-muted">{m.recordCount}</span>
              </button>
            ))}
          </nav>
          {selected && <ModuleView key={selected.id} module={selected} writable={writable} admin={admin} onEdit={() => setEditing(selected)} />}
        </div>
      )}
      {editing && (
        <ModuleDialog module={editing === 'new' ? null : editing} admin={admin} onClose={() => setEditing(null)} onSaved={(m) => setSelectedId(m.id)} onDeleted={() => setSelectedId(null)} />
      )}
    </div>
  );
}

function ModuleView({ module: mod, writable, admin, onEdit }: { module: CustomModuleDto; writable: boolean; admin: boolean; onEdit: () => void }) {
  const { workspace } = useWorkspaceContext();
  const [q, setQ] = useState('');
  const records = useCustomRecords(workspace.id, mod.id, q.trim());
  const m = useCustomMutations(workspace.id);
  const [open, setOpen] = useState<CustomRecordDto | 'new' | null>(null);
  const [publishing, setPublishing] = useState(false);
  const cols = mod.fields.slice(0, 4);
  const canWrite = writable && !mod.archived;

  return (
    <section aria-labelledby="custom-title" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="custom-title" className="flex items-center gap-2 text-heading">
            {mod.name}
            {mod.archived && <Badge>보관됨</Badge>}
            {mod.publishedTemplateId && <Badge tone="accent">템플릿 공개 중</Badge>}
          </h2>
          {mod.description && <p className="text-[13px] text-fg-muted">{mod.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && (
            <Button size="sm" onClick={() => setOpen('new')}>
              <Plus /> 기록
            </Button>
          )}
          {writable && (
            <Button size="sm" variant="secondary" onClick={onEdit}>
              <Pencil /> 칸 편집
            </Button>
          )}
          {admin &&
            (mod.publishedTemplateId ? (
              <Button
                size="sm"
                variant="ghost"
                loading={m.unpublish.isPending}
                onClick={() => {
                  if (!confirm('템플릿 공개를 중단할까요? 이미 설치한 곳의 모듈은 그대로 남습니다.')) return;
                  m.unpublish.mutate(mod.publishedTemplateId!, { onSuccess: () => toast.success('공개를 중단했습니다'), onError: (e) => toast.error(errMsg(e, '중단하지 못했습니다')) });
                }}
              >
                공개 중단
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setPublishing(true)}>
                <Globe /> 템플릿으로 공개
              </Button>
            ))}
        </div>
      </div>

      <div className="relative max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="기록 검색" className="pl-8" aria-label="기록 검색" maxLength={50} />
      </div>

      {records.isLoading ? (
        <RowsSkeleton />
      ) : records.error ? (
        <ErrorState message={records.error.message} onRetry={() => void records.refetch()} />
      ) : !records.data!.length ? (
        q ? (
          <EmptyState icon={Search} title="찾는 기록이 없습니다" className="py-8" />
        ) : (
          <EmptyState
            icon={Blocks}
            title="기록이 없습니다"
            className="py-8"
            action={canWrite ? <Button size="sm" onClick={() => setOpen('new')}><Plus /> 기록</Button> : undefined}
          />
        )
      ) : (
        <>
          {/* PC: 표, 모바일: 목록 */}
          <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-[12px] text-fg-muted">
                <tr>
                  {cols.map((f) => (
                    <th key={f.key} scope="col" className="px-3 py-2 font-medium">
                      {f.label}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2 font-medium">
                    수정
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {records.data!.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-surface-2" onClick={() => setOpen(r)}>
                    {cols.map((f, i) => (
                      <td key={f.key} className={cn('max-w-[220px] truncate px-3 py-2', i === 0 && 'font-medium', f.type === 'number' && 'tabular')}>
                        {i === 0 ? (
                          <button type="button" className="text-left hover:underline" onClick={(e) => (e.stopPropagation(), setOpen(r))}>
                            {show(f, r.data[f.key]) || '—'}
                          </button>
                        ) : (
                          show(f, r.data[f.key])
                        )}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-[12px] text-fg-muted">{shortDate(r.updatedAt.slice(0, 10))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListBox className="md:hidden">
            {records.data!.map((r) => (
              <li key={r.id}>
                <button type="button" className="w-full px-3 py-2.5 text-left hover:bg-surface-2" onClick={() => setOpen(r)}>
                  <span className="block truncate text-sm font-medium">{customRecordTitle(mod.fields, r.data)}</span>
                  <span className="block truncate text-[12px] text-fg-muted">
                    {mod.fields
                      .slice(1, 4)
                      .map((f) => show(f, r.data[f.key]))
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ListBox>
        </>
      )}
      {open && <RecordDialog module={mod} record={open === 'new' ? null : open} writable={canWrite} onClose={() => setOpen(null)} />}
      {publishing && <PublishDialog module={mod} onClose={() => setPublishing(false)} />}
    </section>
  );
}

type DraftField = { key?: string; label: string; type: CustomFieldType; required: boolean; options: string };

function ModuleDialog({
  module: mod,
  admin,
  onClose,
  onSaved,
  onDeleted,
}: {
  module: CustomModuleDto | null;
  admin: boolean;
  onClose: () => void;
  onSaved: (m: CustomModuleDto) => void;
  onDeleted: () => void;
}) {
  const { workspace } = useWorkspaceContext();
  const m = useCustomMutations(workspace.id);
  const [name, setName] = useState(mod?.name ?? '');
  const [description, setDescription] = useState(mod?.description ?? '');
  const [fields, setFields] = useState<DraftField[]>(
    mod?.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required, options: f.options.join(', ') })) ?? [
      { label: '이름', type: 'text', required: true, options: '' },
    ],
  );
  const [error, setError] = useState<string>();

  const set = (i: number, patch: Partial<DraftField>) => setFields((list) => list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i: number, d: -1 | 1) =>
    setFields((list) => {
      const next = [...list];
      const [f] = next.splice(i, 1);
      next.splice(i + d, 0, f!);
      return next;
    });

  const submit = () => {
    if (!name.trim()) return setError('모듈 이름을 입력하세요');
    if (fields.some((f) => !f.label.trim())) return setError('칸 이름을 모두 입력하세요');
    const payload = fields.map((f) => ({
      ...(f.key ? { key: f.key } : {}),
      label: f.label.trim(),
      type: f.type,
      required: f.required,
      options:
        f.type === 'select'
          ? f.options
              .split(',')
              .map((o) => o.trim())
              .filter(Boolean)
          : [],
    }));
    m.save.mutate(
      { id: mod?.id, name: name.trim(), description: description.trim() || null, fields: payload, ...(mod ? { version: mod.version } : {}) },
      {
        onSuccess: (saved) => (toast.success(mod ? '저장했습니다' : '만들었습니다'), onSaved(saved), onClose()),
        onError: (e) =>
          setError(isApiError(e) && e.code === 'VERSION_CONFLICT' ? '다른 멤버가 먼저 이 모듈을 바꿨습니다. 닫고 다시 열어 주세요.' : errMsg(e, '저장하지 못했습니다')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={mod ? `${mod.name} 편집` : '모듈 만들기'}
        footer={
          <>
            {mod && admin && (
              <Button
                variant="danger-ghost"
                className="mr-auto"
                loading={m.remove.isPending}
                onClick={() => {
                  if (!confirm(`'${mod.name}'과(와) 기록 ${mod.recordCount}개를 모두 삭제할까요? 되돌릴 수 없습니다.`)) return;
                  m.remove.mutate(mod.id, { onSuccess: () => (toast.success('삭제했습니다'), onDeleted(), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                }}
              >
                <Trash2 /> 삭제
              </Button>
            )}
            {mod && (
              <Button
                variant="secondary"
                className={admin ? undefined : 'mr-auto'}
                onClick={() =>
                  m.save.mutate(
                    { id: mod.id, archived: !mod.archived, version: mod.version },
                    { onSuccess: () => (toast.success(mod.archived ? '다시 사용합니다' : '보관했습니다'), onClose()), onError: (e) => setError(errMsg(e, '바꾸지 못했습니다')) },
                  )
                }
              >
                {mod.archived ? '보관 해제' : '보관'}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.save.isPending}>
              저장
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="모듈 이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="예: 독서 기록" autoFocus={!mod} />}</Field>
          <Field label="설명">{(p) => <Input {...p} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="선택" />}</Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">칸</legend>
            <p className="text-[12px] text-fg-subtle">만든 칸의 종류는 바꿀 수 없습니다 (저장된 값 보호). 칸을 빼도 저장된 값은 지워지지 않습니다.</p>
            {fields.map((f, i) => (
              <div key={f.key ?? `new-${i}`} className="flex flex-col gap-2 rounded-md border border-border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={f.label} onChange={(e) => set(i, { label: e.target.value })} maxLength={30} placeholder="칸 이름" aria-label={`${i + 1}번째 칸 이름`} className="min-w-32 flex-1" />
                  <Select
                    value={f.type}
                    onChange={(e) => set(i, { type: e.target.value as CustomFieldType })}
                    disabled={!!f.key}
                    aria-label={`${i + 1}번째 칸 종류`}
                    className="w-auto"
                    title={f.key ? '만든 칸의 종류는 바꿀 수 없습니다' : undefined}
                  >
                    {CustomFieldTypes.map((t) => (
                      <option key={t} value={t}>
                        {CUSTOM_FIELD_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                  <label className="flex items-center gap-1.5 text-[13px]">
                    <input type="checkbox" checked={f.required} onChange={(e) => set(i, { required: e.target.checked })} className="size-4 accent-[var(--accent)]" />
                    필수
                  </label>
                  <span className="ml-auto flex">
                    <Button type="button" size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="위로">
                      <ArrowUp />
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={i === fields.length - 1} onClick={() => move(i, 1)} aria-label="아래로">
                      <ArrowDown />
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={fields.length === 1} onClick={() => setFields((list) => list.filter((_, j) => j !== i))} aria-label="칸 빼기">
                      <X />
                    </Button>
                  </span>
                </div>
                {f.type === 'select' && (
                  <Input value={f.options} onChange={(e) => set(i, { options: e.target.value })} placeholder="선택지를 쉼표로 구분 (예: 읽는 중, 다 읽음)" aria-label={`${f.label || '칸'} 선택지`} />
                )}
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="self-start"
              disabled={fields.length >= CUSTOM_MAX_FIELDS}
              onClick={() => setFields((list) => [...list, { label: '', type: 'text', required: false, options: '' }])}
            >
              <Plus /> 칸 추가
            </Button>
          </fieldset>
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

function RecordDialog({ module: mod, record, writable, onClose }: { module: CustomModuleDto; record: CustomRecordDto | null; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useCustomMutations(workspace.id);
  const [values, setValues] = useState<Record<string, CustomValue>>(() => {
    const init: Record<string, CustomValue> = {};
    for (const f of mod.fields) init[f.key] = record?.data[f.key] ?? (f.type === 'checkbox' ? false : null);
    return init;
  });
  const [error, setError] = useState<string>();

  const submit = () => {
    const data: Record<string, CustomValue> = {};
    for (const f of mod.fields) {
      const v = values[f.key];
      data[f.key] = v === '' || v === undefined ? null : v;
    }
    m.saveRecord.mutate(
      { moduleId: mod.id, id: record?.id, data },
      { onSuccess: () => (toast.success(record ? '저장했습니다' : '기록했습니다'), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  const input = (f: CustomField, p: { id: string; 'aria-describedby'?: string }) => {
    const v = values[f.key];
    const set = (nv: CustomValue) => setValues((s) => ({ ...s, [f.key]: nv }));
    switch (f.type) {
      case 'longtext':
        return (
          <textarea
            {...p}
            value={typeof v === 'string' ? v : ''}
            onChange={(e) => set(e.target.value)}
            maxLength={2000}
            rows={3}
            className="rounded-md border border-border bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
          />
        );
      case 'number':
        return <Input {...p} type="number" inputMode="decimal" value={typeof v === 'number' ? String(v) : ''} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />;
      case 'date':
        return <Input {...p} type="date" value={typeof v === 'string' ? v : ''} onChange={(e) => set(e.target.value || null)} />;
      case 'checkbox':
        return <Switch checked={v === true} onCheckedChange={set} label={f.label} />;
      case 'select':
        return (
          <Select {...p} value={typeof v === 'string' ? v : ''} onChange={(e) => set(e.target.value || null)}>
            <option value="">선택 안 함</option>
            {f.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        );
      default:
        return <Input {...p} value={typeof v === 'string' ? v : ''} onChange={(e) => set(e.target.value)} maxLength={200} />;
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={record ? customRecordTitle(mod.fields, record.data) : `${mod.name} 기록`}
        description={record ? [record.createdByName, `수정 ${shortDate(record.updatedAt.slice(0, 10))}`].filter(Boolean).join(' · ') : undefined}
        footer={
          writable ? (
            <>
              {record && (
                <Button
                  variant="danger-ghost"
                  className="mr-auto"
                  loading={m.removeRecord.isPending}
                  onClick={() => {
                    if (!confirm('이 기록을 삭제할까요?')) return;
                    m.removeRecord.mutate({ moduleId: mod.id, id: record.id }, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => setError(errMsg(e, '삭제하지 못했습니다')) });
                  }}
                >
                  <Trash2 /> 삭제
                </Button>
              )}
              <Button variant="secondary" onClick={onClose}>
                취소
              </Button>
              <Button onClick={submit} loading={m.saveRecord.isPending}>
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
            {mod.fields.map((f) => (
              <Field key={f.key} label={f.required ? `${f.label} *` : f.label}>
                {(p) => input(f, p)}
              </Field>
            ))}
          </fieldset>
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

function PublishDialog({ module: mod, onClose }: { module: CustomModuleDto; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useCustomMutations(workspace.id);
  const [description, setDescription] = useState(mod.description ?? '');
  const [error, setError] = useState<string>();
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="템플릿으로 공개"
        description="이 서버의 모든 사용자가 템플릿에서 칸 구조를 보고 설치할 수 있습니다. 기록 내용은 공개되지 않습니다."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button
              loading={m.publish.isPending}
              onClick={() =>
                m.publish.mutate(
                  { moduleId: mod.id, description: description.trim() || null },
                  { onSuccess: () => (toast.success('템플릿으로 공개했습니다'), onClose()), onError: (e) => setError(errMsg(e, '공개하지 못했습니다')) },
                )
              }
            >
              <Globe /> 공개
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-md bg-surface-2 p-3 text-[13px]">
            <p className="font-medium">{mod.name}</p>
            <p className="text-fg-muted">{mod.fields.map((f) => `${f.label}(${CUSTOM_FIELD_TYPE_LABEL[f.type]})`).join(', ')}</p>
          </div>
          <Field label="템플릿 설명">{(p) => <Input {...p} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="어떤 때 쓰면 좋은지" />}</Field>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TemplateGallery({ admin, onInstalled }: { admin: boolean; onInstalled: (m: CustomModuleDto) => void }) {
  const { workspace } = useWorkspaceContext();
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const { data, isLoading, error, refetch } = useTemplates(mine, q.trim());
  const m = useCustomMutations(workspace.id);

  const install = (t: ModuleTemplateDto, name?: string) =>
    m.install.mutate(
      { templateId: t.id, name },
      {
        onSuccess: (mod) => (toast.success(`'${mod.name}' 모듈을 만들었습니다`), onInstalled(mod)),
        onError: (e) => {
          if (isApiError(e) && e.code === 'DUPLICATE_NAME') {
            const next = prompt('같은 이름의 모듈이 있습니다. 새 이름을 입력하세요', `${t.name} 2`);
            if (next?.trim()) install(t, next.trim());
            return;
          }
          toast.error(errMsg(e, '설치하지 못했습니다'));
        },
      },
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-40 max-w-xs flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="템플릿 검색" className="pl-8" aria-label="템플릿 검색" maxLength={50} />
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          <Switch checked={mine} onCheckedChange={setMine} label="내가 공개한 것만" />
          내가 공개한 것만
        </label>
      </div>
      {!admin && <p className="text-[12px] text-fg-subtle">템플릿 설치는 관리자 이상만 할 수 있습니다.</p>}
      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data!.length ? (
        <EmptyState icon={Blocks} title={q || mine ? '조건에 맞는 템플릿이 없습니다' : '공개된 템플릿이 없습니다'} description={q || mine ? undefined : '내 모듈에서 "템플릿으로 공개"를 누르면 여기에 나타납니다.'} />
      ) : (
        <ListBox>
          {data!.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {t.name}
                  {t.mine && <Badge tone="accent">내 템플릿</Badge>}
                </p>
                {t.description && <p className="text-[13px] text-fg-muted">{t.description}</p>}
                <p className="mt-1 text-[12px] text-fg-subtle">
                  {t.fields.map((f) => f.label).join(' · ')}
                  {` — ${[t.authorName, `설치 ${t.installCount}회`].filter(Boolean).join(' · ')}`}
                </p>
              </div>
              <div className="flex gap-2">
                {t.mine && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (!confirm('공개를 중단할까요? 설치한 곳의 모듈은 그대로 남습니다.')) return;
                      m.unpublish.mutate(t.id, { onSuccess: () => toast.success('공개를 중단했습니다'), onError: (e) => toast.error(errMsg(e, '중단하지 못했습니다')) });
                    }}
                  >
                    공개 중단
                  </Button>
                )}
                {admin && (
                  <Button size="sm" variant="secondary" loading={m.install.isPending && m.install.variables?.templateId === t.id} onClick={() => install(t)}>
                    <Download /> 설치
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ListBox>
      )}
    </div>
  );
}
