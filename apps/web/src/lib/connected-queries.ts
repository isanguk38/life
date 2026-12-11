'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  AgendaEntryDto,
  CalendarEventDto,
  CompleteMaintenanceInput,
  CompleteTaskResultDto,
  CreateCalendarEventInput,
  CreateLinkInput,
  CreateMaintenanceRuleInput,
  CreateSubscriptionInput,
  CreateTaskInput,
  EntityLinkDto,
  EntityRef,
  MaintenanceHistoryDto,
  MaintenanceRuleDto,
  SearchResultDto,
  SubscriptionDto,
  SubscriptionPaymentDto,
  SubscriptionSuggestionDto,
  SubscriptionSummaryDto,
  TaskDto,
  TaskQuery,
  UpdateCalendarEventInput,
  UpdateMaintenanceRuleInput,
  UpdateSubscriptionInput,
  UpdateTaskInput,
} from '@life-os/contracts';
import { api } from './api';
import { qk } from './queries';

/**
 * Phase 3 쿼리: 할 일, 일정, 유지보수, 구독, Life Graph 연결, 통합 검색.
 * 일정(agenda)은 할 일·유지보수·구독 날짜를 함께 보여주므로 그 모듈이 바뀌면 calendar 키도 무효화한다.
 */
export const ck = {
  tasks: (ws: string) => ['tasks', ws] as const,
  taskList: (ws: string, q: Partial<TaskQuery>) => ['tasks', ws, q] as const,
  calendar: (ws: string) => ['calendar', ws] as const,
  agenda: (ws: string, from: string, to: string) => ['calendar', ws, 'agenda', from, to] as const,
  maintenance: (ws: string) => ['maintenance', ws] as const,
  maintenanceHistory: (ws: string, id: string) => ['maintenance', ws, 'history', id] as const,
  subscriptions: (ws: string) => ['subscription', ws] as const,
  links: (ws: string, ref: EntityRef) => ['links', ws, ref.type, ref.id] as const,
  search: (ws: string, q: string) => ['search', ws, q] as const,
};

function useInvalidate(ws: string) {
  const qc = useQueryClient();
  return (...keys: QueryKey[]) => {
    for (const key of [...keys, qk.activity(ws)]) void qc.invalidateQueries({ queryKey: key });
  };
}

/* ───────────── 할 일 ───────────── */

export const useTasks = (ws: string, q: Partial<TaskQuery>, enabled = true) =>
  useQuery({
    queryKey: ck.taskList(ws, q),
    queryFn: () => api<TaskDto[]>(`/workspaces/${ws}/tasks?view=${q.view ?? 'open'}&assignee=${q.assignee ?? 'all'}`),
    enabled,
  });

export function useTaskMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(ck.tasks(ws), ck.calendar(ws));
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: (CreateTaskInput | UpdateTaskInput) & { id?: string }) =>
        id ? api<TaskDto>(`/workspaces/${ws}/tasks/${id}`, { method: 'PATCH', body: input }) : api<TaskDto>(`/workspaces/${ws}/tasks`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    complete: useMutation({
      mutationFn: (id: string) => api<CompleteTaskResultDto>(`/workspaces/${ws}/tasks/${id}/complete`, { method: 'POST' }),
      onSuccess: done,
    }),
    reopen: useMutation({
      mutationFn: (id: string) => api<TaskDto>(`/workspaces/${ws}/tasks/${id}/reopen`, { method: 'POST' }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/tasks/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/* ───────────── 일정 ───────────── */

export const useAgenda = (ws: string, from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: ck.agenda(ws, from, to),
    queryFn: () => api<AgendaEntryDto[]>(`/workspaces/${ws}/calendar/agenda?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useCalendarEvent = (ws: string, id: string | null) =>
  useQuery({ queryKey: [...ck.calendar(ws), 'event', id], queryFn: () => api<CalendarEventDto>(`/workspaces/${ws}/calendar/events/${id}`), enabled: !!id });

export function useCalendarMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(ck.calendar(ws));
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: (CreateCalendarEventInput | UpdateCalendarEventInput) & { id?: string }) =>
        id
          ? api<CalendarEventDto>(`/workspaces/${ws}/calendar/events/${id}`, { method: 'PATCH', body: input })
          : api<CalendarEventDto>(`/workspaces/${ws}/calendar/events`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/calendar/events/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/* ───────────── 유지보수 ───────────── */

export const useMaintenance = (ws: string, enabled = true) =>
  useQuery({ queryKey: ck.maintenance(ws), queryFn: () => api<MaintenanceRuleDto[]>(`/workspaces/${ws}/maintenance?archived=true`), enabled });

export const useMaintenanceHistory = (ws: string, id: string | null) =>
  useQuery({ queryKey: ck.maintenanceHistory(ws, id ?? ''), queryFn: () => api<MaintenanceHistoryDto[]>(`/workspaces/${ws}/maintenance/${id}/history`), enabled: !!id });

export function useMaintenanceMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(ck.maintenance(ws), ck.calendar(ws));
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: (CreateMaintenanceRuleInput | UpdateMaintenanceRuleInput) & { id?: string }) =>
        id
          ? api<MaintenanceRuleDto>(`/workspaces/${ws}/maintenance/${id}`, { method: 'PATCH', body: input })
          : api<MaintenanceRuleDto>(`/workspaces/${ws}/maintenance`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    complete: useMutation({
      mutationFn: ({ id, ...input }: CompleteMaintenanceInput & { id: string }) =>
        api<MaintenanceRuleDto>(`/workspaces/${ws}/maintenance/${id}/complete`, { method: 'POST', body: input }),
      // 비용을 넣으면 재정 지출도 생긴다
      onSuccess: () => invalidate(ck.maintenance(ws), ck.calendar(ws), ['finance', ws]),
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/maintenance/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/* ───────────── 구독 ───────────── */

export const useSubscriptions = (ws: string, enabled = true) =>
  useQuery({ queryKey: [...ck.subscriptions(ws), 'list'], queryFn: () => api<SubscriptionDto[]>(`/workspaces/${ws}/subscriptions`), enabled });
export const useSubscriptionSummary = (ws: string, enabled = true) =>
  useQuery({ queryKey: [...ck.subscriptions(ws), 'summary'], queryFn: () => api<SubscriptionSummaryDto>(`/workspaces/${ws}/subscriptions/summary`), enabled });
export const useSubscriptionSuggestions = (ws: string, enabled = true) =>
  useQuery({
    queryKey: [...ck.subscriptions(ws), 'suggestions'],
    queryFn: () => api<SubscriptionSuggestionDto[]>(`/workspaces/${ws}/subscriptions/suggestions`),
    enabled,
  });
export const useSubscriptionPayments = (ws: string, id: string | null) =>
  useQuery({
    queryKey: [...ck.subscriptions(ws), 'payments', id],
    queryFn: () => api<SubscriptionPaymentDto[]>(`/workspaces/${ws}/subscriptions/${id}/payments`),
    enabled: !!id,
  });

export function useSubscriptionMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(ck.subscriptions(ws), ck.calendar(ws));
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: (CreateSubscriptionInput | UpdateSubscriptionInput) & { id?: string }) =>
        id
          ? api<SubscriptionDto>(`/workspaces/${ws}/subscriptions/${id}`, { method: 'PATCH', body: input })
          : api<SubscriptionDto>(`/workspaces/${ws}/subscriptions`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/subscriptions/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/* ───────────── Life Graph·검색 ───────────── */

export const useLinks = (ws: string, ref: EntityRef | null) =>
  useQuery({
    queryKey: ref ? ck.links(ws, ref) : ['links', ws, 'none'],
    queryFn: () => api<EntityLinkDto[]>(`/workspaces/${ws}/links?type=${ref!.type}&id=${ref!.id}`),
    enabled: !!ref,
  });

export function useLinkMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  return {
    create: useMutation({
      mutationFn: (input: CreateLinkInput) => api<EntityLinkDto[]>(`/workspaces/${ws}/links`, { method: 'POST', body: input }),
      onSuccess: () => invalidate(['links', ws]),
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/links/${id}`, { method: 'DELETE' }),
      onSuccess: () => invalidate(['links', ws]),
    }),
  };
}

export const useSearch = (ws: string, q: string) =>
  useQuery({
    queryKey: ck.search(ws, q),
    queryFn: () => api<SearchResultDto>(`/workspaces/${ws}/search?q=${encodeURIComponent(q)}&limit=5`),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
