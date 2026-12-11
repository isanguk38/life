'use client';

import { Ban, Plus, Printer, QrCode, ScanLine } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { QR_TARGET_LABEL, type QrCodeDto, type QrTargetType } from '@life-os/contracts';
import { errMsg, ListBox, ModuleHeader, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useItems, useSpaces } from '@/lib/life-queries';
import { useQrCodes, useQrMutations } from '@/lib/shared-queries';
import { relativeTime } from '@/lib/utils';
import { printQr, QrImage, qrUrl } from './qr-image';
import { QrScanner } from './qr-scanner';

function CreateQrDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (qr: QrCodeDto) => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const spaceOn = modules.some((m) => m.key === 'space' && m.enabled);
  const [type, setType] = useState<QrTargetType>('item');
  const [search, setSearch] = useState('');
  const [targetId, setTargetId] = useState('');
  const items = useItems(workspace.id, { q: search.trim() || undefined }, open && type === 'item');
  const spaces = useSpaces(workspace.id, open && type === 'space' && spaceOn);
  const { create } = useQrMutations(workspace.id);

  const options = useMemo(() => {
    if (type === 'item') return (items.data?.pages.flatMap((p) => p.items) ?? []).map((i) => ({ id: i.id, name: i.name }));
    const q = search.trim();
    return (spaces.data ?? []).filter((s) => !q || s.name.includes(q)).map((s) => ({ id: s.id, name: s.name }));
  }, [type, items.data, spaces.data, search]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="QR 만들기"
        description="붙여 둘 물건이나 장소를 고르세요. 이미 쓰는 QR이 있으면 그 QR을 다시 보여 줍니다."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button
              disabled={!targetId}
              loading={create.isPending}
              onClick={() =>
                create.mutate(
                  { targetType: type, targetId },
                  {
                    onSuccess: (qr) => {
                      onCreated(qr);
                      setTargetId('');
                      setSearch('');
                    },
                    onError: (e) => toast.error(errMsg(e, 'QR을 만들지 못했습니다')),
                  },
                )
              }
            >
              만들기
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="붙일 곳">
            {(p) => (
              <Select
                {...p}
                value={type}
                onChange={(e) => {
                  setType(e.target.value as QrTargetType);
                  setTargetId('');
                }}
              >
                <option value="item">물건 (가전·수납함·소모품)</option>
                <option value="space" disabled={!spaceOn}>
                  장소 (방·선반) {spaceOn ? '' : '— 우리 집 모듈이 꺼져 있음'}
                </option>
              </Select>
            )}
          </Field>
          <Field label="검색">{(p) => <Input {...p} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="이름으로 찾기" />}</Field>
          <Field label={QR_TARGET_LABEL[type]}>
            {(p) => (
              <Select {...p} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">{options.length ? '고르세요' : '찾는 항목이 없습니다'}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QrDetailDialog({ qr, onClose }: { qr: QrCodeDto | null; onClose: () => void }) {
  return (
    <Dialog open={!!qr} onOpenChange={(v) => !v && onClose()}>
      {qr && (
        <DialogContent
          title={qr.label}
          description={`${QR_TARGET_LABEL[qr.targetType]} QR · 이 공간 멤버만 열 수 있습니다`}
          footer={
            <>
              <Button variant="secondary" onClick={onClose}>
                닫기
              </Button>
              <Button onClick={() => void printQr([{ path: qr.path, label: qr.label }])}>
                <Printer /> 인쇄
              </Button>
            </>
          }
        >
          <div className="flex flex-col items-center gap-2">
            <QrImage text={qrUrl(qr.path)} label={qr.label} className="size-56 [&_svg]:size-full" />
            <p className="break-all text-center text-[12px] text-fg-subtle">{qrUrl(qr.path)}</p>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** Life QR (Phase 5): 물건·장소에 붙일 QR 만들기·인쇄·폐기, 카메라 스캔 */
export function QrPage() {
  const { workspace, can } = useWorkspaceContext();
  const router = useRouter();
  const list = useQrCodes(workspace.id);
  const { revoke } = useQrMutations(workspace.id);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<QrCodeDto | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const writable = can('data.write');
  const active = (list.data ?? []).filter((q) => !q.revoked);

  const onCode = useCallback((code: string) => router.push(`/q/${code}`), [router]);
  const onOther = useCallback(() => setScanNote('Life OS QR이 아닙니다. 이 앱에서 만든 QR을 비춰 주세요.'), []);

  return (
    <div className="flex flex-col gap-5">
      <ModuleHeader
        title="Life QR"
        description="물건·수납함·방에 QR을 붙여 두면, 휴대폰으로 비춰 바로 그 물건과 위치를 엽니다. 이 공간 멤버만 열 수 있습니다."
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setScanNote(null);
                setScanning(true);
              }}
            >
              <ScanLine /> 스캔
            </Button>
            {writable && (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus /> QR 만들기
              </Button>
            )}
          </>
        }
      />

      {active.length > 1 && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => void printQr(active.map((q) => ({ path: q.path, label: q.label })))}>
            <Printer /> 쓰는 중인 QR {active.length}개 모두 인쇄
          </Button>
        </div>
      )}

      {list.isLoading ? (
        <RowsSkeleton />
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState
          icon={QrCode}
          title="아직 만든 QR이 없습니다"
          description="자주 찾는 수납함, 설명서가 필요한 가전, 방 문에 붙여 보세요."
          action={writable && <Button size="sm" onClick={() => setCreating(true)}>QR 만들기</Button>}
        />
      ) : (
        <ListBox>
          {list.data.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-qr={q.code}>
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setShown(q)} disabled={q.revoked}>
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="break-words text-sm font-medium">{q.label}</span>
                  <Badge>{QR_TARGET_LABEL[q.targetType]}</Badge>
                  {q.revoked && <Badge tone="danger">폐기됨</Badge>}
                  {!q.revoked && !q.targetAvailable && <Badge tone="warning">대상 삭제됨</Badge>}
                </span>
                <span className="mt-0.5 block text-[12px] text-fg-subtle">
                  열람 {q.openCount}회{q.lastOpenedAt ? ` · 마지막 ${relativeTime(q.lastOpenedAt)}` : ''} · 만든 날 {relativeTime(q.createdAt)}
                </span>
              </button>
              {!q.revoked && (
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" onClick={() => void printQr([{ path: q.path, label: q.label }])} aria-label={`${q.label} QR 인쇄`}>
                    <Printer />
                  </Button>
                  {writable && (
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      aria-label={`${q.label} QR 폐기`}
                      loading={revoke.isPending && revoke.variables === q.id}
                      onClick={() => {
                        if (!confirm(`'${q.label}' QR을 폐기할까요? 붙여 둔 QR은 더 이상 열리지 않습니다.`)) return;
                        revoke.mutate(q.id, { onSuccess: () => toast.success('QR을 폐기했습니다'), onError: (e) => toast.error(errMsg(e, '폐기하지 못했습니다')) });
                      }}
                    >
                      <Ban />
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ListBox>
      )}

      <CreateQrDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(qr) => {
          setCreating(false);
          setShown(qr);
        }}
      />
      <QrDetailDialog qr={shown} onClose={() => setShown(null)} />
      <Dialog open={scanning} onOpenChange={setScanning}>
        {scanning && (
          <DialogContent title="QR 스캔" description="QR을 네모 안에 비추면 바로 열립니다.">
            <QrScanner onCode={onCode} onOther={onOther} />
            {scanNote && (
              <p className="mt-2 text-[13px] text-warning" role="status">
                {scanNote}
              </p>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
