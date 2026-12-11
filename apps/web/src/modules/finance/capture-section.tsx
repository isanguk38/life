'use client';

import { Copy, Download, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CAPTURE_STATUS_LABEL, type CaptureEnrollmentDto } from '@life-os/contracts';
import { errMsg, ListBox, Money, RowsSkeleton } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { useCaptureDevices, useCaptureLog, useCaptureMutations } from '@/lib/life-queries';

/** 수집 앱 APK 경로 (빌드해서 apps/web/public/downloads에 둔 경우에만 링크 표시) */
const APK_PATH = '/downloads/life-os-capture.apk';

function relative(iso: string | null): string {
  if (!iso) return '기록 없음';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.round(h / 24)}일 전`;
}

/**
 * Phase 2.5 결제 알림 연결: Android 수집 앱을 이 공간에 연결하고, 연결된 기기·최근 받은 알림을 본다.
 * 수집된 알림은 '확인 전' 거래로 들어온다.
 */
export function CaptureSection({ writable }: { writable: boolean }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error } = useCaptureDevices(workspace.id);
  const { revoke } = useCaptureMutations(workspace.id);
  const [connecting, setConnecting] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  return (
    <section aria-labelledby="capture-title">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="capture-title" className="text-heading">
          결제 알림 연결
        </h2>
        {writable && (
          <Button variant="ghost" size="sm" onClick={() => setConnecting(true)}>
            <Smartphone /> 기기 연결
          </Button>
        )}
      </div>
      {isLoading ? (
        <RowsSkeleton rows={1} />
      ) : error ? (
        <p className="text-[13px] text-danger">{error.message}</p>
      ) : !data?.length ? (
        <EmptyState
          icon={Smartphone}
          title="연결된 휴대폰이 없습니다"
          description="Android 휴대폰에 수집 앱을 설치하고 연결하면 결제·입출금 알림이 '확인 전' 거래로 자동 등록됩니다."
          className="py-6"
        />
      ) : (
        <ListBox>
          {data.map((d) => (
            <li key={d.id} className="flex items-center gap-2 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block break-keep text-sm font-medium [overflow-wrap:anywhere]">{d.name}</span>
                <span className="text-[12px] text-fg-muted">
                  {d.userName ?? '알 수 없음'} · 마지막 수신 {relative(d.lastSeenAt)}
                </span>
              </span>
              {writable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${d.name} 연결 해제`}
                  title="연결 해제"
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (!confirm(`'${d.name}' 연결을 해제할까요? 이 휴대폰에서 더 이상 알림을 받지 않습니다. 이미 등록된 거래는 남습니다.`)) return;
                    revoke.mutate(d.id, {
                      onSuccess: () => toast.success('연결을 해제했습니다'),
                      onError: (e) => toast.error(errMsg(e, '해제하지 못했습니다')),
                    });
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ListBox>
      )}
      <button type="button" className="mt-2 text-[12px] text-fg-muted underline-offset-2 hover:underline" onClick={() => setLogOpen(true)}>
        최근 받은 알림 보기
      </button>
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
      {logOpen && <CaptureLogDialog onClose={() => setLogOpen(false)} />}
    </section>
  );
}

function ConnectDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { createCode } = useCaptureMutations(workspace.id);
  const [enrollment, setEnrollment] = useState<CaptureEnrollmentDto | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [apkAvailable, setApkAvailable] = useState(false);
  const serverUrl = typeof window === 'undefined' ? '' : window.location.origin;

  const issue = () =>
    createCode.mutate(undefined, {
      onSuccess: setEnrollment,
      onError: (e) => toast.error(errMsg(e, '코드를 만들지 못했습니다')),
    });

  // 열리면 바로 코드를 발급한다 (10분 유효, 1회용)
  useEffect(issue, []); // 마운트 시 1회만 발급
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    fetch(APK_PATH, { method: 'HEAD' })
      .then((r) => setApkAvailable(r.ok))
      .catch(() => setApkAvailable(false));
  }, []);

  const leftMs = enrollment ? new Date(enrollment.expiresAt).getTime() - now : 0;
  const expired = enrollment !== null && leftMs <= 0;
  const left = `${Math.floor(Math.max(leftMs, 0) / 60_000)}:${String(Math.floor((Math.max(leftMs, 0) % 60_000) / 1000)).padStart(2, '0')}`;
  const isLocalhost = /\/\/(localhost|127\.0\.0\.1)(:|$)/.test(serverUrl);

  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => toast.success('복사했습니다'));

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="휴대폰 연결"
        footer={
          <Button variant="secondary" onClick={onClose}>
            닫기
          </Button>
        }
      >
        <ol className="flex list-decimal flex-col gap-4 pl-5 text-sm">
          <li>
            Android 휴대폰에 <strong>Life OS 결제 알림 수집</strong> 앱을 설치합니다.
            {apkAvailable ? (
              <a href={APK_PATH} download className="mt-1.5 flex w-fit items-center gap-1.5 text-[13px] text-accent underline-offset-2 hover:underline">
                <Download className="size-3.5" /> 설치 파일 받기 (APK)
              </a>
            ) : (
              <p className="mt-1 text-[12px] text-fg-subtle">설치 파일이 아직 이 서버에 없습니다. 저장소의 apps/capture-android를 빌드해 설치하세요.</p>
            )}
          </li>
          <li>
            앱에 서버 주소와 연결 코드를 입력합니다.
            <dl className="mt-2 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 rounded-md bg-surface-2 px-3 py-2.5">
              <dt className="text-[12px] text-fg-subtle">서버 주소</dt>
              <dd className="break-all font-mono text-[13px]">{serverUrl}</dd>
              <Button variant="ghost" size="icon-sm" aria-label="서버 주소 복사" onClick={() => copy(serverUrl)}>
                <Copy />
              </Button>
              <dt className="text-[12px] text-fg-subtle">연결 코드</dt>
              <dd className="font-mono text-[20px] font-semibold tracking-[0.2em]" aria-live="polite">
                {createCode.isPending ? '…' : enrollment && !expired ? enrollment.code : '만료됨'}
              </dd>
              {enrollment && !expired ? (
                <Button variant="ghost" size="icon-sm" aria-label="연결 코드 복사" onClick={() => copy(enrollment.code)}>
                  <Copy />
                </Button>
              ) : (
                <span />
              )}
            </dl>
            <p className="mt-1.5 text-[12px] text-fg-subtle">
              {expired ? (
                <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={issue}>
                  새 코드 받기
                </button>
              ) : enrollment ? (
                `${left} 안에 한 번만 쓸 수 있습니다.`
              ) : null}
            </p>
            {isLocalhost && (
              <p className="mt-1.5 text-[12px] text-warning">
                지금 주소(localhost)는 휴대폰에서 접속할 수 없습니다. 같은 Wi‑Fi라면 이 PC의 IP 주소(예: http://192.168.0.10:8080)를 입력하세요.
              </p>
            )}
          </li>
          <li>앱이 안내하는 대로 &lsquo;알림 접근&rsquo;을 허용합니다. 결제·입출금 알림이 오면 재정 화면에 &lsquo;확인 전&rsquo; 거래로 들어옵니다.</li>
        </ol>
      </DialogContent>
    </Dialog>
  );
}

function CaptureLogDialog({ onClose }: { onClose: () => void }) {
  const { workspace } = useWorkspaceContext();
  const { data, isLoading, error } = useCaptureLog(workspace.id);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="최근 받은 알림"
        footer={
          <Button variant="secondary" onClick={onClose}>
            닫기
          </Button>
        }
      >
        <p className="mb-3 text-[13px] text-fg-muted">휴대폰이 보낸 알림과 처리 결과입니다. 금액을 찾지 못한 알림은 거래로 만들지 않았으니 필요하면 직접 기록하세요.</p>
        {isLoading ? (
          <RowsSkeleton rows={3} />
        ) : error ? (
          <p className="text-[13px] text-danger">{error.message}</p>
        ) : !data?.length ? (
          <p className="py-6 text-center text-[13px] text-fg-subtle">아직 받은 알림이 없습니다</p>
        ) : (
          <ListBox className="max-h-[50vh] overflow-y-auto">
            {data.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 px-4 py-3">
                <span className="flex items-center gap-1.5 text-[13px] font-medium">
                  {c.appName}
                  <Badge tone={c.status === 'CREATED' ? 'accent' : c.status === 'NO_AMOUNT' ? 'warning' : 'neutral'}>{CAPTURE_STATUS_LABEL[c.status]}</Badge>
                  {c.amount !== null && (
                    <Money value={c.amount} signed={c.kind === 'INCOME' ? 'income' : 'expense'} className="ml-auto text-[13px] font-semibold" />
                  )}
                </span>
                <span className="break-words text-[12px] text-fg-muted">{c.text}</span>
                <span className="text-[11px] text-fg-subtle">
                  {new Date(c.postedAt).toLocaleString('ko-KR', { timeZone: workspace.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  {c.deviceName ? ` · ${c.deviceName}` : ''}
                </span>
              </li>
            ))}
          </ListBox>
        )}
      </DialogContent>
    </Dialog>
  );
}
