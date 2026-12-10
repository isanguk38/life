import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createItemSchema,
  createMovementSchema,
  ItemDto,
  ItemPageDto,
  itemQuerySchema,
  MovementDto,
  updateItemSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { InventoryService } from './inventory.service';

@ApiTags('inventory')
@Controller('workspaces/:workspaceId/items')
@UseGuards(WorkspaceGuard)
@RequireModule('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @ApiZodQuery(itemQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(itemQuerySchema)) q: z.output<typeof itemQuerySchema>): Promise<ItemPageDto> {
    return this.inventory.list(m.workspaceId, q);
  }

  @Get(':id')
  get(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<ItemDto> {
    return this.inventory.get(m.workspaceId, id);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createItemSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createItemSchema)) body: z.output<typeof createItemSchema>): Promise<ItemDto> {
    return this.inventory.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateItemSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateItemSchema)) body: z.output<typeof updateItemSchema>,
  ): Promise<ItemDto> {
    return this.inventory.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.inventory.delete(m, id);
  }

  @Get(':id/movements')
  movements(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<MovementDto[]> {
    return this.inventory.listMovements(m.workspaceId, id);
  }

  @Post(':id/movements')
  @RequireRole('MEMBER')
  @ApiZodBody(createMovementSchema)
  addMovement(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(createMovementSchema)) body: z.output<typeof createMovementSchema>,
  ): Promise<ItemDto> {
    return this.inventory.addMovement(m, id, body);
  }
}
