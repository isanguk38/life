import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  captureBatchSchema,
  CaptureBatchResultDto,
  CaptureDeviceDto,
  CaptureDeviceStatusDto,
  CaptureDto,
  CaptureEnrollmentDto,
  captureListQuerySchema,
  enrollDeviceSchema,
  EnrollDeviceResultDto,
  MerchantCategoryDto,
} from '@life-os/contracts';
import { z } from 'zod';
import {
  CaptureDeviceContext,
  CurrentDevice,
  CurrentMember,
  DeviceRoute,
  RequireModule,
  RequireRole,
  WorkspaceMemberContext,
} from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { env } from '../../infrastructure/env';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { CaptureDeviceGuard } from './capture-device.guard';
import { CaptureService } from './capture.service';
import { FinanceService } from './finance.service';

/** 웹(쿠키 세션)에서 쓰는 결제 알림 관리: 기기 등록 코드, 기기 목록·해제, 수집 기록 */
@ApiTags('finance-capture')
@Controller('workspaces/:workspaceId/finance')
@UseGuards(WorkspaceGuard)
@RequireModule('finance')
export class CaptureManageController {
  constructor(
    private readonly capture: CaptureService,
    private readonly finance: FinanceService,
  ) {}

  @Post('capture/enrollments')
  @RequireRole('MEMBER')
  createEnrollment(@CurrentMember() m: WorkspaceMemberContext): Promise<CaptureEnrollmentDto> {
    return this.capture.createEnrollment(m);
  }

  @Get('capture/devices')
  devices(@CurrentMember() m: WorkspaceMemberContext): Promise<CaptureDeviceDto[]> {
    return this.capture.listDevices(m);
  }

  @Delete('capture/devices/:id')
  @RequireRole('MEMBER')
  revoke(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<CaptureDeviceDto[]> {
    return this.capture.revokeDevice(m, id);
  }

  @Get('capture/notifications')
  @ApiZodQuery(captureListQuerySchema)
  captures(
    @CurrentMember() m: WorkspaceMemberContext,
    @Query(zod(captureListQuerySchema)) q: z.output<typeof captureListQuerySchema>,
  ): Promise<CaptureDto[]> {
    return this.capture.listCaptures(m.workspaceId, q.limit);
  }

  /** 결제한 곳 → 카테고리 기억 (확인 화면 자동 채움용) */
  @Get('merchants')
  merchants(@CurrentMember() m: WorkspaceMemberContext): Promise<MerchantCategoryDto[]> {
    return this.finance.listMerchants(m.workspaceId);
  }
}

/** Android 수집 기기 전용 (Bearer 기기 토큰, 쿠키·CSRF 없음) */
@ApiTags('finance-capture')
@Controller('capture')
export class CaptureDeviceController {
  constructor(private readonly capture: CaptureService) {}

  /** 1회용 코드로 기기 등록 → 기기 토큰 발급. 코드 추측을 막기 위해 로그인과 같은 IP당 분당 제한(AUTH_RATE_LIMIT, 기본 10회) */
  @Post('enroll')
  @DeviceRoute()
  @Throttle({ default: { limit: () => env().AUTH_RATE_LIMIT, ttl: 60_000 } })
  @ApiZodBody(enrollDeviceSchema)
  enroll(@Body(zod(enrollDeviceSchema)) body: z.output<typeof enrollDeviceSchema>): Promise<EnrollDeviceResultDto> {
    return this.capture.enroll(body);
  }

  /** 연결 확인 */
  @Get('device')
  @DeviceRoute()
  @UseGuards(CaptureDeviceGuard)
  status(@CurrentDevice() d: CaptureDeviceContext): Promise<CaptureDeviceStatusDto> {
    return this.capture.deviceStatus(d);
  }

  /** 알림 묶음 전송 (최대 50건). 재전송해도 dedupKey로 한 번만 반영된다 */
  @Post('notifications')
  @HttpCode(200)
  @DeviceRoute()
  @UseGuards(CaptureDeviceGuard)
  @ApiZodBody(captureBatchSchema)
  ingest(
    @CurrentDevice() d: CaptureDeviceContext,
    @Body(zod(captureBatchSchema)) body: z.output<typeof captureBatchSchema>,
  ): Promise<CaptureBatchResultDto> {
    return this.capture.ingest(d, body);
  }
}
