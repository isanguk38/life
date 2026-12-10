'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { api, isApiError } from '@/lib/api';
import { safeNext } from '@/lib/utils';

function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setErrors({});
    setFormError(null);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await api<{ workspaceId: string }>('/auth/signup', {
        method: 'POST',
        body: { displayName: form.get('displayName'), email: form.get('email'), password: form.get('password'), timezone },
      });
      const next = params.get('next');
      router.replace(next ? safeNext(next) : `/w/${res.workspaceId}`);
    } catch (err) {
      setPending(false);
      if (isApiError(err) && err.code === 'VALIDATION_FAILED') {
        const fe = err.fieldErrors();
        setErrors(fe);
        document.querySelector<HTMLInputElement>(`[name="${Object.keys(fe)[0]}"]`)?.focus();
      } else if (isApiError(err) && err.code === 'EMAIL_TAKEN') {
        setErrors({ email: err.message });
      } else {
        setFormError(isApiError(err) ? err.message : '가입하지 못했습니다');
      }
    }
  }

  return (
    <AuthLayout
      title="Life OS 시작하기"
      subtitle="가입하면 나만의 개인 공간이 만들어집니다."
      footer={
        <>
          이미 계정이 있나요?{' '}
          <Link href={`/login${params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : ''}`} className="font-medium text-accent hover:underline">
            로그인
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <Field label="이름" error={errors.displayName}>{(p) => <Input {...p} name="displayName" autoComplete="name" required autoFocus />}</Field>
        <Field label="이메일" error={errors.email}>{(p) => <Input {...p} name="email" type="email" autoComplete="email" required />}</Field>
        <Field label="비밀번호" hint="10자 이상" error={errors.password}>
          {(p) => <Input {...p} name="password" type="password" autoComplete="new-password" required minLength={10} />}
        </Field>
        {formError && (
          <p className="rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" loading={pending} className="mt-2">
          가입하기
        </Button>
      </form>
    </AuthLayout>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
