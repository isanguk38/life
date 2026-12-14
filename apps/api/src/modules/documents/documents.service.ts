import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  addDays,
  AgendaEntryDto,
  AuditActions,
  createDocumentSchema,
  daysBetween,
  DOCUMENT_CATEGORY_LABEL,
  DocumentDetailDto,
  DocumentDto,
  documentQuerySchema,
  DocumentVersionDto,
  EntitySummary,
  todayIn,
  updateDocumentSchema,
} from '@life-os/contracts';
import type { Document, DocumentVersion, Prisma, StoredFile } from '@life-os/database';
import { z } from 'zod';
import { Errors } from '../../common/app-error';
import { memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, toDbDate, toDbDateOrNull } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FilesService } from '../files/files.service';

type VersionWithFile = DocumentVersion & { file: StoredFile };

/**
 * 문서 (documents, document_versions 소유). 파일 바이트는 files 모듈이 암호화해 저장한다.
 * - 버전 번호는 current_version 원자적 증가로 정한다 → 동시에 올려도 겹치지 않는다.
 * - 다운로드는 매 요청 멤버십·모듈 공개 범위를 확인(WorkspaceGuard)한 뒤 감사 로그(document.downloaded)를 남기고 내보낸다. 공개 URL 없음.
 * - 매일 아침: 유효기간 30일 전 ~ 7일 지난 문서마다 document.expiring 이벤트.
 */
@Injectable()
export class DocumentsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly workspaces: WorkspacesService,
    private readonly files: FilesService,
    private readonly scheduler: SchedulerService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      documents: await db.document.findMany({ where: { workspaceId } }),
      document_versions: await db.documentVersion.findMany({ where: { workspaceId } }),
    };
  }

  onModuleInit(): void {
    this.scheduler.registerDaily({
      name: 'documents.expiring-scan',
      requires: ['documents', 'automation'],
      run: async (tx, workspaceId, today) => {
        const rows = await tx.document.findMany({
          where: { workspaceId, archivedAt: null, expiresOn: { gte: toDbDate(addDays(today, -7)), lte: toDbDate(addDays(today, 30)) } },
          select: { id: true, title: true, category: true, expiresOn: true },
        });
        for (const d of rows) {
          const expiresOn = fromDbDate(d.expiresOn!);
          await this.events.publish(
            tx,
            workspaceId,
            'document.expiring',
            { type: 'document', id: d.id },
            { documentId: d.id, title: d.title, category: d.category, expiresOn, daysLeft: daysBetween(today, expiresOn) },
            { actor: { type: 'system', id: null } },
          );
        }
      },
    });
  }

  private async today(workspaceId: string): Promise<string> {
    const { timezone } = await this.workspaces.getSettings(workspaceId);
    return todayIn(timezone);
  }

  private versionDto(v: VersionWithFile, names: Map<string, string>): DocumentVersionDto {
    return {
      id: v.id,
      version: v.version,
      fileId: v.fileId,
      fileName: v.file.originalName,
      mimeType: v.file.mimeType,
      size: v.file.size,
      uploadedByName: v.uploadedById ? (names.get(v.uploadedById) ?? null) : null,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private async toDtos(db: Tx | PrismaService, workspaceId: string, rows: Document[], today: string): Promise<DocumentDto[]> {
    if (!rows.length) return [];
    const latest = await db.documentVersion.findMany({
      where: { OR: rows.filter((r) => r.currentVersion > 0).map((r) => ({ documentId: r.id, version: r.currentVersion })) },
      include: { file: true },
    });
    const names = await memberNames(db, workspaceId, latest.map((v) => v.uploadedById));
    const byDoc = new Map(latest.map((v) => [v.documentId, v]));
    return rows.map((d) => {
      const expiresOn = fromDbDate(d.expiresOn);
      const v = byDoc.get(d.id);
      return {
        id: d.id,
        title: d.title,
        category: d.category,
        expiresOn,
        daysLeft: expiresOn ? daysBetween(today, expiresOn) : null,
        notes: d.notes,
        currentVersion: d.currentVersion,
        latest: v ? this.versionDto(v, names) : null,
        archived: d.archivedAt !== null,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      };
    });
  }

  private async findOwned(db: Tx | PrismaService, workspaceId: string, id: string): Promise<Document> {
    const d = await db.document.findFirst({ where: { id, workspaceId } });
    if (!d) throw Errors.notFound('문서');
    return d;
  }

  async list(workspaceId: string, q: z.output<typeof documentQuerySchema>): Promise<DocumentDto[]> {
    const today = await this.today(workspaceId);
    const where: Prisma.DocumentWhereInput = {
      workspaceId,
      ...(q.archived === 'true' ? {} : { archivedAt: null }),
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { notes: { contains: q.q, mode: 'insensitive' } }] } : {}),
      ...(q.expiringWithin !== undefined ? { expiresOn: { lte: toDbDate(addDays(today, q.expiringWithin)) } } : {}),
    };
    const rows = await this.prisma.document.findMany({
      where,
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { expiresOn: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }],
      take: 500,
    });
    return this.toDtos(this.prisma, workspaceId, rows, today);
  }

  async detail(workspaceId: string, id: string): Promise<DocumentDetailDto> {
    const today = await this.today(workspaceId);
    const d = await this.findOwned(this.prisma, workspaceId, id);
    const [dto] = await this.toDtos(this.prisma, workspaceId, [d], today);
    const versions = await this.prisma.documentVersion.findMany({ where: { documentId: id }, include: { file: true }, orderBy: { version: 'desc' } });
    const downloads = await this.audit.listForEntity(workspaceId, 'document', id, [AuditActions.DOCUMENT_DOWNLOADED]);
    const names = await memberNames(this.prisma, workspaceId, [...versions.map((v) => v.uploadedById), ...downloads.map((x) => x.actorId)]);
    return {
      ...dto!,
      versions: versions.map((v) => this.versionDto(v, names)),
      downloads: downloads.map((x) => ({ at: x.at, byName: x.actorId ? (names.get(x.actorId) ?? null) : null, version: Number(x.metadata.version ?? 0) })),
    };
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createDocumentSchema>): Promise<DocumentDto> {
    const today = await this.today(member.workspaceId);
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          workspaceId: member.workspaceId,
          title: input.title,
          category: input.category,
          expiresOn: toDbDateOrNull(input.expiresOn) ?? null,
          notes: input.notes ?? null,
          createdById: member.userId,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.DOCUMENT_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'document',
        entityId: created.id,
        metadata: { title: created.title, category: created.category },
      });
      return (await this.toDtos(tx, member.workspaceId, [created], today))[0]!;
    });
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateDocumentSchema>): Promise<DocumentDto> {
    const today = await this.today(member.workspaceId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findOwned(tx, member.workspaceId, id);
      const updated = await tx.document.update({
        where: { id },
        data: {
          title: input.title,
          category: input.category,
          expiresOn: toDbDateOrNull(input.expiresOn),
          notes: input.notes === undefined ? undefined : input.notes,
          archivedAt: input.archived === undefined ? undefined : input.archived ? (existing.archivedAt ?? new Date()) : null,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.DOCUMENT_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'document',
        entityId: id,
        metadata: { title: updated.title },
      });
      return (await this.toDtos(tx, member.workspaceId, [updated], today))[0]!;
    });
  }

  /** 새 버전 파일 올리기. 저장소 쓰기 후 트랜잭션이 실패하면 객체를 지운다 */
  async addVersion(member: WorkspaceMemberContext, id: string, file: { buffer: Buffer; originalname: string; size: number } | undefined): Promise<DocumentDto> {
    const today = await this.today(member.workspaceId);
    let storageKey: string | null = null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.findOwned(tx, member.workspaceId, id);
        const put = await this.files.putDocument(tx, member, file);
        storageKey = put.storageKey;
        // 원자적 증가: 동시에 올려도 번호가 겹치지 않는다 (행 잠금)
        const doc = await tx.document.update({ where: { id }, data: { currentVersion: { increment: 1 } } });
        await tx.documentVersion.create({
          data: { workspaceId: member.workspaceId, documentId: id, version: doc.currentVersion, fileId: put.file.id, uploadedById: member.userId },
        });
        await this.audit.record(tx, {
          action: AuditActions.DOCUMENT_VERSION_ADDED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'document',
          entityId: id,
          metadata: { title: doc.title, version: doc.currentVersion },
        });
        return (await this.toDtos(tx, member.workspaceId, [doc], today))[0]!;
      });
    } catch (e) {
      if (storageKey) await this.files.removeObjects([storageKey]);
      throw e;
    }
  }

  /** 다운로드: 감사 로그를 먼저 남긴 뒤 복호화한 내용을 돌려준다 */
  async download(member: WorkspaceMemberContext, id: string, version: number | null): Promise<{ fileName: string; mimeType: string; body: Buffer }> {
    const d = await this.findOwned(this.prisma, member.workspaceId, id);
    const target = version ?? d.currentVersion;
    const v = await this.prisma.documentVersion.findUnique({ where: { documentId_version: { documentId: id, version: target } } });
    if (!v) throw Errors.notFound('문서 파일');
    const { file, body } = await this.files.readDocument(member.workspaceId, v.fileId);
    await this.audit.record(this.prisma, {
      action: AuditActions.DOCUMENT_DOWNLOADED,
      workspaceId: member.workspaceId,
      actorId: member.userId,
      entityType: 'document',
      entityId: id,
      metadata: { title: d.title, version: target },
    });
    return { fileName: file.originalName, mimeType: file.mimeType, body };
  }

  /** 삭제: 버전·파일 행을 한 트랜잭션에서 지우고, 커밋 후 저장소 객체를 지운다 */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    const keys = await this.prisma.$transaction(async (tx) => {
      const d = await this.findOwned(tx, member.workspaceId, id);
      const versions = await tx.documentVersion.findMany({ where: { documentId: id }, select: { fileId: true } });
      await tx.document.delete({ where: { id } });
      const keys = await this.files.deleteRecords(tx, member.workspaceId, versions.map((v) => v.fileId));
      await this.audit.record(tx, {
        action: AuditActions.DOCUMENT_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'document',
        entityId: id,
        metadata: { title: d.title },
      });
      await this.events.publish(tx, member.workspaceId, 'document.deleted', { type: 'document', id }, { documentId: id }, { actor: { type: 'user', id: member.userId } });
      return keys;
    });
    await this.files.removeObjects(keys);
  }

  /* ───────── 다른 모듈용 공개 메서드 ───────── */

  async agenda(workspaceId: string, from: string, to: string): Promise<AgendaEntryDto[]> {
    const rows = await this.prisma.document.findMany({
      where: { workspaceId, archivedAt: null, expiresOn: { gte: toDbDate(from), lte: toDbDate(to) } },
      take: 500,
    });
    return rows.map((d) => {
      const on = fromDbDate(d.expiresOn!);
      return {
        key: `document:${d.id}`,
        source: 'document' as const,
        id: d.id,
        title: `${d.title} 만료`,
        startsOn: on,
        endsOn: on,
        startTime: null,
        endTime: null,
        detail: DOCUMENT_CATEGORY_LABEL[d.category],
        done: false,
      };
    });
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.document.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, title: true, category: true, expiresOn: true } });
    return new Map(rows.map((r) => [r.id, { id: r.id, title: r.title, subtitle: this.subtitle(r.category, r.expiresOn) }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.document.findMany({
      where: { workspaceId, OR: [{ title: { contains: q, mode: 'insensitive' } }, { notes: { contains: q, mode: 'insensitive' } }] },
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: { id: true, title: true, category: true, expiresOn: true },
    });
    return rows.map((r) => ({ id: r.id, title: r.title, subtitle: this.subtitle(r.category, r.expiresOn) }));
  }

  private subtitle(category: Document['category'], expiresOn: Date | null): string {
    const label = DOCUMENT_CATEGORY_LABEL[category];
    return expiresOn ? `${label} · ${fromDbDate(expiresOn)}까지` : label;
  }
}
