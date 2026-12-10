import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createCategorySchema,
  createFinanceAccountSchema,
  createTransactionSchema,
  FinanceAccountDto,
  FinanceSummaryDto,
  financeSummaryQuerySchema,
  setBudgetSchema,
  TransactionCategoryDto,
  TransactionDto,
  TransactionPageDto,
  transactionQuerySchema,
  updateCategorySchema,
  updateFinanceAccountSchema,
  updateTransactionSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { FinanceService } from './finance.service';

/** 조회는 VIEWER 이상, 기록·수정은 MEMBER 이상 */
@ApiTags('finance')
@Controller('workspaces/:workspaceId/finance')
@UseGuards(WorkspaceGuard)
@RequireModule('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('summary')
  @ApiZodQuery(financeSummaryQuerySchema)
  summary(
    @CurrentMember() m: WorkspaceMemberContext,
    @Query(zod(financeSummaryQuerySchema)) q: z.output<typeof financeSummaryQuerySchema>,
  ): Promise<FinanceSummaryDto> {
    return this.finance.summary(m.workspaceId, q.month);
  }

  @Get('accounts')
  accounts(@CurrentMember() m: WorkspaceMemberContext): Promise<FinanceAccountDto[]> {
    return this.finance.listAccounts(m.workspaceId);
  }

  @Post('accounts')
  @RequireRole('MEMBER')
  @ApiZodBody(createFinanceAccountSchema)
  createAccount(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createFinanceAccountSchema)) body: z.output<typeof createFinanceAccountSchema>,
  ): Promise<FinanceAccountDto[]> {
    return this.finance.createAccount(m, body);
  }

  @Patch('accounts/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateFinanceAccountSchema)
  updateAccount(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateFinanceAccountSchema)) body: z.output<typeof updateFinanceAccountSchema>,
  ): Promise<FinanceAccountDto[]> {
    return this.finance.updateAccount(m, id, body);
  }

  @Delete('accounts/:id')
  @RequireRole('MEMBER')
  deleteAccount(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<FinanceAccountDto[]> {
    return this.finance.deleteAccount(m, id);
  }

  @Get('categories')
  categories(@CurrentMember() m: WorkspaceMemberContext): Promise<TransactionCategoryDto[]> {
    return this.finance.listCategories(m.workspaceId);
  }

  @Post('categories')
  @RequireRole('MEMBER')
  @ApiZodBody(createCategorySchema)
  createCategory(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createCategorySchema)) body: z.output<typeof createCategorySchema>,
  ): Promise<TransactionCategoryDto[]> {
    return this.finance.createCategory(m, body);
  }

  @Patch('categories/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateCategorySchema)
  updateCategory(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateCategorySchema)) body: z.output<typeof updateCategorySchema>,
  ): Promise<TransactionCategoryDto[]> {
    return this.finance.updateCategory(m, id, body);
  }

  @Delete('categories/:id')
  @RequireRole('MEMBER')
  deleteCategory(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<TransactionCategoryDto[]> {
    return this.finance.deleteCategory(m, id);
  }

  @Put('budgets/:categoryId')
  @RequireRole('MEMBER')
  @ApiZodBody(setBudgetSchema)
  setBudget(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body(zod(setBudgetSchema)) body: z.output<typeof setBudgetSchema>,
  ): Promise<TransactionCategoryDto[]> {
    return this.finance.setBudget(m, categoryId, body.amount);
  }

  @Delete('budgets/:categoryId')
  @RequireRole('MEMBER')
  deleteBudget(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
  ): Promise<TransactionCategoryDto[]> {
    return this.finance.deleteBudget(m, categoryId);
  }

  @Get('transactions')
  @ApiZodQuery(transactionQuerySchema)
  transactions(
    @CurrentMember() m: WorkspaceMemberContext,
    @Query(zod(transactionQuerySchema)) q: z.output<typeof transactionQuerySchema>,
  ): Promise<TransactionPageDto> {
    return this.finance.listTransactions(m.workspaceId, q);
  }

  @Post('transactions')
  @RequireRole('MEMBER')
  @ApiZodBody(createTransactionSchema)
  createTransaction(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createTransactionSchema)) body: z.output<typeof createTransactionSchema>,
  ): Promise<TransactionDto> {
    return this.finance.createTransaction(m, body);
  }

  @Patch('transactions/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateTransactionSchema)
  updateTransaction(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateTransactionSchema)) body: z.output<typeof updateTransactionSchema>,
  ): Promise<TransactionDto> {
    return this.finance.updateTransaction(m, id, body);
  }

  @Delete('transactions/:id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async deleteTransaction(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.finance.deleteTransaction(m, id);
  }
}
