import { ModuleKey, ModuleManifest, MODULE_REGISTRY } from './modules';
import { resolveModuleChange, transitiveDependencies, transitiveDependents, validateRegistry } from './module-rules';
import { DEFAULT_DASHBOARD, WIDGET_REGISTRY, widgetLayoutsSchema } from './widgets';

const set = (...keys: ModuleKey[]) => new Set<ModuleKey>(keys);

describe('registry integrity', () => {
  it('has no unknown, self or cyclic dependencies', () => {
    expect(validateRegistry()).toEqual([]);
  });

  it('detects cycles', () => {
    const base = MODULE_REGISTRY.find((m) => m.key === 'finance')!;
    const broken: ModuleManifest[] = [
      { ...base, key: 'finance', dependencies: ['subscription'] },
      { ...base, key: 'subscription', dependencies: ['finance'] },
    ];
    expect(validateRegistry(broken).some((e) => e.includes('순환'))).toBe(true);
  });

  it('every widget belongs to a registered module', () => {
    const keys = new Set(MODULE_REGISTRY.map((m) => m.key));
    for (const w of WIDGET_REGISTRY) expect(keys.has(w.moduleKey)).toBe(true);
  });

  it('default dashboard layouts are valid', () => {
    for (const w of DEFAULT_DASHBOARD) expect(widgetLayoutsSchema.safeParse(w.layouts).success).toBe(true);
  });
});

describe('transitive helpers', () => {
  it('vehicle depends on maintenance and calendar', () => {
    expect(transitiveDependencies('vehicle').sort()).toEqual(['calendar', 'maintenance']);
  });
  it('calendar is depended on by maintenance and vehicle', () => {
    expect(transitiveDependents('calendar').sort()).toEqual(['maintenance', 'vehicle']);
  });
});

describe('resolveModuleChange', () => {
  it('enables a module with satisfied dependencies', () => {
    expect(resolveModuleChange(set('dashboard', 'inventory'), { key: 'food', enabled: true })).toEqual({
      ok: true,
      enable: ['food'],
      disable: [],
    });
  });

  it('rejects enabling with missing dependencies unless includeDependencies', () => {
    expect(resolveModuleChange(set('dashboard'), { key: 'vehicle', enabled: true })).toEqual({
      ok: false,
      code: 'MODULE_DEPENDENCY_MISSING',
      missing: expect.arrayContaining(['maintenance', 'calendar']),
    });
    const ok = resolveModuleChange(set('dashboard'), { key: 'vehicle', enabled: true, includeDependencies: true });
    expect(ok.ok && ok.enable.sort()).toEqual(['calendar', 'maintenance', 'vehicle']);
  });

  it('is idempotent', () => {
    expect(resolveModuleChange(set('dashboard', 'finance'), { key: 'finance', enabled: true })).toEqual({
      ok: true,
      enable: [],
      disable: [],
    });
    expect(resolveModuleChange(set('dashboard'), { key: 'finance', enabled: false })).toEqual({
      ok: true,
      enable: [],
      disable: [],
    });
  });

  it('refuses to disable core modules', () => {
    expect(resolveModuleChange(set('dashboard'), { key: 'dashboard', enabled: false })).toEqual({ ok: false, code: 'MODULE_CORE' });
  });

  it('rejects disabling with enabled dependents unless cascade', () => {
    const enabled = set('dashboard', 'calendar', 'maintenance', 'vehicle');
    expect(resolveModuleChange(enabled, { key: 'calendar', enabled: false })).toEqual({
      ok: false,
      code: 'MODULE_HAS_DEPENDENTS',
      dependents: expect.arrayContaining(['maintenance', 'vehicle']),
    });
    const ok = resolveModuleChange(enabled, { key: 'calendar', enabled: false, cascade: true });
    expect(ok.ok && ok.disable.sort()).toEqual(['calendar', 'maintenance', 'vehicle']);
  });

  it('ignores disabled dependents when disabling', () => {
    expect(resolveModuleChange(set('dashboard', 'inventory'), { key: 'inventory', enabled: false })).toEqual({
      ok: true,
      enable: [],
      disable: ['inventory'],
    });
  });
});
