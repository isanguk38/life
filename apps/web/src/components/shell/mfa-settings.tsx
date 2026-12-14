'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { MfaRecoveryCodesDto, MfaSetupDto, MfaStatusDto } from '@life-os/contracts';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { Badge, Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { QrImage } from '@/modules/qr/qr-image';
import { api, isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

const KEY = ['me', 'mfa'] as const;
const errMsg = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

/** 복구 코드는 한 번만 보여 준다. 저장했다고 누르기 전까지 화면에 남는다 */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n');
  return (
    <div className="flex max-w-md flex-col gap-3 rounded-md border border-border bg-surface p-4">
      <p className="text-sm font-medium">복구 코드</p>
      <p className="text-[13px] text-fg-muted">
        휴대폰을 잃어버렸을 때 인증 앱 대신 쓸 수 있습니다. 코드마다 한 번만 쓸 수 있고, 지금 이 화면에서만 볼 수 있습니다. 안전한 곳에 저장하세요.
      </p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm tabular" aria-label="복구 코드 목록">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            navigator.clipboard
              .writeText(text)
              .then(() => toast.success('복구 코드를 복사했습니다'))
              .catch(() => toast.error('복사하지 못했습니다. 직접 적어 두세요'))
          }
        >
          복사
        </Button>
        <Button size="sm" onClick={onDone}>
          저장했습니다
        </Button>
      </div>
    </div>
  );
}

function SetupFlow({ onCancel, onEnabled }: { onCancel: () => void; onEnabled: (codes: string[]) => void }) {
  const [setup, setSetup] = useState<MfaSetupDto | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get('password'));
    setPending(true);
    setError(undefined);
    try {
      setSetup(await api<MfaSetupDto>('/me/mfa/setup', { method: 'POST', body: { password } }));
    } catch (err) {
      setError(errMsg(err, '시작하지 못했습니다'));
    } finally {
      setPending(false);
    }
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code'));
    setPending(true);
    setError(undefined);
    try {
      const res = await api<MfaRecoveryCodesDto>('/me/mfa/enable', { method: 'POST', body: { code } });
      onEnabled(res.codes);
    } catch (err) {
      setError(isApiError(err) && err.code === 'VALIDATION_FAILED' ? '6자리 숫자를 입력하세요' : errMsg(err, '켜지 못했습니다'));
    } finally {
      setPending(false);
    }
  }

  if (!setup) {
    return (
      <form onSubmit={start} className="flex max-w-md flex-col gap-4">
        <Field label="비밀번호 확인" error={error}>
          {(p) => <Input {...p} name="password" type="password" autoComplete="current-password" required autoFocus />}
        </Field>
        <div className="flex gap-2">
          <Button type="submit" loading={pending}>
            다음
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            취소
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={confirm} className="flex max-w-md flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-fg-muted">
        <li>휴대폰 인증 앱(Google Authenticator, Microsoft Authenticator 등)을 엽니다.</li>
        <li>아래 QR을 찍거나, 키를 직접 입력합니다.</li>
        <li>앱에 나온 6자리 숫자를 입력합니다.</li>
      </ol>
      <QrImage text={setup.otpauthUrl} label="인증 앱 등록" className="size-44 rounded-sm bg-white p-1 [&_svg]:size-full" />
      <p className="break-all font-mono text-[13px] tabular" aria-label="직접 입력할 키">
        {setup.secret.match(/.{1,4}/g)?.join(' ')}
      </p>
      <Field label="앱에 나온 6자리" error={error}>
        {(p) => <Input {...p} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>
          켜기
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          취소
        </Button>
      </div>
    </form>
  );
}

/** 끄기·복구 코드 다시 만들기 공통 확인 폼 */
function ConfirmForm({
  submitLabel,
  danger,
  onSubmit,
  onCancel,
}: {
  submitLabel: string;
  danger?: boolean;
  onSubmit: (body: { password: string; code: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<{ password?: string; code?: string }>({});
  const [pending, setPending] = useState(false);
  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setPending(true);
        setErrors({});
        try {
          await onSubmit({ password: String(f.get('password')), code: String(f.get('code')) });
        } catch (err) {
          if (isApiError(err) && err.code === 'PASSWORD_INCORRECT') setErrors({ password: err.message });
          else if (isApiError(err) && (err.code === 'MFA_CODE_INVALID' || err.code === 'VALIDATION_FAILED')) setErrors({ code: '코드가 올바르지 않습니다' });
          else toast.error(errMsg(err, '처리하지 못했습니다'));
        } finally {
          setPending(false);
        }
      }}
    >
      <Field label="비밀번호" error={errors.password}>
        {(p) => <Input {...p} name="password" type="password" autoComplete="current-password" required autoFocus />}
      </Field>
      <Field label="인증 앱 6자리 또는 복구 코드" error={errors.code}>
        {(p) => <Input {...p} name="code" autoComplete="one-time-code" maxLength={20} required />}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          취소
        </Button>
      </div>
    </form>
  );
}

export function MfaSection() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<MfaStatusDto>('/me/mfa') });
  const [mode, setMode] = useState<'idle' | 'setup' | 'disable' | 'regenerate'>('idle');
  const [codes, setCodes] = useState<string[] | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: KEY });

  return (
    <Section
      title="2단계 인증"
      description="로그인할 때 비밀번호와 함께 휴대폰 인증 앱의 6자리 숫자를 확인합니다. 켜면 이 기기를 제외한 다른 기기는 로그아웃됩니다."
    >
      {isLoading ? (
        <Skeleton className="h-14" />
      ) : error || !data ? (
        <ErrorState message={error?.message ?? '불러오지 못했습니다'} onRetry={() => void refetch()} />
      ) : codes ? (
        <RecoveryCodes
          codes={codes}
          onDone={() => {
            setCodes(null);
            refresh();
          }}
        />
      ) : mode === 'setup' ? (
        <SetupFlow
          onCancel={() => setMode('idle')}
          onEnabled={(c) => {
            setMode('idle');
            setCodes(c);
            toast.success('2단계 인증을 켰습니다');
            refresh();
          }}
        />
      ) : mode === 'disable' ? (
        <ConfirmForm
          submitLabel="끄기"
          danger
          onCancel={() => setMode('idle')}
          onSubmit={async (body) => {
            await api('/me/mfa/disable', { method: 'POST', body });
            setMode('idle');
            toast.success('2단계 인증을 껐습니다');
            refresh();
          }}
        />
      ) : mode === 'regenerate' ? (
        <ConfirmForm
          submitLabel="새로 만들기"
          onCancel={() => setMode('idle')}
          onSubmit={async (body) => {
            const res = await api<MfaRecoveryCodesDto>('/me/mfa/recovery-codes', { method: 'POST', body });
            setMode('idle');
            setCodes(res.codes);
          }}
        />
      ) : data.enabled ? (
        <div className="flex flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="accent">켜짐</Badge>
            <span className="text-fg-muted tabular">{data.enabledAt && `${formatDateTime(data.enabledAt)}부터`}</span>
          </p>
          <p className="text-[13px] text-fg-muted tabular">
            남은 복구 코드 {data.recoveryCodesLeft}개{data.recoveryCodesLeft <= 2 && ' — 곧 다 쓰니 새로 만들어 두세요'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setMode('regenerate')}>
              복구 코드 새로 만들기
            </Button>
            <Button variant="danger-ghost" onClick={() => setMode('disable')}>
              끄기
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setMode('setup')}>
            2단계 인증 켜기
          </Button>
        </div>
      )}
    </Section>
  );
}
