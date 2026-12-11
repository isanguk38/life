'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateQrInput,
  FamilyOverviewDto,
  MemberDto,
  PushConfigDto,
  PushSubscriptionDto,
  PushSubscriptionInput,
  QrCodeDto,
  QrResolveDto,
  QrTargetType,
  SetModuleVisibilityInput,
  TransferOwnershipInput,
  WorkspaceModuleDto,
} from '@life-os/contracts';
import { api } from './api';
import { qk } from './queries';

/** Phase 5 Shared Life 조회·변경 (소유권 이전, 공개 범위, 가족, QR, 휴대폰 알림) */
export const sk = {
  family: (ws: string) => ['family', ws] as const,
  qr: (ws: string) => ['qr', ws] as const,
  qrFor: (ws: string, type: QrTargetType, id: string) => ['qr', ws, type, id] as const,
  push: ['push'] as const,
};

export function useTransferOwnership(ws: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TransferOwnershipInput) => api<MemberDto[]>(`/workspaces/${ws}/ownership`, { method: 'POST', body: input }),
    onSuccess: (members) => {
      qc.setQueryData(qk.members(ws), members);
      // 내 역할이 바뀌었으므로 공간·모듈·목록을 다시 불러온다
      void qc.invalidateQueries({ queryKey: qk.workspace(ws) });
      void qc.invalidateQueries({ queryKey: qk.workspaces });
      void qc.invalidateQueries({ queryKey: qk.modules(ws) });
      void qc.invalidateQueries({ queryKey: qk.activity(ws) });
    },
  });
}

export function useSetModuleVisibility(ws: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...input }: SetModuleVisibilityInput & { key: string }) =>
      api<WorkspaceModuleDto[]>(`/workspaces/${ws}/modules/${key}/visibility`, { method: 'PATCH', body: input }),
    onSuccess: (modules) => {
      qc.setQueryData(qk.modules(ws), modules);
      void qc.invalidateQueries({ queryKey: qk.activity(ws) });
    },
  });
}

export const useFamily = (ws: string) =>
  useQuery({ queryKey: sk.family(ws), queryFn: () => api<FamilyOverviewDto>(`/workspaces/${ws}/family`), enabled: !!ws });

export const useQrCodes = (ws: string) => useQuery({ queryKey: sk.qr(ws), queryFn: () => api<QrCodeDto[]>(`/workspaces/${ws}/qr`), enabled: !!ws });

export function useQrMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: sk.qr(ws) });
    void qc.invalidateQueries({ queryKey: qk.activity(ws) });
  };
  return {
    create: useMutation({ mutationFn: (input: CreateQrInput) => api<QrCodeDto>(`/workspaces/${ws}/qr`, { method: 'POST', body: input }), onSuccess: done }),
    revoke: useMutation({ mutationFn: (id: string) => api<{ ok: true }>(`/workspaces/${ws}/qr/${id}`, { method: 'DELETE' }), onSuccess: done }),
  };
}

export const openQr = (code: string) => api<QrResolveDto>(`/qr/${encodeURIComponent(code)}/open`, { method: 'POST' });

export type PushState = PushConfigDto & { subscriptions: PushSubscriptionDto[] };

export const usePush = () => useQuery({ queryKey: sk.push, queryFn: () => api<PushState>('/me/push') });

export function usePushMutations() {
  const qc = useQueryClient();
  const set = (subs: PushSubscriptionDto[]) => qc.setQueryData<PushState>(sk.push, (prev) => (prev ? { ...prev, subscriptions: subs } : prev));
  return {
    subscribe: useMutation({
      mutationFn: (input: PushSubscriptionInput) => api<PushSubscriptionDto[]>('/me/push/subscriptions', { method: 'POST', body: input }),
      onSuccess: set,
    }),
    unsubscribe: useMutation({
      mutationFn: (endpoint: string) => api<PushSubscriptionDto[]>('/me/push/subscriptions/remove', { method: 'POST', body: { endpoint } }),
      onSuccess: set,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<PushSubscriptionDto[]>(`/me/push/subscriptions/${id}`, { method: 'DELETE' }), onSuccess: set }),
    test: useMutation({ mutationFn: () => api<{ sent: number; failed: number }>('/me/push/test', { method: 'POST' }) }),
  };
}
