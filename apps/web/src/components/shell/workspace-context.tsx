'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { can, type MeDto, type Permission, type WorkspaceDto, type WorkspaceModuleDto } from '@life-os/contracts';

export interface WorkspaceContextValue {
  me: MeDto;
  workspace: WorkspaceDto;
  /** 화면용 모듈 목록: 공개 범위 밖(볼 수 없는) 모듈은 꺼진 것으로 취급한다 → 메뉴·위젯·연동에서 자동으로 빠진다 */
  modules: WorkspaceModuleDto[];
  /** 서버 그대로의 목록 (모듈 관리·모듈 페이지에서 '볼 수 없음' 안내용) */
  allModules: WorkspaceModuleDto[];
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
    modules: modules.map((m) => (m.visible ? m : { ...m, enabled: false })),
    allModules: modules,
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
