import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { DAILY_JOB_HOUR, ModuleKey, zonedDateTime } from '@life-os/contracts';
import { env } from '../../infrastructure/env';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { ModuleRegistryService } from '../module-registry/module-registry.service';
import { PollingLoop } from '../worker/polling-loop';

/** Workspace마다 하루 한 번 도는 작업 (현지 DAILY_JOB_HOUR시 이후 첫 확인 때) */
export interface DailyJob {
  /** 실행 기록 키 (scheduler_runs.job). 바꾸면 같은 날 다시 실행된다 */
  readonly name: string;
  /** 모두 켜진 Workspace에서만 실행 */
  readonly requires: readonly ModuleKey[];
  /** 기록 claim과 같은 트랜잭션에서 실행 → 실패하면 claim도 롤백되어 다음 확인 때 다시 시도 */
  run(tx: Tx, workspaceId: string, today: string): Promise<unknown>;
}

/** 확인할 때마다 도는 작업 (예: 정해진 시간 자동화 규칙). 중복 방지는 작업이 직접 한다 */
export interface PeriodicJob {
  readonly name: string;
  run(now: Date): Promise<unknown>;
}

/**
 * 스케줄러 (scheduler_runs 소유).
 * 일일 작업 중복 방지: (job, workspace_id, slot=현지 날짜) PK를 작업과 같은 트랜잭션에서 먼저 넣는다
 * → 워커가 여러 개거나 확인이 겹쳐도 Workspace당 하루 한 번만 커밋된다.
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SchedulerService.name);
  private readonly daily: DailyJob[] = [];
  private readonly periodic: PeriodicJob[] = [];
  private readonly loop = new PollingLoop(this.logger, '스케줄러', () => env().SCHEDULER_POLL_MS, () => this.tick());

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRegistryService,
  ) {}

  registerDaily(job: DailyJob): void {
    if (this.daily.some((j) => j.name === job.name)) throw new Error(`중복 일일 작업: ${job.name}`);
    this.daily.push(job);
  }

  registerPeriodic(job: PeriodicJob): void {
    if (this.periodic.some((j) => j.name === job.name)) throw new Error(`중복 주기 작업: ${job.name}`);
    this.periodic.push(job);
  }

  onApplicationBootstrap(): void {
    if (env().BACKGROUND_WORKER === 'inline') this.loop.start(3000);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.loop.stop();
  }

  /** 한 번 확인. 실행한 일일 작업 수를 돌려준다 (테스트는 now를 넘겨 시각을 고정) */
  async tick(now: Date = new Date()): Promise<{ dailyRuns: number }> {
    for (const job of this.periodic) {
      try {
        await job.run(now);
      } catch (e) {
        this.logger.error(`주기 작업 ${job.name} 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { dailyRuns: await this.runDaily(now) };
  }

  private async runDaily(now: Date): Promise<number> {
    if (!this.daily.length) return 0;
    const workspaces = await this.prisma.workspace.findMany({ select: { id: true, timezone: true } });
    const due = workspaces
      .map((w) => ({ id: w.id, local: zonedDateTime(w.timezone, now) }))
      .filter((w) => w.local.hour >= DAILY_JOB_HOUR);
    if (!due.length) return 0;
    const done = await this.prisma.schedulerRun.findMany({
      where: { job: { in: this.daily.map((j) => j.name) }, workspaceId: { in: due.map((w) => w.id) }, slot: { in: [...new Set(due.map((w) => w.local.date))] } },
      select: { job: true, workspaceId: true, slot: true },
    });
    const doneKeys = new Set(done.map((d) => `${d.job}|${d.workspaceId}|${d.slot}`));
    let runs = 0;
    for (const w of due) {
      for (const job of this.daily) {
        if (doneKeys.has(`${job.name}|${w.id}|${w.local.date}`)) continue;
        let enabled = true;
        for (const key of job.requires) if (!(await this.modules.isEnabled(w.id, key))) enabled = false;
        if (!enabled) continue;
        try {
          const ran = await this.prisma.$transaction(
            async (tx) => {
              const claimed = await tx.schedulerRun.createMany({ data: [{ job: job.name, workspaceId: w.id, slot: w.local.date }], skipDuplicates: true });
              if (claimed.count === 0) return false; // 다른 워커가 먼저 실행
              await job.run(tx, w.id, w.local.date);
              return true;
            },
            { timeout: 30_000 },
          );
          if (ran) runs++;
        } catch (e) {
          this.logger.error(`일일 작업 ${job.name} (${w.id}) 실패: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    return runs;
  }
}
