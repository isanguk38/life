import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createFoodBatchSchema, FoodBatchDto, foodBatchQuerySchema, updateFoodBatchSchema, useFoodBatchSchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { FoodService } from './food.service';

@ApiTags('food')
@Controller('workspaces/:workspaceId/food/batches')
@UseGuards(WorkspaceGuard)
@RequireModule('food')
export class FoodController {
  constructor(private readonly food: FoodService) {}

  @Get()
  @ApiZodQuery(foodBatchQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(foodBatchQuerySchema)) q: z.output<typeof foodBatchQuerySchema>): Promise<FoodBatchDto[]> {
    return this.food.list(m.workspaceId, q);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createFoodBatchSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createFoodBatchSchema)) body: z.output<typeof createFoodBatchSchema>): Promise<FoodBatchDto> {
    return this.food.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateFoodBatchSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateFoodBatchSchema)) body: z.output<typeof updateFoodBatchSchema>,
  ): Promise<FoodBatchDto> {
    return this.food.update(m, id, body);
  }

  /** 소비(discard=false) 또는 폐기(discard=true) */
  @Post(':id/use')
  @RequireRole('MEMBER')
  @ApiZodBody(useFoodBatchSchema)
  use(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(useFoodBatchSchema)) body: z.output<typeof useFoodBatchSchema>,
  ): Promise<FoodBatchDto> {
    return this.food.use(m, id, body);
  }
}
