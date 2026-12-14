import { Injectable } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AutomationService } from '../../modules/automation/automation.service';
import { EventsService } from '../events/events.service';
import { Counter, Histogram, MetricFamily, normalizePath, renderPrometheus } from './metrics-format';

/**
 * 운영 지표 (docs/OPERATIONS.md §5). 프로세스 메모리에만 쌓는다 (재시작하면 0부터 — Prometheus counter 규칙과 같다).
 * 요청 라벨은 라우트 템플릿(예: /api/v1/workspaces/:workspaceId/items)이라 id마다 늘지 않는다.
 */
@Injectable()
export class MetricsService {
  private readonly requests = new Counter();
  private readonly durations = new Histogram();
  private readonly started = Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly automation: AutomationService,
  ) {}

  /** Express 미들웨어: 응답이 끝날 때 라우트·상태·시간 기록 */
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        const routePath = (req.route as { path?: string } | undefined)?.path;
        const route = routePath ? `${req.baseUrl}${routePath}` : normalizePath(req.originalUrl);
        const labels = { method: req.method, route: routePath ? route : 'unmatched', status: String(res.statusCode) };
        this.requests.inc(labels);
        this.durations.observe({ method: req.method, route: labels.route }, Number(process.hrtime.bigint() - start) / 1e9);
      });
      next();
    };
  }

  async render(): Promise<string> {
    let dbUp = 1;
    let backlog = { pending: 0, overdue: 0, dead: 0 };
    let runs: Record<string, number> = {};
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      [backlog, runs] = await Promise.all([this.events.backlog(this.prisma), this.automation.runCountsLastDay()]);
    } catch {
      dbUp = 0;
    }
    const mem = process.memoryUsage();
    const families: MetricFamily[] = [
      { name: 'lifeos_http_requests_total', help: '처리한 HTTP 요청 수', type: 'counter', samples: this.requests.samples() },
      { name: 'lifeos_http_request_duration_seconds', help: 'HTTP 요청 처리 시간', type: 'histogram', samples: this.durations.samples() },
      { name: 'lifeos_db_up', help: 'DB 연결 (1=정상)', type: 'gauge', samples: [{ labels: {}, value: dbUp }] },
      {
        name: 'lifeos_outbox_events',
        help: '도메인 이벤트 Outbox (pending=처리 대기, overdue=5분 넘게 밀림, dead=재시도 한도 초과)',
        type: 'gauge',
        samples: (['pending', 'overdue', 'dead'] as const).map((state) => ({ labels: { state }, value: backlog[state] })),
      },
      {
        name: 'lifeos_automation_runs_last_day',
        help: '최근 24시간 자동화 실행 수 (상태별)',
        type: 'gauge',
        samples: ['SUCCEEDED', 'FAILED', 'SKIPPED', 'PENDING', 'RUNNING'].map((status) => ({ labels: { status }, value: runs[status] ?? 0 })),
      },
      { name: 'lifeos_process_resident_memory_bytes', help: '프로세스 메모리 (RSS)', type: 'gauge', samples: [{ labels: {}, value: mem.rss }] },
      { name: 'lifeos_process_heap_used_bytes', help: 'V8 힙 사용량', type: 'gauge', samples: [{ labels: {}, value: mem.heapUsed }] },
      { name: 'lifeos_process_uptime_seconds', help: '프로세스 가동 시간', type: 'gauge', samples: [{ labels: {}, value: Math.round((Date.now() - this.started) / 1000) }] },
    ];
    return renderPrometheus(families);
  }
}
