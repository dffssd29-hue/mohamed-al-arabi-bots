export type DeveloperRole = 'super_admin' | 'admin';

export type DevPermissionScope =
  | 'view_overview'
  | 'manage_developers'
  | 'manage_users'
  | 'manage_projects'
  | 'manage_payments'
  | 'manage_tickets'
  | 'manage_posts_services'
  | 'manage_whatsapp'
  | 'view_audit_logs'
  | 'manage_settings';

const ADMIN_ALLOWED_SCOPES = new Set<DevPermissionScope>([
  'view_overview',
  'manage_users',
  'manage_projects',
  'manage_payments',
  'manage_tickets',
  'manage_posts_services',
  'manage_whatsapp',
  'view_audit_logs',
]);

export function normalizeDeveloperRole(input: unknown): DeveloperRole {
  return String(input || '').trim().toLowerCase() === 'super_admin' ? 'super_admin' : 'admin';
}

export function isSuperAdminRole(role: unknown): boolean {
  return normalizeDeveloperRole(role) === 'super_admin';
}

export function hasDeveloperPermission(role: DeveloperRole, scope: DevPermissionScope): boolean {
  if (role === 'super_admin') return true;
  return ADMIN_ALLOWED_SCOPES.has(scope);
}

export function getDeveloperRoleLabel(role: DeveloperRole): string {
  return role === 'super_admin' ? 'المطور الأساسي (Super Admin)' : 'مطور فرعي (Admin)';
}

export function canModifyDeveloperTarget(params: {
  actorId: number;
  actorRole: DeveloperRole;
  targetId: number;
  targetRole: DeveloperRole;
  activeSuperAdminCount: number;
  action: 'delete' | 'deactivate' | 'demote';
}): { allowed: boolean; reason?: string } {
  if (params.actorRole !== 'super_admin') {
    return { allowed: false, reason: 'هذه الصلاحية متاحة للمطور الأساسي (Super Admin) فقط' };
  }
  if (params.actorId === params.targetId) {
    return { allowed: false, reason: 'لا يمكنك حذف أو تعطيل أو تخفيض صلاحية حسابك الحالي' };
  }
  if (params.targetRole === 'super_admin') {
    if (params.action === 'delete' && params.targetId === 1) {
      return { allowed: false, reason: 'لا يمكن حذف حساب المطور الأساسي الرئيسي' };
    }
    if (params.activeSuperAdminCount <= 1) {
      return { allowed: false, reason: 'يجب الإبقاء على مطور أساسي (Super Admin) نشط واحد على الأقل' };
    }
  }
  return { allowed: true };
}
