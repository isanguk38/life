'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { can, type MeDto, type Permission, type WorkspaceDto, type WorkspaceModuleDto } from '@life-os/contracts';

export interface WorkspaceContextValue {
  me: MeDto;
  workspace: WorkspaceDto;
  modules: WorkspaceModuleDto[];
  /** 현재 역할로 이 권한을 가지고 있는지 (화면 표시용 — 서버가 최종 검증) */
  can: (permission: Permission) => boolean;
  base: string;
}

const Ctx = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  me,
  workspace,
  modules,
  children,
}: {
  me: MeDto;
  workspace: WorkspaceDto;
  modules: WorkspaceModuleDto[];
  children: ReactNode;
}) {
  const value: WorkspaceContextValue = {
    me,
    workspace,
    modules,
    can: (p) => can(workspace.myRole, p),
    base: `/w/${workspace.id}`,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspaceContext must be used inside WorkspaceProvider');
  return v;
}
