import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  addDays,
  AgendaEntryDto,
  AuditActions,
  averageEconomy,
  createVehicleLogSchema,
  createVehicleSchema,
  daysBetween,
  EntitySummary,
  fuelEconomyByLog,
  todayIn,
  updateVehicleSchema,
  VehicleDetailDto,
  VehicleDto,
  VehicleLogDto,
  vehicleMaintenanceSchema,
  VehicleStatsDto,
} from '@life-os/contracts';
import type { Vehicle, VehicleLog } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, money, toDbDate, toDbDateOrNull } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { LinksService } from '../../core/graph/links.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FinanceService } from '../finance/finance.service';
import { MaintenanceService } from '../maintenance/maintenance.service';

const DUE_KIND_LABEL = { inspection: '정기 검사', insurance: '보험' } as const;

/**
 * 자동차 (vehicles, vehicle_logs 소유).
 * - 비용은 재정 모듈이 켜져 있으면 같은 트랜잭션에서 지출(출처 vehicle)로 기록한다. 꺼져 있어도 유지비 통계용으로 비용은 남긴다.
 * - 주행거리는 더 큰 값일 때만 올리는 조건부 갱신 → 동시에 기록해도 최댓값이 남는다.
 * - 소모품 교체 주기는 유지보수 모듈 항목으로 만들고 Life Graph로 연결한다 (vehicle → maintenance_rule).
 * - 매일 아침: 검사·보험 만료 30일 전 ~ 7일 지난 차마다 vehicle.due 이벤트 (자동화 트리거).
 */
@Injectable()
export class VehicleService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly workspaces: WorkspacesService,
    private readonly modules: ModuleRegistryService,
    private readonly finance: FinanceService,
    private readonly maintenance: MaintenanceService,
    private readonly links: LinksService,
    private readonly scheduler: SchedulerService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      vehicles: await db.vehicle.findMany({ where: { workspaceId } }),
      vehicle_logs: await db.vehicleLog.findMany({ where: { workspaceId } }),
    };
  }

  onModuleInit(): void {
    this.scheduler.registerDaily({
      name: 'vehicle.due-scan',
      requires: ['vehicle', 'automation'],
      run: async (tx, workspaceId, today) => {
        const from = toDbDate(addDays(today, -7));
        const to = toDbDate(addDays(today, 30));
        const rows = await tx.vehicle.findMany({
          where: { workspaceId, archivedAt: null, OR: [{ inspectionDueOn: { gte: from, lte: to } }, { insuranceDueOn: { gte: from, lte: to } }] },
          select: { id: true, name: true, inspectionDueOn: true, insuranceDueOn: true },
        });
        for (const v of rows) {
          for (const kind of ['inspection', 'insurance'] as const) {
            const due = kind === 'inspection' ? v.inspectionDueOn : v.insuranceDueOn;
            if (!due || due < from || due > to) continue;
            const dueOn = fromDbDate(due);
            await this.events.publish(
              tx,
              workspaceId,
              'vehicle.due',
              { type: 'vehicle', id: v.id },
              { vehicleId: v.id, name: v.name, kind, dueOn, daysLeft: daysBetween(today, dueOn) },
              { actor: { type: 'system', id: null } },
            );
          }
        }
      },
    });
  }

  private async today(workspaceId: string): Promise<string> {
    const { timezone } = await this.workspaces.getSettings(workspaceId);
    return todayIn(timezone);
  }

  private async findOwned(db: Tx | PrismaService, workspaceId: string, id: string): Promise<Vehicle> {
    const v = await db.vehicle.findFirst({ where: { id, workspaceId } });
    if (!v) throw Errors.notFound('자동차');
    return v;
  }

  private async toDtos(db: Tx | PrismaService, rows: Vehicle[], today: string): Promise<VehicleDto[]> {
    if (!rows.length) return [];
    const year = today.slice(0, 4);
    const logs = await db.vehicleLog.findMany({
      where: { vehicleId: { in: rows.map((r) => r.id) } },
      select: { id: true, vehicleId: true, kind: true, odometer: true, fuelAmount: true, fullTank: true, cost: true, loggedOn: true },
    });
    return rows.map((v) => {
      const mine = logs.filter((l) => l.vehicleId === v.id);
      const economy = fuelEconomyByLog(mine);
      const ordered = mine
        .filter((l) => economy.has(l.id))
        .sort((a, b) => a.odometer! - b.odometer!)
        .map((l) => economy.get(l.id)!);
      return {
        id: v.id,
        name: v.name,
        plate: v.plate,
        fuel: v.fuel,
        odometer: v.odometer,
        inspectionDueOn: fromDbDate(v.inspectionDueOn),
        insuranceDueOn: fromDbDate(v.insuranceDueOn),
        archived: v.archivedAt !== null,
        averageEconomy: averageEconomy(ordered),
        costThisYear: mine.filter((l) => l.cost !== null && fromDbDate(l.loggedOn).startsWith(year)).reduce((s, l) => s + money(l.cost!), 0),
      };
    });
  }

  async list(workspaceId: string, includeArchived: boolean): Promise<VehicleDto[]> {
    const rows = await this.prisma.vehicle.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
    });
    return this.toDtos(this.prisma, rows, await this.today(workspaceId));
  }

  async detail(workspaceId: string, id: string): Promise<VehicleDetailDto> {
    const today = await this.today(workspaceId);
    const v = await this.findOwned(this.prisma, workspaceId, id);
    const [dto] = await this.toDtos(this.prisma, [v], today);
    const logs = await this.prisma.vehicleLog.findMany({ where: { vehicleId: id }, orderBy: [{ loggedOn: 'desc' }, { createdAt: 'desc' }], take: 500 });
    const economy = fuelEconomyByLog(logs);
    const names = await memberNames(this.prisma, workspaceId, logs.map((l) => l.createdById));
    const ruleIds = await this.links.targetsOf(this.prisma, workspaceId, { type: 'vehicle', id }, 'maintenance_rule');
    const maintenanceOn = ruleIds.length ? await this.modules.isEnabled(workspaceId, 'maintenance') : false;
    const summaries = maintenanceOn ? await this.maintenance.summaries(workspaceId, ruleIds) : new Map();
    return {
      ...dto!,
      logs: logs.map((l) => this.logDto(l, economy.get(l.id) ?? null, names)),
      stats: this.stats(logs, today, dto!.averageEconomy),
      maintenance: ruleIds.filter((r) => summaries.has(r)).map((r) => summaries.get(r)!),
    };
  }

  private logDto(l: VehicleLog, economy: number | null, names: Map<string, string>): VehicleLogDto {
    return {
      id: l.id,
      kind: l.kind,
      loggedOn: fromDbDate(l.loggedOn),
      odometer: l.odometer,
      cost: money(l.cost),
      fuelAmount: l.fuelAmount,
      fullTank: l.fullTank,
      note: l.note,
      transactionId: l.transactionId,
      economy,
      createdByName: l.createdById ? (names.get(l.createdById) ?? null) : null,
    };
  }

  /** 최근 12개월 월별 유지비, 총비용, 기록된 주행거리, km당 비용 */
  private stats(logs: VehicleLog[], today: string, avgEconomy: number | null): VehicleStatsDto {
    const months: string[] = [];
    const [y, m] = today.split('-').map(Number) as [number, number];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      months.push(d.toISOString().slice(0, 7));
    }
    const monthly = months.map((month) => ({ month, fuel: 0, service: 0, other: 0 }));
    let totalCost = 0;
    for (const l of logs) {
      if (l.cost === null) continue;
      const c = money(l.cost);
      totalCost += c;
      const row = monthly.find((r) => r.month === fromDbDate(l.loggedOn).slice(0, 7));
      if (row) row[l.kind === 'FUEL' ? 'fuel' : l.kind === 'SERVICE' ? 'service' : 'other'] += c;
    }
    const odos = logs.map((l) => l.odometer).filter((o): o is number => o !== null);
    const distance = odos.length > 1 ? Math.max(...odos) - Math.min(...odos) : 0;
    return { monthly, totalCost, distance, averageEconomy: avgEconomy, costPerKm: distance > 0 ? Math.round(totalCost / distance) : null };
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createVehicleSchema>): Promise<VehicleDto> {
    const today = await this.today(member.workspaceId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.vehicle.create({
          data: {
            workspaceId: member.workspaceId,
            name: input.name,
            plate: input.plate ?? null,
            fuel: input.fuel,
            odometer: input.odometer,
            inspectionDueOn: toDbDateOrNull(input.inspectionDueOn) ?? null,
            insuranceDueOn: toDbDateOrNull(input.insuranceDueOn) ?? null,
            createdById: member.userId,
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.VEHICLE_CREATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'vehicle',
          entityId: created.id,
          metadata: { name: created.name },
        });
        return (await this.toDtos(tx, [created], today))[0]!;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 자동차가 있습니다');
      throw e;
    }
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateVehicleSchema>): Promise<VehicleDto> {
    const today = await this.today(member.workspaceId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await this.findOwned(tx, member.workspaceId, id);
        const updated = await tx.vehicle.update({
          where: { id },
          data: {
            name: input.name,
            plate: input.plate === undefined ? undefined : input.plate,
            fuel: input.fuel,
            inspectionDueOn: toDbDateOrNull(input.inspectionDueOn),
            insuranceDueOn: toDbDateOrNull(input.insuranceDueOn),
            archivedAt: input.archived === undefined ? undefined : input.archived ? (existing.archivedAt ?? new Date()) : null,
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.VEHICLE_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'vehicle',
          entityId: id,
          metadata: { name: updated.name },
        });
        return (await this.toDtos(tx, [updated], today))[0]!;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 자동차가 있습니다');
      throw e;
    }
  }

  /** 삭제: 기록도 지운다. 재정 지출은 실제 지출이라 남긴다 (출처 연결만 사라짐) */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const v = await this.findOwned(tx, member.workspaceId, id);
      await tx.vehicle.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.VEHICLE_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'vehicle',
        entityId: id,
        metadata: { name: v.name },
      });
      await this.events.publish(tx, member.workspaceId, 'vehicle.deleted', { type: 'vehicle', id }, { vehicleId: id }, { actor: { type: 'user', id: member.userId } });
    });
  }

  async addLog(member: WorkspaceMemberContext, vehicleId: string, input: z.output<typeof createVehicleLogSchema>): Promise<VehicleLogDto> {
    const today = await this.today(member.workspaceId);
    if (input.loggedOn > today) throw new AppError('VALIDATION_FAILED', 400, '기록 날짜는 오늘 이후일 수 없습니다');
    const financeOn = input.cost ? await this.modules.isEnabled(member.workspaceId, 'finance') : false;
    return this.prisma.$transaction(async (tx) => {
      const v = await this.findOwned(tx, member.workspaceId, vehicleId);
      if (v.archivedAt) throw new AppError('VALIDATION_FAILED', 400, '보관한 자동차에는 기록을 추가할 수 없습니다');
      const { currency } = await this.workspaces.getSettings(member.workspaceId, tx);
      const log = await tx.vehicleLog.create({
        data: {
          workspaceId: member.workspaceId,
          vehicleId,
          kind: input.kind,
          loggedOn: toDbDate(input.loggedOn),
          odometer: input.odometer ?? null,
          cost: input.cost ? BigInt(input.cost) : null,
          currency: input.cost ? currency : null,
          fuelAmount: input.fuelAmount ?? null,
          fullTank: input.kind === 'FUEL' ? input.fullTank : false,
          note: input.note ?? null,
          createdById: member.userId,
        },
      });
      // 주행거리는 더 클 때만 올린다 (동시 기록에도 최댓값 유지)
      if (input.odometer !== null && input.odometer !== undefined) {
        await tx.vehicle.updateMany({ where: { id: vehicleId, odometer: { lt: input.odometer } }, data: { odometer: input.odometer } });
      }
      let transactionId: string | null = null;
      if (input.cost && financeOn) {
        transactionId = await this.finance.createFromSource(tx, {
          workspaceId: member.workspaceId,
          actorId: member.userId,
          kind: 'EXPENSE',
          amount: input.cost,
          occurredOn: input.loggedOn,
          memo: `${v.name} · ${input.kind === 'FUEL' ? '주유' : input.kind === 'SERVICE' ? '정비' : (input.note ?? '자동차')}`,
          sourceType: 'vehicle',
          sourceId: log.id,
        });
        await tx.vehicleLog.update({ where: { id: log.id }, data: { transactionId } });
      }
      await this.audit.record(tx, {
        action: AuditActions.VEHICLE_LOG_ADDED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'vehicle',
        entityId: vehicleId,
        metadata: { name: v.name, kind: input.kind, cost: input.cost ?? null },
      });
      const names = await memberNames(tx, member.workspaceId, [member.userId]);
      return this.logDto({ ...log, transactionId }, null, names);
    });
  }

  /** 기록 삭제: 만든 지출은 취소(voided) 처리한다. 주행거리는 되돌리지 않는다 (다른 기록이 더 클 수 있음) */
  async deleteLog(member: WorkspaceMemberContext, vehicleId: string, logId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const v = await this.findOwned(tx, member.workspaceId, vehicleId);
      const log = await tx.vehicleLog.findFirst({ where: { id: logId, vehicleId } });
      if (!log) throw Errors.notFound('자동차 기록');
      await tx.vehicleLog.delete({ where: { id: logId } });
      if (log.transactionId) await this.finance.voidFromSource(tx, member.workspaceId, log.transactionId);
      await this.audit.record(tx, {
        action: AuditActions.VEHICLE_LOG_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'vehicle',
        entityId: vehicleId,
        metadata: { name: v.name, kind: log.kind },
      });
    });
  }

  /** 소모품 교체 주기: 유지보수 항목("차 이름 · 항목")을 만들고 자동차와 연결한다 (한 트랜잭션) */
  async addMaintenance(member: WorkspaceMemberContext, vehicleId: string, input: z.output<typeof vehicleMaintenanceSchema>): Promise<{ id: string; title: string }> {
    if (!(await this.modules.isEnabled(member.workspaceId, 'maintenance'))) {
      throw new AppError('MODULE_DISABLED', 409, '교체 주기를 만들려면 유지보수 모듈을 켜세요');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const v = await this.findOwned(tx, member.workspaceId, vehicleId);
        const rule = await this.maintenance.createInTx(tx, member, {
          name: `${v.name} · ${input.name}`,
          intervalUnit: input.intervalUnit,
          intervalCount: input.intervalCount,
          basis: 'COMPLETION',
          nextDueOn: input.nextDueOn,
        });
        await this.links.link(tx, member.workspaceId, { type: 'vehicle', id: vehicleId }, { type: 'maintenance_rule', id: rule.id }, 'related', member.userId);
        return { id: rule.id, title: rule.name };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 교체 주기가 이미 있습니다');
      throw e;
    }
  }

  /* ───────── 다른 모듈용 공개 메서드 ───────── */

  /** 일정 화면: 검사·보험 만료일 */
  async agenda(workspaceId: string, from: string, to: string): Promise<AgendaEntryDto[]> {
    const rows = await this.prisma.vehicle.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        OR: [{ inspectionDueOn: { gte: toDbDate(from), lte: toDbDate(to) } }, { insuranceDueOn: { gte: toDbDate(from), lte: toDbDate(to) } }],
      },
    });
    const out: AgendaEntryDto[] = [];
    for (const v of rows) {
      for (const kind of ['inspection', 'insurance'] as const) {
        const due = fromDbDate(kind === 'inspection' ? v.inspectionDueOn : v.insuranceDueOn);
        if (!due || due < from || due > to) continue;
        out.push({
          key: `vehicle:${v.id}:${kind}`,
          source: 'vehicle',
          id: v.id,
          title: `${v.name} ${DUE_KIND_LABEL[kind]} 만료`,
          startsOn: due,
          endsOn: due,
          startTime: null,
          endTime: null,
          detail: v.plate,
          done: false,
        });
      }
    }
    return out;
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.vehicle.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, name: true, plate: true } });
    return new Map(rows.map((r) => [r.id, { id: r.id, title: r.name, subtitle: r.plate }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.vehicle.findMany({
      where: { workspaceId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { plate: { contains: q, mode: 'insensitive' } }] },
      orderBy: { name: 'asc' },
      take: limit,
      select: { id: true, name: true, plate: true },
    });
    return rows.map((r) => ({ id: r.id, title: r.name, subtitle: r.plate }));
  }
}
