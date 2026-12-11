import { Injectable } from '@nestjs/common';
import { addDays, AUTOMATION_ACTIONS, AutomationAction, MODULES_BY_KEY } from '@life-os/contracts';
import { AppError } from '../../common/app-error';
import type { DomainEvent } from '../../core/events/events.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { Tx } from '../../infrastructure/prisma.service';
import { ShoppingService } from '../shopping/shopping.service';
import { TasksService } from '../tasks/tasks.service';

export interface ActionContext {
  workspaceId: string;
  runId: string;
  stepId: string;
  ruleName: string;
  /** 실행 권한의 주인 (실행 직전에 MEMBER 이상 멤버임을 확인함) */
  ownerId: string;
  /** 트리거 값 (+ today) */
  context: Record<string, unknown>;
  today: string;
  /** 알림 이동 경로 */
  link: string | null;
  /** 트리거 이벤트 (이벤트 트리거일 때) → 액션이 내는 이벤트의 causation */
  causedBy?: Pick<DomainEvent, 'id' | 'correlationId'>;
}

/**
 * Action Executor: 허용 목록(AUTOMATION_ACTIONS)의 액션만, 대상 모듈 서비스의 공개 메서드로 실행한다.
 * 호출자 트랜잭션 안에서 실행되며, 단계 성공 기록과 함께 커밋된다 (성공한 액션은 다시 실행되지 않음).
 * 대상 모듈이 꺼져 있으면 409 MODULE_DISABLED (재시도해도 소용없으므로 실행은 실패로 끝나고 사람이 다시 시도).
 */
@Injectable()
export class AutomationActions {
  constructor(
    private readonly modules: ModuleRegistryService,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly shopping: ShoppingService,
  ) {}

  async execute(tx: Tx, ctx: ActionContext, action: AutomationAction): Promise<Record<string, unknown>> {
    const meta = AUTOMATION_ACTIONS[action.type];
    if (!meta) throw new AppError('VALIDATION_FAILED', 400, `허용되지 않은 액션입니다: ${String((action as { type: unknown }).type)}`);
    if (!(await this.modules.isEnabled(ctx.workspaceId, meta.module, tx))) {
      throw new AppError('MODULE_DISABLED', 409, `${MODULES_BY_KEY[meta.module]?.name ?? meta.module} 모듈이 꺼져 있어 '${meta.label}'을 할 수 없습니다`);
    }
    switch (action.type) {
      case 'notification.create': {
        const userIds =
          action.params.recipients === 'owner'
            ? [ctx.ownerId]
            : (await tx.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, select: { userId: true } })).map((m) => m.userId);
        const notified = await this.notifications.notify(tx, {
          workspaceId: ctx.workspaceId,
          userIds,
          title: action.params.title,
          body: action.params.body ?? null,
          link: ctx.link,
          sourceType: 'automation_run',
          sourceId: ctx.runId,
          dedupeKey: `automation-step:${ctx.stepId}`,
        });
        return { notified };
      }
      case 'tasks.create_task': {
        const id = await this.tasks.createFromAutomation(tx, {
          workspaceId: ctx.workspaceId,
          title: action.params.title,
          dueOn: action.params.dueInDays === null ? null : addDays(ctx.today, action.params.dueInDays),
          priority: action.params.priority,
          assigneeId: action.params.assignee === 'owner' ? ctx.ownerId : null,
          ownerId: ctx.ownerId,
          ruleName: ctx.ruleName,
          causedBy: ctx.causedBy,
        });
        return { entityType: 'task', entityId: id };
      }
      case 'shopping.add_item': {
        const itemId = action.params.linkItem && typeof ctx.context.itemId === 'string' ? ctx.context.itemId : null;
        return this.shopping.addFromAutomation(tx, {
          workspaceId: ctx.workspaceId,
          name: action.params.name,
          quantity: action.params.quantity,
          itemId,
          ownerId: ctx.ownerId,
          ruleName: ctx.ruleName,
        });
      }
    }
  }
}
