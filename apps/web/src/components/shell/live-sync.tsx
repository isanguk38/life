'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { LiveChangeDto } from '@life-os/contracts';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';

/** 변경 범위 → 다시 불러올 조회 키 (조회 키 첫 글자가 모듈 키와 같다) */
function keysFor(ws: string, scope: LiveChangeDto['scope']): (readonly unknown[])[] {
  if (scope === 'notification') return [['notifications', ws]];
  if (scope === 'workspace') return [qk.workspace(ws), qk.modules(ws), qk.members(ws), qk.invitations(ws), qk.workspaces, ['family', ws], qk.activity(ws)];
  if (scope === 'activity') return [qk.activity(ws)];
  // 모듈 변경은 그 모듈 + 여러 모듈을 모아 보여 주는 화면(일정·가족·연결·검색·활동)
  return [[scope, ws], ['calendar', ws], ['family', ws], ['links', ws], ['search', ws], qk.activity(ws)];
}

/**
 * 실시간 동기화 (Phase 5). 같은 공간의 다른 사람·기기·자동화가 바꾼 내용을 SSE 신호로 받아 해당 화면을 다시 불러온다.
 * 신호에는 데이터가 없고 범위만 있다. 끊기면 점점 늘어나는 간격으로 다시 붙고, 다시 붙으면 전부 새로 불러온다.
 */
export function LiveSync({ workspaceId }: { workspaceId: string }) {
  const qc = useQueryClient();

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let stopped = false;
    let failures = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<LiveChangeDto['scope']>();

    // 한 번에 여러 신호가 와도(예: 장보기 구매 → 재고·냉장고·재정) 300ms 모아서 한 번만 불러온다
    const flush = () => {
      flushTimer = undefined;
      const keys = new Map<string, readonly unknown[]>();
      for (const scope of pending) for (const key of keysFor(workspaceId, scope)) keys.set(JSON.stringify(key), key);
      pending.clear();
      for (const key of keys.values()) void qc.invalidateQueries({ queryKey: key });
    };

    const connect = () => {
      es = new EventSource(`/api/v1/workspaces/${workspaceId}/live`);
      es.onopen = () => {
        if (failures > 0) void qc.invalidateQueries(); // 끊긴 동안 놓친 변경
        failures = 0;
      };
      es.onmessage = (e: MessageEvent<string>) => {
        let msg: LiveChangeDto | { scope: 'ping' };
        try {
          msg = JSON.parse(e.data) as LiveChangeDto | { scope: 'ping' };
        } catch {
          return;
        }
        if (msg.scope === 'ping') return;
        pending.add(msg.scope);
        flushTimer ??= setTimeout(flush, 300);
      };
      es.onerror = () => {
        es?.close();
        es = null;
        if (stopped) return;
        failures++;
        // 로그인 만료일 수 있다: 일반 API 호출이 토큰을 새로 받는다
        void api('/me')
          .catch(() => undefined)
          .finally(() => {
            if (!stopped) retryTimer = setTimeout(connect, Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5)));
          });
      };
    };

    connect();
    return () => {
      stopped = true;
      es?.close();
      clearTimeout(retryTimer);
      clearTimeout(flushTimer);
    };
  }, [workspaceId, qc]);

  return null;
}
