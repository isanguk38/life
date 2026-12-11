'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** QR이 여는 전체 주소 (지금 접속한 웹 주소 기준) */
export function qrUrl(path: string): string {
  return typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
}

/** QR 그림 (SVG). 오류 정정 M — 스티커가 조금 긁혀도 읽힌다 */
export function useQrSvg(text: string): string | null {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [text]);
  return svg;
}

export function QrImage({ text, label, className }: { text: string; label: string; className?: string }) {
  const svg = useQrSvg(text);
  if (!svg) return <div className={className} aria-busy="true" />;
  return <div role="img" aria-label={`${label} QR`} className={className} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** 인쇄용 새 창: QR + 이름. 브라우저 인쇄 창을 바로 연다 */
export async function printQr(items: { path: string; label: string }[]): Promise<void> {
  const svgs = await Promise.all(items.map((i) => QRCode.toString(qrUrl(i.path), { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })));
  const w = window.open('', '_blank', 'width=720,height=900');
  if (!w) return;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Life QR 인쇄</title>
<style>body{font-family:system-ui,sans-serif;margin:16px}main{display:grid;grid-template-columns:repeat(auto-fill,48mm);gap:8mm}
figure{margin:0;width:48mm;text-align:center;break-inside:avoid}figure svg{width:40mm;height:40mm}figcaption{font-size:11pt;margin-top:2mm;word-break:keep-all}</style></head>
<body><main>${items.map((i, n) => `<figure>${svgs[n]}<figcaption>${esc(i.label)}</figcaption></figure>`).join('')}</main></body></html>`);
  w.document.close();
  w.focus();
  w.print();
}
