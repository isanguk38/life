import { randomInt, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  CAPTURE_CODE_ALPHABET,
  CAPTURE_CODE_LENGTH,
  CAPTURE_CODE_TTL_MINUTES,
  CAPTURE_DUPLICATE_WINDOW_MS,
  CaptureBatchInput,
  CaptureBatchResultDto,
  CaptureDeviceDto,
  CaptureDeviceStatusDto,
  CaptureDto,
  CaptureEnrollmentDto,
  CaptureItemInput,
  EnrollDeviceInput,
  EnrollDeviceResultDto,
  hasRole,
  maskSensitiveNumbers,
  parsePaymentNotification,
  todayIn,
} from '@life-os/contracts';
import { AppError, Errors } from '../../common/app-error';
import { randomToken, sha256 } from '../../common/crypto';
import { CaptureDeviceContext, WorkspaceMemberContext } from '../../common/request-context';
import { money, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { extractMerchant } from '@life-os/categorizer';
import { AutoCategory, FinanceService } from './finance.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService } from '../../infrastructure/prisma.service';

/** 결제 알림으로 만든 거래의 출처 표시 */
export const NOTIFICATION_SOURCE = 'notification';

type ItemOutcome = 'CREATED' | 'NO_AMOUNT' | 'IGNORED' | 'DUPLICATE';

/**
 * Phase 2.5 결제 알림 자동 등록 (재정 모듈 소유: capture_enrollments, capture_devices, payment_captures).
 * 알림 1건 = 트랜잭션 1개. 같은 알림 재전송은 (workspace, dedup_key) unique로 1건만 남는다.
 */
@Injectable()
export class CaptureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService,
    private readonly finance: FinanceService,
  ) {}

  /* ───────── 기기 등록 ───────── */

  /** 웹에서 1회용 등록 코드 발급. 같은 사용자의 이전 미사용 코드는 무효화한다 */
  async createEnrollment(member: WorkspaceMemberContext): Promise<CaptureEnrollmentDto> {
    let code = '';
    for (let i = 0; i < CAPTURE_CODE_LENGTH; i++) code += CAPTURE_CODE_ALPHABET[randomInt(CAPTURE_CODE_ALPHABET.length)];
    const expiresAt = new Date(Date.now() + CAPTURE_CODE_TTL_MINUTES * 60_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.captureEnrollment.deleteMany({ where: { workspaceId: member.workspaceId, userId: member.userId, usedAt: null } });
      await tx.captureEnrollment.create({
        data: { workspaceId: member.workspaceId, userId: member.userId, codeHash: sha256(code), expiresAt },
      });
    });
    return { code, expiresAt: expiresAt.toISOString() };
  }

  /** 기기가 코드를 입력해 토큰을 받는다. 코드 사용은 조건부 updateMany로 원자적으로 1번만 성공한다 */
  async enroll(input: EnrollDeviceInput): Promise<EnrollDeviceResultDto> {
    const token = randomToken();
    return this.prisma.$transaction(async (tx) => {
      const enrollment = await tx.captureEnrollment.findUnique({ where: { codeHash: sha256(input.code) } });
      const invalid = () => new AppError('CAPTURE_CODE_INVALID', 400, '등록 코드가 올바르지 않거나 만료되었습니다. 웹에서 새 코드를 받으세요');
      if (!enrollment) throw invalid();
      const used = await tx.captureEnrollment.updateMany({
        where: { id: enrollment.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (used.count !== 1) throw invalid();

      const membership = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: enrollment.workspaceId, userId: enrollment.userId } },
        select: { role: true, workspace: { select: { name: true } } },
      });
      if (!membership || !hasRole(membership.role, 'MEMBER')) throw Errors.roleInsufficient('MEMBER');

      const device = await tx.captureDevice.create({
        data: {
          workspaceId: enrollment.workspaceId,
          userId: enrollment.userId,
          name: input.deviceName,
          tokenHash: sha256(token),
          lastSeenAt: new Date(),
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.CAPTURE_DEVICE_ENROLLED,
        workspaceId: enrollment.workspaceId,
        actorId: enrollment.userId,
        entityType: 'capture_device',
        entityId: device.id,
        metadata: { name: device.name },
      });
      return { deviceId: device.id, token, workspaceName: membership.workspace.name };
    });
  }

  async deviceStatus(device: CaptureDeviceContext): Promise<CaptureDeviceStatusDto> {
    const row = await this.prisma.captureDevice.update({
      where: { id: device.deviceId },
      data: { lastSeenAt: new Date() },
      select: { name: true, workspace: { select: { name: true } } },
    });
    return { deviceName: row.name, workspaceName: row.workspace.name };
  }

  async listDevices(member: WorkspaceMemberContext): Promise<CaptureDeviceDto[]> {
    const rows = await this.prisma.captureDevice.findMany({
      where: { workspaceId: member.workspaceId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { displayName: true } } },
    });
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      userName: d.user.displayName,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
      mine: d.userId === member.userId,
    }));
  }

  /** 기기 해제: 등록한 본인 또는 ADMIN 이상. 해제 즉시 그 토큰의 요청은 401 */
  async revokeDevice(member: WorkspaceMemberContext, id: string): Promise<CaptureDeviceDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const device = await tx.captureDevice.findFirst({ where: { id, workspaceId: member.workspaceId, revokedAt: null } });
      if (!device) throw Errors.notFound('기기');
      if (device.userId !== member.userId && !hasRole(member.role, 'ADMIN')) throw Errors.roleInsufficient('ADMIN');
      await tx.captureDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, {
        action: AuditActions.CAPTURE_DEVICE_REVOKED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'capture_device',
        entityId: id,
        metadata: { name: device.name },
      });
    });
    return this.listDevices(member);
  }

  /* ───────── 수집 ───────── */

  async ingest(device: CaptureDeviceContext, input: CaptureBatchInput): Promise<CaptureBatchResultDto> {
    const { currency, timezone } = await this.workspaces.getSettings(device.workspaceId);
    const result: CaptureBatchResultDto = { accepted: 0, duplicates: 0, created: 0, noAmount: 0, ignored: 0 };
    for (const item of input.items) {
      const outcome = await this.ingestOne(device, item, currency, timezone);
      if (outcome === 'DUPLICATE') result.duplicates++;
      else {
        result.accepted++;
        if (outcome === 'CREATED') result.created++;
        else if (outcome === 'NO_AMOUNT') result.noAmount++;
        else result.ignored++;
      }
    }
    await this.prisma.captureDevice.update({ where: { id: device.deviceId }, data: { lastSeenAt: new Date() } });
    return result;
  }

  private async ingestOne(device: CaptureDeviceContext, item: CaptureItemInput, currency: string, timezone: string): Promise<ItemOutcome> {
    const title = item.title ? maskSensitiveNumbers(item.title) : null;
    const text = maskSensitiveNumbers(item.text);
    const parsed = parsePaymentNotification(title, text);
    // 결제한 곳(입출금이면 상대방)을 본문에서 뽑는다. 못 뽑으면 사람이 입력 (Phase 4.5)
    const merchant = parsed.amount === null || parsed.ignore ? null : (extractMerchant(text)?.slice(0, 60) ?? null);
    const postedAt = new Date(item.postedAt);
    const status = parsed.ignore ? 'IGNORED' : parsed.amount === null ? 'NO_AMOUNT' : 'CREATED';

    try {
      return await this.prisma.$transaction(async (tx) => {
        const captureId = randomUUID();
        let transactionId: string | null = null;
        let possibleDuplicateOfId: string | null = null;
        let categorized: AutoCategory | null = null;

        if (status === 'CREATED' && parsed.amount !== null) {
          // 같은 금액·종류가 2분 안에 이미 들어왔으면 (카드사 + 결제앱 알림 등) 중복 의심으로 표시만 한다
          const near = await tx.paymentCapture.findFirst({
            where: {
              workspaceId: device.workspaceId,
              status: 'CREATED',
              amount: BigInt(parsed.amount),
              kind: parsed.kind,
              postedAt: {
                gte: new Date(postedAt.getTime() - CAPTURE_DUPLICATE_WINDOW_MS),
                lte: new Date(postedAt.getTime() + CAPTURE_DUPLICATE_WINDOW_MS),
              },
            },
            orderBy: { postedAt: 'asc' },
            select: { id: true },
          });
          possibleDuplicateOfId = near?.id ?? null;

          // 카테고리 자동 분류. 확신이 높아도 취소·환불·중복 의심은 사람이 확인한다
          const auto = await this.finance.classifyCaptured(tx, device.workspaceId, parsed.kind, merchant, `${title ?? ''}\n${text}`);
          const autoConfirm = auto.autoConfirm && !parsed.isCancel && possibleDuplicateOfId === null;
          categorized = auto;

          const created = await tx.transaction.create({
            data: {
              workspaceId: device.workspaceId,
              kind: parsed.kind,
              amount: BigInt(parsed.amount),
              currency,
              occurredOn: toDbDate(todayIn(timezone, postedAt)),
              merchant,
              categoryId: auto.categoryId,
              categorySource: auto.source,
              categoryConfidence: auto.confidence,
              reviewStatus: autoConfirm ? 'CONFIRMED' : 'PENDING',
              sourceType: NOTIFICATION_SOURCE,
              sourceId: captureId,
              createdById: device.userId,
            },
          });
          transactionId = created.id;
          await this.finance.emitTransaction(tx, 'transaction.created', created, { type: 'automation', id: device.userId });
        }

        await tx.paymentCapture.create({
          data: {
            id: captureId,
            workspaceId: device.workspaceId,
            deviceId: device.deviceId,
            dedupKey: item.dedupKey,
            packageName: item.packageName,
            appName: item.appName,
            title,
            text,
            postedAt,
            status,
            amount: parsed.amount === null ? null : BigInt(parsed.amount),
            kind: parsed.amount === null ? null : parsed.kind,
            isCancel: parsed.isCancel,
            transactionId,
            possibleDuplicateOfId,
          },
        });

        if (transactionId) {
          await this.audit.record(tx, {
            action: AuditActions.TRANSACTION_CREATED,
            workspaceId: device.workspaceId,
            actorId: device.userId,
            entityType: 'transaction',
            entityId: transactionId,
            metadata: {
              kind: parsed.kind,
              source: NOTIFICATION_SOURCE,
              app: item.appName,
              ...(categorized?.source ? { categorySource: categorized.source, categoryConfidence: categorized.confidence, autoConfirmed: categorized.autoConfirm } : {}),
            },
          });
        }
        return status;
      });
    } catch (error) {
      // 같은 알림 재전송 (동시 전송 포함): unique (workspace_id, dedup_key) 위반 → 트랜잭션 전체 롤백, 1건만 남는다
      if (isUniqueViolation(error)) return 'DUPLICATE';
      throw error;
    }
  }

  async listCaptures(workspaceId: string, limit: number): Promise<CaptureDto[]> {
    const rows = await this.prisma.paymentCapture.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { device: { select: { name: true } } },
    });
    return rows.map((c) => ({
      id: c.id,
      appName: c.appName,
      text: c.text,
      postedAt: c.postedAt.toISOString(),
      status: c.status,
      amount: money(c.amount),
      kind: c.kind,
      isCancel: c.isCancel,
      transactionId: c.transactionId,
      deviceName: c.device?.name ?? null,
    }));
  }
}
