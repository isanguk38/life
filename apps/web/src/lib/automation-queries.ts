'use client';

import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import type {
  AutomationDefinition,
  AutomationDryRunDto,
  AutomationRuleDto,
  AutomationRunDetailDto,
  AutomationRunDto,
  NotificationListDto,
} from '@life-os/contracts';
import { api } from './api';
import { qk } from './queries';

/** Phase 4 쿼리: 자동화 규칙·실행 이력, 앱 안 알림 */
export const ak = {
  rules: (ws: string) => ['automation', ws, 'rules'] as const,
  runs: (ws: string, ruleId?: string) => ['automation', ws, 'runs', ruleId ?? 'all'] as const,
  run: (ws: string, id: string) => ['automation', ws, 'run', id] as const,
  all: (ws: string) => ['automation', ws] as const,
  notifications: (ws: string) => ['notifications', ws] as const,
};

/** 만들 때 보내는 정의 (서버가 기본값을 채운다) */
export type DefinitionInput = Omit<AutomationDefinition, 'version'> & { version?: 1 };

function useInvalidate(ws: string) {
  const qc = useQueryClient();
  return (...keys: QueryKey[]) => {
    for (const key of [...keys, qk.activity(ws)]) void qc.invalidateQueries({ queryKey: key });
  };
}

/** 최근 실행이 대기·실행 중인 규칙이 있으면 2초마다 새로 읽는다 */
export const useAutomations = (ws: string, enabled = true) =>
  useQuery({
    queryKey: ak.rules(ws),
    queryFn: () => api<AutomationRuleDto[]>(`/workspaces/${ws}/automations`),
    enabled,
    refetchInterval: (q) => (q.state.data?.some((r) => r.lastRun?.status === 'PENDING' || r.lastRun?.status === 'RUNNING') ? 2000 : false),
  });

/** 실행 중·대기 중인 실행이 있으면 2초마다 새로 읽는다 (워커가 곧 처리) */
export const useAutomationRuns = (ws: string, opts: { ruleId?: string; limit?: number; enabled?: boolean } = {}) =>
  useQuery({
    queryKey: [...ak.runs(ws, opts.ruleId), opts.limit ?? 50],
    queryFn: () => api<AutomationRunDto[]>(`/workspaces/${ws}/automations/runs?limit=${opts.limit ?? 50}${opts.ruleId ? `&ruleId=${opts.ruleId}` : ''}`),
    enabled: opts.enabled ?? true,
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'PENDING' || r.status === 'RUNNING') ? 2000 : false),
  });

/** 실행 상세. 끝나면(성공·실패·건너뜀) 규칙 목록과 알림을 새로 읽는다 (알림 액션 결과를 바로 보이게) */
export function useAutomationRun(ws: string, id: string | null) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ak.run(ws, id ?? ''),
    queryFn: () => api<AutomationRunDetailDto>(`/workspaces/${ws}/automations/runs/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'PENDING' || q.state.data.status === 'RUNNING') ? 1500 : false),
  });
  const status = query.data?.status;
  useEffect(() => {
    if (!status || status === 'PENDING' || status === 'RUNNING') return;
    void qc.invalidateQueries({ queryKey: ak.rules(ws) });
    void qc.invalidateQueries({ queryKey: ak.notifications(ws) });
  }, [status, qc, ws]);
  return query;
}

export function useAutomationMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(ak.all(ws));
  return {
    save: useMutation({
      mutationFn: (input: { id?: string; version?: number; name?: string; enabled?: boolean; definition?: DefinitionInput }) => {
        const { id, ...body } = input;
        return id
          ? api<AutomationRuleDto>(`/workspaces/${ws}/automations/${id}`, { method: 'PATCH', body })
          : api<AutomationRuleDto>(`/workspaces/${ws}/automations`, { method: 'POST', body });
      },
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/automations/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    runNow: useMutation({
      mutationFn: (id: string) => api<AutomationRunDto>(`/workspaces/${ws}/automations/${id}/run`, { method: 'POST' }),
      onSuccess: done,
    }),
    retry: useMutation({
      mutationFn: (runId: string) => api<AutomationRunDetailDto>(`/workspaces/${ws}/automations/runs/${runId}/retry`, { method: 'POST' }),
      onSuccess: done,
    }),
    dryRun: useMutation({
      mutationFn: (definition: DefinitionInput) => api<AutomationDryRunDto>(`/workspaces/${ws}/automations/dry-run`, { method: 'POST', body: { definition } }),
    }),
  };
}

/* ───────────── 알림 ───────────── */

/** 30초마다, 그리고 창으로 돌아올 때 새로 읽는다 (Web Push는 Phase 5) */
export const useNotifications = (ws: string) =>
  useQuery({
    queryKey: ak.notifications(ws),
    queryFn: () => api<NotificationListDto>(`/workspaces/${ws}/notifications?limit=30`),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

export function useNotificationMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ak.notifications(ws) });
  return {
    read: useMutation({ mutationFn: (id: string) => api(`/workspaces/${ws}/notifications/${id}/read`, { method: 'POST' }), onSuccess: done }),
    readAll: useMutation({ mutationFn: () => api(`/workspaces/${ws}/notifications/read-all`, { method: 'POST' }), onSuccess: done }),
  };
}
