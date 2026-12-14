'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import type { LoginResult } from '@life-os/contracts';
import { AuthLayout } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { api, isApiError } from '@/lib/api';
import { safeNext } from '@/lib/utils';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(params.get('error') === 'network' ? '서버에 연결할 수 없습니다.' : null);
  const [pending, setPending] = useState(false);
  // 2단계 인증을 켠 계정: 비밀번호 확인 뒤 받은 확인 토큰 (5분)
  const [challenge, setChallenge] = useState<string | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const res = await api<LoginResult>('/auth/login', { method: 'POST', body: { email: form.get('email'), password: form.get('password') } });
      if ('mfaRequired' in res) {
        setChallenge(res.challengeToken);
        setPending(false);
        return;
      }
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      setError(isApiError(err) ? err.message : '로그인하지 못했습니다');
      setPending(false);
    }
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code'));
    setPending(true);
    setError(null);
    try {
      await api('/auth/login/mfa', { method: 'POST', body: { challengeToken: challenge, code } });
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      if (isApiError(err) && err.code === 'MFA_CHALLENGE_INVALID') {
        // 시간이 지났거나 너무 많이 틀림 → 비밀번호부터 다시
        setChallenge(null);
        setUseRecovery(false);
      }
      setError(isApiError(err) && err.code === 'VALIDATION_FAILED' ? '코드 형식이 올바르지 않습니다' : isApiError(err) ? err.message : '로그인하지 못했습니다');
      setPending(false);
    }
  }

  if (challenge) {
    return (
      <AuthLayout title="2단계 인증" subtitle={useRecovery ? '저장해 둔 복구 코드 하나를 입력하세요.' : '휴대폰 인증 앱에 나온 6자리 숫자를 입력하세요.'}>
        <form onSubmit={onCode} className="flex flex-col gap-4" noValidate>
          <Field label={useRecovery ? '복구 코드' : '인증 코드'}>
            {(p) =>
              useRecovery ? (
                <Input {...p} key="recovery" name="code" autoComplete="off" placeholder="xxxx-xxxx" maxLength={20} required autoFocus />
              ) : (
                <Input {...p} key="totp" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus />
              )
            }
          </Field>
          {error && (
            <p className="rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" loading={pending} className="mt-2">
            확인
          </Button>
          <div className="flex justify-between text-[13px]">
            <button type="button" className="text-accent hover:underline" onClick={() => { setUseRecovery((v) => !v); setError(null); }}>
              {useRecovery ? '인증 앱 코드 입력' : '복구 코드 사용'}
            </button>
            <button type="button" className="text-fg-muted hover:underline" onClick={() => { setChallenge(null); setUseRecovery(false); setError(null); }}>
              처음으로
            </button>
          </div>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="로그인"
      subtitle="오늘의 일상을 이어서 관리하세요."
      footer={
        <>
          계정이 없나요?{' '}
          <Link href={`/signup${params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : ''}`} className="font-medium text-accent hover:underline">
            회원가입
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="이메일">{(p) => <Input {...p} name="email" type="email" autoComplete="email" required autoFocus />}</Field>
        <Field label="비밀번호">{(p) => <Input {...p} name="password" type="password" autoComplete="current-password" required />}</Field>
        {error && (
          <p className="rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" loading={pending} className="mt-2">
          로그인
        </Button>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
