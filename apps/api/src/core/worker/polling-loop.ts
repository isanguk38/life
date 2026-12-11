import { Logger } from '@nestjs/common';

/**
 * 백그라운드 폴링 루프. 이전 실행이 끝난 뒤에야 다음 실행을 예약하므로 한 프로세스 안에서 겹쳐 돌지 않는다
 * (여러 프로세스 사이의 중복은 각 작업이 DB 잠금·unique 키로 막는다). stop()은 진행 중인 실행이 끝날 때까지 기다린다.
 */
export class PollingLoop {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;

  constructor(
    private readonly logger: Logger,
    private readonly label: string,
    private readonly intervalMs: () => number,
    private readonly work: () => Promise<unknown>,
  ) {}

  start(delayMs = this.intervalMs()): void {
    this.stopped = false;
    this.timer = setTimeout(() => this.tick(), delayMs);
  }

  private tick(): void {
    if (this.stopped) return;
    this.running = this.work()
      .catch((e: unknown) => this.logger.error(`${this.label} 오류: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        this.running = null;
        if (!this.stopped) this.timer = setTimeout(() => this.tick(), this.intervalMs());
      });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
}
