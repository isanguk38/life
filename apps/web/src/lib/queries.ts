'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActivityPageDto,
  CreatedInvitationDto,
  CreateInvitationInput,
  CreateWorkspaceInput,
  DashboardDto,
  InvitationDto,
  MeDto,
  MemberDto,
  SaveDashboardInput,
  SessionDto,
  SetModuleInput,
  SetModuleResultDto,
  UpdateMeInput,
  UpdateWorkspaceInput,
  WorkspaceDto,
  WorkspaceModuleDto,
  WorkspaceRole,
} from '@life-os/contracts';
import { api } from './api';

export const qk = {
  me: ['me'] as const,
  workspaces: ['workspaces'] as const,
  workspace: (id: string) => ['workspace', id] as const,
  modules: (id: string) => ['modules', id] as const,
  dashboard: (id: string) => ['dashboard', id] as const,
  activity: (id: string) => ['activity', id] as const,
  members: (id: string) => ['members', id] as const,
  invitations: (id: string) => ['invitations', id] as const,
  sessions: ['sessions'] as const,
};

/* ───────── 조회 ───────── */

export const useMe = () => useQuery({ queryKey: qk.me, queryFn: () => api<MeDto>('/me') });
export const useWorkspaces = () => useQuery({ queryKey: qk.workspaces, queryFn: () => api<WorkspaceDto[]>('/workspaces') });
export const useWorkspace = (id: string) =>
  useQuery({ queryKey: qk.workspace(id), queryFn: () => api<WorkspaceDto>(`/workspaces/${id}`), enabled: !!id });
export const useModules = (id: string) =>
  useQuery({ queryKey: qk.modules(id), queryFn: () => api<WorkspaceModuleDto[]>(`/workspaces/${id}/modules`), enabled: !!id });
export const useDashboard = (id: string) =>
  useQuery({ queryKey: qk.dashboard(id), queryFn: () => api<DashboardDto>(`/workspaces/${id}/dashboard`), enabled: !!id });
export const useActivity = (id: string, limit = 15) =>
  useQuery({ queryKey: qk.activity(id), queryFn: () => api<ActivityPageDto>(`/workspaces/${id}/activity?limit=${limit}`), enabled: !!id });
export const useMembers = (id: string) =>
  useQuery({ queryKey: qk.members(id), queryFn: () => api<MemberDto[]>(`/workspaces/${id}/members`), enabled: !!id });
export const useInvitations = (id: string, enabled: boolean) =>
  useQuery({ queryKey: qk.invitations(id), queryFn: () => api<InvitationDto[]>(`/workspaces/${id}/invitations`), enabled: !!id && enabled });
export const useSessions = () => useQuery({ queryKey: qk.sessions, queryFn: () => api<SessionDto[]>('/auth/sessions') });

/* ───────── 변경 ───────── */

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMeInput) => api<MeDto>('/me', { method: 'PATCH', body: input }),
    onSuccess: (me) => qc.setQueryData(qk.me, me),
  });
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateWorkspaceInput) => api<WorkspaceDto>('/workspaces', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaces }),
  });
}

export function useUpdateWorkspace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateWorkspaceInput) => api<WorkspaceDto>(`/workspaces/${id}`, { method: 'PATCH', body: input }),
    onSuccess: (ws) => {
      qc.setQueryData(qk.workspace(id), ws);
      void qc.invalidateQueries({ queryKey: qk.workspaces });
      void qc.invalidateQueries({ queryKey: qk.activity(id) });
    },
  });
}

export function useDeleteWorkspace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/workspaces/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaces }),
  });
}

export function useSetModule(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...input }: SetModuleInput & { key: string }) =>
      api<SetModuleResultDto>(`/workspaces/${id}/modules/${key}`, { method: 'PUT', body: input }),
    onSuccess: (result) => {
      qc.setQueryData(qk.modules(id), result.modules);
      void qc.invalidateQueries({ queryKey: qk.activity(id) });
    },
  });
}

export function useSaveDashboard(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveDashboardInput) => api<DashboardDto>(`/workspaces/${id}/dashboard`, { method: 'PUT', body: input }),
    onSuccess: (dash) => qc.setQueryData(qk.dashboard(id), dash),
  });
}

export function useUpdateMember(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: WorkspaceRole }) =>
      api<MemberDto[]>(`/workspaces/${id}/members/${userId}`, { method: 'PATCH', body: { role } }),
    onSuccess: (members) => {
      qc.setQueryData(qk.members(id), members);
      void qc.invalidateQueries({ queryKey: qk.activity(id) });
    },
  });
}

export function useRemoveMember(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api(`/workspaces/${id}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.members(id) });
      void qc.invalidateQueries({ queryKey: qk.workspace(id) });
      void qc.invalidateQueries({ queryKey: qk.activity(id) });
    },
  });
}

export function useCreateInvitation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInvitationInput) => api<CreatedInvitationDto>(`/workspaces/${id}/invitations`, { method: 'POST', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.invitations(id) });
      void qc.invalidateQueries({ queryKey: qk.activity(id) });
    },
  });
}

export function useRevokeInvitation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: string) => api(`/workspaces/${id}/invitations/${invitationId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.invitations(id) }),
  });
}

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => api(`/auth/sessions/${sessionId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.sessions }),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSettled: () => qc.clear(),
  });
}
