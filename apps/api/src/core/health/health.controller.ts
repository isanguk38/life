import { Controller, Get, Header, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { HealthDto, ReadinessDto } from '@life-os/contracts';
import type { Request, Response } from 'express';
import { AppError } from '../../common/app-error';
import { safeEqual } from '../../common/crypto';
import { Public } from '../../common/request-context';
import { env } from '../../infrastructure/env';
import { PrismaService } from '../../infrastructure/prisma.service';
import { StorageService } from '../../modules/files/storage.service';
import { EventsService } from '../events/events.service';
import { MetricsService } from './metrics.service';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
    private readonly metrics: MetricsService,
  ) {}

  /** 살아 있는지 (컨테이너 healthcheck). DB가 안 되면 503 */
  @Public()
  @SkipThrottle()
  @Get('health')
  async health(@Res({ passthrough: true }) res: Response): Promise<HealthDto> {
    let db: HealthDto['db'] = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'down';
      res.status(503);
    }
    return { status: db === 'up' ? 'ok' : 'degraded', db, time: new Date().toISOString() };
  }

  /**
   * 서비스 준비 상태 (Phase 7): DB·파일 저장소·백그라운드 워커.
   * DB가 안 되면 503(down), 저장소가 안 되거나 이벤트가 5분 넘게 밀리면 200(degraded).
   * 숫자만 돌려주고 데이터 내용·설정 값은 내보내지 않는다.
   */
  @Public()
  @SkipThrottle()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadinessDto> {
    const time = new Date().toISOString();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      res.status(503);
      return { status: 'down', checks: { db: 'down', storage: await this.storage.ping(), worker: 'lagging' }, outbox: { pending: 0, overdue: 0, dead: 0 }, time };
    }
    const [storage, outbox] = await Promise.all([this.storage.ping(), this.events.backlog(this.prisma)]);
    const worker = outbox.overdue > 0 ? 'lagging' : 'ok';
    const status = storage === 'down' || worker === 'lagging' ? 'degraded' : 'ok';
    return { status, checks: { db: 'up', storage, worker }, outbox, time };
  }

  /** Prometheus 지표. METRICS_TOKEN을 설정했을 때만 열리고 Bearer 토큰이 맞아야 한다 */
  @Public()
  @SkipThrottle()
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async metricsText(@Req() req: Request): Promise<string> {
    const token = env().METRICS_TOKEN;
    if (!token) throw new AppError('NOT_FOUND', 404, '찾을 수 없습니다');
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!safeEqual(given, token)) throw new AppError('UNAUTHENTICATED', 401, '지표 토큰이 필요합니다');
    return this.metrics.render();
  }
}
