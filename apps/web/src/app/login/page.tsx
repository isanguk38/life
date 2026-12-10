'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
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

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api('/auth/login', { method: 'POST', body: { email: form.get('email'), password: form.get('password') } });
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      setError(isApiError(err) ? err.message : '로그인하지 못했습니다');
      setPending(false);
    }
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
