import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canModifyDeveloperTarget,
  getDeveloperRoleLabel,
  hasDeveloperPermission,
  isSuperAdminRole,
  normalizeDeveloperRole,
} from './devRbac';

test('normalizes developer roles strictly to super_admin or admin', () => {
  assert.equal(normalizeDeveloperRole('super_admin'), 'super_admin');
  assert.equal(normalizeDeveloperRole('SUPER_ADMIN'), 'super_admin');
  assert.equal(normalizeDeveloperRole('admin'), 'admin');
  assert.equal(normalizeDeveloperRole('unknown'), 'admin');
  assert.equal(normalizeDeveloperRole(''), 'admin');
  assert.equal(isSuperAdminRole('super_admin'), true);
  assert.equal(isSuperAdminRole('admin'), false);
});

test('enforces super_admin exclusivity on developer management and settings', () => {
  assert.equal(hasDeveloperPermission('super_admin', 'manage_developers'), true);
  assert.equal(hasDeveloperPermission('super_admin', 'manage_settings'), true);
  assert.equal(hasDeveloperPermission('admin', 'manage_developers'), false);
  assert.equal(hasDeveloperPermission('admin', 'manage_settings'), false);

  // Sub-admin retains operational permissions
  assert.equal(hasDeveloperPermission('admin', 'manage_projects'), true);
  assert.equal(hasDeveloperPermission('admin', 'manage_payments'), true);
  assert.equal(hasDeveloperPermission('admin', 'manage_tickets'), true);
  assert.equal(hasDeveloperPermission('admin', 'manage_users'), true);
  assert.equal(hasDeveloperPermission('admin', 'view_audit_logs'), true);
});

test('prevents sub-admins and self-destruction on developer accounts', () => {
  const bySubAdmin = canModifyDeveloperTarget({
    actorId: 2,
    actorRole: 'admin',
    targetId: 3,
    targetRole: 'admin',
    activeSuperAdminCount: 1,
    action: 'delete',
  });
  assert.equal(bySubAdmin.allowed, false);

  const selfDelete = canModifyDeveloperTarget({
    actorId: 1,
    actorRole: 'super_admin',
    targetId: 1,
    targetRole: 'super_admin',
    activeSuperAdminCount: 2,
    action: 'delete',
  });
  assert.equal(selfDelete.allowed, false);

  const deleteRootSuper = canModifyDeveloperTarget({
    actorId: 2,
    actorRole: 'super_admin',
    targetId: 1,
    targetRole: 'super_admin',
    activeSuperAdminCount: 2,
    action: 'delete',
  });
  assert.equal(deleteRootSuper.allowed, false);

  const deleteSubAdmin = canModifyDeveloperTarget({
    actorId: 1,
    actorRole: 'super_admin',
    targetId: 3,
    targetRole: 'admin',
    activeSuperAdminCount: 1,
    action: 'delete',
  });
  assert.equal(deleteSubAdmin.allowed, true);
});

test('formats Arabic role labels', () => {
  assert.match(getDeveloperRoleLabel('super_admin'), /Super Admin/);
  assert.match(getDeveloperRoleLabel('admin'), /Admin/);
});
