'use client';

import { ChevronRight, Monitor, Moon, Settings, Sun } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useState } from 'react';
import { toast } from 'sonner';
import type { ThemePreference } from '@life-os/contracts';
import { Section } from '@/components/section';
import { MfaSection } from '@/components/shell/mfa-settings';
import { InstallSection, PushSection } from '@/components/shell/push-settings';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { api, isApiError } from '@/lib/api';
import { useLogout, useRevokeSession, useSessions, useUpdateMe } from '@/lib/queries';
import { cn, describeUserAgent, formatDateTime, timezones } from '@/lib/utils';

const errMsg = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

function ProfileSection() {
  const { me } = useWorkspaceContext();
  const update = useUpdateMe();
  return (
    <Section title="프로필" description="이름과 시간대는 인사말, 날짜 표시, 일정 계산에 사용됩니다.">
      <form
        className="flex max-w-md flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          update.mutate(
            { displayName: String(form.get('displayName')), timezone: String(form.get('timezone')) },
            { onSuccess: () => toast.success('프로필을 저장했습니다'), onError: (err) => toast.error(errMsg(err, '저장하지 못했습니다')) },
          );
        }}
      >
        <Field label="이메일">{(p) => <Input {...p} value={me.email} readOnly disabled />}</Field>
        <Field label="이름">{(p) => <Input {...p} name="displayName" defaultValue={me.displayName} maxLength={50} required />}</Field>
        <Field label="시간대">
          {(p) => (
            <Select {...p} name="timezone" defaultValue={me.timezone}>
              {timezones().map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div>
          <Button type="submit" loading={update.isPending}>
            저장
          </Button>
        </div>
      </form>
    </Section>
  );
}

function AppearanceSection() {
  const { me } = useWorkspaceContext();
  const { setTheme } = useTheme();
  const update = useUpdateMe();
  const options: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
    { value: 'LIGHT', label: '라이트', icon: Sun },
    { value: 'DARK', label: '다크', icon: Moon },
    { value: 'SYSTEM', label: '시스템', icon: Monitor },
  ];
  return (
    <Section title="화면" description="선택한 테마는 계정에 저장되어 다른 기기에서도 적용됩니다.">
      <div role="radiogroup" aria-label="테마" className="inline-flex rounded-md border border-border bg-surface p-1">
        {options.map(({ value, label, icon: Icon }) => {
          const active = me.themePreference === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                setTheme(value.toLowerCase());
                update.mutate({ themePreference: value });
              }}
              className={cn('flex h-8 items-center gap-1.5 rounded-sm px-3 text-[13px] text-fg-muted', active && 'bg-surface-3 font-medium text-fg')}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function PasswordSection() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  return (
    <Section title="비밀번호" description="변경하면 이 기기를 제외한 모든 기기에서 로그아웃됩니다.">
      <form
        className="flex max-w-md flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const formEl = e.currentTarget;
          const form = new FormData(formEl);
          setErrors({});
          setPending(true);
          try {
            await api('/me/password', { method: 'POST', body: { currentPassword: form.get('currentPassword'), newPassword: form.get('newPassword') } });
            formEl.reset();
            toast.success('비밀번호를 변경했습니다');
          } catch (err) {
            if (isApiError(err) && err.code === 'PASSWORD_INCORRECT') setErrors({ currentPassword: err.message });
            else if (isApiError(err) && err.code === 'VALIDATION_FAILED') setErrors(err.fieldErrors());
            else toast.error(errMsg(err, '변경하지 못했습니다'));
          } finally {
            setPending(false);
          }
        }}
      >
        <Field label="현재 비밀번호" error={errors.currentPassword}>
          {(p) => <Input {...p} name="currentPassword" type="password" autoComplete="current-password" required />}
        </Field>
        <Field label="새 비밀번호" hint="10자 이상" error={errors.newPassword}>
          {(p) => <Input {...p} name="newPassword" type="password" autoComplete="new-password" required minLength={10} />}
        </Field>
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            비밀번호 변경
          </Button>
        </div>
      </form>
    </Section>
  );
}

function SessionsSection() {
  const { data, isLoading, error, refetch } = useSessions();
  const revoke = useRevokeSession();
  return (
    <Section title="로그인된 기기" description="사용하지 않는 기기는 로그아웃하세요.">
      {isLoading ? (
        <Skeleton className="h-14" />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data?.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {describeUserAgent(s.userAgent)} {s.current && <Badge tone="accent">현재 기기</Badge>}
                </p>
                <p className="text-[12px] text-fg-subtle tabular">최근 사용 {formatDateTime(s.lastUsedAt)}</p>
              </div>
              {!s.current && (
                <Button variant="ghost" size="sm" onClick={() => revoke.mutate(s.id, { onSuccess: () => toast.success('해당 기기를 로그아웃했습니다') })}>
                  로그아웃
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function AccountSection() {
  const router = useRouter();
  const logout = useLogout();
  const [pending, setPending] = useState(false);
  return (
    <Section title="계정" description="계정을 삭제하면 개인 공간과 모든 개인 데이터가 영구 삭제됩니다. 다른 멤버가 있는 공간의 소유자라면 먼저 그 공간을 삭제해야 합니다.">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => logout.mutate(undefined, { onSettled: () => router.replace('/login') })}>
          로그아웃
        </Button>
        <Button
          variant="danger-ghost"
          loading={pending}
          onClick={async () => {
            const password = prompt('계정을 영구 삭제합니다. 확인을 위해 비밀번호를 입력하세요.');
            if (!password) return;
            setPending(true);
            try {
              await api('/me', { method: 'DELETE', body: { password } });
              router.replace('/signup');
            } catch (err) {
              toast.error(errMsg(err, '삭제하지 못했습니다'));
            } finally {
              setPending(false);
            }
          }}
        >
          계정 삭제
        </Button>
      </div>
    </Section>
  );
}

export default function MePage() {
  const { base } = useWorkspaceContext();
  return (
    <div className="max-w-4xl">
      <h1 className="text-title mb-2">내 정보</h1>
      {/* 모바일에서는 하단 탭에 공간 설정이 없으므로 여기서 이동 */}
      <Link href={`${base}/settings`} className="mb-2 flex items-center gap-3 rounded-md border border-border bg-surface px-4 py-3 md:hidden">
        <Settings className="size-4 text-fg-subtle" aria-hidden />
        <span className="flex-1 text-sm font-medium">공간 설정 · 멤버 · 초대</span>
        <ChevronRight className="size-4 text-fg-subtle" aria-hidden />
      </Link>
      <ProfileSection />
      <AppearanceSection />
      <PushSection />
      <InstallSection />
      <PasswordSection />
      <MfaSection />
      <SessionsSection />
      <AccountSection />
    </div>
  );
}
