'use client';

import { Copy, Link2, Trash2, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  canChangeMemberRole,
  canInviteWithRole,
  canRemoveMember,
  ROLE_LABEL,
  WORKSPACE_TYPE_LABEL,
  type CreatedInvitationDto,
  type WorkspaceRole,
} from '@life-os/contracts';
import { Section } from '@/components/section';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { CreateWorkspaceDialog } from '@/components/shell/workspace-switcher';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Avatar, Badge, Skeleton } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { isApiError } from '@/lib/api';
import {
  useCreateInvitation,
  useDeleteWorkspace,
  useInvitations,
  useMembers,
  useRemoveMember,
  useRevokeInvitation,
  useUpdateMember,
  useUpdateWorkspace,
} from '@/lib/queries';
import { formatDateTime, timezones } from '@/lib/utils';

const errMsg = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

function GeneralSection() {
  const { workspace, can } = useWorkspaceContext();
  const update = useUpdateWorkspace(workspace.id);
  const disabled = !can('workspace.manage');
  return (
    <Section title="일반" description={disabled ? '관리자 이상만 변경할 수 있습니다.' : '공간 이름과 기준 시간대입니다. 공유 일정과 알림 시각의 기준이 됩니다.'}>
      <form
        key={workspace.version}
        className="flex max-w-md flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          update.mutate(
            { name: String(form.get('name')), timezone: String(form.get('timezone')), version: workspace.version },
            { onSuccess: () => toast.success('공간 설정을 저장했습니다'), onError: (err) => toast.error(errMsg(err, '저장하지 못했습니다')) },
          );
        }}
      >
        <Field label="이름">{(p) => <Input {...p} name="name" defaultValue={workspace.name} maxLength={40} disabled={disabled} required />}</Field>
        <Field label="유형">{(p) => <Input {...p} value={WORKSPACE_TYPE_LABEL[workspace.type]} disabled readOnly />}</Field>
        <Field label="시간대">
          {(p) => (
            <Select {...p} name="timezone" defaultValue={workspace.timezone} disabled={disabled}>
              {timezones().map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {!disabled && (
          <div>
            <Button type="submit" loading={update.isPending}>
              저장
            </Button>
          </div>
        )}
      </form>
    </Section>
  );
}

function MembersSection() {
  const { workspace, me } = useWorkspaceContext();
  const { data, isLoading, error, refetch } = useMembers(workspace.id);
  const updateMember = useUpdateMember(workspace.id);
  const removeMember = useRemoveMember(workspace.id);
  const actor = { userId: me.id, role: workspace.myRole };

  return (
    <Section title="멤버" description="역할에 따라 할 수 있는 일이 달라집니다. 개인 재정·건강 기록은 공유되지 않습니다.">
      {isLoading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data?.map((m) => {
            const target = { userId: m.userId, role: m.role };
            const changeable = (['ADMIN', 'MEMBER', 'VIEWER'] as WorkspaceRole[]).filter((r) => r === m.role || canChangeMemberRole(actor, target, r).allowed);
            const canChange = changeable.length > 1;
            const removable = m.userId !== me.id && canRemoveMember(actor, target).allowed;
            return (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 py-3" data-member={m.email}>
                <Avatar name={m.displayName} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.displayName} {m.userId === me.id && <span className="font-normal text-fg-subtle">(나)</span>}
                  </p>
                  <p className="truncate text-[12px] text-fg-subtle">{m.email}</p>
                </div>
                {canChange ? (
                  <Select
                    aria-label={`${m.displayName} 역할`}
                    className="h-8 w-28 text-[13px]"
                    value={m.role}
                    disabled={updateMember.isPending}
                    onChange={(e) =>
                      updateMember.mutate(
                        { userId: m.userId, role: e.target.value as WorkspaceRole },
                        { onSuccess: () => toast.success('역할을 변경했습니다'), onError: (err) => toast.error(errMsg(err, '변경하지 못했습니다')) },
                      )
                    }
                  >
                    {changeable.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Badge tone={m.role === 'OWNER' ? 'accent' : 'neutral'}>{ROLE_LABEL[m.role]}</Badge>
                )}
                {removable && (
                  <Button
                    variant="danger-ghost"
                    size="icon-sm"
                    aria-label={`${m.displayName} 내보내기`}
                    onClick={() => {
                      if (!confirm(`${m.displayName}님을 이 공간에서 내보낼까요?`)) return;
                      removeMember.mutate(m.userId, { onSuccess: () => toast.success('멤버를 내보냈습니다'), onError: (err) => toast.error(errMsg(err, '내보내지 못했습니다')) });
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function InvitationsSection() {
  const { workspace, can } = useWorkspaceContext();
  const manage = can('invitations.manage');
  const personal = workspace.type === 'PERSONAL';
  const { data, isLoading } = useInvitations(workspace.id, manage && !personal);
  const create = useCreateInvitation(workspace.id);
  const revoke = useRevokeInvitation(workspace.id);
  const [created, setCreated] = useState<CreatedInvitationDto | null>(null);
  const [newSpace, setNewSpace] = useState(false);
  const roles = (['ADMIN', 'MEMBER', 'VIEWER'] as const).filter((r) => canInviteWithRole(workspace.myRole, r));

  if (personal) {
    return (
      <Section title="초대" description="개인 공간은 나만 사용합니다.">
        <EmptyState
          icon={Users}
          title="함께 쓰려면 공유 공간을 만드세요"
          description="가족·동거인 공간을 만들면 초대 링크로 다른 사람을 초대할 수 있습니다."
          action={<Button size="sm" onClick={() => setNewSpace(true)}>새 공유 공간 만들기</Button>}
          className="items-start px-0 py-0 text-left"
        />
        <CreateWorkspaceDialog open={newSpace} onOpenChange={setNewSpace} />
      </Section>
    );
  }
  if (!manage) return null;

  const link = created ? `${window.location.origin}/invite/${created.token}` : '';

  return (
    <Section title="초대" description="링크를 받은 사람이 로그인 후 수락하면 지정한 역할로 참여합니다. 링크는 생성 직후 한 번만 표시됩니다.">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          create.mutate(
            { role: form.get('role') as 'ADMIN' | 'MEMBER' | 'VIEWER', maxUses: Number(form.get('maxUses')), expiresInHours: Number(form.get('expires')) },
            { onSuccess: setCreated, onError: (err) => toast.error(errMsg(err, '초대 링크를 만들지 못했습니다')) },
          );
        }}
      >
        <Field label="역할">
          {(p) => (
            <Select {...p} name="role" defaultValue={roles.includes('MEMBER') ? 'MEMBER' : roles[0]} className="w-32">
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="사용 횟수">
          {(p) => (
            <Select {...p} name="maxUses" defaultValue="1" className="w-24">
              {[1, 2, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n}회
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="만료">
          {(p) => (
            <Select {...p} name="expires" defaultValue="72" className="w-28">
              <option value="24">1일</option>
              <option value="72">3일</option>
              <option value="168">7일</option>
            </Select>
          )}
        </Field>
        <Button type="submit" loading={create.isPending}>
          <Link2 /> 링크 만들기
        </Button>
      </form>

      <h3 className="mb-1 mt-6 text-caption text-fg-subtle">유효한 초대</h3>
      {isLoading ? (
        <Skeleton className="h-12" />
      ) : !data?.length ? (
        <p className="text-[13px] text-fg-muted">유효한 초대 링크가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data.map((inv) => (
            <li key={inv.id} className="flex items-center gap-3 py-2.5 text-[13px]">
              <Badge>{ROLE_LABEL[inv.role]}</Badge>
              <span className="flex-1 text-fg-muted tabular">
                {inv.usedCount}/{inv.maxUses}회 사용 · {formatDateTime(inv.expiresAt)} 만료
              </span>
              <Button variant="ghost" size="sm" onClick={() => revoke.mutate(inv.id, { onSuccess: () => toast.success('초대를 취소했습니다') })}>
                취소
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!created} onOpenChange={(v) => !v && setCreated(null)}>
        {created && (
          <DialogContent title="초대 링크가 만들어졌습니다" description="이 창을 닫으면 링크를 다시 볼 수 없습니다. 지금 복사해 전달하세요.">
            <div className="flex gap-2">
              <Input value={link} readOnly aria-label="초대 링크" onFocus={(e) => e.currentTarget.select()} data-testid="invite-link" />
              <Button
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  toast.success('링크를 복사했습니다');
                }}
              >
                <Copy /> 복사
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </Section>
  );
}

function DangerSection() {
  const { workspace, me } = useWorkspaceContext();
  const router = useRouter();
  const del = useDeleteWorkspace(workspace.id);
  const leave = useRemoveMember(workspace.id);
  if (workspace.type === 'PERSONAL') return null;

  if (workspace.myRole === 'OWNER') {
    return (
      <Section title="공간 삭제" description="공간과 그 안의 모든 데이터가 영구 삭제됩니다. 되돌릴 수 없습니다.">
        <Button
          variant="danger"
          loading={del.isPending}
          onClick={() => {
            const typed = prompt(`삭제하려면 공간 이름 "${workspace.name}"을 입력하세요.`);
            if (typed !== workspace.name) return;
            del.mutate(undefined, {
              onSuccess: () => {
                toast.success('공간을 삭제했습니다');
                router.replace('/');
              },
              onError: (err) => toast.error(errMsg(err, '삭제하지 못했습니다')),
            });
          }}
        >
          공간 삭제
        </Button>
      </Section>
    );
  }
  return (
    <Section title="공간 나가기" description="나가면 이 공간의 데이터에 더 이상 접근할 수 없습니다. 다시 참여하려면 새 초대가 필요합니다.">
      <Button
        variant="danger-ghost"
        loading={leave.isPending}
        onClick={() => {
          if (!confirm(`'${workspace.name}' 공간에서 나갈까요?`)) return;
          leave.mutate(me.id, { onSuccess: () => router.replace('/'), onError: (err) => toast.error(errMsg(err, '나가지 못했습니다')) });
        }}
      >
        공간 나가기
      </Button>
    </Section>
  );
}

export default function WorkspaceSettingsPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-title mb-2">공간 설정</h1>
      <GeneralSection />
      <MembersSection />
      <InvitationsSection />
      <DangerSection />
    </div>
  );
}
