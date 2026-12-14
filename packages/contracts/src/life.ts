import { z } from 'zod';

/**
 * Phase 2 생활 모듈 계약: finance, space, inventory, food, shopping, files.
 * 금액은 항상 최소 화폐 단위 정수(KRW는 원 단위)로 주고받는다. 부동소수점 금지.
 */

/* ───────────── 공통 ───────────── */

/** 날짜 (YYYY-MM-DD, Workspace 시간대 기준) */
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '날짜 형식은 YYYY-MM-DD 입니다')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), {
    message: '존재하지 않는 날짜입니다',
  });
/** 월 (YYYY-MM) */
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '월 형식은 YYYY-MM 입니다');

/** 최소 화폐 단위 금액. 1조 원 미만 (Number 안전 범위 안에서 합계 계산 가능) */
export const MAX_AMOUNT = 999_999_999_999;
export const amountSchema = z.number().int('금액은 정수여야 합니다').positive('금액은 0보다 커야 합니다').max(MAX_AMOUNT);
export const quantitySchema = z.number().int('수량은 정수여야 합니다').min(1, '수량은 1 이상이어야 합니다').max(100_000);
export const unitSchema = z.string().trim().min(1).max(10);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s.length ? s : null))
    .nullable()
    .optional();

export const listLimitSchema = z.coerce.number().int().min(1).max(100).default(50);

/* ───────────── Finance ───────────── */

export const ReviewStatuses = ['CONFIRMED', 'PENDING'] as const;
export type ReviewStatus = (typeof ReviewStatuses)[number];

/** 카테고리를 정한 방법 (Phase 4.5 자동 분류) */
export const CategorySources = ['MANUAL', 'MEMORY', 'DICTIONARY', 'MODEL'] as const;
export type CategorySource = (typeof CategorySources)[number];
export const CATEGORY_SOURCE_LABEL: Record<CategorySource, string> = {
  MANUAL: '직접 고름',
  MEMORY: '전에 고른 값',
  DICTIONARY: '브랜드 사전',
  MODEL: 'AI 분류',
};

export const TransactionKinds = ['INCOME', 'EXPENSE'] as const;
export const transactionKindSchema = z.enum(TransactionKinds);
export type TransactionKind = z.infer<typeof transactionKindSchema>;
export const TRANSACTION_KIND_LABEL: Record<TransactionKind, string> = { INCOME: '수입', EXPENSE: '지출' };

export const FinanceAccountTypes = ['CASH', 'BANK', 'CARD', 'OTHER'] as const;
export const financeAccountTypeSchema = z.enum(FinanceAccountTypes);
export type FinanceAccountType = z.infer<typeof financeAccountTypeSchema>;
export const FINANCE_ACCOUNT_TYPE_LABEL: Record<FinanceAccountType, string> = {
  CASH: '현금',
  BANK: '은행',
  CARD: '카드',
  OTHER: '기타',
};

/** 재정 모듈 첫 사용 시 만들어지는 기본 카테고리 */
export const DEFAULT_TRANSACTION_CATEGORIES: Record<TransactionKind, string[]> = {
  EXPENSE: ['식비', '장보기', '생활용품', '주거·관리비', '교통', '통신', '의료', '문화·여가', '기타'],
  INCOME: ['급여', '용돈', '기타 수입'],
};

export const createFinanceAccountSchema = z.object({
  name: z.string().trim().min(1, '이름을 입력하세요').max(40),
  type: financeAccountTypeSchema,
});
export type CreateFinanceAccountInput = z.input<typeof createFinanceAccountSchema>;

export const updateFinanceAccountSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  type: financeAccountTypeSchema.optional(),
  archived: z.boolean().optional(),
});
export type UpdateFinanceAccountInput = z.infer<typeof updateFinanceAccountSchema>;

export interface FinanceAccountDto {
  id: string;
  name: string;
  type: FinanceAccountType;
  currency: string;
  archived: boolean;
}

export const createCategorySchema = z.object({
  kind: transactionKindSchema,
  name: z.string().trim().min(1, '이름을 입력하세요').max(30),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export const updateCategorySchema = z.object({ name: z.string().trim().min(1).max(30) });
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export interface TransactionCategoryDto {
  id: string;
  kind: TransactionKind;
  name: string;
  /** 지출 카테고리의 월 예산 (없으면 null) */
  budget: number | null;
}

export const createTransactionSchema = z.object({
  kind: transactionKindSchema,
  amount: amountSchema,
  occurredOn: dateSchema,
  accountId: z.string().uuid().nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  memo: optionalText(200),
  /** 결제한 곳 (가맹점) */
  merchant: optionalText(60),
});
export type CreateTransactionInput = z.input<typeof createTransactionSchema>;

export const updateTransactionSchema = createTransactionSchema.partial().extend({
  /** 결제 알림으로 등록된 '확인 전' 거래를 확인 완료로 바꾼다 */
  confirm: z.literal(true).optional(),
});
export type UpdateTransactionInput = z.input<typeof updateTransactionSchema>;

export const transactionQuerySchema = z.object({
  month: monthSchema.optional(),
  kind: transactionKindSchema.optional(),
  categoryId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  /** PENDING: 확인 전 거래만 (월 무관) */
  review: z.enum(['PENDING']).optional(),
  limit: listLimitSchema,
  cursor: z.string().max(200).optional(),
});
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;

export interface TransactionDto {
  id: string;
  kind: TransactionKind;
  amount: number;
  currency: string;
  occurredOn: string;
  accountId: string | null;
  accountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  memo: string | null;
  merchant: string | null;
  reviewStatus: ReviewStatus;
  /** 카테고리를 정한 방법 (자동 분류면 MEMORY·DICTIONARY·MODEL) */
  categorySource: CategorySource | null;
  /** 자동 분류 확신도 0~100 */
  categoryConfidence: number | null;
  /** 결제 알림으로 만든 거래의 원본 정보 */
  capture: { appName: string; text: string; isCancel: boolean; possibleDuplicate: boolean } | null;
  /** 다른 모듈이 만든 거래면 출처 (예: shopping_item, notification). shopping_item은 해당 모듈에서만 취소 가능 */
  sourceType: string | null;
  sourceId: string | null;
  voided: boolean;
  createdAt: string;
}

export interface TransactionPageDto {
  items: TransactionDto[];
  nextCursor: string | null;
}

export const setBudgetSchema = z.object({ amount: amountSchema });
export type SetBudgetInput = z.infer<typeof setBudgetSchema>;

export const financeSummaryQuerySchema = z.object({ month: monthSchema.optional() });
export type FinanceSummaryQuery = z.infer<typeof financeSummaryQuerySchema>;

export interface FinanceSummaryDto {
  month: string;
  currency: string;
  income: number;
  expense: number;
  net: number;
  previousMonthExpense: number;
  /** 지출 카테고리별 합계와 예산 (지출이나 예산이 있는 카테고리만) */
  byCategory: { categoryId: string | null; name: string; expense: number; budget: number | null }[];
  /** 이번 달 계정(카드·통장)별 수입·지출 합계. 잔액은 관리하지 않는다 (거래가 있는 계정만) */
  byAccount: { accountId: string; income: number; expense: number }[];
  totalBudget: number;
  /** 확인 전 거래 수 (월 무관) */
  pendingReviewCount: number;
}

/* ───────────── Space ───────────── */

export const SpaceKinds = ['HOME', 'ROOM', 'FURNITURE', 'CONTAINER', 'OTHER'] as const;
export const spaceKindSchema = z.enum(SpaceKinds);
export type SpaceKind = z.infer<typeof spaceKindSchema>;
export const SPACE_KIND_LABEL: Record<SpaceKind, string> = {
  HOME: '집',
  ROOM: '방',
  FURNITURE: '가구·수납장',
  CONTAINER: '서랍·상자',
  OTHER: '기타',
};
/** 공간 계층 최대 깊이 (집 > 방 > 수납장 > 서랍 > 상자 > 칸) */
export const MAX_SPACE_DEPTH = 6;

export const createSpaceSchema = z.object({
  name: z.string().trim().min(1, '이름을 입력하세요').max(40),
  kind: spaceKindSchema.default('OTHER'),
  parentId: z.string().uuid().nullable().optional(),
});
export type CreateSpaceInput = z.input<typeof createSpaceSchema>;

export const updateSpaceSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  kind: spaceKindSchema.optional(),
  /** 이동. null이면 최상위로 */
  parentId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});
export type UpdateSpaceInput = z.infer<typeof updateSpaceSchema>;

export interface SpaceDto {
  id: string;
  parentId: string | null;
  name: string;
  kind: SpaceKind;
  sortOrder: number;
}

/* ───────────── Inventory ───────────── */

export const ItemKinds = ['ASSET', 'CONSUMABLE', 'FOOD'] as const;
export const itemKindSchema = z.enum(ItemKinds);
export type ItemKind = z.infer<typeof itemKindSchema>;
export const ITEM_KIND_LABEL: Record<ItemKind, string> = { ASSET: '물건·자산', CONSUMABLE: '소모품', FOOD: '식재료' };

export const MovementReasons = ['STOCK_IN', 'CONSUME', 'DISCARD', 'ADJUST', 'PURCHASE', 'PURCHASE_REVERT'] as const;
export const movementReasonSchema = z.enum(MovementReasons);
export type MovementReason = z.infer<typeof movementReasonSchema>;
export const MOVEMENT_REASON_LABEL: Record<MovementReason, string> = {
  STOCK_IN: '입고',
  CONSUME: '사용',
  DISCARD: '폐기',
  ADJUST: '수량 조정',
  PURCHASE: '장보기 구매',
  PURCHASE_REVERT: '구매 취소',
};
/** 사용자가 직접 기록할 수 있는 사유 (PURCHASE*는 장보기 모듈만) */
export const manualMovementReasonSchema = z.enum(['STOCK_IN', 'CONSUME', 'DISCARD', 'ADJUST']);

const itemFields = {
  name: z.string().trim().min(1, '이름을 입력하세요').max(60),
  category: optionalText(30),
  spaceId: z.string().uuid().nullable().optional(),
  unit: unitSchema.optional(),
  minQuantity: z.number().int().min(0).max(100_000).nullable().optional(),
  purchasedOn: dateSchema.nullable().optional(),
  purchasePrice: amountSchema.nullable().optional(),
  warrantyUntil: dateSchema.nullable().optional(),
  memo: optionalText(500),
  imageFileId: z.string().uuid().nullable().optional(),
};

export const createItemSchema = z.object({
  ...itemFields,
  /** FOOD는 냉장고 모듈에서 만든다 */
  kind: z.enum(['ASSET', 'CONSUMABLE']),
  /** 처음 수량 (입고 movement로 기록) */
  quantity: z.number().int().min(0).max(100_000).default(1),
});
export type CreateItemInput = z.input<typeof createItemSchema>;

export const updateItemSchema = z.object({ ...itemFields, name: itemFields.name.optional(), version: z.number().int().min(0) });
export type UpdateItemInput = z.input<typeof updateItemSchema>;

export const itemQuerySchema = z.object({
  q: z.string().trim().max(60).optional(),
  kind: itemKindSchema.optional(),
  spaceId: z.string().uuid().optional(),
  lowStock: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: listLimitSchema,
  cursor: z.string().max(200).optional(),
});
export type ItemQuery = z.infer<typeof itemQuerySchema>;

export interface ItemDto {
  id: string;
  name: string;
  kind: ItemKind;
  category: string | null;
  spaceId: string | null;
  spaceName: string | null;
  quantity: number;
  unit: string;
  minQuantity: number | null;
  lowStock: boolean;
  purchasedOn: string | null;
  purchasePrice: number | null;
  currency: string | null;
  warrantyUntil: string | null;
  memo: string | null;
  imageFileId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ItemPageDto {
  items: ItemDto[];
  nextCursor: string | null;
}

export const createMovementSchema = z
  .object({
    reason: manualMovementReasonSchema,
    /** STOCK_IN은 양수, CONSUME·DISCARD는 음수, ADJUST는 0이 아닌 값 */
    delta: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, '변동량은 0이 될 수 없습니다'),
    note: optionalText(200),
  })
  .refine((v) => (v.reason === 'STOCK_IN' ? v.delta > 0 : v.reason === 'ADJUST' ? true : v.delta < 0), {
    message: '사유와 변동 방향이 맞지 않습니다 (입고는 +, 사용·폐기는 −)',
    path: ['delta'],
  });
export type CreateMovementInput = z.input<typeof createMovementSchema>;

export interface MovementDto {
  id: string;
  delta: number;
  quantityAfter: number;
  reason: MovementReason;
  note: string | null;
  sourceType: string | null;
  actorName: string | null;
  createdAt: string;
}

/* ───────────── Food ───────────── */

export const FoodStorages = ['FRIDGE', 'FREEZER', 'PANTRY'] as const;
export const foodStorageSchema = z.enum(FoodStorages);
export type FoodStorage = z.infer<typeof foodStorageSchema>;
export const FOOD_STORAGE_LABEL: Record<FoodStorage, string> = { FRIDGE: '냉장', FREEZER: '냉동', PANTRY: '실온' };

export const FoodBatchStatuses = ['ACTIVE', 'CONSUMED', 'DISCARDED'] as const;
export const foodBatchStatusSchema = z.enum(FoodBatchStatuses);
export type FoodBatchStatus = z.infer<typeof foodBatchStatusSchema>;

export const createFoodBatchSchema = z
  .object({
    /** 기존 식재료 물건에 배치 추가 */
    itemId: z.string().uuid().optional(),
    /** 새 식재료 (itemId가 없을 때) */
    name: z.string().trim().min(1).max(60).optional(),
    unit: unitSchema.optional(),
    category: optionalText(30),
    quantity: quantitySchema,
    storage: foodStorageSchema,
    expiresOn: dateSchema.nullable().optional(),
    openedOn: dateSchema.nullable().optional(),
  })
  .refine((v) => Boolean(v.itemId) !== Boolean(v.name), { message: '기존 식재료를 고르거나 새 이름을 입력하세요', path: ['name'] });
export type CreateFoodBatchInput = z.input<typeof createFoodBatchSchema>;

export const updateFoodBatchSchema = z.object({
  storage: foodStorageSchema.optional(),
  expiresOn: dateSchema.nullable().optional(),
  openedOn: dateSchema.nullable().optional(),
});
export type UpdateFoodBatchInput = z.infer<typeof updateFoodBatchSchema>;

export const useFoodBatchSchema = z.object({
  quantity: quantitySchema,
  /** true면 폐기, false면 소비 */
  discard: z.boolean().default(false),
});
export type UseFoodBatchInput = z.input<typeof useFoodBatchSchema>;

export const foodBatchQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'CLOSED']).default('ACTIVE'),
  storage: foodStorageSchema.optional(),
});
export type FoodBatchQuery = z.infer<typeof foodBatchQuerySchema>;

export interface FoodBatchDto {
  id: string;
  itemId: string;
  name: string;
  unit: string;
  category: string | null;
  initialQuantity: number;
  quantity: number;
  discardedQuantity: number;
  storage: FoodStorage;
  expiresOn: string | null;
  openedOn: string | null;
  status: FoodBatchStatus;
  fromShopping: boolean;
  createdAt: string;
}

/* ───────────── Shopping ───────────── */

export const ShoppingStatuses = ['OPEN', 'PURCHASED'] as const;
export type ShoppingStatus = (typeof ShoppingStatuses)[number];

export const createShoppingItemSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    quantity: quantitySchema.default(1),
    unit: unitSchema.optional(),
    /** 연결할 물건 (이름을 생략하면 물건 이름 사용) */
    itemId: z.string().uuid().nullable().optional(),
    note: optionalText(200),
  })
  .refine((v) => Boolean(v.name) || Boolean(v.itemId), { message: '이름을 입력하세요', path: ['name'] });
export type CreateShoppingItemInput = z.input<typeof createShoppingItemSchema>;

export const updateShoppingItemSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  quantity: quantitySchema.optional(),
  unit: unitSchema.optional(),
  itemId: z.string().uuid().nullable().optional(),
  note: optionalText(200),
});
export type UpdateShoppingItemInput = z.input<typeof updateShoppingItemSchema>;

export const purchaseShoppingItemSchema = z.object({
  /** 결제 금액. 있으면 재정 모듈에 지출로 기록 (재정 모듈 활성 필요) */
  amount: amountSchema.nullable().optional(),
  accountId: z.string().uuid().nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  /** 연결된 물건 재고(식재료면 냉장고)에 반영 */
  addToInventory: z.boolean().default(true),
  /** 식재료일 때 보관 방법·소비기한 */
  storage: foodStorageSchema.optional(),
  expiresOn: dateSchema.nullable().optional(),
});
export type PurchaseShoppingItemInput = z.input<typeof purchaseShoppingItemSchema>;

export interface ShoppingItemDto {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  itemId: string | null;
  itemKind: ItemKind | null;
  note: string | null;
  status: ShoppingStatus;
  purchasedAt: string | null;
  purchasedByName: string | null;
  purchaseAmount: number | null;
  currency: string | null;
  transactionId: string | null;
  foodBatchId: string | null;
  stockedQuantity: number | null;
  createdAt: string;
}

export interface PurchaseResultDto {
  item: ShoppingItemDto;
  /** 이미 처리된 요청이었으면 true (중복 요청은 부작용 없이 현재 상태 반환) */
  alreadyProcessed: boolean;
}

/* ───────────── Files ───────────── */

export const FILE_MAX_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const filePurposeSchema = z.enum(['item_image', 'document']);
export type FilePurpose = z.infer<typeof filePurposeSchema>;

export interface StoredFileDto {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  purpose: FilePurpose;
  createdAt: string;
}
