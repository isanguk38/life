import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  createCustomModuleSchema,
  CustomField,
  CustomModuleDto,
  customRecordQuerySchema,
  CustomRecordDto,
  CustomValue,
  installTemplateSchema,
  mergeCustomFields,
  ModuleTemplateDto,
  publishTemplateSchema,
  templateQuerySchema,
  updateCustomModuleSchema,
  validateCustomRecord,
} from '@life-os/contracts';
import type { CustomModule, CustomRecord, ModuleTemplate, Prisma } from '@life-os/database';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { memberNames } from '../../common/members';
import { AuthUser, WorkspaceMemberContext } from '../../common/request-context';
import { AuditService } from '../../core/audit/audit.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newFieldKey(): string {
  const bytes = randomBytes(6);
  return `f_${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`;
}

const json = (v: unknown) => v as Prisma.InputJsonValue;
const fieldsOf = (m: { fields: Prisma.JsonValue }) => m.fields as unknown as CustomField[];

/**
 * 나만의 모듈 (custom_modules, custom_records) + 공유 템플릿 (module_templates) 소유.
 * - 칸 정의 변경은 version 조건부 갱신. 기존 칸의 종류는 바꿀 수 없다 (mergeCustomFields).
 * - 기록은 칸 정의로 검증·정리해서 저장한다 (validateCustomRecord). 모르는 칸은 버린다.
 * - 템플릿에는 이름·아이콘·칸 정의만 담는다. 기록과 공간 정보는 절대 넣지 않는다. 공개하면 이 서버의 모든 사용자가 본다.
 */
@Injectable()
export class CustomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      custom_modules: await db.customModule.findMany({ where: { workspaceId } }),
      custom_records: await db.customRecord.findMany({ where: { workspaceId } }),
    };
  }

  /* ───────── 모듈 정의 ───────── */

  private async moduleDtos(db: Tx | PrismaService, rows: CustomModule[]): Promise<CustomModuleDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const counts = await db.customRecord.groupBy({ by: ['moduleId'], where: { moduleId: { in: ids } }, _count: { _all: true } });
    const published = await db.moduleTemplate.findMany({ where: { sourceModuleId: { in: ids }, published: true }, select: { id: true, sourceModuleId: true } });
    return rows.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      icon: m.icon,
      fields: fieldsOf(m),
      recordCount: counts.find((c) => c.moduleId === m.id)?._count._all ?? 0,
      archived: m.archivedAt !== null,
      version: m.version,
      templateId: m.templateId,
      publishedTemplateId: published.find((p) => p.sourceModuleId === m.id)?.id ?? null,
      updatedAt: m.updatedAt.toISOString(),
    }));
  }

  private async findModule(db: Tx | PrismaService, workspaceId: string, id: string): Promise<CustomModule> {
    const m = await db.customModule.findFirst({ where: { id, workspaceId } });
    if (!m) throw Errors.notFound('모듈');
    return m;
  }

  async listModules(workspaceId: string): Promise<CustomModuleDto[]> {
    const rows = await this.prisma.customModule.findMany({ where: { workspaceId }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }] });
    return this.moduleDtos(this.prisma, rows);
  }

  async getModule(workspaceId: string, id: string): Promise<CustomModuleDto> {
    return (await this.moduleDtos(this.prisma, [await this.findModule(this.prisma, workspaceId, id)]))[0]!;
  }

  private duplicate(e: unknown): never {
    if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 모듈이 있습니다');
    throw e;
  }

  async createModule(member: WorkspaceMemberContext, input: z.output<typeof createCustomModuleSchema>, templateId: string | null = null): Promise<CustomModuleDto> {
    const merged = mergeCustomFields([], input.fields.map((f) => ({ ...f, key: undefined })), newFieldKey);
    if ('error' in merged) throw new AppError('CUSTOM_FIELD_CHANGE_INVALID', 400, merged.error);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.customModule.create({
          data: {
            workspaceId: member.workspaceId,
            name: input.name,
            description: input.description ?? null,
            icon: input.icon,
            fields: json(merged.fields),
            templateId,
            createdById: member.userId,
          },
        });
        await this.audit.record(tx, {
          action: templateId ? AuditActions.TEMPLATE_INSTALLED : AuditActions.CUSTOM_MODULE_CREATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'custom_module',
          entityId: created.id,
          metadata: { name: created.name },
        });
        return (await this.moduleDtos(tx, [created]))[0]!;
      });
    } catch (e) {
      return this.duplicate(e);
    }
  }

  async updateModule(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateCustomModuleSchema>): Promise<CustomModuleDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await this.findModule(tx, member.workspaceId, id);
        let fields: CustomField[] | undefined;
        if (input.fields) {
          const merged = mergeCustomFields(fieldsOf(existing), input.fields, newFieldKey);
          if ('error' in merged) throw new AppError('CUSTOM_FIELD_CHANGE_INVALID', 400, merged.error);
          fields = merged.fields;
        }
        const changed = await tx.customModule.updateMany({
          where: { id, version: input.version },
          data: {
            name: input.name,
            description: input.description === undefined ? undefined : input.description,
            icon: input.icon,
            fields: fields ? json(fields) : undefined,
            archivedAt: input.archived === undefined ? undefined : input.archived ? (existing.archivedAt ?? new Date()) : null,
            version: { increment: 1 },
          },
        });
        if (changed.count === 0) throw new AppError('VERSION_CONFLICT', 409, '다른 사람이 먼저 모듈을 고쳤습니다. 새로고침 후 다시 고치세요');
        const updated = await tx.customModule.findUniqueOrThrow({ where: { id } });
        await this.audit.record(tx, {
          action: AuditActions.CUSTOM_MODULE_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'custom_module',
          entityId: id,
          metadata: { name: updated.name },
        });
        return (await this.moduleDtos(tx, [updated]))[0]!;
      });
    } catch (e) {
      return this.duplicate(e);
    }
  }

  /** 모듈 삭제: 기록도 함께 지운다. 공개한 템플릿은 남는다 (구조만 담겨 있으므로) */
  async deleteModule(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const m = await this.findModule(tx, member.workspaceId, id);
      await tx.customModule.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.CUSTOM_MODULE_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'custom_module',
        entityId: id,
        metadata: { name: m.name },
      });
    });
  }

  /* ───────── 기록 ───────── */

  private async recordDtos(db: Tx | PrismaService, workspaceId: string, rows: CustomRecord[]): Promise<CustomRecordDto[]> {
    const names = await memberNames(db, workspaceId, rows.map((r) => r.createdById));
    return rows.map((r) => ({
      id: r.id,
      data: r.data as Record<string, CustomValue>,
      createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async listRecords(workspaceId: string, moduleId: string, q: z.output<typeof customRecordQuerySchema>): Promise<CustomRecordDto[]> {
    const m = await this.findModule(this.prisma, workspaceId, moduleId);
    const keyword = q.q?.toLowerCase();
    // 검색은 현재 칸의 값에서만 (칸 key나 지운 칸의 값에는 걸리지 않게)
    const rows = await this.prisma.customRecord.findMany({ where: { moduleId: m.id }, orderBy: { createdAt: 'desc' }, take: keyword ? 2000 : q.limit });
    const keys = fieldsOf(m).map((f) => f.key);
    const filtered = keyword
      ? rows.filter((r) => keys.some((k) => String((r.data as Record<string, unknown>)[k] ?? '').toLowerCase().includes(keyword))).slice(0, q.limit)
      : rows;
    return this.recordDtos(this.prisma, workspaceId, filtered);
  }

  private validate(m: CustomModule, data: Record<string, unknown>): Record<string, CustomValue> {
    if (m.archivedAt) throw new AppError('VALIDATION_FAILED', 400, '보관한 모듈에는 기록을 추가·수정할 수 없습니다');
    const result = validateCustomRecord(fieldsOf(m), data);
    if ('error' in result) throw new AppError('CUSTOM_RECORD_INVALID', 400, result.error);
    return result.data;
  }

  async createRecord(member: WorkspaceMemberContext, moduleId: string, data: Record<string, unknown>): Promise<CustomRecordDto> {
    return this.prisma.$transaction(async (tx) => {
      const m = await this.findModule(tx, member.workspaceId, moduleId);
      const clean = this.validate(m, data);
      const created = await tx.customRecord.create({ data: { workspaceId: member.workspaceId, moduleId, data: json(clean), createdById: member.userId } });
      await this.audit.record(tx, {
        action: AuditActions.CUSTOM_RECORD_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'custom_module',
        entityId: moduleId,
        metadata: { module: m.name },
      });
      return (await this.recordDtos(tx, member.workspaceId, [created]))[0]!;
    });
  }

  /** 수정: 지운 칸에 남아 있던 값은 그대로 두고 현재 칸만 덮어쓴다 */
  async updateRecord(member: WorkspaceMemberContext, moduleId: string, recordId: string, data: Record<string, unknown>): Promise<CustomRecordDto> {
    return this.prisma.$transaction(async (tx) => {
      const m = await this.findModule(tx, member.workspaceId, moduleId);
      const existing = await tx.customRecord.findFirst({ where: { id: recordId, moduleId } });
      if (!existing) throw Errors.notFound('기록');
      const clean = this.validate(m, data);
      const updated = await tx.customRecord.update({
        where: { id: recordId },
        data: { data: json({ ...(existing.data as Record<string, unknown>), ...clean }), updatedById: member.userId },
      });
      await this.audit.record(tx, {
        action: AuditActions.CUSTOM_RECORD_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'custom_module',
        entityId: moduleId,
        metadata: { module: m.name },
      });
      return (await this.recordDtos(tx, member.workspaceId, [updated]))[0]!;
    });
  }

  async deleteRecord(member: WorkspaceMemberContext, moduleId: string, recordId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const m = await this.findModule(tx, member.workspaceId, moduleId);
      const r = await tx.customRecord.deleteMany({ where: { id: recordId, moduleId } });
      if (r.count === 0) throw Errors.notFound('기록');
      await this.audit.record(tx, {
        action: AuditActions.CUSTOM_RECORD_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'custom_module',
        entityId: moduleId,
        metadata: { module: m.name },
      });
    });
  }

  /* ───────── 템플릿 ───────── */

  private async templateDtos(rows: ModuleTemplate[], userId: string): Promise<ModuleTemplateDto[]> {
    const authors = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.authorId).filter((v): v is string => Boolean(v)) } },
      select: { id: true, displayName: true },
    });
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      icon: t.icon,
      fields: fieldsOf(t).map((f) => ({ label: f.label, type: f.type, required: f.required, options: f.options })),
      authorName: authors.find((a) => a.id === t.authorId)?.displayName ?? null,
      mine: t.authorId === userId,
      installCount: t.installCount,
      published: t.published,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  /** 공개 템플릿 목록 (로그인한 사용자). mine=true면 내가 만든 것 (공개 중단 포함) */
  async listTemplates(user: AuthUser, q: z.output<typeof templateQuerySchema>): Promise<ModuleTemplateDto[]> {
    const rows = await this.prisma.moduleTemplate.findMany({
      where: {
        ...(q.mine === 'true' ? { authorId: user.userId } : { published: true }),
        ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ installCount: 'desc' }, { updatedAt: 'desc' }],
      take: 100,
    });
    return this.templateDtos(rows, user.userId);
  }

  /**
   * 공개: 모듈의 구조 스냅숏을 템플릿으로. 같은 모듈을 내가 이미 공개했으면 그 템플릿을 새 구조로 갱신한다.
   * ADMIN 이상 (공간 밖으로 구조를 내보내는 일이라)
   */
  async publish(member: WorkspaceMemberContext, input: z.output<typeof publishTemplateSchema>): Promise<ModuleTemplateDto> {
    const t = await this.prisma.$transaction(async (tx) => {
      const m = await this.findModule(tx, member.workspaceId, input.moduleId);
      const snapshot = json(fieldsOf(m).map((f) => ({ ...f })));
      const existing = await tx.moduleTemplate.findFirst({ where: { sourceModuleId: m.id, authorId: member.userId } });
      const saved = existing
        ? await tx.moduleTemplate.update({
            where: { id: existing.id },
            data: { name: m.name, description: input.description ?? m.description, icon: m.icon, fields: snapshot, published: true },
          })
        : await tx.moduleTemplate.create({
            data: { authorId: member.userId, sourceModuleId: m.id, name: m.name, description: input.description ?? m.description, icon: m.icon, fields: snapshot },
          });
      await this.audit.record(tx, {
        action: AuditActions.TEMPLATE_PUBLISHED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'custom_module',
        entityId: m.id,
        metadata: { name: m.name, templateId: saved.id },
      });
      return saved;
    });
    return (await this.templateDtos([t], member.userId))[0]!;
  }

  /** 공개 중단: 만든 사람만. 이미 설치한 모듈은 그대로 */
  async unpublish(user: AuthUser, templateId: string): Promise<void> {
    const changed = await this.prisma.moduleTemplate.updateMany({ where: { id: templateId, authorId: user.userId }, data: { published: false } });
    if (changed.count === 0) throw new AppError('TEMPLATE_NOT_FOUND', 404, '템플릿을 찾을 수 없습니다');
    await this.audit.record(this.prisma, { action: AuditActions.TEMPLATE_UNPUBLISHED, actorId: user.userId, entityType: 'module_template', entityId: templateId });
  }

  /** 설치: 공개된 템플릿의 구조로 이 공간에 새 모듈을 만든다 (칸 key는 새로). 설치 횟수는 원자적으로 증가 */
  async install(member: WorkspaceMemberContext, templateId: string, input: z.output<typeof installTemplateSchema>): Promise<CustomModuleDto> {
    const t = await this.prisma.moduleTemplate.findFirst({ where: { id: templateId, published: true } });
    if (!t) throw new AppError('TEMPLATE_NOT_FOUND', 404, '템플릿을 찾을 수 없습니다');
    const created = await this.createModule(
      member,
      {
        name: input.name ?? t.name,
        description: t.description,
        icon: t.icon,
        fields: fieldsOf(t).map((f) => ({ label: f.label, type: f.type, required: f.required, options: f.options })),
      },
      t.id,
    );
    await this.prisma.moduleTemplate.update({ where: { id: t.id }, data: { installCount: { increment: 1 } } });
    return created;
  }
}
