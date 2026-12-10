import { MODULE_REGISTRY, ModuleKey, ModuleManifest } from './modules';

/**
 * 레지스트리 무결성 검사: 알 수 없는 의존, 자기 의존, 순환 의존, core 모듈의 비core 의존을 찾는다.
 * 서버 시작 시와 단위 테스트에서 호출한다.
 */
export function validateRegistry(registry: readonly ModuleManifest[] = MODULE_REGISTRY): string[] {
  const errors: string[] = [];
  const byKey = new Map(registry.map((mod) => [mod.key, mod]));
  if (byKey.size !== registry.length) errors.push('중복된 모듈 key가 있습니다');

  for (const mod of registry) {
    for (const dep of mod.dependencies) {
      if (dep === mod.key) errors.push(`${mod.key}: 자기 자신에 의존합니다`);
      const target = byKey.get(dep);
      if (!target) errors.push(`${mod.key}: 알 수 없는 의존 모듈 ${dep}`);
      else if (mod.isCore && !target.isCore) errors.push(`${mod.key}: core 모듈은 비core 모듈에 의존할 수 없습니다`);
    }
  }

  // 순환 탐지 (DFS, 3색)
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: ModuleKey, path: ModuleKey[]): void => {
    const s = state.get(key);
    if (s === 'done') return;
    if (s === 'visiting') {
      errors.push(`순환 의존: ${[...path, key].join(' → ')}`);
      return;
    }
    state.set(key, 'visiting');
    for (const dep of byKey.get(key)?.dependencies ?? []) visit(dep, [...path, key]);
    state.set(key, 'done');
  };
  for (const mod of registry) visit(mod.key, []);

  return errors;
}

/** key가 (전이적으로) 의존하는 모든 모듈 */
export function transitiveDependencies(key: ModuleKey, registry: readonly ModuleManifest[] = MODULE_REGISTRY): ModuleKey[] {
  const byKey = new Map(registry.map((mod) => [mod.key, mod]));
  const result = new Set<ModuleKey>();
  const stack = [...(byKey.get(key)?.dependencies ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    if (result.has(next)) continue;
    result.add(next);
    stack.push(...(byKey.get(next)?.dependencies ?? []));
  }
  return [...result];
}

/** key에 (전이적으로) 의존하는 모든 모듈 */
export function transitiveDependents(key: ModuleKey, registry: readonly ModuleManifest[] = MODULE_REGISTRY): ModuleKey[] {
  const result = new Set<ModuleKey>();
  const stack: ModuleKey[] = [key];
  while (stack.length) {
    const current = stack.pop()!;
    for (const mod of registry) {
      if (mod.dependencies.includes(current) && !result.has(mod.key)) {
        result.add(mod.key);
        stack.push(mod.key);
      }
    }
  }
  return [...result];
}

export interface ModuleChangeRequest {
  key: ModuleKey;
  enabled: boolean;
  includeDependencies?: boolean;
  cascade?: boolean;
}

export type ModuleChangeResult =
  | { ok: true; enable: ModuleKey[]; disable: ModuleKey[] }
  | { ok: false; code: 'MODULE_CORE' }
  | { ok: false; code: 'MODULE_DEPENDENCY_MISSING'; missing: ModuleKey[] }
  | { ok: false; code: 'MODULE_HAS_DEPENDENTS'; dependents: ModuleKey[] };

/**
 * 현재 활성 모듈 집합과 요청으로부터 실제로 바꿀 모듈 목록을 계산한다 (순수 함수).
 * 이미 원하는 상태면 빈 목록을 돌려준다 (멱등).
 */
export function resolveModuleChange(
  currentlyEnabled: ReadonlySet<ModuleKey>,
  request: ModuleChangeRequest,
  registry: readonly ModuleManifest[] = MODULE_REGISTRY,
): ModuleChangeResult {
  const manifest = registry.find((mod) => mod.key === request.key);
  if (!manifest) throw new Error(`unknown module ${request.key}`);

  if (request.enabled) {
    const missing = transitiveDependencies(request.key, registry).filter((dep) => !currentlyEnabled.has(dep));
    if (missing.length && !request.includeDependencies) {
      return { ok: false, code: 'MODULE_DEPENDENCY_MISSING', missing };
    }
    const enable = [...missing, request.key].filter((key) => !currentlyEnabled.has(key));
    return { ok: true, enable, disable: [] };
  }

  if (manifest.isCore) return { ok: false, code: 'MODULE_CORE' };
  if (!currentlyEnabled.has(request.key)) return { ok: true, enable: [], disable: [] };
  const dependents = transitiveDependents(request.key, registry).filter((dep) => currentlyEnabled.has(dep));
  if (dependents.length && !request.cascade) {
    return { ok: false, code: 'MODULE_HAS_DEPENDENTS', dependents };
  }
  return { ok: true, enable: [], disable: [...dependents, request.key] };
}
