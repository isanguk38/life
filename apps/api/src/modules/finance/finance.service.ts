import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  CategorySource,
  CreateCategoryInput,
  createFinanceAccountSchema,
  createTransactionSchema,
  DEFAULT_TRANSACTION_CATEGORIES,
  FinanceAccountDto,
  FinanceSummaryDto,
  MerchantCategoryDto,
  monthIn,
  monthRange,
  previousMonth,
  TransactionCategoryDto,
  TransactionDto,
  TransactionKind,
  TransactionPageDto,
  TransactionQuery,
  UpdateCategoryInput,
  UpdateFinanceAccountInput,
  updateTransactionSchema,
} from '@life-os/contracts';
import { defaultCategorizer, guessIncomeLabel, shouldAutoConfirm } from '@life-os/categorizer';
import type { Prisma, Transaction } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { decodeCursor, encodeCursor, fromDbDate, money, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventActor, EventsService } from '../../core/events/events.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';

/** 자동 분류 결과. autoConfirm이면 사람 확인 없이 확정해도 되는 확신도 */
export interface AutoCategory {
  categoryId: string | null;
  source: CategorySource | null;
  confidence: number | null;
  autoConfirm: boolean;
}

type TxRow = Transaction & { account: { name: string } | null; category: { name: string } | null };
type CaptureInfo = NonNullable<TransactionDto['capture']>;

/** 결제 알림으로 만든 거래. 재정 화면에서 바로 수정·삭제할 수 있다 (다른 출처는 출처 모듈에서만) */
const NOTIFICATION_SOURCE = 'notification';

function toTransactionDto(t: TxRow, capture: CaptureInfo | null = null): TransactionDto {
  return {
    id: t.id,
    kind: t.kind,
    amount: money(t.amount),
    currency: t.currency,
    occurredOn: fromDbDate(t.occurredOn),
    accountId: t.accountId,
    accountName: t.account?.name ?? null,
    categoryId: t.categoryId,
    categoryName: t.category?.name ?? null,
    memo: t.memo,
    merchant: t.merchant,
    reviewStatus: t.reviewStatus,
    categorySource: t.categorySource,
    categoryConfidence: t.categoryConfidence,
    capture,
    sourceType: t.sourceType,
    sourceId: t.sourceId,
    voided: t.voidedAt !== null,
    createdAt: t.createdAt.toISOString(),
  };
}

const withNames = { account: { select: { name: true } }, category: { select: { name: true } } } as const;

/** 다른 모듈(장보기 등)이 지출을 남길 때 쓰는 입력 */
/** 거래 출처 모듈 표시 이름 */
const SOURCE_LABEL: Record<string, string> = { shopping: '장보기', maintenance: '유지보수' };

export interface SourceTransactionInput {
  workspaceId: string;
  actorId: string;
  kind: TransactionKind;
  amount: number;
  occurredOn: string;
  accountId?: string | null;
  categoryId?: string | null;
  memo?: string | null;
  sourceType: string;
  sourceId: string;
}

/**
 * 재정 모듈. financial_accounts, transaction_categories, transactions, budgets 테이블 소유.
 * 금액은 BigInt(최소 화폐 단위)로 저장하고 API에서는 안전 범위 number로 주고받는다.
 */
@Injectable()
export class FinanceService {
  /** 브랜드 사전 + 분류 모델 (@life-os/categorizer). 처음 한 번 읽고 계속 쓴다 */
  private readonly categorizer = defaultCategorizer();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService,
    private readonly events: EventsService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      financial_accounts: await db.financeAccount.findMany({ where: { workspaceId } }),
      transaction_categories: await db.transactionCategory.findMany({ where: { workspaceId } }),
      transactions: await db.transaction.findMany({ where: { workspaceId } }),
      budgets: await db.budget.findMany({ where: { workspaceId } }),
      merchant_categories: await db.merchantCategory.findMany({ where: { workspaceId } }),
    };
  }

  /** 거래 변경 이벤트 (Outbox, 같은 트랜잭션). 구독 결제 연결 등 다른 모듈이 반응한다 */
  async emitTransaction(
    tx: Tx,
    type: 'transaction.created' | 'transaction.updated',
    t: Pick<Transaction, 'id' | 'workspaceId' | 'kind' | 'amount' | 'merchant' | 'occurredOn' | 'sourceType' | 'categoryId' | 'categorySource'>,
    actor: EventActor,
  ): Promise<void> {
    const category = t.categoryId ? await tx.transactionCategory.findUnique({ where: { id: t.categoryId }, select: { name: true } }) : null;
    await this.events.publish(
      tx,
      t.workspaceId,
      type,
      { type: 'transaction', id: t.id },
      { transactionId: t.id, kind: t.kind, amount: money(t.amount), merchant: t.merchant,
        occurredOn: fromDbDate(t.occurredOn),
        sourceType: t.sourceType,
        category: category?.name ?? null,
        categorySource: t.categorySource,
      },
      { actor },
    );
  }

  /* ───────── 계정 ───────── */

  async listAccounts(workspaceId: string): Promise<FinanceAccountDto[]> {
    // 잔액은 관리하지 않는다. 계정은 "어느 카드·통장으로 결제했는지" 구분용 (월별 합계는 summary.byAccount)
    const accounts = await this.prisma.financeAccount.findMany({ where: { workspaceId }, orderBy: [{ archivedAt: 'asc' }, { createdAt: 'asc' }] });
    return accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, currency: a.currency, archived: a.archivedAt !== null }));
  }

  async createAccount(member: WorkspaceMemberContext, input: z.output<typeof createFinanceAccountSchema>): Promise<FinanceAccountDto[]> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const account = await tx.financeAccount.create({
          data: {
            workspaceId: member.workspaceId,
            name: input.name,
            type: input.type,
            currency,
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.FINANCE_ACCOUNT_CREATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'financial_account',
          entityId: account.id,
          metadata: { name: account.name },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 계정이 있습니다');
      throw error;
    }
    return this.listAccounts(member.workspaceId);
  }

  async updateAccount(member: WorkspaceMemberContext, id: string, input: UpdateFinanceAccountInput): Promise<FinanceAccountDto[]> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.financeAccount.findFirst({ where: { id, workspaceId: member.workspaceId } });
        if (!existing) throw Errors.notFound('계정');
        await tx.financeAccount.update({
          where: { id },
          data: {
            name: input.name,
            type: input.type,
            archivedAt: input.archived === undefined ? undefined : input.archived ? (existing.archivedAt ?? new Date()) : null,
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.FINANCE_ACCOUNT_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'financial_account',
          entityId: id,
          metadata: { name: input.name ?? existing.name },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 계정이 있습니다');
      throw error;
    }
    return this.listAccounts(member.workspaceId);
  }

  /** 계정 삭제. 기록된 거래는 남기고 계정 연결만 끊는다 (FK onDelete SetNull) */
  async deleteAccount(member: WorkspaceMemberContext, id: string): Promise<FinanceAccountDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.financeAccount.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('계정');
      const detached = await tx.transaction.count({ where: { workspaceId: member.workspaceId, accountId: id } });
      await tx.financeAccount.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.FINANCE_ACCOUNT_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'financial_account',
        entityId: id,
        metadata: { name: existing.name, detachedTransactions: detached },
      });
    });
    return this.listAccounts(member.workspaceId);
  }

  /* ───────── 카테고리·예산 ───────── */

  /** 처음 사용 시 기본 카테고리 생성 (동시 요청은 unique + skipDuplicates로 수렴) */
  private async ensureDefaultCategories(workspaceId: string, db: Pick<Tx, 'transactionCategory'> = this.prisma): Promise<void> {
    const count = await db.transactionCategory.count({ where: { workspaceId } });
    if (count > 0) return;
    await db.transactionCategory.createMany({
      data: (Object.entries(DEFAULT_TRANSACTION_CATEGORIES) as [TransactionKind, string[]][]).flatMap(([kind, names]) =>
        names.map((name, i) => ({ workspaceId, kind, name, sortOrder: i })),
      ),
      skipDuplicates: true,
    });
  }

  async listCategories(workspaceId: string): Promise<TransactionCategoryDto[]> {
    await this.ensureDefaultCategories(workspaceId);
    const rows = await this.prisma.transactionCategory.findMany({
      where: { workspaceId },
      orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { budget: { select: { amount: true } } },
    });
    return rows.map((c) => ({ id: c.id, kind: c.kind, name: c.name, budget: c.budget ? money(c.budget.amount) : null }));
  }

  async createCategory(member: WorkspaceMemberContext, input: CreateCategoryInput): Promise<TransactionCategoryDto[]> {
    await this.ensureDefaultCategories(member.workspaceId);
    try {
      const max = await this.prisma.transactionCategory.aggregate({
        where: { workspaceId: member.workspaceId, kind: input.kind },
        _max: { sortOrder: true },
      });
      await this.prisma.transactionCategory.create({
        data: { workspaceId: member.workspaceId, kind: input.kind, name: input.name, sortOrder: (max._max.sortOrder ?? -1) + 1 },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 카테고리가 있습니다');
      throw error;
    }
    return this.listCategories(member.workspaceId);
  }

  async updateCategory(member: WorkspaceMemberContext, id: string, input: UpdateCategoryInput): Promise<TransactionCategoryDto[]> {
    const { count } = await this.prisma.transactionCategory
      .updateMany({ where: { id, workspaceId: member.workspaceId }, data: { name: input.name } })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 카테고리가 있습니다');
        throw error;
      });
    if (count === 0) throw Errors.notFound('카테고리');
    return this.listCategories(member.workspaceId);
  }

  /** 카테고리 삭제: 거래는 '미분류'(category NULL)로 남고, 예산은 함께 삭제된다 */
  async deleteCategory(member: WorkspaceMemberContext, id: string): Promise<TransactionCategoryDto[]> {
    const { count } = await this.prisma.transactionCategory.deleteMany({ where: { id, workspaceId: member.workspaceId } });
    if (count === 0) throw Errors.notFound('카테고리');
    return this.listCategories(member.workspaceId);
  }

  async setBudget(member: WorkspaceMemberContext, categoryId: string, amount: number): Promise<TransactionCategoryDto[]> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    await this.prisma.$transaction(async (tx) => {
      const category = await tx.transactionCategory.findFirst({ where: { id: categoryId, workspaceId: member.workspaceId } });
      if (!category) throw Errors.notFound('카테고리');
      if (category.kind !== 'EXPENSE') throw new AppError('CATEGORY_KIND_MISMATCH', 400, '예산은 지출 카테고리에만 설정할 수 있습니다');
      await tx.budget.upsert({
        where: { categoryId },
        create: { workspaceId: member.workspaceId, categoryId, amount: BigInt(amount), currency },
        update: { amount: BigInt(amount) },
      });
      await this.audit.record(tx, {
        action: AuditActions.BUDGET_SET,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'budget',
        entityId: categoryId,
        metadata: { category: category.name },
      });
    });
    return this.listCategories(member.workspaceId);
  }

  async deleteBudget(member: WorkspaceMemberContext, categoryId: string): Promise<TransactionCategoryDto[]> {
    await this.prisma.budget.deleteMany({ where: { categoryId, workspaceId: member.workspaceId } });
    return this.listCategories(member.workspaceId);
  }

  /* ───────── 거래 ───────── */

  async listTransactions(workspaceId: string, query: TransactionQuery): Promise<TransactionPageDto> {
    const where: Prisma.TransactionWhereInput = { workspaceId };
    if (query.month) {
      const range = monthRange(query.month);
      where.occurredOn = { gte: toDbDate(range.start), lt: toDbDate(range.endExclusive) };
    }
    if (query.kind) where.kind = query.kind;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.accountId) where.accountId = query.accountId;
    if (query.review) where.reviewStatus = query.review;
    const cursor = decodeCursor(query.cursor);
    if (cursor) {
      const date = toDbDate(cursor.key);
      where.AND = [{ OR: [{ occurredOn: { lt: date } }, { occurredOn: date, id: { lt: cursor.id } }] }];
    }
    const rows = await this.prisma.transaction.findMany({
      where,
      orderBy: [{ occurredOn: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: withNames,
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    const captures = await this.capturesFor(workspaceId, page);
    return {
      items: page.map((t) => toTransactionDto(t, captures.get(t.id) ?? null)),
      nextCursor: rows.length > query.limit && last ? encodeCursor(fromDbDate(last.occurredOn), last.id) : null,
    };
  }

  /** 결제 알림 거래의 원본 알림 (앱 이름·본문·중복 의심) */
  private async capturesFor(workspaceId: string, rows: Transaction[]): Promise<Map<string, CaptureInfo>> {
    const ids = rows.filter((t) => t.sourceType === NOTIFICATION_SOURCE).map((t) => t.id);
    if (!ids.length) return new Map();
    const captures = await this.prisma.paymentCapture.findMany({
      where: { workspaceId, transactionId: { in: ids } },
      select: { transactionId: true, appName: true, text: true, isCancel: true, possibleDuplicateOfId: true },
    });
    return new Map(
      captures.map((c) => [
        c.transactionId!,
        { appName: c.appName, text: c.text, isCancel: c.isCancel, possibleDuplicate: c.possibleDuplicateOfId !== null },
      ]),
    );
  }

  /** 결제한 곳 → 카테고리 기억 (다음 확인 때 자동 제안). 둘 다 있을 때만 저장 */
  private async rememberMerchant(tx: Tx, workspaceId: string, merchant: string | null, categoryId: string | null): Promise<void> {
    if (!merchant || !categoryId) return;
    await tx.merchantCategory.upsert({
      where: { workspaceId_merchant: { workspaceId, merchant } },
      create: { workspaceId, merchant, categoryId },
      update: { categoryId },
    });
  }

  private async capturesForTx(tx: Tx, workspaceId: string, t: Transaction): Promise<CaptureInfo | null> {
    if (t.sourceType !== NOTIFICATION_SOURCE) return null;
    const c = await tx.paymentCapture.findFirst({
      where: { workspaceId, transactionId: t.id },
      select: { appName: true, text: true, isCancel: true, possibleDuplicateOfId: true },
    });
    return c ? { appName: c.appName, text: c.text, isCancel: c.isCancel, possibleDuplicate: c.possibleDuplicateOfId !== null } : null;
  }

  /**
   * 결제 알림 거래의 카테고리 자동 분류 (Phase 4.5, docs/AI_CATEGORIZATION.md).
   * 1) 이 공간에서 같은 결제한 곳에 사람이 고른 값 → 2) 브랜드 사전·분류 모델(지출) / 급여 단어(수입).
   * 표준 라벨과 같은 이름의 카테고리가 없으면(이름을 바꾼 공간) 비워 둔다.
   */
  async classifyCaptured(tx: Tx, workspaceId: string, kind: TransactionKind, merchant: string | null, text: string): Promise<AutoCategory> {
    const none: AutoCategory = { categoryId: null, source: null, confidence: null, autoConfirm: false };
    await this.ensureDefaultCategories(workspaceId, tx);
    if (merchant) {
      const memory = await tx.merchantCategory.findUnique({
        where: { workspaceId_merchant: { workspaceId, merchant } },
        select: { categoryId: true, category: { select: { kind: true } } },
      });
      if (memory && memory.category.kind === kind) return { categoryId: memory.categoryId, source: 'MEMORY', confidence: 100, autoConfirm: true };
    }
    const guess = kind === 'EXPENSE' ? this.categorizer.guess(merchant) : null;
    const label = guess?.label ?? (kind === 'INCOME' ? guessIncomeLabel(text) : null);
    if (!label) return none;
    const category = await tx.transactionCategory.findUnique({ where: { workspaceId_kind_name: { workspaceId, kind, name: label } }, select: { id: true } });
    if (!category) return none;
    // 표시 %는 내림: 화면의 97%와 자동 확인 기준(0.97)이 어긋나지 않게
    if (guess) return { categoryId: category.id, source: guess.source, confidence: Math.floor(guess.confidence * 100), autoConfirm: shouldAutoConfirm(guess) };
    // 수입 급여 단어: 규칙이라 확신이 높지 않다 → 제안만
    return { categoryId: category.id, source: 'DICTIONARY', confidence: 80, autoConfirm: false };
  }

  async listMerchants(workspaceId: string): Promise<MerchantCategoryDto[]> {
    const rows = await this.prisma.merchantCategory.findMany({ where: { workspaceId }, orderBy: { updatedAt: 'desc' }, take: 300 });
    return rows.map((r) => ({ merchant: r.merchant, categoryId: r.categoryId }));
  }

  /** 계정·카테고리가 같은 Workspace 소속이며 사용할 수 있는지 검증 */
  private async validateRefs(
    tx: Tx,
    workspaceId: string,
    kind: TransactionKind,
    accountId: string | null | undefined,
    categoryId: string | null | undefined,
    { allowArchivedAccountId }: { allowArchivedAccountId?: string | null } = {},
  ): Promise<void> {
    if (accountId) {
      const account = await tx.financeAccount.findFirst({ where: { id: accountId, workspaceId } });
      if (!account) throw Errors.notFound('계정');
      if (account.archivedAt && account.id !== allowArchivedAccountId) {
        throw new AppError('ACCOUNT_ARCHIVED', 400, '보관된 계정에는 거래를 추가할 수 없습니다');
      }
    }
    if (categoryId) {
      const category = await tx.transactionCategory.findFirst({ where: { id: categoryId, workspaceId } });
      if (!category) throw Errors.notFound('카테고리');
      if (category.kind !== kind) {
        throw new AppError('CATEGORY_KIND_MISMATCH', 400, `${kind === 'INCOME' ? '수입' : '지출'} 카테고리를 선택하세요`);
      }
    }
  }

  async createTransaction(member: WorkspaceMemberContext, input: z.output<typeof createTransactionSchema>): Promise<TransactionDto> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    return this.prisma.$transaction(async (tx) => {
      await this.validateRefs(tx, member.workspaceId, input.kind, input.accountId, input.categoryId);
      const created = await tx.transaction.create({
        data: {
          workspaceId: member.workspaceId,
          kind: input.kind,
          amount: BigInt(input.amount),
          currency,
          occurredOn: toDbDate(input.occurredOn),
          accountId: input.accountId ?? null,
          categoryId: input.categoryId ?? null,
          memo: input.memo ?? null,
          merchant: input.merchant ?? null,
          categorySource: input.categoryId ? 'MANUAL' : null,
          createdById: member.userId,
        },
        include: withNames,
      });
      await this.rememberMerchant(tx, member.workspaceId, created.merchant, created.categoryId);
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: created.id,
        metadata: { kind: created.kind, category: created.category?.name ?? null },
      });
      await this.emitTransaction(tx, 'transaction.created', created, { type: 'user', id: member.userId });
      return toTransactionDto(created);
    });
  }

  /**
   * 다른 모듈이 자신의 트랜잭션(tx) 안에서 거래를 만든다 (예: 장보기 구매 → 지출).
   * 출처(sourceType, sourceId)가 남은 거래는 재정 화면에서 수정·삭제할 수 없고 출처 모듈에서 취소한다.
   */
  async createFromSource(tx: Tx, input: SourceTransactionInput): Promise<string> {
    const { currency } = await this.workspaces.getSettings(input.workspaceId, tx);
    await this.validateRefs(tx, input.workspaceId, input.kind, input.accountId, input.categoryId);
    const created = await tx.transaction.create({
      data: {
        workspaceId: input.workspaceId,
        kind: input.kind,
        amount: BigInt(input.amount),
        currency,
        occurredOn: toDbDate(input.occurredOn),
        accountId: input.accountId ?? null,
        categoryId: input.categoryId ?? null,
        memo: input.memo ?? null,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        createdById: input.actorId,
      },
    });
    await this.emitTransaction(tx, 'transaction.created', created, { type: 'user', id: input.actorId });
    return created.id;
  }

  /** 출처 모듈의 취소(보정). 원본은 지우지 않고 voided_at만 기록한다. 이미 취소됐으면 아무것도 하지 않는다 */
  async voidFromSource(tx: Tx, workspaceId: string, transactionId: string): Promise<void> {
    await tx.transaction.updateMany({ where: { id: transactionId, workspaceId, voidedAt: null }, data: { voidedAt: new Date() } });
  }

  private async findOwnedManual(tx: Tx, workspaceId: string, id: string): Promise<Transaction> {
    const existing = await tx.transaction.findFirst({ where: { id, workspaceId } });
    if (!existing) throw Errors.notFound('거래');
    if (existing.sourceType && existing.sourceType !== NOTIFICATION_SOURCE) {
      throw new AppError('TRANSACTION_MANAGED_BY_SOURCE', 409, `다른 모듈에서 만든 거래입니다. 해당 화면(${SOURCE_LABEL[existing.sourceType] ?? existing.sourceType})에서 관리하세요`, {
        sourceType: existing.sourceType,
        sourceId: existing.sourceId,
      });
    }
    return existing;
  }

  async updateTransaction(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateTransactionSchema>): Promise<TransactionDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findOwnedManual(tx, member.workspaceId, id);
      const kind = input.kind ?? existing.kind;
      const accountId = input.accountId === undefined ? existing.accountId : input.accountId;
      const categoryId = input.categoryId === undefined ? existing.categoryId : input.categoryId;
      // 종류만 바뀌고 카테고리를 그대로 두면 종류가 맞지 않으므로 미분류로 돌린다
      const effectiveCategoryId = input.categoryId === undefined && input.kind && input.kind !== existing.kind ? null : categoryId;
      // 사람이 카테고리를 바꾸면 자동 분류 표시를 지운다 (그대로 확인만 하면 자동 분류 근거를 남긴다)
      const categoryChanged = effectiveCategoryId !== existing.categoryId;
      await this.validateRefs(tx, member.workspaceId, kind, accountId, effectiveCategoryId, { allowArchivedAccountId: existing.accountId });
      const updated = await tx.transaction.update({
        where: { id },
        data: {
          kind,
          amount: input.amount === undefined ? undefined : BigInt(input.amount),
          occurredOn: input.occurredOn ? toDbDate(input.occurredOn) : undefined,
          accountId,
          categoryId: effectiveCategoryId,
          ...(categoryChanged ? { categorySource: effectiveCategoryId ? ('MANUAL' as const) : null, categoryConfidence: null } : {}),
          memo: input.memo === undefined ? undefined : input.memo,
          merchant: input.merchant === undefined ? undefined : input.merchant,
          reviewStatus: input.confirm ? 'CONFIRMED' : undefined,
        },
        include: withNames,
      });
      await this.rememberMerchant(tx, member.workspaceId, updated.merchant, updated.categoryId);
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: id,
        metadata: { kind: updated.kind, ...(input.confirm ? { confirmed: true } : {}) },
      });
      await this.emitTransaction(tx, 'transaction.updated', updated, { type: 'user', id: member.userId });
      const captures = await this.capturesForTx(tx, member.workspaceId, updated);
      return toTransactionDto(updated, captures);
    });
  }

  async deleteTransaction(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await this.findOwnedManual(tx, member.workspaceId, id);
      if (existing.sourceType === NOTIFICATION_SOURCE) {
        // 같은 알림이 다시 와도 거래를 다시 만들지 않도록 원본 알림을 '삭제됨'으로 남긴다
        await tx.paymentCapture.updateMany({
          where: { workspaceId: member.workspaceId, transactionId: existing.id },
          data: { status: 'DISMISSED', transactionId: null },
        });
      }
      await tx.transaction.delete({ where: { id: existing.id } });
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: id,
        metadata: { kind: existing.kind },
      });
      await this.events.publish(tx, member.workspaceId, 'transaction.deleted', { type: 'transaction', id }, { transactionId: id }, {
        actor: { type: 'user', id: member.userId },
      });
    });
  }

  /* ───────── 요약 ───────── */

  async summary(workspaceId: string, requestedMonth?: string): Promise<FinanceSummaryDto> {
    const { currency, timezone } = await this.workspaces.getSettings(workspaceId);
    await this.ensureDefaultCategories(workspaceId);
    const month = requestedMonth ?? monthIn(timezone);
    const range = monthRange(month);
    const prev = monthRange(previousMonth(month));
    const inMonth = { workspaceId, voidedAt: null, occurredOn: { gte: toDbDate(range.start), lt: toDbDate(range.endExclusive) } };

    const [byKind, byCategory, prevExpense, categories, byAccount, pendingReviewCount] = await Promise.all([
      this.prisma.transaction.groupBy({ by: ['kind'], where: inMonth, _sum: { amount: true } }),
      this.prisma.transaction.groupBy({ by: ['categoryId'], where: { ...inMonth, kind: 'EXPENSE' }, _sum: { amount: true } }),
      this.prisma.transaction.aggregate({
        where: { workspaceId, voidedAt: null, kind: 'EXPENSE', occurredOn: { gte: toDbDate(prev.start), lt: toDbDate(prev.endExclusive) } },
        _sum: { amount: true },
      }),
      this.prisma.transactionCategory.findMany({
        where: { workspaceId, kind: 'EXPENSE' },
        orderBy: { sortOrder: 'asc' },
        include: { budget: { select: { amount: true } } },
      }),
      this.prisma.transaction.groupBy({ by: ['accountId', 'kind'], where: { ...inMonth, accountId: { not: null } }, _sum: { amount: true } }),
      this.prisma.transaction.count({ where: { workspaceId, voidedAt: null, reviewStatus: 'PENDING' } }),
    ]);

    const income = byKind.find((r) => r.kind === 'INCOME')?._sum.amount ?? 0n;
    const expense = byKind.find((r) => r.kind === 'EXPENSE')?._sum.amount ?? 0n;
    const spent = new Map(byCategory.map((r) => [r.categoryId, r._sum.amount ?? 0n]));

    const rows: FinanceSummaryDto['byCategory'] = categories
      .filter((c) => spent.has(c.id) || c.budget)
      .map((c) => ({
        categoryId: c.id,
        name: c.name,
        expense: money(spent.get(c.id) ?? 0n),
        budget: c.budget ? money(c.budget.amount) : null,
      }));
    const uncategorized = spent.get(null);
    if (uncategorized) rows.push({ categoryId: null, name: '미분류', expense: money(uncategorized), budget: null });
    rows.sort((a, b) => b.expense - a.expense);

    const accountRows = new Map<string, { accountId: string; income: bigint; expense: bigint }>();
    for (const r of byAccount) {
      if (!r.accountId) continue;
      const row = accountRows.get(r.accountId) ?? { accountId: r.accountId, income: 0n, expense: 0n };
      if (r.kind === 'INCOME') row.income += r._sum.amount ?? 0n;
      else row.expense += r._sum.amount ?? 0n;
      accountRows.set(r.accountId, row);
    }

    return {
      month,
      currency,
      income: money(income),
      expense: money(expense),
      net: money(income - expense),
      previousMonthExpense: money(prevExpense._sum.amount ?? 0n),
      byCategory: rows,
      byAccount: [...accountRows.values()].map((r) => ({ accountId: r.accountId, income: money(r.income), expense: money(r.expense) })),
      totalBudget: money(categories.reduce((sum, c) => sum + (c.budget?.amount ?? 0n), 0n)),
      pendingReviewCount,
    };
  }

  /* ───────── Life Graph·통합 검색·구독용 공개 메서드 ───────── */

  private txTitle(t: { merchant: string | null; memo: string | null; category: { name: string } | null; kind: TransactionKind }): string {
    return t.merchant ?? t.category?.name ?? t.memo ?? (t.kind === 'INCOME' ? '수입' : '지출');
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, { id: string; title: string; subtitle: string | null }>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.transaction.findMany({ where: { workspaceId, id: { in: ids } }, include: { category: { select: { name: true } } } });
    return new Map(
      rows.map((t) => [t.id, { id: t.id, title: this.txTitle(t), subtitle: `${fromDbDate(t.occurredOn)} · ${t.kind === 'INCOME' ? '+' : '-'}${money(t.amount).toLocaleString('ko-KR')}${t.voidedAt ? ' · 취소됨' : ''}` }]),
    );
  }

  async search(workspaceId: string, q: string, limit: number): Promise<{ id: string; title: string; subtitle: string | null }[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId, voidedAt: null, OR: [{ merchant: { contains: q, mode: 'insensitive' } }, { memo: { contains: q, mode: 'insensitive' } }, { category: { name: { contains: q, mode: 'insensitive' } } }] },
      orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }],
      take: limit,
      include: { category: { select: { name: true } } },
    });
    return rows.map((t) => ({ id: t.id, title: this.txTitle(t), subtitle: `${fromDbDate(t.occurredOn)} · ${money(t.amount).toLocaleString('ko-KR')}` }));
  }

  /** 구독 결제 연결용: 거래 1건의 현재 상태 (없거나 취소됐으면 null) */
  async getForMatching(tx: Tx, workspaceId: string, id: string): Promise<{ id: string; kind: TransactionKind; amount: number; merchant: string | null; occurredOn: string } | null> {
    const t = await tx.transaction.findFirst({ where: { id, workspaceId, voidedAt: null } });
    return t ? { id: t.id, kind: t.kind, amount: money(t.amount), merchant: t.merchant, occurredOn: fromDbDate(t.occurredOn) } : null;
  }

  /** 정기결제 후보 탐지용: 최근 n개월 지출 (결제한 곳이 있는 것만) */
  async recentMerchantExpenses(workspaceId: string, sinceOn: string): Promise<{ merchant: string | null; amount: number; occurredOn: string }[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId, kind: 'EXPENSE', voidedAt: null, merchant: { not: null }, occurredOn: { gte: toDbDate(sinceOn) } },
      select: { merchant: true, amount: true, occurredOn: true },
      take: 2000,
    });
    return rows.map((r) => ({ merchant: r.merchant, amount: money(r.amount), occurredOn: fromDbDate(r.occurredOn) }));
  }
}
