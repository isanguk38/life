import type { NextConfig } from 'next';

// API 주소: API_INTERNAL_URL(로컬·Compose) → API_INTERNAL_HOST(Render 사설망 호스트, 포트 4000) → 로컬 기본값.
// rewrites는 빌드 시점에 정해지므로 Docker 빌드 인자로도 받는다 (infrastructure/docker/web.Dockerfile)
const apiUrl =
  process.env.API_INTERNAL_URL ||
  (process.env.API_INTERNAL_HOST ? `http://${process.env.API_INTERNAL_HOST}:${process.env.API_INTERNAL_PORT || '4000'}` : 'http://localhost:4000');

const securityHeaders = [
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
