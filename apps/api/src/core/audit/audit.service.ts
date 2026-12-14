import { Injectable } from '@nestjs/common';
import type { ActivityDto, ActivityPageDto, AuditAction } from '@life-os/contracts';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';

export interface AuditEntry {
  action: AuditAction;
  workspaceId?: string | null;
  actorId?: string | null;
  entityType?: string;
  entityId?: string;
  /** 비밀번호·토큰 등 민감정보 금지 */
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** 감사 로그 기록. 도메인 변경과 같은 트랜잭션(tx)에서 호출해 원자성을 보장한다. */
  async record(tx: Tx | PrismaService, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        action: entry.action,
        workspaceId: entry.workspaceId ?? null,
        actorId: entry.actorId ?? null,
        entityType: entry.entityType,
        entityId: entry.entityId,
        metadata: (entry.metadata ?? {}) as object,
      },
    });
  }

  /** 한 엔티티의 특정 action 기록 (최신순). 예: 문서 다운로드 이력 */
  async listForEntity(workspaceId: string, entityType: string, entityId: string, actions: AuditAction[], limit = 20): Promise<{ at: string; actorId: string | null; metadata: Record<string, unknown> }[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: { workspaceId, entityType, entityId, action: { in: actions } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { createdAt: true, actorId: true, metadata: true },
    });
    return rows.map((r) => ({ at: r.createdAt.toISOString(), actorId: r.actorId, metadata: (r.metadata ?? {}) as Record<string, unknown> }));
  }

  /** Workspace 범위 활동 (최신순, 커서 페이지네이션) */
  /** hiddenPrefixes: 요청한 멤버가 볼 수 없는 모듈의 action 접두어 (Phase 5 공개 범위) */
  async listForWorkspace(workspaceId: string, limit: number, cursor?: string, hiddenPrefixes: string[] = []): Promise<ActivityPageDto> {
    const decoded = decodeCursor(cursor);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        workspaceId,
        ...(hiddenPrefixes.length && { NOT: hiddenPrefixes.map((p) => ({ action: { startsWith: p } })) }),
        ...(decoded && {
          OR: [{ createdAt: { lt: decoded.createdAt } }, { createdAt: decoded.createdAt, id: { lt: decoded.id } }],
        }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { actor: { select: { displayName: true } } },
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(
        (row): ActivityDto => ({
          id: row.id,
          action: row.action,
          actorName: row.actor?.displayName ?? null,
          entityType: row.entityType,
          entityId: row.entityId,
          metadata: (row.metadata ?? {}) as Record<string, unknown>,
          createdAt: row.createdAt.toISOString(),
        }),
      ),
      nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor?: string): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(iso ?? '');
  if (!id || Number.isNaN(createdAt.getTime())) return null;
  return { createdAt, id };
}
