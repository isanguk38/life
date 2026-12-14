import { Injectable } from '@nestjs/common';
import type { EntityRef, LinkRelation } from '@life-os/contracts';
import type { PrismaService, Tx } from '../../infrastructure/prisma.service';

/**
 * Life Graph 저장소 (entity_links 소유). 다른 모듈에 의존하지 않는 쓰기 전용 기능만 둔다 →
 * 구독 같은 모듈 Consumer도 순환 의존 없이 자동 연결을 만들 수 있다. 조회·검증은 GraphService.
 */
@Injectable()
export class LinksService {
  /** 공간 데이터 내보내기 (Phase 7): 연결 목록 */
  async exportData(db: Tx, workspaceId: string): Promise<{ sourceType: string; targetType: string }[]> {
    return db.entityLink.findMany({ where: { workspaceId } });
  }

  /** 연결 추가. 이미 있으면 아무것도 하지 않는다 (unique 제약으로 동시 요청도 1개) */
  async link(tx: Tx, workspaceId: string, source: EntityRef, target: EntityRef, relation: LinkRelation, createdById: string | null): Promise<void> {
    await tx.entityLink.createMany({
      data: [{ workspaceId, sourceType: source.type, sourceId: source.id, targetType: target.type, targetId: target.id, relation, createdById }],
      skipDuplicates: true,
    });
  }

  async unlink(tx: Tx, workspaceId: string, source: EntityRef, target: EntityRef, relation: LinkRelation): Promise<void> {
    await tx.entityLink.deleteMany({
      where: { workspaceId, sourceType: source.type, sourceId: source.id, targetType: target.type, targetId: target.id, relation },
    });
  }

  /** 이 엔티티에서 나가는 특정 종류 연결의 대상 id (소유 모듈이 자기 화면에 연결 항목을 보여 줄 때) */
  async targetsOf(db: Tx | PrismaService, workspaceId: string, source: EntityRef, targetType: EntityRef['type']): Promise<string[]> {
    const rows = await db.entityLink.findMany({
      where: { workspaceId, sourceType: source.type, sourceId: source.id, targetType },
      select: { targetId: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => r.targetId);
  }

  /** 엔티티가 삭제되면 그 엔티티가 들어간 연결을 모두 지운다 (삭제 이벤트 Consumer) */
  async removeAllFor(tx: Tx, workspaceId: string, ref: EntityRef): Promise<number> {
    const r = await tx.entityLink.deleteMany({
      where: { workspaceId, OR: [{ sourceType: ref.type, sourceId: ref.id }, { targetType: ref.type, targetId: ref.id }] },
    });
    return r.count;
  }
}
