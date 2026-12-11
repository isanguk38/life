import { Injectable } from '@nestjs/common';
import { canViewModule, type FamilyMemberLoadDto, type FamilyOverviewDto } from '@life-os/contracts';
import { WorkspaceMemberContext } from '../../common/request-context';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { TasksService } from '../tasks/tasks.service';

/**
 * 가족 모듈 (Phase 5). 자기 데이터 없이 멤버(workspace)와 할 일(tasks) 공개 메서드를 모아 보여 준다.
 * 할 일 모듈을 볼 수 없는 멤버(공개 범위)에게는 분담 수치를 보내지 않는다.
 */
@Injectable()
export class FamilyService {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly tasks: TasksService,
    private readonly modules: ModuleRegistryService,
  ) {}

  async overview(member: WorkspaceMemberContext): Promise<FamilyOverviewDto> {
    const members = await this.workspaces.listMembers(member.workspaceId);
    const access = await this.modules.access(member.workspaceId, 'tasks');
    const tasksEnabled = access.enabled && canViewModule(member.role, access.minRole);
    const load = tasksEnabled ? await this.tasks.loadByAssignee(member.workspaceId) : new Map();
    const empty = { open: 0, overdue: 0, dueThisWeek: 0, completedThisWeek: 0 };
    const rows: FamilyMemberLoadDto[] = members.map((m) => {
      const l = load.get(m.userId) ?? empty;
      return { userId: m.userId, displayName: m.displayName, role: m.role, openTasks: l.open, overdueTasks: l.overdue, dueThisWeek: l.dueThisWeek, completedThisWeek: l.completedThisWeek };
    });
    // 나간 멤버에게 남은 할 일은 "담당자 없음"에 더한다
    const memberIds = new Set(members.map((m) => m.userId));
    const unassigned = { ...empty };
    for (const [userId, l] of load) {
      if (userId !== null && memberIds.has(userId)) continue;
      unassigned.open += l.open;
      unassigned.overdue += l.overdue;
      unassigned.dueThisWeek += l.dueThisWeek;
      unassigned.completedThisWeek += l.completedThisWeek;
    }
    if (tasksEnabled) {
      rows.push({ userId: null, displayName: '담당자 없음', role: null, openTasks: unassigned.open, overdueTasks: unassigned.overdue, dueThisWeek: unassigned.dueThisWeek, completedThisWeek: unassigned.completedThisWeek });
    }
    return { members: rows, tasksEnabled };
  }
}
