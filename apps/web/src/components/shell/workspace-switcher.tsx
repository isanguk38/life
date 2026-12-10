'use client';

import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { WORKSPACE_TYPE_LABEL, type WorkspaceDto } from '@life-os/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/menu';
import { isApiError } from '@/lib/api';
import { useCreateWorkspace, useWorkspaces } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useWorkspaceContext } from './workspace-context';

function WorkspaceMark({ ws, className }: { ws: Pick<WorkspaceDto, 'name' | 'type'>; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-[12px] font-semibold',
        ws.type === 'PERSONAL' ? 'bg-accent text-accent-fg' : 'bg-surface-3 text-fg',
        className,
      )}
      aria-hidden
    >
      {ws.name.trim().charAt(0)}
    </span>
  );
}

export function WorkspaceSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const { workspace } = useWorkspaceContext();
  const { data: workspaces = [] } = useWorkspaces();
  const router = useRouter();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            'flex w-full items-center gap-2 rounded-md p-1.5 text-left hover:bg-surface-3 data-[state=open]:bg-surface-3',
            collapsed && 'justify-center',
          )}
          aria-label="공간 전환"
        >
          <WorkspaceMark ws={workspace} />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-5">{workspace.name}</span>
                <span className="block truncate text-[11px] leading-4 text-fg-subtle">{WORKSPACE_TYPE_LABEL[workspace.type]}</span>
              </span>
              <ChevronsUpDown className="size-4 text-fg-subtle" aria-hidden />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64">
          <DropdownMenuLabel>내 공간</DropdownMenuLabel>
          {workspaces.map((ws) => (
            <DropdownMenuItem key={ws.id} onSelect={() => router.push(`/w/${ws.id}`)}>
              <WorkspaceMark ws={ws} className="size-6 text-[11px]" />
              <span className="min-w-0 flex-1 truncate">{ws.name}</span>
              {ws.id === workspace.id && <Check className="!text-accent" aria-label="현재 공간" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Plus /> 새 공유 공간 만들기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

export function CreateWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const create = useCreateWorkspace();
  const router = useRouter();
  const [error, setError] = useState<string>();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="새 공유 공간" description="가족이나 동거인과 함께 쓰는 공간을 만듭니다. 개인 재정·건강 기록은 자동으로 공유되지 않습니다.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            setError(undefined);
            create.mutate(
              { name: String(form.get('name') ?? ''), type: form.get('type') as 'FAMILY' | 'HOUSEMATE' | 'CUSTOM' },
              {
                onSuccess: (ws) => {
                  onOpenChange(false);
                  toast.success(`'${ws.name}' 공간을 만들었습니다`);
                  router.push(`/w/${ws.id}`);
                },
                onError: (err) => setError(isApiError(err) ? (err.fieldErrors().name ?? err.message) : '만들지 못했습니다'),
              },
            );
          }}
        >
          <Field label="공간 이름" error={error}>{(p) => <Input {...p} name="name" placeholder="예: 우리 집" maxLength={40} required autoFocus />}</Field>
          <Field label="유형">
            {(p) => (
              <Select {...p} name="type" defaultValue="FAMILY">
                <option value="FAMILY">가족 공간</option>
                <option value="HOUSEMATE">동거인 공간</option>
                <option value="CUSTOM">사용자 정의 공간</option>
              </Select>
            )}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              취소
            </Button>
            <Button type="submit" loading={create.isPending}>
              만들기
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
