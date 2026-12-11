import { Controller, Header, Sse, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { LiveChangeDto } from '@life-os/contracts';
import { Observable } from 'rxjs';
import { CurrentMember, WorkspaceMemberContext } from '../../common/request-context';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { LiveService } from './live.service';

/** 실시간 변경 알림 (Server-Sent Events). 화면은 받은 범위를 다시 불러온다 */
@ApiTags('live')
@Controller('workspaces/:workspaceId/live')
@UseGuards(WorkspaceGuard)
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Sse()
  // 프록시(Next·Nginx)가 모아서 보내지 않게
  @Header('Cache-Control', 'no-cache, no-transform')
  @Header('X-Accel-Buffering', 'no')
  stream(@CurrentMember() member: WorkspaceMemberContext): Observable<{ data: LiveChangeDto | { scope: 'ping'; action: 'ping' } }> {
    return this.live.stream(member.workspaceId, member.userId, member.role);
  }
}
