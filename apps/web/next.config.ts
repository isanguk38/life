import type { NextConfig } from 'next';

const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const isDev = process.env.NODE_ENV !== 'production';

// 모든 자원이 같은 출처(/api 프록시 포함)라 외부 출처를 허용하지 않는다.
// script-src 'unsafe-inline'은 Next.js 하이드레이션 인라인 스크립트 때문 (nonce 방식은 모든 페이지를 요청마다 렌더링해야 해서 쓰지 않음).
// 개발 서버만 HMR용 'unsafe-eval'·ws: 허용.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // upgrade-insecure-requests는 넣지 않는다: 집 안 네트워크 주소(http://192.168.x.x)로 쓰는 경우 스크립트가 https로 바뀌어 깨진다. HTTPS 강제는 배포 구성(HSTS)에서.
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  transpilePackages: ['@life-os/contracts'],
  // 브라우저는 same-origin /api/* 만 호출하고, Next 서버가 API로 프록시한다 (쿠키·CSRF 단순화)
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
