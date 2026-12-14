'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CustomFieldInput,
  CustomModuleDto,
  CustomRecordDto,
  DocumentCategory,
  DocumentDetailDto,
  DocumentDto,
  HealthMetric,
  HealthRecordDto,
  HealthSummaryDto,
  LayoutShape,
  ModuleTemplateDto,
  SpaceLayoutDto,
  VehicleDetailDto,
  VehicleDto,
  VehicleFuel,
  VehicleLogDto,
  VehicleLogKind,
} from '@life-os/contracts';
import { api } from './api';
import { qk } from './queries';

/** Phase 6 Advanced Modules 조회·변경. 쿼리 키 첫 요소는 모듈 키 (실시간 동기화가 모듈 단위로 갱신) */
export const ak = {
  health: (ws: string) => ['health', ws] as const,
  healthSummary: (ws: string, userId: string | null, days: number) => ['health', ws, 'summary', userId, days] as const,
  healthRecords: (ws: string, userId: string | null, metric: HealthMetric | null) => ['health', ws, 'records', userId, metric] as const,
  healthSharers: (ws: string) => ['health', ws, 'sharers'] as const,
  vehicles: (ws: string) => ['vehicle', ws] as const,
  vehicle: (ws: string, id: string) => ['vehicle', ws, id] as const,
  documents: (ws: string) => ['documents', ws] as const,
  document: (ws: string, id: string) => ['documents', ws, id] as const,
  layout: (ws: string, spaceId: string) => ['space', ws, 'layout', spaceId] as const,
  custom: (ws: string) => ['custom', ws] as const,
  customRecords: (ws: string, moduleId: string, q: string) => ['custom', ws, 'records', moduleId, q] as const,
  templates: (mine: boolean, q: string) => ['templates', mine, q] as const,
};

/* ───────── 건강 ───────── */

export const useHealthSummary = (ws: string, userId: string | null, days = 30) =>
  useQuery({
    queryKey: ak.healthSummary(ws, userId, days),
    queryFn: () => api<HealthSummaryDto>(`/workspaces/${ws}/health/summary?days=${days}${userId ? `&userId=${userId}` : ''}`),
  });

export const useHealthRecords = (ws: string, userId: string | null, metric: HealthMetric | null) =>
  useQuery({
    queryKey: ak.healthRecords(ws, userId, metric),
    queryFn: () =>
      api<HealthRecordDto[]>(`/workspaces/${ws}/health/records?limit=60${userId ? `&userId=${userId}` : ''}${metric ? `&metric=${metric}` : ''}`),
  });

export const useHealthSharers = (ws: string) =>
  useQuery({ queryKey: ak.healthSharers(ws), queryFn: () => api<{ userId: string; name: string }[]>(`/workspaces/${ws}/health/sharers`) });

export interface HealthRecordInput {
  metric: HealthMetric;
  value: number;
  recordedOn: string;
  activity?: string | null;
  note?: string | null;
  shared: boolean;
}

export function useHealthMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ak.health(ws) });
  return {
    create: useMutation({ mutationFn: (input: HealthRecordInput) => api<HealthRecordDto>(`/workspaces/${ws}/health/records`, { method: 'POST', body: input }), onSuccess: done }),
    share: useMutation({
      mutationFn: ({ id, shared }: { id: string; shared: boolean }) => api<HealthRecordDto>(`/workspaces/${ws}/health/records/${id}`, { method: 'PATCH', body: { shared } }),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/workspaces/${ws}/health/records/${id}`, { method: 'DELETE' }), onSuccess: done }),
  };
}

/* ───────── 자동차 ───────── */

export const useVehicles = (ws: string, archived = false) =>
  useQuery({ queryKey: [...ak.vehicles(ws), { archived }], queryFn: () => api<VehicleDto[]>(`/workspaces/${ws}/vehicles?archived=${archived}`) });

export const useVehicle = (ws: string, id: string | null) =>
  useQuery({ queryKey: ak.vehicle(ws, id ?? ''), queryFn: () => api<VehicleDetailDto>(`/workspaces/${ws}/vehicles/${id}`), enabled: !!id });

export interface VehicleInput {
  id?: string;
  name?: string;
  plate?: string | null;
  fuel?: VehicleFuel;
  odometer?: number;
  inspectionDueOn?: string | null;
  insuranceDueOn?: string | null;
  archived?: boolean;
}
export interface VehicleLogInput {
  kind: VehicleLogKind;
  loggedOn: string;
  odometer: number | null;
  cost: number | null;
  fuelAmount: number | null;
  fullTank: boolean;
  note: string | null;
}

export function useVehicleMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ak.vehicles(ws) });
    void qc.invalidateQueries({ queryKey: ['finance', ws] });
    void qc.invalidateQueries({ queryKey: ['maintenance', ws] });
    void qc.invalidateQueries({ queryKey: qk.activity(ws) });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: VehicleInput) =>
        id ? api<VehicleDto>(`/workspaces/${ws}/vehicles/${id}`, { method: 'PATCH', body: input }) : api<VehicleDto>(`/workspaces/${ws}/vehicles`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/workspaces/${ws}/vehicles/${id}`, { method: 'DELETE' }), onSuccess: done }),
    addLog: useMutation({
      mutationFn: ({ vehicleId, ...input }: VehicleLogInput & { vehicleId: string }) => api<VehicleLogDto>(`/workspaces/${ws}/vehicles/${vehicleId}/logs`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    removeLog: useMutation({
      mutationFn: ({ vehicleId, logId }: { vehicleId: string; logId: string }) => api<void>(`/workspaces/${ws}/vehicles/${vehicleId}/logs/${logId}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    addMaintenance: useMutation({
      mutationFn: ({ vehicleId, ...input }: { vehicleId: string; name: string; intervalUnit: 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'; intervalCount: number }) =>
        api<{ id: string; title: string }>(`/workspaces/${ws}/vehicles/${vehicleId}/maintenance`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
  };
}

/* ───────── 문서 ───────── */

export const useDocuments = (ws: string, filter: { category: DocumentCategory | null; q: string; archived: boolean }) =>
  useQuery({
    queryKey: [...ak.documents(ws), filter],
    queryFn: () => {
      const p = new URLSearchParams({ archived: String(filter.archived) });
      if (filter.category) p.set('category', filter.category);
      if (filter.q) p.set('q', filter.q);
      return api<DocumentDto[]>(`/workspaces/${ws}/documents?${p}`);
    },
  });

export const useDocument = (ws: string, id: string | null) =>
  useQuery({ queryKey: ak.document(ws, id ?? ''), queryFn: () => api<DocumentDetailDto>(`/workspaces/${ws}/documents/${id}`), enabled: !!id });

export interface DocumentInput {
  id?: string;
  title?: string;
  category?: DocumentCategory;
  expiresOn?: string | null;
  notes?: string | null;
  archived?: boolean;
}

export function useDocumentMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ak.documents(ws) });
    void qc.invalidateQueries({ queryKey: qk.activity(ws) });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: DocumentInput) =>
        id ? api<DocumentDto>(`/workspaces/${ws}/documents/${id}`, { method: 'PATCH', body: input }) : api<DocumentDto>(`/workspaces/${ws}/documents`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    upload: useMutation({
      mutationFn: ({ id, file }: { id: string; file: File }) => {
        const form = new FormData();
        form.append('file', file);
        return api<DocumentDto>(`/workspaces/${ws}/documents/${id}/versions`, { method: 'POST', body: form });
      },
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/workspaces/${ws}/documents/${id}`, { method: 'DELETE' }), onSuccess: done }),
  };
}

/* ───────── 배치도 ───────── */

export const useSpaceLayout = (ws: string, spaceId: string, enabled = true) =>
  useQuery({ queryKey: ak.layout(ws, spaceId), queryFn: () => api<SpaceLayoutDto>(`/workspaces/${ws}/spaces/${spaceId}/layout`), enabled });

export function useSaveLayout(ws: string, spaceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { width: number; height: number; shapes: LayoutShape[]; version: number }) =>
      api<SpaceLayoutDto>(`/workspaces/${ws}/spaces/${spaceId}/layout`, { method: 'PUT', body: input }),
    onSuccess: (data) => qc.setQueryData(ak.layout(ws, spaceId), data),
  });
}

/* ───────── 나만의 모듈·템플릿 ───────── */

export const useCustomModules = (ws: string) => useQuery({ queryKey: ak.custom(ws), queryFn: () => api<CustomModuleDto[]>(`/workspaces/${ws}/custom/modules`) });

export const useCustomRecords = (ws: string, moduleId: string | null, q: string) =>
  useQuery({
    queryKey: ak.customRecords(ws, moduleId ?? '', q),
    queryFn: () => api<CustomRecordDto[]>(`/workspaces/${ws}/custom/modules/${moduleId}/records${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    enabled: !!moduleId,
  });

export function useCustomMutations(ws: string) {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ak.custom(ws) });
    void qc.invalidateQueries({ queryKey: ['templates'] });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, ...input }: { id?: string; name?: string; description?: string | null; icon?: string; fields?: CustomFieldInput[]; archived?: boolean; version?: number }) =>
        id
          ? api<CustomModuleDto>(`/workspaces/${ws}/custom/modules/${id}`, { method: 'PATCH', body: input })
          : api<CustomModuleDto>(`/workspaces/${ws}/custom/modules`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/workspaces/${ws}/custom/modules/${id}`, { method: 'DELETE' }), onSuccess: done }),
    saveRecord: useMutation({
      mutationFn: ({ moduleId, id, data }: { moduleId: string; id?: string; data: Record<string, unknown> }) =>
        id
          ? api<CustomRecordDto>(`/workspaces/${ws}/custom/modules/${moduleId}/records/${id}`, { method: 'PATCH', body: { data } })
          : api<CustomRecordDto>(`/workspaces/${ws}/custom/modules/${moduleId}/records`, { method: 'POST', body: { data } }),
      onSuccess: done,
    }),
    removeRecord: useMutation({
      mutationFn: ({ moduleId, id }: { moduleId: string; id: string }) => api<void>(`/workspaces/${ws}/custom/modules/${moduleId}/records/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    publish: useMutation({
      mutationFn: (input: { moduleId: string; description?: string | null }) => api<ModuleTemplateDto>(`/workspaces/${ws}/custom/templates`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    unpublish: useMutation({ mutationFn: (templateId: string) => api<void>(`/templates/${templateId}`, { method: 'DELETE' }), onSuccess: done }),
    install: useMutation({
      mutationFn: ({ templateId, name }: { templateId: string; name?: string }) =>
        api<CustomModuleDto>(`/workspaces/${ws}/custom/templates/${templateId}/install`, { method: 'POST', body: name ? { name } : {} }),
      onSuccess: done,
    }),
  };
}

export const useTemplates = (mine: boolean, q: string) =>
  useQuery({ queryKey: ak.templates(mine, q), queryFn: () => api<ModuleTemplateDto[]>(`/templates?mine=${mine}${q ? `&q=${encodeURIComponent(q)}` : ''}`) });
