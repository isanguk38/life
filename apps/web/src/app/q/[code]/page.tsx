'use client';

import { QrCode } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { isApiError } from '@/lib/api';
import { openQr } from '@/lib/shared-queries';

/**
 * QR 스캔 착지 화면 (/q/{code}). 로그인이 안 되어 있으면 로그인 후 다시 이 주소로 돌아온다.
 * 서버가 멤버십·공개 범위를 확인한 뒤 물건·장소 화면으로 보낸다.
 */
/**
 * 같은 코드는 한 번만 연다. 개발 모드 StrictMode의 effect 두 번 실행·빠른 재마운트로
 * 열람 기록이 두 번 남지 않게 진행 중인 요청을 공유한다 (끝나면 비운다).
 */
const inflight = new Map<string, ReturnType<typeof openQr>>();
function openOnce(code: string) {
  let p = inflight.get(code);
  if (!p) {
    p = openQr(code);
    inflight.set(code, p);
    const clear = () => setTimeout(() => inflight.delete(code), 2000);
    p.then(clear, clear);
  }
  return p;
}

export default function QrLandingPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    openOnce(code)
      .then((r) => alive && router.replace(`/w/${r.workspaceId}${r.path}`))
      .catch((e: unknown) => {
        if (!alive) return;
        if (isApiError(e) && e.status === 401) {
          router.replace(`/login?next=${encodeURIComponent(`/q/${code}`)}`);
          return;
        }
        setError(isApiError(e) ? e.message : 'QR을 열지 못했습니다');
      });
    return () => {
      alive = false;
    };
  }, [code, router]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-6">
      {error ? (
        <EmptyState
          icon={QrCode}
          title="QR을 열 수 없습니다"
          description={error}
          action={
            <Button asChild size="sm" variant="secondary">
              <Link href="/">내 공간으로</Link>
            </Button>
          }
        />
      ) : (
        <p className="text-[13px] text-fg-muted" aria-busy="true">
          QR을 여는 중…
        </p>
      )}
    </main>
  );
}
