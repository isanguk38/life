'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ROLE_LABEL, WORKSPACE_TYPE_LABEL, type InvitationPreviewDto } from '@life-os/contracts';
import { AuthLayout } from '@/components/auth-layout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { api, isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api<InvitationPreviewDto>(`/invitations/${token}`),
    retry: false,
  });

  if (preview.isLoading) {
    return (
      <AuthLayout title="초대 확인 중">
        <Skeleton className="h-24" />
      </AuthLayout>
    );
  }

  if (preview.error) {
    const err = preview.error;
    // 401은 Providers가 로그인 화면으로 보낸다 (next로 이 페이지 복귀)
    return (
      <AuthLayout title="초대를 사용할 수 없습니다" subtitle={isApiError(err) ? err.message : '초대 정보를 불러오지 못했습니다.'}>
        <Button asChild variant="secondary">
          <Link href="/">내 공간으로 이동</Link>
        </Button>
      </AuthLayout>
    );
  }

  const inv = preview.data!;
  return (
    <AuthLayout title={`'${inv.workspaceName}'에 초대되었습니다`} subtitle={`${WORKSPACE_TYPE_LABEL[inv.workspaceType]} · ${ROLE_LABEL[inv.role]} 역할로 참여합니다.`}>
      <p className="mb-6 text-[13px] text-fg-muted">초대 만료: {formatDateTime(inv.expiresAt)}</p>
      {acceptError && (
        <p className="mb-4 rounded-sm bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
          {acceptError}
        </p>
      )}
      {inv.alreadyMember ? (
        <Button asChild>
          <Link href="/">이미 참여한 공간입니다 · 이동</Link>
        </Button>
      ) : (
        <Button
          size="lg"
          className="w-full"
          loading={accepting}
          onClick={async () => {
            setAccepting(true);
            setAcceptError(null);
            try {
              const res = await api<{ workspaceId: string }>(`/invitations/${token}/accept`, { method: 'POST' });
              router.replace(`/w/${res.workspaceId}`);
            } catch (err) {
              setAcceptError(isApiError(err) ? err.message : '참여하지 못했습니다');
              setAccepting(false);
            }
          }}
        >
          참여하기
        </Button>
      )}
    </AuthLayout>
  );
}
