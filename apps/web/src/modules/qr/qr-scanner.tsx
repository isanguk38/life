'use client';

import jsQR from 'jsqr';
import { CameraOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { qrCodeParamSchema } from '@life-os/contracts';

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
  }
}

/** 읽은 글자에서 Life QR 코드 꺼내기 (…/q/{code} 주소). 다른 QR이면 null */
export function lifeQrCode(text: string): string | null {
  try {
    const url = new URL(text);
    const m = /^\/q\/([^/]+)$/.exec(url.pathname);
    return m && qrCodeParamSchema.safeParse(m[1]).success ? m[1]! : null;
  } catch {
    return null;
  }
}

/**
 * 카메라로 QR 읽기 (Phase 5). 휴대폰 뒤 카메라를 쓰고, 브라우저 기본 BarcodeDetector가 있으면 그것을, 없으면 jsQR로 읽는다.
 * 영상은 기기 밖으로 보내지 않는다. 카메라 권한은 HTTPS(또는 localhost)에서만 받을 수 있다.
 */
export function QrScanner({ onCode, onOther }: { onCode: (code: string) => void; onOther: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let lastOther = '';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const detector = window.BarcodeDetector ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;

    const handle = (text: string) => {
      if (done.current) return;
      const code = lifeQrCode(text);
      if (code) {
        done.current = true;
        onCode(code);
      } else if (text !== lastOther) {
        lastOther = text;
        onOther(text);
      }
    };

    const tick = async () => {
      const v = video.current;
      if (!v || v.readyState < 2 || done.current) return;
      if (detector) {
        const found = await detector.detect(v).catch(() => []);
        if (found[0]) handle(found[0].rawValue);
        return;
      }
      if (!ctx) return;
      const scale = Math.min(1, 640 / v.videoWidth);
      canvas.width = Math.round(v.videoWidth * scale);
      canvas.height = Math.round(v.videoHeight * scale);
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      if (result?.data) handle(result.data);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('이 브라우저는 카메라를 쓸 수 없습니다. 휴대폰 기본 카메라로 QR을 비춰도 열립니다.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play().catch(() => undefined);
        timer = setInterval(() => void tick(), 250);
      } catch {
        setError('카메라를 켜지 못했습니다. 브라우저의 카메라 권한을 허용하세요. 휴대폰 기본 카메라로 QR을 비춰도 열립니다.');
      }
    })();

    return () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode, onOther]);

  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center text-[13px] text-fg-muted" role="alert">
        <CameraOff className="size-6 text-fg-subtle" aria-hidden />
        {error}
      </div>
    );
  }
  return (
    <div className="relative overflow-hidden rounded-md bg-black">
      <video ref={video} className="aspect-square w-full object-cover" muted playsInline aria-label="카메라 화면" />
      <div className="pointer-events-none absolute inset-[18%] rounded-lg border-2 border-white/80" aria-hidden />
    </div>
  );
}
