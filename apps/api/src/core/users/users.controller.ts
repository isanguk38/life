import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ChangePasswordInput,
  changePasswordSchema,
  DeleteAccountInput,
  deleteAccountSchema,
  MeDto,
  UpdateMeInput,
  updateMeSchema,
} from '@life-os/contracts';
import type { Response } from 'express';
import { clearAuthCookies } from '../../common/cookies';
import { AuthUser, CurrentUser } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { UsersService } from './users.service';

@ApiTags('me')
@Controller('me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  me(@CurrentUser() user: AuthUser): Promise<MeDto> {
    return this.users.me(user.userId);
  }

  @Patch()
  @ApiZodBody(updateMeSchema)
  update(@CurrentUser() user: AuthUser, @Body(zod(updateMeSchema)) body: UpdateMeInput): Promise<MeDto> {
    return this.users.update(user.userId, body);
  }

  @Post('password')
  @HttpCode(200)
  @ApiZodBody(changePasswordSchema)
  async changePassword(@CurrentUser() user: AuthUser, @Body(zod(changePasswordSchema)) body: ChangePasswordInput): Promise<{ ok: true }> {
    await this.users.changePassword(user, body);
    return { ok: true };
  }

  @Delete()
  @ApiZodBody(deleteAccountSchema)
  async delete(
    @CurrentUser() user: AuthUser,
    @Body(zod(deleteAccountSchema)) body: DeleteAccountInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    await this.users.deleteAccount(user.userId, body.password);
    clearAuthCookies(res);
    return { ok: true };
  }
}
