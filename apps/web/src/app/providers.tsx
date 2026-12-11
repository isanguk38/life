'use client';

import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { useEffect, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/misc';
import { isApiError } from '@/lib/api';
import { initPwa } from '@/lib/pwa';

export function Providers({ children }: { children: ReactNode }) {
  // 서비스 워커(휴대폰 알림)·설치 안내 (Phase 5)
  useEffect(() => initPwa(), []);
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => {
            // refresh까지 실패한 인증 오류 → 로그인 화면으로
            if (isApiError(error) && error.status === 401 && !window.location.pathname.startsWith('/login')) {
              const next = encodeURIComponent(window.location.pathname + window.location.search);
              window.location.assign(`/login?next=${next}`);
            }
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: true,
            retry: (count, error) => !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2,
          },
        },
      }),
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          {children}
          <Toaster position="bottom-center" toastOptions={{ className: '!rounded-md !border-border !bg-surface !text-fg' }} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
