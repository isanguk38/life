import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createShoppingItemSchema,
  purchaseShoppingItemSchema,
  PurchaseResultDto,
  ShoppingItemDto,
  updateShoppingItemSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { ShoppingService } from './shopping.service';

@ApiTags('shopping')
@Controller('workspaces/:workspaceId/shopping/items')
@UseGuards(WorkspaceGuard)
@RequireModule('shopping')
export class ShoppingController {
  constructor(private readonly shopping: ShoppingService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext): Promise<ShoppingItemDto[]> {
    return this.shopping.list(m.workspaceId);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createShoppingItemSchema)
  create(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createShoppingItemSchema)) body: z.output<typeof createShoppingItemSchema>,
  ): Promise<ShoppingItemDto> {
    return this.shopping.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateShoppingItemSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateShoppingItemSchema)) body: z.output<typeof updateShoppingItemSchema>,
  ): Promise<ShoppingItemDto> {
    return this.shopping.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.shopping.delete(m, id);
  }

  /** 구매 완료 (멱등: 이미 구매된 항목이면 alreadyProcessed=true, 부작용 없음) */
  @Post(':id/purchase')
  @RequireRole('MEMBER')
  @HttpCode(200)
  @ApiZodBody(purchaseShoppingItemSchema)
  purchase(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(purchaseShoppingItemSchema)) body: z.output<typeof purchaseShoppingItemSchema>,
  ): Promise<PurchaseResultDto> {
    return this.shopping.purchase(m, id, body);
  }

  /** 구매 취소 (보정 레코드 생성, 멱등) */
  @Post(':id/revert')
  @RequireRole('MEMBER')
  @HttpCode(200)
  revert(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<PurchaseResultDto> {
    return this.shopping.revert(m, id);
  }
}
