'use client';

import { Download, FileLock2, FileText, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ALLOWED_DOCUMENT_TYPES,
  DOCUMENT_CATEGORY_LABEL,
  DOCUMENT_MAX_BYTES,
  DocumentCategories,
  documentExpiryState,
  type DocumentCategory,
  type DocumentDto,
} from '@life-os/contracts';
import { LinksPanel } from '@/components/life/links-panel';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton, shortDate, useOpenParam } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useDocument, useDocumentMutations, useDocuments } from '@/lib/advanced-queries';
import { apiDownload, saveBlob } from '@/lib/api';

const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

function ExpiryTag({ doc }: { doc: Pick<DocumentDto, 'expiresOn' | 'daysLeft'> }) {
  const state = documentExpiryState(doc.daysLeft);
  if (state === 'none' || !doc.expiresOn) return null;
  if (state === 'expired') return <Badge tone="danger">{`만료 ${-doc.daysLeft!}일 지남`}</Badge>;
  if (state === 'soon') return <Badge tone="warning">{doc.daysLeft === 0 ? '오늘 만료' : `${doc.daysLeft}일 후 만료`}</Badge>;
  return <Badge>{`${shortDate(doc.expiresOn)} 만료`}</Badge>;
}

/** 파일 고르기 → 형식·크기 확인 (서버도 내용으로 다시 확인한다) */
function checkFile(file: File): string | null {
  if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(file.type)) return 'PDF, JPG, PNG, WEBP 파일만 올릴 수 있습니다';
  if (file.size > DOCUMENT_MAX_BYTES) return '10MB 이하 파일만 올릴 수 있습니다';
  return null;
}

export function DocumentsPage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const [category, setCategory] = useState<DocumentCategory | null>(null);
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const { data, isLoading, error, refetch } = useDocuments(workspace.id, { category, q: q.trim(), archived });
  const [open, setOpen] = useState<string | 'new' | null>(null);
  useOpenParam((id) => setOpen(id), true);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ModuleHeader
        title="문서"
        description="보증서·계약서·영수증을 암호화해 보관합니다. 공개 링크 없이 권한 있는 멤버만 내려받을 수 있습니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setOpen('new')}>
              <Plus /> 문서 추가
            </Button>
          )
        }
      />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목 검색" className="pl-8" aria-label="제목 검색" maxLength={50} />
        </div>
        <Select value={category ?? ''} onChange={(e) => setCategory((e.target.value || null) as DocumentCategory | null)} aria-label="분류" className="w-auto">
          <option value="">모든 분류</option>
          {DocumentCategories.map((c) => (
            <option key={c} value={c}>
              {DOCUMENT_CATEGORY_LABEL[c]}
            </option>
          ))}
        </Select>
        <Select value={archived ? 'archived' : 'active'} onChange={(e) => setArchived(e.target.value === 'archived')} aria-label="보관 상태" className="w-auto">
          <option value="active">사용 중</option>
          <option value="archived">보관됨</option>
        </Select>
      </div>
      {isLoading ? (
        <RowsSkeleton />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data!.length ? (
        q || category || archived ? (
          <EmptyState icon={Search} title="조건에 맞는 문서가 없습니다" />
        ) : (
          <EmptyState
            icon={FileLock2}
            title="보관한 문서가 없습니다"
            description="제품 보증서, 임대차 계약서, 보험 증권처럼 잃어버리면 곤란한 문서를 올려 두세요. 만료일을 넣으면 30일 전에 알려 줍니다."
            action={writable ? <Button size="sm" onClick={() => setOpen('new')}><Plus /> 문서 추가</Button> : undefined}
          />
        )
      ) : (
        <ListBox>
          {data!.map((d) => (
            <li key={d.id}>
              <button type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-2" onClick={() => setOpen(d.id)}>
                <FileText className="size-4 shrink-0 text-fg-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.title}</span>
                  <span className="block truncate text-[12px] text-fg-muted">
                    {[DOCUMENT_CATEGORY_LABEL[d.category], d.latest ? `v${d.currentVersion} · ${sizeText(d.latest.size)}` : '파일 없음'].join(' · ')}
                  </span>
                </span>
                <ExpiryTag doc={d} />
              </button>
            </li>
          ))}
        </ListBox>
      )}
      {open === 'new' && <NewDocumentDialog onClose={() => setOpen(null)} onCreated={(id) => setOpen(id)} />}
      {open && open !== 'new' && <DocumentDialog id={open} writable={writable} onClose={() => setOpen(null)} />}
    </div>
  );
}

function NewDocumentDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useDocumentMutations(workspace.id);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('WARRANTY');
  const [expiresOn, setExpiresOn] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string>();
  const busy = m.save.isPending || m.upload.isPending;

  const submit = () => {
    if (!title.trim()) return setError('제목을 입력하세요');
    if (file) {
      const bad = checkFile(file);
      if (bad) return setError(bad);
    }
    m.save.mutate(
      { title: title.trim(), category, expiresOn: expiresOn || null },
      {
        onSuccess: (doc) => {
          if (!file) return (toast.success('추가했습니다'), onCreated(doc.id));
          m.upload.mutate(
            { id: doc.id, file },
            {
              onSuccess: () => (toast.success('암호화해 보관했습니다'), onCreated(doc.id)),
              // 문서는 만들어졌으니 상세에서 다시 올릴 수 있다
              onError: (e) => (toast.error(errMsg(e, '파일을 올리지 못했습니다. 문서에서 다시 올려 주세요')), onCreated(doc.id)),
            },
          );
        },
        onError: (e) => setError(errMsg(e, '추가하지 못했습니다')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="문서 추가"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={busy}>
              추가
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <Field label="제목">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="예: 냉장고 보증서" autoFocus />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="분류">
              {(p) => (
                <Select {...p} value={category} onChange={(e) => setCategory(e.target.value as DocumentCategory)}>
                  {DocumentCategories.map((c) => (
                    <option key={c} value={c}>
                      {DOCUMENT_CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="만료일" hint="30일 전부터 알림">
              {(p) => <Input {...p} type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />}
            </Field>
          </div>
          <Field label="파일" hint="PDF·JPG·PNG·WEBP, 10MB 이하. 서버에 암호화해 저장합니다">
            {(p) => <Input {...p} type="file" accept={ALLOWED_DOCUMENT_TYPES.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="py-1.5" />}
          </Field>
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

function DocumentDialog({ id, writable, onClose }: { id: string; writable: boolean; onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data: doc, isLoading, error, refetch } = useDocument(workspace.id, id);
  const m = useDocumentMutations(workspace.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [category, setCategory] = useState<DocumentCategory | null>(null);
  const [expiresOn, setExpiresOn] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<number | null>(null);
  const [formError, setFormError] = useState<string>();

  const download = async (version: number) => {
    setDownloading(version);
    try {
      const { blob, fileName } = await apiDownload(`/workspaces/${workspace.id}/documents/${id}/download?version=${version}`);
      saveBlob(blob, fileName ?? `${doc?.title ?? 'document'}`);
      void refetch();
    } catch (e) {
      toast.error(errMsg(e, '내려받지 못했습니다'));
    } finally {
      setDownloading(null);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    const bad = checkFile(file);
    if (bad) return toast.error(bad);
    m.upload.mutate({ id, file }, { onSuccess: (d) => toast.success(`v${d.currentVersion}을 올렸습니다`), onError: (e) => toast.error(errMsg(e, '올리지 못했습니다')) });
  };

  const save = () => {
    if (!doc) return;
    const t = (title ?? doc.title).trim();
    if (!t) return setFormError('제목을 입력하세요');
    m.save.mutate(
      { id, title: t, category: category ?? doc.category, expiresOn: (expiresOn ?? doc.expiresOn) || null, notes: (notes ?? doc.notes ?? '').trim() || null },
      { onSuccess: () => (toast.success('저장했습니다'), onClose()), onError: (e) => setFormError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={doc?.title ?? '문서'}
        footer={
          doc && writable ? (
            <>
              <Button
                variant="danger-ghost"
                className="mr-auto"
                loading={m.remove.isPending}
                onClick={() => {
                  if (!confirm(`'${doc.title}'을(를) 삭제할까요? 모든 버전의 파일이 영구히 지워집니다.`)) return;
                  m.remove.mutate(id, { onSuccess: () => (toast.success('삭제했습니다'), onClose()), onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
                }}
              >
                <Trash2 /> 삭제
              </Button>
              <Button variant="secondary" onClick={() => m.save.mutate({ id, archived: !doc.archived }, { onSuccess: () => (toast.success(doc.archived ? '다시 사용합니다' : '보관했습니다'), onClose()) })}>
                {doc.archived ? '보관 해제' : '보관'}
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
        {isLoading ? (
          <RowsSkeleton rows={3} />
        ) : error ? (
          <ErrorState message={error.message} onRetry={() => void refetch()} />
        ) : doc ? (
          <div className="flex flex-col gap-5">
            <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), save())}>
              <fieldset disabled={!writable} className="flex flex-col gap-4">
                <Field label="제목">{(p) => <Input {...p} value={title ?? doc.title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />}</Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="분류">
                    {(p) => (
                      <Select {...p} value={category ?? doc.category} onChange={(e) => setCategory(e.target.value as DocumentCategory)}>
                        {DocumentCategories.map((c) => (
                          <option key={c} value={c}>
                            {DOCUMENT_CATEGORY_LABEL[c]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label="만료일">{(p) => <Input {...p} type="date" value={expiresOn ?? doc.expiresOn ?? ''} onChange={(e) => setExpiresOn(e.target.value)} />}</Field>
                </div>
                <Field label="메모">{(p) => <Input {...p} value={notes ?? doc.notes ?? ''} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="선택" />}</Field>
              </fieldset>
              {formError && (
                <p className="text-[13px] text-danger" role="alert">
                  {formError}
                </p>
              )}
            </form>

            <section aria-labelledby="doc-versions" className="border-t border-border pt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 id="doc-versions" className="text-[13px] font-medium text-fg-muted">
                  파일 버전
                </h3>
                {writable && !doc.archived && (
                  <>
                    <input ref={fileRef} type="file" hidden accept={ALLOWED_DOCUMENT_TYPES.join(',')} onChange={(e) => (upload(e.target.files?.[0]), (e.target.value = ''))} />
                    <Button size="sm" variant="secondary" loading={m.upload.isPending} onClick={() => fileRef.current?.click()}>
                      <Upload /> {doc.versions.length ? '새 버전' : '파일 올리기'}
                    </Button>
                  </>
                )}
              </div>
              {!doc.versions.length ? (
                <p className="text-[13px] text-fg-subtle">올린 파일이 없습니다.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {doc.versions.map((v) => (
                    <li key={v.id} className="flex items-center gap-2 text-[13px]">
                      <Badge tone={v.version === doc.currentVersion ? 'accent' : 'neutral'}>v{v.version}</Badge>
                      <span className="min-w-0 flex-1 truncate">
                        {v.fileName}
                        <span className="text-fg-muted"> · {[sizeText(v.size), shortDate(v.createdAt.slice(0, 10)), v.uploadedByName].filter(Boolean).join(' · ')}</span>
                      </span>
                      <Button size="sm" variant="ghost" aria-label={`v${v.version} 내려받기`} loading={downloading === v.version} onClick={() => void download(v.version)}>
                        <Download />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="doc-downloads">
              <h3 id="doc-downloads" className="mb-2 text-[13px] font-medium text-fg-muted">
                내려받은 기록
              </h3>
              {!doc.downloads.length ? (
                <p className="text-[13px] text-fg-subtle">아직 없습니다.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-[13px] text-fg-muted">
                  {doc.downloads.map((d, i) => (
                    <li key={i}>
                      {new Date(d.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {d.byName ?? '알 수 없음'} · v{d.version}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <LinksPanel entity={{ type: 'document', id: doc.id }} writable={writable} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
