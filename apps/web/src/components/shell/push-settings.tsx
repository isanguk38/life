'use client';

import { BellRing, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Badge, Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { isApiError } from '@/lib/api';
import { installPrompt, isIos, isStandalone, onInstallPromptChange, pushSupported, urlBase64ToUint8Array } from '@/lib/pwa';
import { usePush, usePushMutations } from '@/lib/shared-queries';
import { describeUserAgent, formatDateTime } from '@/lib/utils';

const errMsg = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** 휴대폰 알림 (Web Push, Phase 5): 이 기기 켜기·끄기, 시험 알림, 다른 기기 목록 */
export function PushSection() {
  const push = usePush();
  const m = usePushMutations();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ok = pushSupported();
    setSupported(ok);
    if (!ok) return;
    setPermission(Notification.permission);
    void currentSubscription().then((s) => setEndpoint(s?.endpoint ?? null));
  }, []);

  const thisDeviceOn = Boolean(endpoint && push.data?.subscriptions.some((s) => s.endpoint === endpoint));

  async function enable() {
    if (!push.data?.publicKey) return;
    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        toast.error('알림 권한을 허용해야 받을 수 있습니다');
        return;
      }
      const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(push.data.publicKey) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await m.subscribe.mutateAsync({ endpoint: json.endpoint, keys: json.keys, label: describeUserAgent(navigator.userAgent).slice(0, 80) });
      setEndpoint(json.endpoint);
      toast.success('이 기기에서 휴대폰 알림을 받습니다');
    } catch (e) {
      toast.error(errMsg(e, '켜지 못했습니다. 브라우저가 휴대폰 알림을 지원하는지 확인하세요'));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await m.unsubscribe.mutateAsync(sub.endpoint);
        await sub.unsubscribe();
      }
      setEndpoint(null);
      toast.success('이 기기의 휴대폰 알림을 껐습니다');
    } catch (e) {
      toast.error(errMsg(e, '끄지 못했습니다'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="휴대폰 알림" description="자동화 알림(소비기한·결제일·재고 부족 등)을 앱을 열지 않아도 휴대폰·PC 알림으로 받습니다. 기기마다 따로 켭니다.">
      {push.isLoading || supported === null ? (
        <Skeleton className="h-16 w-full" />
      ) : push.error ? (
        <ErrorState message={push.error.message} onRetry={() => void push.refetch()} />
      ) : !push.data?.enabled ? (
        <p className="text-[13px] text-fg-muted">서버에 휴대폰 알림이 설정되어 있지 않습니다 (관리자가 VAPID 키를 설정해야 합니다). 앱 안 알림(종 모양)은 그대로 받습니다.</p>
      ) : !supported ? (
        <p className="text-[13px] text-fg-muted">
          이 브라우저는 휴대폰 알림을 지원하지 않습니다.
          {isIos() && ' iPhone은 Safari 공유 메뉴에서 "홈 화면에 추가"로 설치한 뒤, 설치한 앱에서 켤 수 있습니다 (iOS 16.4 이상).'}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <BellRing className="size-4 text-fg-subtle" aria-hidden />
            <span className="text-sm">이 기기</span>
            {thisDeviceOn ? <Badge tone="accent">받는 중</Badge> : <Badge>꺼짐</Badge>}
            <span className="flex-1" />
            {thisDeviceOn ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={m.test.isPending}
                  onClick={() =>
                    m.test.mutate(undefined, {
                      onSuccess: (r) => (r.sent ? toast.success(`시험 알림을 ${r.sent}대에 보냈습니다`) : toast.error('보낸 기기가 없습니다')),
                      onError: (e) => toast.error(errMsg(e, '보내지 못했습니다')),
                    })
                  }
                >
                  시험 알림
                </Button>
                <Button size="sm" variant="ghost" loading={busy} onClick={() => void disable()}>
                  끄기
                </Button>
              </>
            ) : (
              <Button size="sm" loading={busy} disabled={permission === 'denied'} onClick={() => void enable()}>
                이 기기에서 켜기
              </Button>
            )}
          </div>
          {permission === 'denied' && <p className="text-[12px] text-warning">브라우저에서 이 사이트의 알림이 차단되어 있습니다. 주소창의 사이트 설정에서 알림을 허용한 뒤 다시 켜세요.</p>}
          {push.data.subscriptions.length > 0 && (
            <ul className="divide-y divide-border border-y border-border">
              {push.data.subscriptions.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  <Smartphone className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="break-words">
                      {s.label ?? '알 수 없는 기기'}
                      {s.endpoint === endpoint && <span className="ml-1.5 text-fg-subtle">(이 기기)</span>}
                    </p>
                    <p className="text-[12px] text-fg-subtle">
                      켠 날 {formatDateTime(s.createdAt)}
                      {s.lastSuccessAt ? ` · 마지막 전송 ${formatDateTime(s.lastSuccessAt)}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    aria-label={`${s.label ?? '기기'} 알림 끄기`}
                    onClick={() => m.remove.mutate(s.id, { onError: (e) => toast.error(errMsg(e, '지우지 못했습니다')) })}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}

/** 앱으로 설치 (PWA, Phase 5) */
export function InstallSection() {
  const prompt = useSyncExternalStore(onInstallPromptChange, installPrompt, () => null);
  const [standalone, setStandalone] = useState(false);
  useEffect(() => setStandalone(isStandalone()), []);

  return (
    <Section title="앱으로 설치" description="홈 화면에 설치하면 주소창 없이 앱처럼 열리고, iPhone에서는 휴대폰 알림도 설치한 앱에서만 받을 수 있습니다.">
      {standalone ? (
        <p className="text-[13px] text-fg-muted">지금 설치한 앱으로 실행 중입니다.</p>
      ) : prompt ? (
        <Button
          size="sm"
          onClick={() =>
            void prompt.prompt().then(async () => {
              const choice = await prompt.userChoice;
              if (choice.outcome === 'accepted') toast.success('설치했습니다');
            })
          }
        >
          이 기기에 설치
        </Button>
      ) : isIos() ? (
        <p className="text-[13px] text-fg-muted">Safari 아래쪽 공유 버튼 → "홈 화면에 추가"를 누르세요.</p>
      ) : (
        <p className="text-[13px] text-fg-muted">브라우저 메뉴의 "앱 설치" 또는 "홈 화면에 추가"로 설치할 수 있습니다. (이미 설치했거나 이 브라우저가 지원하지 않으면 버튼이 보이지 않습니다.)</p>
      )}
    </Section>
  );
}
