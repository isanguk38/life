import { AppError } from './app-error';
import type { PrismaService, Tx } from '../infrastructure/prisma.service';

/** 담당자 지정 전: 같은 Workspace 멤버인지 확인 (클라이언트가 보낸 사용자 id를 믿지 않는다) */
export async function assertWorkspaceMember(db: Tx | PrismaService, workspaceId: string, userId: string): Promise<void> {
  const found = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { userId: true } });
  if (!found) throw new AppError('VALIDATION_FAILED', 400, '이 공간의 멤버만 담당자로 지정할 수 있습니다');
}

/** 사용자 id → 표시 이름 (이 Workspace 멤버만. 나간 멤버는 결과에 없음) */
export async function memberNames(db: Tx | PrismaService, workspaceId: string, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map();
  const rows = await db.workspaceMember.findMany({
    where: { workspaceId, userId: { in: unique } },
    select: { userId: true, user: { select: { displayName: true } } },
  });
  return new Map(rows.map((r) => [r.userId, r.user.displayName]));
}
