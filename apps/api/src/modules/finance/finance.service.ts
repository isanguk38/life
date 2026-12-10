import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  CreateCategoryInput,
  createFinanceAccountSchema,
  createTransactionSchema,
  DEFAULT_TRANSACTION_CATEGORIES,
  FinanceAccountDto,
  FinanceSummaryDto,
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
import type { Prisma, Transaction } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { decodeCursor, encodeCursor, fromDbDate, money, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';

type TxRow = Transaction & { account: { name: string } | null; category: { name: string } | null };

function toTransactionDto(t: TxRow): TransactionDto {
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
    sourceType: t.sourceType,
    sourceId: t.sourceId,
    voided: t.voidedAt !== null,
    createdAt: t.createdAt.toISOString(),
  };
}

const withNames = { account: { select: { name: true } }, category: { select: { name: true } } } as const;

/** 다른 모듈(장보기 등)이 지출을 남길 때 쓰는 입력 */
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService,
  ) {}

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
  private async ensureDefaultCategories(workspaceId: string): Promise<void> {
    const count = await this.prisma.transactionCategory.count({ where: { workspaceId } });
    if (count > 0) return;
    await this.prisma.transactionCategory.createMany({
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
    return {
      items: page.map(toTransactionDto),
      nextCursor: rows.length > query.limit && last ? encodeCursor(fromDbDate(last.occurredOn), last.id) : null,
    };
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
          createdById: member.userId,
        },
        include: withNames,
      });
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: created.id,
        metadata: { kind: created.kind, category: created.category?.name ?? null },
      });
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
    return created.id;
  }

  /** 출처 모듈의 취소(보정). 원본은 지우지 않고 voided_at만 기록한다. 이미 취소됐으면 아무것도 하지 않는다 */
  async voidFromSource(tx: Tx, workspaceId: string, transactionId: string): Promise<void> {
    await tx.transaction.updateMany({ where: { id: transactionId, workspaceId, voidedAt: null }, data: { voidedAt: new Date() } });
  }

  private async findOwnedManual(tx: Tx, workspaceId: string, id: string): Promise<Transaction> {
    const existing = await tx.transaction.findFirst({ where: { id, workspaceId } });
    if (!existing) throw Errors.notFound('거래');
    if (existing.sourceType) {
      throw new AppError('TRANSACTION_MANAGED_BY_SOURCE', 409, '다른 모듈에서 만든 거래입니다. 해당 화면(장보기)에서 취소하세요', {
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
      await this.validateRefs(tx, member.workspaceId, kind, accountId, effectiveCategoryId, { allowArchivedAccountId: existing.accountId });
      const updated = await tx.transaction.update({
        where: { id },
        data: {
          kind,
          amount: input.amount === undefined ? undefined : BigInt(input.amount),
          occurredOn: input.occurredOn ? toDbDate(input.occurredOn) : undefined,
          accountId,
          categoryId: effectiveCategoryId,
          memo: input.memo === undefined ? undefined : input.memo,
        },
        include: withNames,
      });
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: id,
        metadata: { kind: updated.kind },
      });
      return toTransactionDto(updated);
    });
  }

  async deleteTransaction(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await this.findOwnedManual(tx, member.workspaceId, id);
      await tx.transaction.delete({ where: { id: existing.id } });
      await this.audit.record(tx, {
        action: AuditActions.TRANSACTION_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'transaction',
        entityId: id,
        metadata: { kind: existing.kind },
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

    const [byKind, byCategory, prevExpense, categories, byAccount] = await Promise.all([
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
    };
  }
}
