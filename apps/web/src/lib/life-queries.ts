'use client';

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  CaptureDeviceDto,
  CaptureDto,
  CaptureEnrollmentDto,
  MerchantCategoryDto,
  CreateCategoryInput,
  CreateFinanceAccountInput,
  CreateFoodBatchInput,
  CreateItemInput,
  CreateMovementInput,
  CreateShoppingItemInput,
  CreateSpaceInput,
  CreateTransactionInput,
  FinanceAccountDto,
  FinanceSummaryDto,
  FoodBatchDto,
  FoodStorage,
  ItemDto,
  ItemKind,
  ItemPageDto,
  MovementDto,
  PurchaseResultDto,
  PurchaseShoppingItemInput,
  ShoppingItemDto,
  SpaceDto,
  StoredFileDto,
  TransactionCategoryDto,
  TransactionDto,
  TransactionKind,
  TransactionPageDto,
  UpdateFinanceAccountInput,
  UpdateFoodBatchInput,
  UpdateItemInput,
  UpdateShoppingItemInput,
  UpdateSpaceInput,
  UpdateTransactionInput,
  UseFoodBatchInput,
} from '@life-os/contracts';
import { api } from './api';
import { qk } from './queries';

/**
 * Phase 2 생활 모듈 쿼리. 키는 [모듈, workspaceId, ...]로 두어 모듈 단위 무효화가 쉽게 한다.
 * 모듈 간 연동(장보기 구매 → 재고·냉장고·재정)이 있으므로 변경 후 관련 모듈 키를 함께 무효화한다.
 */
export const lk = {
  finance: (ws: string) => ['finance', ws] as const,
  summary: (ws: string, month: string) => ['finance', ws, 'summary', month] as const,
  accounts: (ws: string) => ['finance', ws, 'accounts'] as const,
  categories: (ws: string) => ['finance', ws, 'categories'] as const,
  transactions: (ws: string, filter: object) => ['finance', ws, 'transactions', filter] as const,
  merchants: (ws: string) => ['finance', ws, 'merchants'] as const,
  captureDevices: (ws: string) => ['finance', ws, 'capture', 'devices'] as const,
  captureLog: (ws: string) => ['finance', ws, 'capture', 'log'] as const,
  spaces: (ws: string) => ['space', ws] as const,
  inventory: (ws: string) => ['inventory', ws] as const,
  items: (ws: string, filter: object) => ['inventory', ws, 'items', filter] as const,
  item: (ws: string, id: string) => ['inventory', ws, 'item', id] as const,
  movements: (ws: string, id: string) => ['inventory', ws, 'movements', id] as const,
  food: (ws: string) => ['food', ws] as const,
  batches: (ws: string, status: 'ACTIVE' | 'CLOSED') => ['food', ws, status] as const,
  shopping: (ws: string) => ['shopping', ws] as const,
};

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};

function useInvalidate(ws: string) {
  const qc = useQueryClient();
  return (...keys: QueryKey[]) => {
    for (const key of [...keys, qk.activity(ws)]) void qc.invalidateQueries({ queryKey: key });
  };
}

/* ───────────── Finance ───────────── */

export const useFinanceSummary = (ws: string, month: string) =>
  useQuery({
    queryKey: lk.summary(ws, month),
    queryFn: () => api<FinanceSummaryDto>(`/workspaces/${ws}/finance/summary${qs({ month })}`),
    placeholderData: keepPreviousData,
  });
export const useAccounts = (ws: string) =>
  useQuery({ queryKey: lk.accounts(ws), queryFn: () => api<FinanceAccountDto[]>(`/workspaces/${ws}/finance/accounts`) });
export const useCategories = (ws: string, enabled = true) =>
  useQuery({ queryKey: lk.categories(ws), queryFn: () => api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/categories`), enabled });

export const useTransactions = (ws: string, filter: { month?: string; kind?: TransactionKind; categoryId?: string; review?: 'PENDING' }) =>
  useInfiniteQuery({
    queryKey: lk.transactions(ws, filter),
    queryFn: ({ pageParam }) =>
      api<TransactionPageDto>(`/workspaces/${ws}/finance/transactions${qs({ ...filter, limit: 30, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useMerchants = (ws: string) =>
  useQuery({ queryKey: lk.merchants(ws), queryFn: () => api<MerchantCategoryDto[]>(`/workspaces/${ws}/finance/merchants`) });

/* 결제 알림 수집 기기 (Phase 2.5) */
export const useCaptureDevices = (ws: string) =>
  useQuery({ queryKey: lk.captureDevices(ws), queryFn: () => api<CaptureDeviceDto[]>(`/workspaces/${ws}/finance/capture/devices`) });
export const useCaptureLog = (ws: string, enabled = true) =>
  useQuery({ queryKey: lk.captureLog(ws), queryFn: () => api<CaptureDto[]>(`/workspaces/${ws}/finance/capture/notifications?limit=50`), enabled });

export function useCaptureMutations(ws: string) {
  const qc = useQueryClient();
  return {
    createCode: useMutation({
      mutationFn: () => api<CaptureEnrollmentDto>(`/workspaces/${ws}/finance/capture/enrollments`, { method: 'POST' }),
    }),
    revoke: useMutation({
      mutationFn: (id: string) => api<CaptureDeviceDto[]>(`/workspaces/${ws}/finance/capture/devices/${id}`, { method: 'DELETE' }),
      onSuccess: (devices) => qc.setQueryData(lk.captureDevices(ws), devices),
    }),
  };
}

export function useSaveTransaction(ws: string) {
  const invalidate = useInvalidate(ws);
  return useMutation({
    mutationFn: ({ id, ...input }: (CreateTransactionInput | UpdateTransactionInput) & { id?: string }) =>
      id
        ? api<TransactionDto>(`/workspaces/${ws}/finance/transactions/${id}`, { method: 'PATCH', body: input })
        : api<TransactionDto>(`/workspaces/${ws}/finance/transactions`, { method: 'POST', body: input }),
    onSuccess: () => invalidate(lk.finance(ws)),
  });
}

export function useDeleteTransaction(ws: string) {
  const invalidate = useInvalidate(ws);
  return useMutation({
    mutationFn: (id: string) => api(`/workspaces/${ws}/finance/transactions/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidate(lk.finance(ws)),
  });
}

export function useDeleteAccount(ws: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidate(ws);
  return useMutation({
    mutationFn: (id: string) => api<FinanceAccountDto[]>(`/workspaces/${ws}/finance/accounts/${id}`, { method: 'DELETE' }),
    onSuccess: (accounts) => {
      qc.setQueryData(lk.accounts(ws), accounts);
      invalidate(lk.finance(ws));
    },
  });
}

export function useSaveAccount(ws: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidate(ws);
  return useMutation({
    mutationFn: ({ id, ...input }: (CreateFinanceAccountInput | UpdateFinanceAccountInput) & { id?: string }) =>
      id
        ? api<FinanceAccountDto[]>(`/workspaces/${ws}/finance/accounts/${id}`, { method: 'PATCH', body: input })
        : api<FinanceAccountDto[]>(`/workspaces/${ws}/finance/accounts`, { method: 'POST', body: input }),
    onSuccess: (accounts) => {
      qc.setQueryData(lk.accounts(ws), accounts);
      invalidate(lk.finance(ws));
    },
  });
}

export function useCategoryMutations(ws: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidate(ws);
  const done = (cats: TransactionCategoryDto[]) => {
    qc.setQueryData(lk.categories(ws), cats);
    invalidate(lk.finance(ws));
  };
  return {
    create: useMutation({
      mutationFn: (input: CreateCategoryInput) =>
        api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/categories`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) =>
        api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/categories/${id}`, { method: 'PATCH', body: { name } }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/categories/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    setBudget: useMutation({
      mutationFn: ({ categoryId, amount }: { categoryId: string; amount: number | null }) =>
        amount === null
          ? api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/budgets/${categoryId}`, { method: 'DELETE' })
          : api<TransactionCategoryDto[]>(`/workspaces/${ws}/finance/budgets/${categoryId}`, { method: 'PUT', body: { amount } }),
      onSuccess: done,
    }),
  };
}

/* ───────────── Space ───────────── */

export const useSpaces = (ws: string, enabled = true) =>
  useQuery({ queryKey: lk.spaces(ws), queryFn: () => api<SpaceDto[]>(`/workspaces/${ws}/spaces`), enabled });

export function useSpaceMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(lk.spaces(ws), lk.inventory(ws));
  return {
    create: useMutation({
      mutationFn: (input: CreateSpaceInput) => api<SpaceDto>(`/workspaces/${ws}/spaces`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateSpaceInput & { id: string }) =>
        api<SpaceDto>(`/workspaces/${ws}/spaces/${id}`, { method: 'PATCH', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/spaces/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/* ───────────── Inventory ───────────── */

export interface ItemFilter {
  q?: string;
  kind?: ItemKind;
  spaceId?: string;
  lowStock?: boolean;
}

export const useItems = (ws: string, filter: ItemFilter, enabled = true) =>
  useInfiniteQuery({
    queryKey: lk.items(ws, filter),
    queryFn: ({ pageParam }) => api<ItemPageDto>(`/workspaces/${ws}/items${qs({ ...filter, limit: 50, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });

export const useItem = (ws: string, id: string | null) =>
  useQuery({ queryKey: lk.item(ws, id ?? ''), queryFn: () => api<ItemDto>(`/workspaces/${ws}/items/${id}`), enabled: !!id });
export const useMovements = (ws: string, id: string | null) =>
  useQuery({ queryKey: lk.movements(ws, id ?? ''), queryFn: () => api<MovementDto[]>(`/workspaces/${ws}/items/${id}/movements`), enabled: !!id });

export function useItemMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(lk.inventory(ws), lk.food(ws), lk.shopping(ws));
  return {
    create: useMutation({
      mutationFn: (input: CreateItemInput) => api<ItemDto>(`/workspaces/${ws}/items`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateItemInput & { id: string }) =>
        api<ItemDto>(`/workspaces/${ws}/items/${id}`, { method: 'PATCH', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/items/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    move: useMutation({
      mutationFn: ({ id, ...input }: CreateMovementInput & { id: string }) =>
        api<ItemDto>(`/workspaces/${ws}/items/${id}/movements`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
  };
}

export function useUploadImage(ws: string) {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api<StoredFileDto>(`/workspaces/${ws}/files?purpose=item_image`, { method: 'POST', body: form });
    },
  });
}

export const fileUrl = (ws: string, fileId: string) => `/api/v1/workspaces/${ws}/files/${fileId}/content`;

/* ───────────── Food ───────────── */

export const useFoodBatches = (ws: string, status: 'ACTIVE' | 'CLOSED' = 'ACTIVE', enabled = true) =>
  useQuery({ queryKey: lk.batches(ws, status), queryFn: () => api<FoodBatchDto[]>(`/workspaces/${ws}/food/batches${qs({ status })}`), enabled });

export function useFoodMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  const done = () => invalidate(lk.food(ws), lk.inventory(ws));
  return {
    create: useMutation({
      mutationFn: (input: CreateFoodBatchInput) => api<FoodBatchDto>(`/workspaces/${ws}/food/batches`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateFoodBatchInput & { id: string }) =>
        api<FoodBatchDto>(`/workspaces/${ws}/food/batches/${id}`, { method: 'PATCH', body: input }),
      onSuccess: done,
    }),
    use: useMutation({
      mutationFn: ({ id, ...input }: UseFoodBatchInput & { id: string }) =>
        api<FoodBatchDto>(`/workspaces/${ws}/food/batches/${id}/use`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
  };
}

/* ───────────── Shopping ───────────── */

export const useShoppingItems = (ws: string, enabled = true) =>
  useQuery({ queryKey: lk.shopping(ws), queryFn: () => api<ShoppingItemDto[]>(`/workspaces/${ws}/shopping/items`), enabled });

export function useShoppingMutations(ws: string) {
  const invalidate = useInvalidate(ws);
  // 구매·취소는 재고·냉장고·재정까지 바꾼다
  const done = () => invalidate(lk.shopping(ws), lk.inventory(ws), lk.food(ws), lk.finance(ws));
  return {
    create: useMutation({
      mutationFn: (input: CreateShoppingItemInput) => api<ShoppingItemDto>(`/workspaces/${ws}/shopping/items`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateShoppingItemInput & { id: string }) =>
        api<ShoppingItemDto>(`/workspaces/${ws}/shopping/items/${id}`, { method: 'PATCH', body: input }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/workspaces/${ws}/shopping/items/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
    purchase: useMutation({
      mutationFn: ({ id, ...input }: PurchaseShoppingItemInput & { id: string }) =>
        api<PurchaseResultDto>(`/workspaces/${ws}/shopping/items/${id}/purchase`, { method: 'POST', body: input }),
      onSuccess: done,
    }),
    revert: useMutation({
      mutationFn: (id: string) => api<PurchaseResultDto>(`/workspaces/${ws}/shopping/items/${id}/revert`, { method: 'POST' }),
      onSuccess: done,
    }),
  };
}

export type { FoodStorage };
