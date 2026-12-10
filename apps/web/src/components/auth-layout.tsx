import type { ReactNode } from 'react';

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg viewBox="0 0 64 64" className="size-6" aria-hidden>
        <rect width="64" height="64" rx="14" fill="var(--accent)" />
        <circle cx="24" cy="24" r="7" fill="var(--accent-fg)" />
        <circle cx="42" cy="40" r="7" fill="var(--accent-fg)" fillOpacity=".75" />
        <path d="M28.5 28.5l9 7" stroke="var(--accent-fg)" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      life.os
    </span>
  );
}

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[380px]">
        <Logo className="mb-8 text-[15px]" />
        <h1 className="text-title">{title}</h1>
        {subtitle && <p className="mt-1 text-fg-muted">{subtitle}</p>}
        <div className="mt-6">{children}</div>
        {footer && <div className="mt-6 text-[13px] text-fg-muted">{footer}</div>}
      </div>
    </main>
  );
}
