import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { NotificationDto, NotificationListDto } from '@life-os/contracts';
import type { Notification } from '@life-os/database';
import { Errors } from '../../common/app-error';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { EventsService } from '../events/events.service';

export interface NotifyInput {
  workspaceId: string;
  userIds: string[];
  title: string;
  body?: string | null;
  link?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  /** 멱등 키 (사용자별 unique). 같은 키로 다시 부르면 새로 만들지 않는다 */
  dedupeKey: string;
}

/**
 * 앱 안 알림 (notifications 테이블 소유). 사용자는 자기 알림만 본다.
 * 만들기는 다른 모듈(자동화)이 트랜잭션 안에서 notify()를 호출한다. 휴대폰 푸시는 notification.created 이벤트로 PushService가 보낸다.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  /** 지금 이 Workspace 멤버인 사용자에게만 만든다 (나간 사용자 제외). 만든 수를 돌려준다 */
  async notify(tx: Tx, input: NotifyInput): Promise<number> {
    const members = await tx.workspaceMember.findMany({
      where: { workspaceId: input.workspaceId, userId: { in: [...new Set(input.userIds)] } },
      select: { userId: true },
    });
    if (!members.length) return 0;
    const created = await tx.notification.createMany({
      data: members.map((m) => ({
        workspaceId: input.workspaceId,
        userId: m.userId,
        title: input.title,
        body: input.body ?? null,
        link: input.link ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        dedupeKey: input.dedupeKey,
      })),
      skipDuplicates: true,
    });
    // 새로 만든 알림이 있으면 같은 트랜잭션에서 이벤트 → 워커가 휴대폰 푸시 전송 (Phase 5)
    if (created.count > 0) {
      await this.events.publish(tx, input.workspaceId, 'notification.created', { type: input.sourceType ?? 'notification', id: input.sourceId ?? randomUUID() }, { dedupeKey: input.dedupeKey, userIds: members.map((m) => m.userId) }, { actor: { type: 'system', id: null } });
    }
    return created.count;
  }

  private toDto(n: Notification): NotificationDto {
    return { id: n.id, title: n.title, body: n.body, link: n.link, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() };
  }

  async list(workspaceId: string, userId: string, query: { unread: boolean; limit: number }): Promise<NotificationListDto> {
    const where = { workspaceId, userId, ...(query.unread ? { readAt: null } : {}) };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit }),
      this.prisma.notification.count({ where: { workspaceId, userId, readAt: null } }),
    ]);
    return { items: rows.map((n) => this.toDto(n)), unreadCount };
  }

  async markRead(workspaceId: string, userId: string, id: string): Promise<void> {
    const updated = await this.prisma.notification.updateMany({ where: { id, workspaceId, userId, readAt: null }, data: { readAt: new Date() } });
    if (updated.count === 0) {
      const exists = await this.prisma.notification.count({ where: { id, workspaceId, userId } });
      if (!exists) throw Errors.notFound('알림');
    }
  }

  async markAllRead(workspaceId: string, userId: string): Promise<number> {
    const updated = await this.prisma.notification.updateMany({ where: { workspaceId, userId, readAt: null }, data: { readAt: new Date() } });
    return updated.count;
  }
}
