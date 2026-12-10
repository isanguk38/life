import {
  WorkspaceRole,
  WorkspaceRoles,
  can,
  canChangeMemberRole,
  canInviteWithRole,
  canRemoveMember,
  hasRole,
} from './permissions';

const actor = (role: WorkspaceRole) => ({ userId: 'actor', role });
const target = (role: WorkspaceRole) => ({ userId: 'target', role });

describe('hasRole / can', () => {
  it('ranks roles OWNER > ADMIN > MEMBER > VIEWER', () => {
    expect(hasRole('OWNER', 'ADMIN')).toBe(true);
    expect(hasRole('ADMIN', 'ADMIN')).toBe(true);
    expect(hasRole('MEMBER', 'ADMIN')).toBe(false);
    expect(hasRole('VIEWER', 'MEMBER')).toBe(false);
  });

  it('maps named permissions to minimum roles', () => {
    expect(can('VIEWER', 'dashboard.customize')).toBe(true);
    expect(can('VIEWER', 'data.write')).toBe(false);
    expect(can('MEMBER', 'modules.manage')).toBe(false);
    expect(can('ADMIN', 'modules.manage')).toBe(true);
    expect(can('ADMIN', 'workspace.delete')).toBe(false);
    expect(can('OWNER', 'workspace.delete')).toBe(true);
  });
});

describe('canChangeMemberRole', () => {
  it('never grants or revokes OWNER', () => {
    for (const r of WorkspaceRoles) {
      expect(canChangeMemberRole(actor('OWNER'), target(r), 'OWNER')).toEqual({ allowed: false, reason: 'OWNER_INVARIANT' });
    }
    expect(canChangeMemberRole(actor('OWNER'), target('OWNER'), 'ADMIN')).toEqual({ allowed: false, reason: 'OWNER_INVARIANT' });
  });

  it('forbids changing own role', () => {
    expect(canChangeMemberRole({ userId: 'a', role: 'ADMIN' }, { userId: 'a', role: 'ADMIN' }, 'MEMBER')).toEqual({
      allowed: false,
      reason: 'SELF_CHANGE',
    });
  });

  it('lets OWNER set any non-owner role on non-owners', () => {
    expect(canChangeMemberRole(actor('OWNER'), target('ADMIN'), 'VIEWER').allowed).toBe(true);
    expect(canChangeMemberRole(actor('OWNER'), target('VIEWER'), 'ADMIN').allowed).toBe(true);
  });

  it('lets ADMIN manage only lower roles, and only into lower roles', () => {
    expect(canChangeMemberRole(actor('ADMIN'), target('MEMBER'), 'VIEWER').allowed).toBe(true);
    expect(canChangeMemberRole(actor('ADMIN'), target('VIEWER'), 'MEMBER').allowed).toBe(true);
    expect(canChangeMemberRole(actor('ADMIN'), target('MEMBER'), 'ADMIN').allowed).toBe(false);
    expect(canChangeMemberRole(actor('ADMIN'), target('ADMIN'), 'MEMBER').allowed).toBe(false);
  });

  it('forbids MEMBER and VIEWER from managing anyone', () => {
    expect(canChangeMemberRole(actor('MEMBER'), target('VIEWER'), 'MEMBER').allowed).toBe(false);
    expect(canChangeMemberRole(actor('VIEWER'), target('VIEWER'), 'MEMBER').allowed).toBe(false);
  });
});

describe('canRemoveMember', () => {
  it('never removes OWNER, including self-leave', () => {
    expect(canRemoveMember(actor('OWNER'), target('OWNER')).allowed).toBe(false);
    expect(canRemoveMember({ userId: 'o', role: 'OWNER' }, { userId: 'o', role: 'OWNER' }).allowed).toBe(false);
  });

  it('allows anyone else to leave', () => {
    for (const r of ['ADMIN', 'MEMBER', 'VIEWER'] as const) {
      expect(canRemoveMember({ userId: 'x', role: r }, { userId: 'x', role: r }).allowed).toBe(true);
    }
  });

  it('applies the rank rule for removing others', () => {
    expect(canRemoveMember(actor('OWNER'), target('ADMIN')).allowed).toBe(true);
    expect(canRemoveMember(actor('ADMIN'), target('MEMBER')).allowed).toBe(true);
    expect(canRemoveMember(actor('ADMIN'), target('ADMIN')).allowed).toBe(false);
    expect(canRemoveMember(actor('MEMBER'), target('VIEWER')).allowed).toBe(false);
  });
});

describe('canInviteWithRole', () => {
  it('caps invitation roles below the inviter (OWNER up to ADMIN)', () => {
    expect(canInviteWithRole('OWNER', 'ADMIN')).toBe(true);
    expect(canInviteWithRole('OWNER', 'OWNER')).toBe(false);
    expect(canInviteWithRole('ADMIN', 'MEMBER')).toBe(true);
    expect(canInviteWithRole('ADMIN', 'ADMIN')).toBe(false);
    expect(canInviteWithRole('MEMBER', 'VIEWER')).toBe(false);
  });
});
