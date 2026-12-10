import type { ReactNode } from 'react';

/** 설정 화면 섹션: 왼쪽 제목·설명, 오른쪽 내용 (모바일은 세로) */
export function Section({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="grid gap-4 border-b border-border py-8 first:pt-2 last:border-0 md:grid-cols-[220px_1fr] md:gap-8">
      <div>
        <h2 className="text-heading">{title}</h2>
        {description && <p className="mt-1 text-[13px] leading-5 text-fg-muted">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
