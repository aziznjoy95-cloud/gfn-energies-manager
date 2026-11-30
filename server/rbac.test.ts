import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewUser,
  canAssignRole,
  canUserAuthenticate,
  evaluateAccess,
  isValidStatusTransition,
  PERMISSION_CATALOG,
} from './rbac';
import {
  generateTotpAt,
  generateTotpSecret,
  hashPassword,
  signSessionId,
  verifyPassword,
  verifySignedSessionToken,
  verifyTotpCode,
} from './crypto';
import type { AuthenticatedSessionUser, Permission } from '../src/shared/types';

function perm(code: string): Permission {
  const found = PERMISSION_CATALOG.find((p) => p.code === code);
  if (!found) throw new Error(`Unknown test permission: ${code}`);
  return { id: code, ...found };
}

test('Password hashing and verification uses scrypt and rejects invalid passwords', () => {
  const hash = hashPassword('GfnSol@ire2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('GfnSol@ire2026', hash), true);
  assert.equal(verifyPassword('MauvaisMotDePasse', hash), false);
});

test('Session token signing and verification rejects tampered tokens', () => {
  const token = signSessionId('sess-12345');
  assert.equal(verifySignedSessionToken(token), 'sess-12345');
  assert.equal(verifySignedSessionToken(`${token}tamper`), null);
});

test('TOTP MFA generates valid 6-digit codes and rejects wrong codes', () => {
  const secret = generateTotpSecret();
  const now = 1_796_027_640_000;
  const code = generateTotpAt(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, 1, now), true);
  assert.equal(verifyTotpCode(secret, '000000', 0, now), code === '000000');
});

test('DG cannot access Super Admin user/role/security administration modules', () => {
  const dgUser: AuthenticatedSessionUser = {
    id: 'u-dg',
    full_name: 'Alain Nkoulou',
    email: 'dg@gfn-energies.cm',
    phone: '+237 699 00 00 01',
    department: 'Direction Générale',
    status: 'active',
    mfa_enabled: false,
    must_change_password: false,
    roles: [{ id: 'r-dg', code: 'directeur_general', name: 'Directeur Général' }],
    permissions: [
      perm('projects.read.all'),
      perm('finance.approve'),
      // Même si une permission admin était injectée par erreur, le garde-fou DG doit bloquer
      perm('users.create'),
    ],
    assigned_project_ids: [],
    is_super_admin: false,
    is_dg: true,
    session_id: 's-dg',
  };

  const createUserCheck = evaluateAccess(dgUser, { module: 'users', action: 'create' });
  assert.equal(createUserCheck.allowed, false);
  assert.equal(createUserCheck.level, 2);

  const editRoleCheck = evaluateAccess(dgUser, { module: 'roles', action: 'admin' });
  assert.equal(editRoleCheck.allowed, false);

  const financeApproveCheck = evaluateAccess(dgUser, { module: 'finance', action: 'approve' });
  assert.equal(financeApproveCheck.allowed, true);
});

test('Super Admin role cannot be assigned via normal role assignment', () => {
  const superAdmin: AuthenticatedSessionUser = {
    id: 'u-sa',
    full_name: 'Super Admin',
    email: 'admin@gfn-energies.cm',
    phone: '',
    department: 'Système',
    status: 'active',
    mfa_enabled: true,
    must_change_password: false,
    roles: [{ id: 'r-sa', code: 'super_admin', name: 'Super Administrateur' }],
    permissions: [],
    assigned_project_ids: [],
    is_super_admin: true,
    is_dg: false,
    session_id: 's-sa',
  };

  assert.equal(canAssignRole(superAdmin, ['super_admin']).allowed, false);
  assert.equal(canAssignRole(superAdmin, ['technicien']).allowed, true);
});

test('Level 3 project scope blocks technician from unassigned sites', () => {
  const techUser: AuthenticatedSessionUser = {
    id: 'u-tech',
    full_name: 'Jean-Paul Mbarga',
    email: 'tech@gfn-energies.cm',
    phone: '',
    department: 'Opérations Terrain',
    status: 'active',
    mfa_enabled: false,
    must_change_password: false,
    roles: [{ id: 'r-tech', code: 'technicien', name: 'Technicien' }],
    permissions: [perm('daily_reports.create.assigned'), perm('projects.read.assigned')],
    assigned_project_ids: ['proj-douala'],
    is_super_admin: false,
    is_dg: false,
    session_id: 's-tech',
  };

  const allowedSite = evaluateAccess(techUser, {
    module: 'daily_reports',
    action: 'create',
    projectId: 'proj-douala',
  });
  assert.equal(allowedSite.allowed, true);

  const deniedSite = evaluateAccess(techUser, {
    module: 'daily_reports',
    action: 'create',
    projectId: 'proj-garoua',
  });
  assert.equal(deniedSite.allowed, false);
  assert.equal(deniedSite.level, 3);
});

test('Suspended and disabled accounts are blocked at Level 1 and lifecycle transitions enforced', () => {
  assert.equal(canUserAuthenticate('active').allowed, true);
  assert.equal(canUserAuthenticate('suspended').allowed, false);
  assert.equal(canUserAuthenticate('disabled').allowed, false);
  assert.equal(isValidStatusTransition('active', 'suspended'), true);
  assert.equal(isValidStatusTransition('suspended', 'active'), true);
  assert.equal(isValidStatusTransition('disabled', 'active'), false);
});

test('Super Admin can build role-view preview user while DG and non-super-admins are blocked', () => {
  const superAdmin: AuthenticatedSessionUser = {
    id: 'u-sa',
    full_name: 'Admin Fondateur',
    email: 'admin@gfn-energies.cm',
    phone: '',
    department: 'Système',
    status: 'active',
    mfa_enabled: true,
    must_change_password: false,
    roles: [{ id: 'role_super_admin', code: 'super_admin', name: 'Super Administrateur' }],
    permissions: [],
    assigned_project_ids: [],
    is_super_admin: true,
    is_dg: false,
    session_id: 's-sa',
  };

  const dgUser: AuthenticatedSessionUser = {
    ...superAdmin,
    id: 'u-dg',
    roles: [{ id: 'role_dg', code: 'directeur_general', name: 'Directeur Général' }],
    is_super_admin: false,
    is_dg: true,
  };

  // DG cannot inspect another role's view
  const dgAttempt = buildPreviewUser(dgUser, {
    role: { id: 'role_technicien', code: 'technicien', name: 'Technicien' },
    permissions: [perm('projects.read.assigned')],
    assignedProjectIds: ['proj_douala'],
  });
  assert.equal(dgAttempt.allowed, false);

  // Super Admin can inspect Technicien view with exact Level 3 scope
  const techPreview = buildPreviewUser(superAdmin, {
    role: { id: 'role_technicien', code: 'technicien', name: 'Technicien' },
    permissions: [perm('projects.read.assigned'), perm('daily_reports.create.assigned')],
    assignedProjectIds: ['proj_douala'],
  });
  assert.equal(techPreview.allowed, true);
  assert.equal(techPreview.effectiveUser?.is_super_admin, false);
  assert.equal(techPreview.effectiveUser?.is_dg, false);
  assert.equal(
    evaluateAccess(techPreview.effectiveUser!, { module: 'projects', action: 'read', projectId: 'proj_garoua' })
      .allowed,
    false,
  );
  assert.equal(
    evaluateAccess(techPreview.effectiveUser!, { module: 'users', action: 'read' }).allowed,
    false,
  );

  // Super Admin inspecting DG view inherits DG flag and is blocked from admin modules
  const dgPreview = buildPreviewUser(superAdmin, {
    role: { id: 'role_dg', code: 'directeur_general', name: 'Directeur Général' },
    permissions: [perm('finance.approve'), perm('projects.read.all')],
    assignedProjectIds: ['proj_douala', 'proj_garoua'],
  });
  assert.equal(dgPreview.allowed, true);
  assert.equal(dgPreview.effectiveUser?.is_dg, true);
  assert.equal(
    evaluateAccess(dgPreview.effectiveUser!, { module: 'users', action: 'create' }).allowed,
    false,
  );
  assert.equal(
    evaluateAccess(dgPreview.effectiveUser!, { module: 'finance', action: 'approve' }).allowed,
    true,
  );
});
