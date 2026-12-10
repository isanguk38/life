import { AlertTriangle, Lock, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { ROLE_LABEL, type WorkspaceRole } from '@life-os/contracts';
import { cn } from '@/lib/utils';
import { Button } from './button';

function StateLayout({ icon: Icon, title, description, action, className, tone = 'neutral' }: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-10 text-center', className)}>
      <Icon className={cn('size-6', tone === 'danger' ? 'text-danger' : 'text-fg-subtle')} strokeWidth={1.5} aria-hidden />
      <p className="text-heading">{title}</p>
      {description && <p className="max-w-sm text-[13px] text-fg-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function EmptyState(props: { icon: LucideIcon; title: string; description?: ReactNode; action?: ReactNode; className?: string }) {
  return <StateLayout {...props} />;
}

export function ErrorState({ message, onRetry, className }: { message?: string; onRetry?: () => void; className?: string }) {
  return (
    <StateLayout
      icon={AlertTriangle}
      tone="danger"
      title="불러오지 못했습니다"
      description={message ?? '잠시 후 다시 시도하세요.'}
      action={onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>다시 시도</Button>}
      className={className}
    />
  );
}

export function PermissionDenied({ required, className }: { required?: WorkspaceRole; className?: string }) {
  return (
    <StateLayout
      icon={Lock}
      title="접근 권한이 없습니다"
      description={required ? `${ROLE_LABEL[required]} 이상만 이 기능을 사용할 수 있습니다. 공간 관리자에게 문의하세요.` : '이 공간에 접근할 수 없습니다.'}
      className={className}
    />
  );
}
