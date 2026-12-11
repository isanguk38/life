import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { PushConfigDto, PushSubscriptionDto, PushSubscriptionInput } from '@life-os/contracts';
import webpush from 'web-push';
import { AppError } from '../../common/app-error';
import { env } from '../../infrastructure/env';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { OutboxProcessor } from '../events/outbox.processor';

/** 연속 실패가 이 횟수에 이르면 구독을 지운다 (404·410은 바로 지운다) */
const MAX_FAILURES = 5;

export interface PushMessage {
  title: string;
  body?: string | null;
  /** 눌렀을 때 열 경로 (웹 주소 기준, 예: /w/{id}/m/food) */
  url: string;
  /** 같은 tag 알림은 기기에서 하나로 합쳐진다 (재시도로 두 번 보내도 한 번 보임) */
  tag: string;
}

/**
 * Web Push (Phase 5, push_subscriptions 소유). VAPID 키가 없으면 꺼진 상태로 동작한다(구독 API 503).
 * 앱 안 알림이 만들어지면(notification.created) 워커가 받는 사람의 기기들로 보낸다.
 * 알림 내용(제목·본문)은 브라우저 푸시 서비스로 암호화되어 전달된다 (RFC 8291).
 */
@Injectable()
export class PushService implements OnModuleInit {
  private readonly logger = new Logger(PushService.name);
  private readonly configured: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxProcessor,
  ) {
    const e = env();
    this.configured = Boolean(e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY);
    if (this.configured) webpush.setVapidDetails(e.VAPID_SUBJECT, e.VAPID_PUBLIC_KEY!, e.VAPID_PRIVATE_KEY!);
  }

  onModuleInit(): void {
    this.outbox.register({
      name: 'push.deliver',
      handles: ['notification.created'],
      handle: async (tx, event) => {
        if (!this.configured || event.type !== 'notification.created') return;
        const payload = event.payload as { dedupeKey: string; userIds: string[] };
        // payload보다 현재 상태: 아직 읽지 않은 알림만 보낸다 (그 사이 읽었으면 보내지 않음)
        const rows = await tx.notification.findMany({
          where: { dedupeKey: payload.dedupeKey, userId: { in: payload.userIds }, readAt: null },
          select: { id: true, userId: true, workspaceId: true, title: true, body: true, link: true },
        });
        for (const n of rows) {
          await this.sendToUser(n.userId, { title: n.title, body: n.body, url: `/w/${n.workspaceId}${n.link ?? ''}`, tag: n.id }, tx);
        }
      },
    });
  }

  config(): PushConfigDto {
    return { enabled: this.configured, publicKey: this.configured ? env().VAPID_PUBLIC_KEY! : null };
  }

  private assertConfigured(): void {
    if (!this.configured) throw new AppError('PUSH_NOT_CONFIGURED', 503, '서버에 휴대폰 알림(Web Push)이 설정되어 있지 않습니다');
  }

  async list(userId: string): Promise<PushSubscriptionDto[]> {
    const rows = await this.prisma.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => ({ id: r.id, endpoint: r.endpoint, label: r.label, createdAt: r.createdAt.toISOString(), lastSuccessAt: r.lastSuccessAt?.toISOString() ?? null }));
  }

  /** 같은 브라우저(endpoint)는 1행. 다른 계정으로 로그인해 다시 켜면 지금 사용자로 옮긴다 */
  async subscribe(userId: string, input: PushSubscriptionInput): Promise<PushSubscriptionDto[]> {
    this.assertConfigured();
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: { userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, label: input.label ?? null },
      update: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth, label: input.label ?? null, failureCount: 0 },
    });
    return this.list(userId);
  }

  /** 본인 구독만 지운다 (없으면 조용히 넘어간다) */
  async unsubscribe(userId: string, by: { endpoint?: string; id?: string }): Promise<PushSubscriptionDto[]> {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, ...(by.endpoint ? { endpoint: by.endpoint } : { id: by.id }) } });
    return this.list(userId);
  }

  /** 시험 알림: 지금 사용자의 모든 기기로. 보낸 기기 수를 돌려준다 */
  async sendTest(userId: string): Promise<{ sent: number; failed: number }> {
    this.assertConfigured();
    return this.sendToUser(userId, { title: 'Life OS 휴대폰 알림', body: '이 기기에서 알림을 받을 수 있습니다.', url: '/', tag: `test-${Date.now()}` });
  }

  /** 실패는 던지지 않는다 (재시도로 다른 기기에 두 번 가지 않게). 만료된 구독은 지운다 */
  async sendToUser(userId: string, message: PushMessage, db: Tx | PrismaService = this.prisma): Promise<{ sent: number; failed: number }> {
    if (!this.configured) return { sent: 0, failed: 0 };
    const subs = await db.pushSubscription.findMany({ where: { userId } });
    let sent = 0;
    let failed = 0;
    const body = JSON.stringify({ title: message.title, body: message.body ?? '', url: message.url, tag: message.tag });
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 86_400, timeout: 10_000 });
        await db.pushSubscription.update({ where: { id: s.id }, data: { lastSuccessAt: new Date(), failureCount: 0 } });
        sent++;
      } catch (err) {
        failed++;
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410 || s.failureCount + 1 >= MAX_FAILURES) {
          await db.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
        } else {
          await db.pushSubscription.update({ where: { id: s.id }, data: { failureCount: { increment: 1 } } });
        }
        // endpoint·키는 로그에 남기지 않는다
        this.logger.warn(`푸시 전송 실패 (구독 ${s.id}, 상태 ${status ?? '알 수 없음'})`);
      }
    }
    return { sent, failed };
  }
}
