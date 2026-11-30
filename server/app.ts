import express, { type NextFunction, type Request, type Response } from 'express';
import type { InValue } from '@libsql/client';
import { createId, seedDemoTeamAndOperations, type DbClient } from './db';
import {
  generateOpaqueToken,
  generateTotpSecret,
  hashPassword,
  hashToken,
  signSessionId,
  verifyPassword,
  verifySignedSessionToken,
  verifyTotpCode,
} from './crypto';
import {
  buildPreviewUser,
  canAssignRole,
  canUserAuthenticate,
  DG_ROLE_CODE,
  evaluateAccess,
  isValidStatusTransition,
  SUPER_ADMIN_ROLE_CODE,
  type AccessRequirement,
} from './rbac';
import type {
  AccountStatus,
  AuthenticatedSessionUser,
  Permission,
  RoleViewPreviewInfo,
  UserRoleSummary,
} from '../src/shared/types';
import {
  canRoleAuthorDocType,
  canRoleValidateDocType,
  DOC_MATRIX_BY_TYPE,
  isValidCompanyDocType,
} from '../src/shared/documentMatrix';
import {
  buildPlanObjectKey,
  buildSamplePlanPdfBuffer,
  createCloudStorageDriver,
  MAX_PDF_BYTES,
  validatePdfUpload,
} from './cloudStorage';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedSessionUser;
      effectiveUser?: AuthenticatedSessionUser;
      previewInfo?: RoleViewPreviewInfo;
    }
  }
}

async function dbGet<T = Record<string, unknown>>(
  db: DbClient,
  sql: string,
  args: InValue[] = [],
): Promise<T | undefined> {
  const res = await db.execute({ sql, args });
  return res.rows[0] as unknown as T | undefined;
}

async function dbAll<T = Record<string, unknown>>(
  db: DbClient,
  sql: string,
  args: InValue[] = [],
): Promise<T[]> {
  const res = await db.execute({ sql, args });
  return res.rows as unknown as T[];
}

async function dbRun(db: DbClient, sql: string, args: InValue[] = []) {
  return db.execute({ sql, args });
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '127.0.0.1';
}

async function getSecuritySettingsRow(db: DbClient) {
  const row = await dbGet<{
    id: string;
    require_mfa_admins: number;
    require_mfa_all: number;
    min_password_length: number;
    session_timeout_minutes: number;
    max_failed_logins: number;
    offline_sync_retention_days: number;
    updated_by: string | null;
    updated_at: string;
  }>(db, 'SELECT * FROM security_settings WHERE id = ?', ['default']);
  return row!;
}

async function writeAuditLog(
  db: DbClient,
  params: {
    actor: AuthenticatedSessionUser | null;
    previewInfo?: RoleViewPreviewInfo | null;
    actorNameFallback?: string;
    actorRoleFallback?: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    targetLabel: string;
    previousState?: unknown;
    newState?: unknown;
    outcome: 'ALLOWED' | 'DENIED';
    reason?: string | null;
  },
): Promise<void> {
  const now = new Date().toISOString();
  const baseRole =
    params.actor?.roles.map((r) => r.name).join(', ') || params.actorRoleFallback || 'Anonyme';
  const actorRole = params.previewInfo
    ? `${baseRole} (vue : ${params.previewInfo.role_name})`
    : baseRole;
  await dbRun(
    db,
    `INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, target_type, target_id, target_label, session_id, previous_state, new_state, outcome, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      createId('aud'),
      params.actor?.id ?? null,
      params.actor?.full_name ?? params.actorNameFallback ?? 'Système',
      actorRole,
      params.action,
      params.targetType,
      params.targetId ?? null,
      params.targetLabel,
      params.actor?.session_id ?? null,
      params.previousState !== undefined ? JSON.stringify(params.previousState) : null,
      params.newState !== undefined ? JSON.stringify(params.newState) : null,
      params.outcome,
      params.reason ?? null,
      now,
    ],
  );
}

async function hydrateSessionUser(
  db: DbClient,
  userId: string,
  sessionId: string,
): Promise<AuthenticatedSessionUser | null> {
  const userRow = await dbGet<{
    id: string;
    full_name: string;
    email: string;
    phone: string;
    department: string;
    status: AccountStatus;
    mfa_enabled: number;
    must_change_password: number;
  }>(
    db,
    'SELECT id, full_name, email, phone, department, status, mfa_enabled, must_change_password FROM user_profiles WHERE id = ?',
    [userId],
  );

  if (!userRow) return null;

  const roles = await dbAll<UserRoleSummary>(
    db,
    `SELECT r.id, r.code, r.name
     FROM roles r
     INNER JOIN user_roles ur ON ur.role_id = r.id
     WHERE ur.user_id = ?`,
    [userId],
  );

  const rawPerms = await dbAll<
    Omit<Permission, 'requires_approval'> & { requires_approval: number }
  >(
    db,
    `SELECT DISTINCT p.id, p.code, p.module, p.action, p.resource, p.scope, p.requires_approval, p.label_fr
     FROM permissions p
     INNER JOIN role_permissions rp ON rp.permission_id = p.id
     INNER JOIN user_roles ur ON ur.role_id = rp.role_id
     WHERE ur.user_id = ?`,
    [userId],
  );

  const permissions: Permission[] = rawPerms.map((p) => ({
    ...p,
    requires_approval: Boolean(p.requires_approval),
  }));

  const projRows = await dbAll<{ project_id: string }>(
    db,
    'SELECT project_id FROM user_projects WHERE user_id = ?',
    [userId],
  );

  const is_super_admin = roles.some((r) => r.code === SUPER_ADMIN_ROLE_CODE);
  const is_dg = roles.some((r) => r.code === DG_ROLE_CODE);

  return {
    id: userRow.id,
    full_name: userRow.full_name,
    email: userRow.email,
    phone: userRow.phone,
    department: userRow.department,
    status: userRow.status,
    mfa_enabled: Boolean(userRow.mfa_enabled),
    must_change_password: Boolean(userRow.must_change_password),
    roles,
    permissions,
    assigned_project_ids: projRows.map((p) => p.project_id),
    is_super_admin,
    is_dg,
    session_id: sessionId,
  };
}

export function createApp(db: DbClient) {
  const app = express();
  app.use(express.json({ limit: '22mb' }));

  const isMemoryDb = false;
  const cloudStorage = createCloudStorageDriver({ inMemoryOnly: isMemoryDb });

  function canRoleManageCloudPlans(evalUser: AuthenticatedSessionUser): boolean {
    if (evalUser.is_super_admin) return true;
    const codes = new Set(evalUser.roles.map((r) => r.code));
    return codes.has('ingenieur') || codes.has('chef_chantier');
  }

  const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const rawToken = authHeader.slice(7).trim();
      const sessionId = verifySignedSessionToken(rawToken);
      if (!sessionId) {
        res.status(401).json({ error: 'Jeton de session invalide.' });
        return;
      }

      const sessionRow = await dbGet<{
        id: string;
        user_id: string;
        is_revoked: number;
        expires_at: string;
      }>(db, 'SELECT * FROM user_sessions WHERE id = ?', [sessionId]);

      if (!sessionRow || Number(sessionRow.is_revoked) === 1) {
        res.status(401).json({ error: 'Session révoquée ou expirée.' });
        return;
      }
      if (new Date(sessionRow.expires_at).getTime() <= Date.now()) {
        res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
        return;
      }

      const user = await hydrateSessionUser(db, sessionRow.user_id, sessionId);
      if (!user || user.status !== 'active') {
        res.status(401).json({ error: 'Compte inactif ou suspendu.' });
        return;
      }

      await dbRun(db, 'UPDATE user_sessions SET last_seen_at = ? WHERE id = ?', [
        new Date().toISOString(),
        sessionId,
      ]);
      req.authUser = user;
      req.effectiveUser = user;

      const rawPreviewRoleId = req.headers['x-preview-role-id'];
      const previewRoleId = typeof rawPreviewRoleId === 'string' ? rawPreviewRoleId.trim() : '';
      const rawPreviewUserId = req.headers['x-preview-user-id'];
      const previewUserId = typeof rawPreviewUserId === 'string' ? rawPreviewUserId.trim() : '';

      if (previewRoleId) {
        if (!user.is_super_admin || user.is_dg) {
          await writeAuditLog(db, {
            actor: user,
            action: 'ROLE_VIEW_IMPERSONATION_ATTEMPT',
            targetType: 'roles',
            targetId: previewRoleId,
            targetLabel: previewRoleId,
            outcome: 'DENIED',
            reason: "Tentative non autorisée d'inspection de vue d'un autre rôle.",
          });
          res.status(403).json({
            error: 'Seul le Super Administrateur peut inspecter les vues des autres rôles.',
          });
          return;
        }

        const roleRow = await dbGet<{ id: string; code: string; name: string }>(
          db,
          'SELECT id, code, name FROM roles WHERE id = ?',
          [previewRoleId],
        );

        if (!roleRow) {
          res.status(404).json({ error: 'Rôle inspecté introuvable.' });
          return;
        }

        const roleRawPerms = await dbAll<
          Omit<Permission, 'requires_approval'> & { requires_approval: number }
        >(
          db,
          `SELECT p.id, p.code, p.module, p.action, p.resource, p.scope, p.requires_approval, p.label_fr
           FROM permissions p
           INNER JOIN role_permissions rp ON rp.permission_id = p.id
           WHERE rp.role_id = ?`,
          [roleRow.id],
        );

        const rolePerms: Permission[] = roleRawPerms.map((p) => ({
          ...p,
          requires_approval: Boolean(p.requires_approval),
        }));

        let assignedProjectIds: string[] = [];
        let scopedUserName: string | null = null;
        let resolvedScopedUserId: string | null = null;

        if (previewUserId === '__none__') {
          assignedProjectIds = [];
          resolvedScopedUserId = '__none__';
          scopedUserName = 'Aucun chantier affecté';
        } else if (previewUserId) {
          const scopedUser = await dbGet<{ id: string; full_name: string }>(
            db,
            'SELECT id, full_name FROM user_profiles WHERE id = ?',
            [previewUserId],
          );
          if (!scopedUser) {
            res.status(404).json({ error: 'Collaborateur de périmètre introuvable.' });
            return;
          }
          const scopedProjs = await dbAll<{ project_id: string }>(
            db,
            'SELECT project_id FROM user_projects WHERE user_id = ?',
            [scopedUser.id],
          );
          assignedProjectIds = scopedProjs.map((p) => p.project_id);
          resolvedScopedUserId = scopedUser.id;
          scopedUserName = scopedUser.full_name;
        } else {
          const allProjs = await dbAll<{ id: string }>(db, 'SELECT id FROM projects');
          assignedProjectIds = allProjs.map((p) => p.id);
        }

        const built = buildPreviewUser(user, {
          role: roleRow,
          permissions: rolePerms,
          assignedProjectIds,
        });

        if (!built.allowed || !built.effectiveUser) {
          res.status(400).json({ error: built.reason ?? 'Mode aperçu invalide.' });
          return;
        }

        req.effectiveUser = built.effectiveUser;
        req.previewInfo = {
          role_id: roleRow.id,
          role_code: roleRow.code,
          role_name: roleRow.name,
          scoped_user_id: resolvedScopedUserId,
          scoped_user_name: scopedUserName,
        };
      }

      next();
    } catch (err) {
      next(err);
    }
  };

  async function enforceAccess(
    req: Request,
    res: Response,
    reqSpec: AccessRequirement,
    auditMeta?: { action: string; targetType: string; targetId?: string | null; targetLabel: string },
  ): Promise<boolean> {
    const evalUser = req.effectiveUser ?? req.authUser ?? null;
    const result = evaluateAccess(evalUser, reqSpec);
    if (!result.allowed) {
      await writeAuditLog(db, {
        actor: req.authUser ?? null,
        previewInfo: req.previewInfo ?? null,
        action: auditMeta?.action ?? `${reqSpec.module.toUpperCase()}_${reqSpec.action.toUpperCase()}`,
        targetType: auditMeta?.targetType ?? reqSpec.module,
        targetId: auditMeta?.targetId ?? reqSpec.projectId ?? null,
        targetLabel: auditMeta?.targetLabel ?? reqSpec.module,
        outcome: 'DENIED',
        reason: result.reason,
      });
      res.status(403).json({ error: result.reason ?? 'Accès refusé.' });
      return false;
    }
    return true;
  }

  // =========================================================================
  // 1. BOOTSTRAP INITIAL SUPER ADMIN (Section 2.3)
  // =========================================================================
  app.get('/api/bootstrap/status', async (_req, res) => {
    const row = await dbGet<{ is_completed: number; bootstrapped_at: string | null }>(
      db,
      'SELECT is_completed, bootstrapped_at FROM admin_bootstrap WHERE id = ?',
      ['singleton'],
    );
    const sec = await getSecuritySettingsRow(db);
    res.json({
      is_completed: Boolean(row?.is_completed),
      bootstrapped_at: row?.bootstrapped_at ?? null,
      min_password_length: Number(sec.min_password_length),
    });
  });

  app.post('/api/bootstrap', async (req, res) => {
    const { full_name, email, password, enable_mfa, seed_demo_team, demo_team_password } =
      req.body ?? {};
    const sec = await getSecuritySettingsRow(db);

    const bootstrapState = await dbGet<{ is_completed: number }>(
      db,
      'SELECT is_completed FROM admin_bootstrap WHERE id = ?',
      ['singleton'],
    );

    if (Number(bootstrapState?.is_completed) === 1) {
      await writeAuditLog(db, {
        actor: null,
        actorNameFallback: String(email || 'Inconnu'),
        actorRoleFallback: 'Tentative Bootstrap',
        action: 'BOOTSTRAP_SECOND_ATTEMPT',
        targetType: 'admin_bootstrap',
        targetId: 'singleton',
        targetLabel: 'Script Bootstrap Super Administrateur',
        outcome: 'DENIED',
        reason: 'Le Super Administrateur initial existe déjà. Deuxième tentative refusée.',
      });
      res.status(409).json({
        error:
          'Le Bootstrap initial a déjà été exécuté et verrouillé. Un seul Super Administrateur est autorisé.',
      });
      return;
    }

    const cleanName = String(full_name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Le nom complet du Super Administrateur est requis.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Adresse e-mail professionnelle invalide.' });
      return;
    }
    if (rawPassword.length < Number(sec.min_password_length)) {
      res.status(400).json({
        error: `Le mot de passe doit contenir au moins ${sec.min_password_length} caractères.`,
      });
      return;
    }
    if (seed_demo_team && String(demo_team_password || '').length < Number(sec.min_password_length)) {
      res.status(400).json({
        error: `Le mot de passe initial de l'équipe métier doit contenir au moins ${sec.min_password_length} caractères.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const superAdminId = createId('usr');
    const sessionId = createId('sess');
    const expiresAt = new Date(
      Date.now() + Number(sec.session_timeout_minutes) * 60_000,
    ).toISOString();
    const mfaSecret = enable_mfa ? generateTotpSecret() : null;
    const passwordHash = hashPassword(rawPassword);

    try {
      const tx = await db.transaction('write');
      try {
        const checkAgainRes = await tx.execute({
          sql: 'SELECT is_completed FROM admin_bootstrap WHERE id = ?',
          args: ['singleton'],
        });
        const checkAgain = checkAgainRes.rows[0] as unknown as { is_completed: number } | undefined;
        if (Number(checkAgain?.is_completed) === 1) {
          await tx.rollback();
          res.status(409).json({ error: 'Bootstrap déjà verrouillé.' });
          return;
        }

        await tx.execute({
          sql: `INSERT INTO user_profiles (id, full_name, email, phone, department, password_hash, status, mfa_enabled, mfa_secret, must_change_password, created_at, updated_at)
                VALUES (?, ?, ?, '+237 699 00 00 00', 'Administration Système', ?, 'active', ?, ?, 0, ?, ?)`,
          args: [
            superAdminId,
            cleanName,
            cleanEmail,
            passwordHash,
            enable_mfa ? 1 : 0,
            mfaSecret,
            now,
            now,
          ],
        });

        await tx.execute({
          sql: 'INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)',
          args: [superAdminId, 'role_super_admin', superAdminId, now],
        });

        await tx.execute({
          sql: `INSERT INTO account_status_history (id, user_id, previous_status, new_status, reason, changed_by, changed_at)
                VALUES (?, ?, NULL, 'active', 'Bootstrap initial sécurisé', ?, ?)`,
          args: [createId('st'), superAdminId, superAdminId, now],
        });

        await tx.execute({
          sql: `UPDATE admin_bootstrap SET is_completed = 1, super_admin_id = ?, bootstrapped_at = ?, operator_note = ? WHERE id = 'singleton'`,
          args: [superAdminId, now, `Initialisé par ${cleanEmail}`],
        });

        await tx.execute({
          sql: `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, is_revoked, created_at, last_seen_at, expires_at)
                VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
          args: [
            sessionId,
            superAdminId,
            String(req.headers['user-agent'] || 'Navigateur Web'),
            getClientIp(req),
            now,
            now,
            expiresAt,
          ],
        });

        await tx.execute({
          sql: `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
                VALUES (?, ?, ?, 'SUCCESS', 'Première connexion après Bootstrap', ?, ?, ?)`,
          args: [
            createId('log'),
            superAdminId,
            cleanEmail,
            getClientIp(req),
            String(req.headers['user-agent'] || 'Navigateur Web'),
            now,
          ],
        });

        await tx.commit();
      } catch (innerErr) {
        await tx.rollback();
        throw innerErr;
      }

      if (seed_demo_team) {
        const teamHash = hashPassword(String(demo_team_password));
        await seedDemoTeamAndOperations(db, superAdminId, teamHash);
      }
    } catch (err) {
      res
        .status(500)
        .json({ error: err instanceof Error ? err.message : 'Erreur lors du bootstrap.' });
      return;
    }

    const hydratedUser = await hydrateSessionUser(db, superAdminId, sessionId);
    await writeAuditLog(db, {
      actor: hydratedUser,
      action: 'BOOTSTRAP_INIT',
      targetType: 'user_profiles',
      targetId: superAdminId,
      targetLabel: `${cleanName} (${cleanEmail})`,
      previousState: { is_completed: false },
      newState: {
        is_completed: true,
        super_admin_id: superAdminId,
        mfa_enabled: Boolean(enable_mfa),
      },
      outcome: 'ALLOWED',
      reason: 'Création unique du Super Administrateur et verrouillage du script de Bootstrap.',
    });

    res.status(201).json({
      token: signSessionId(sessionId),
      user: hydratedUser,
      mfa_secret: mfaSecret,
    });
  });

  // =========================================================================
  // 2. AUTHENTIFICATION, INVITATIONS & SESSIONS
  // =========================================================================
  app.post('/api/auth/login', async (req, res) => {
    const { email, password, totp_code } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');
    const ip = getClientIp(req);
    const ua = String(req.headers['user-agent'] || 'Navigateur Web');
    const now = new Date().toISOString();
    const sec = await getSecuritySettingsRow(db);

    if (!cleanEmail || !rawPassword) {
      res.status(400).json({ error: 'E-mail et mot de passe requis.' });
      return;
    }

    const userRow = await dbGet<{
      id: string;
      full_name: string;
      email: string;
      password_hash: string | null;
      status: AccountStatus;
      mfa_enabled: number;
      mfa_secret: string | null;
      failed_login_attempts: number;
    }>(db, 'SELECT * FROM user_profiles WHERE LOWER(email) = ?', [cleanEmail]);

    if (!userRow) {
      await dbRun(
        db,
        `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
         VALUES (?, NULL, ?, 'FAILED', 'Compte inexistant', ?, ?, ?)`,
        [createId('log'), cleanEmail, ip, ua, now],
      );
      res.status(401).json({ error: 'Identifiants incorrects.' });
      return;
    }

    const statusCheck = canUserAuthenticate(userRow.status);
    if (!statusCheck.allowed) {
      await dbRun(
        db,
        `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, 'FAILED', ?, ?, ?, ?)`,
        [createId('log'), userRow.id, cleanEmail, statusCheck.reason ?? 'Compte bloqué', ip, ua, now],
      );
      res.status(403).json({ error: statusCheck.reason });
      return;
    }

    if (!userRow.password_hash || !verifyPassword(rawPassword, userRow.password_hash)) {
      const nextFails = (Number(userRow.failed_login_attempts) || 0) + 1;
      await dbRun(
        db,
        'UPDATE user_profiles SET failed_login_attempts = ?, updated_at = ? WHERE id = ?',
        [nextFails, now, userRow.id],
      );
      await dbRun(
        db,
        `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, 'FAILED', 'Mot de passe incorrect', ?, ?, ?)`,
        [createId('log'), userRow.id, cleanEmail, ip, ua, now],
      );
      res.status(401).json({ error: 'Identifiants incorrects.' });
      return;
    }

    // Check MFA if enabled
    if (Number(userRow.mfa_enabled) === 1 && userRow.mfa_secret) {
      if (!totp_code) {
        await dbRun(
          db,
          `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
           VALUES (?, ?, ?, 'MFA_REQUIRED', 'Code MFA requis', ?, ?, ?)`,
          [createId('log'), userRow.id, cleanEmail, ip, ua, now],
        );
        res.json({ mfa_required: true });
        return;
      }
      if (!verifyTotpCode(userRow.mfa_secret, String(totp_code))) {
        await dbRun(
          db,
          `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
           VALUES (?, ?, ?, 'FAILED', 'Code MFA invalide', ?, ?, ?)`,
          [createId('log'), userRow.id, cleanEmail, ip, ua, now],
        );
        res.status(401).json({ error: "Code d'authentification multifacteur (MFA) invalide." });
        return;
      }
    }

    await dbRun(
      db,
      'UPDATE user_profiles SET failed_login_attempts = 0, updated_at = ? WHERE id = ?',
      [now, userRow.id],
    );

    const sessionId = createId('sess');
    const expiresAt = new Date(
      Date.now() + Number(sec.session_timeout_minutes) * 60_000,
    ).toISOString();

    await dbRun(
      db,
      `INSERT INTO user_sessions (id, user_id, user_agent, ip_address, is_revoked, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
      [sessionId, userRow.id, ua, ip, now, now, expiresAt],
    );

    await dbRun(
      db,
      `INSERT INTO login_history (id, user_id, email, outcome, reason, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, 'SUCCESS', 'Connexion réussie', ?, ?, ?)`,
      [createId('log'), userRow.id, cleanEmail, ip, ua, now],
    );

    const hydratedUser = await hydrateSessionUser(db, userRow.id, sessionId);
    res.json({
      token: signSessionId(sessionId),
      user: hydratedUser,
    });
  });

  app.post('/api/auth/activate', async (req, res) => {
    const { token, new_password } = req.body ?? {};
    const rawToken = String(token || '').trim();
    const pwd = String(new_password || '');
    const sec = await getSecuritySettingsRow(db);

    if (!rawToken) {
      res.status(400).json({ error: "Jeton d'activation ou de réinitialisation manquant." });
      return;
    }
    if (pwd.length < Number(sec.min_password_length)) {
      res.status(400).json({
        error: `Le mot de passe doit contenir au moins ${sec.min_password_length} caractères.`,
      });
      return;
    }

    const tokenDigest = hashToken(rawToken);
    const inv = await dbGet<{
      id: string;
      user_id: string;
      email: string;
      type: string;
      expires_at: string;
      used_at: string | null;
    }>(db, 'SELECT * FROM invitations WHERE token_hash = ?', [tokenDigest]);

    if (!inv || inv.used_at) {
      res.status(400).json({ error: 'Lien invalide ou déjà utilisé.' });
      return;
    }
    if (new Date(inv.expires_at).getTime() <= Date.now()) {
      await dbRun(
        db,
        "UPDATE user_profiles SET status = 'expired' WHERE id = ? AND status = 'invited'",
        [inv.user_id],
      );
      res.status(400).json({ error: 'Ce lien a expiré. Demandez un nouveau lien au Super Administrateur.' });
      return;
    }

    const userRow = await dbGet<{ id: string; full_name: string; email: string; status: AccountStatus }>(
      db,
      'SELECT id, full_name, email, status FROM user_profiles WHERE id = ?',
      [inv.user_id],
    );

    if (!userRow || userRow.status === 'disabled' || userRow.status === 'suspended') {
      res.status(403).json({ error: 'Compte suspendu ou désactivé.' });
      return;
    }

    const now = new Date().toISOString();
    const pwdHash = hashPassword(pwd);
    const nextStatus: AccountStatus = userRow.status === 'invited' ? 'active' : userRow.status;

    await dbRun(
      db,
      'UPDATE user_profiles SET password_hash = ?, status = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
      [pwdHash, nextStatus, now, userRow.id],
    );
    await dbRun(db, 'UPDATE invitations SET used_at = ? WHERE id = ?', [now, inv.id]);

    if (userRow.status !== nextStatus) {
      await dbRun(
        db,
        `INSERT INTO account_status_history (id, user_id, previous_status, new_status, reason, changed_by, changed_at)
         VALUES (?, ?, ?, ?, 'Activation via lien sécurisé', ?, ?)`,
        [createId('st'), userRow.id, userRow.status, nextStatus, userRow.id, now],
      );
    }

    await writeAuditLog(db, {
      actor: null,
      actorNameFallback: userRow.full_name,
      actorRoleFallback: 'Utilisateur',
      action: inv.type === 'password_reset' ? 'PASSWORD_RESET_COMPLETED' : 'ACCOUNT_ACTIVATED',
      targetType: 'user_profiles',
      targetId: userRow.id,
      targetLabel: userRow.email,
      previousState: { status: userRow.status },
      newState: { status: nextStatus },
      outcome: 'ALLOWED',
    });

    res.json({ success: true, email: userRow.email });
  });

  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    const user = req.authUser!;
    await dbRun(
      db,
      "UPDATE user_sessions SET is_revoked = 1, revoked_reason = 'Déconnexion utilisateur' WHERE id = ?",
      [user.session_id],
    );
    res.json({ success: true });
  });

  // =========================================================================
  // 3. ESPACE SÉCURITÉ PERSONNELLE (Section 5)
  // =========================================================================
  app.get('/api/me', requireAuth, (req, res) => {
    res.json({
      user: req.authUser,
      effective_user: req.effectiveUser ?? req.authUser,
      preview: req.previewInfo ?? null,
    });
  });

  app.post('/api/admin/role-view-audit', requireAuth, async (req, res) => {
    const actor = req.authUser!;
    if (!actor.is_super_admin || actor.is_dg) {
      await writeAuditLog(db, {
        actor,
        action: 'INSPECT_ROLE_VIEW',
        targetType: 'roles',
        targetLabel: String(req.body?.role_name || 'Vue métier'),
        outcome: 'DENIED',
        reason: 'Seul le Super Administrateur peut basculer vers la vue des autres rôles.',
      });
      res.status(403).json({ error: 'Accès réservé au Super Administrateur.' });
      return;
    }

    const { role_id, role_name, scoped_user_name } = req.body ?? {};
    const entering = Boolean(role_id);
    await writeAuditLog(db, {
      actor,
      action: entering ? 'INSPECT_ROLE_VIEW' : 'EXIT_ROLE_VIEW',
      targetType: 'roles',
      targetId: role_id ? String(role_id) : 'role_super_admin',
      targetLabel: entering
        ? `${String(role_name || role_id)}${scoped_user_name ? ` — ${String(scoped_user_name)}` : ''}`
        : 'Super Administrateur',
      outcome: 'ALLOWED',
      reason: entering
        ? "Inspection de la vue et du processus de travail d'un rôle par le Super Administrateur."
        : 'Retour à la console complète Super Administrateur.',
    });
    res.json({ success: true });
  });

  app.post('/api/me/change-password', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const { current_password, new_password } = req.body ?? {};
    const sec = await getSecuritySettingsRow(db);

    const row = await dbGet<{ password_hash: string | null }>(
      db,
      'SELECT password_hash FROM user_profiles WHERE id = ?',
      [user.id],
    );

    if (!row?.password_hash || !verifyPassword(String(current_password || ''), row.password_hash)) {
      res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
      return;
    }
    const nextPwd = String(new_password || '');
    if (nextPwd.length < Number(sec.min_password_length)) {
      res.status(400).json({
        error: `Le nouveau mot de passe doit contenir au moins ${sec.min_password_length} caractères.`,
      });
      return;
    }

    const now = new Date().toISOString();
    await dbRun(
      db,
      'UPDATE user_profiles SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
      [hashPassword(nextPwd), now, user.id],
    );

    await writeAuditLog(db, {
      actor: user,
      action: 'SELF_PASSWORD_CHANGED',
      targetType: 'user_profiles',
      targetId: user.id,
      targetLabel: user.email,
      outcome: 'ALLOWED',
    });

    res.json({ success: true });
  });

  app.get('/api/me/security', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const logins = await dbAll(
      db,
      'SELECT * FROM login_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
      [user.id],
    );
    const sessions = await dbAll<Record<string, unknown>>(
      db,
      'SELECT * FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
      [user.id],
    );

    res.json({
      login_history: logins,
      sessions: sessions.map((s) => ({
        ...s,
        is_revoked: Boolean(s.is_revoked),
        is_current: s.id === user.session_id,
      })),
    });
  });

  app.post('/api/me/sessions/:sessionId/revoke', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const targetSessionId = String(req.params.sessionId);
    const owned = await dbGet(
      db,
      'SELECT id FROM user_sessions WHERE id = ? AND user_id = ?',
      [targetSessionId, user.id],
    );
    if (!owned) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }
    await dbRun(
      db,
      "UPDATE user_sessions SET is_revoked = 1, revoked_reason = 'Révoquée par l''utilisateur' WHERE id = ?",
      [targetSessionId],
    );
    await writeAuditLog(db, {
      actor: user,
      action: 'SELF_SESSION_REVOKED',
      targetType: 'user_sessions',
      targetId: targetSessionId,
      targetLabel: user.email,
      outcome: 'ALLOWED',
    });
    res.json({ success: true });
  });

  app.post('/api/me/mfa/setup', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const secret = generateTotpSecret();
    await dbRun(db, 'UPDATE user_profiles SET mfa_secret = ?, updated_at = ? WHERE id = ?', [
      secret,
      new Date().toISOString(),
      user.id,
    ]);
    const otpauthUrl = `otpauth://totp/GFN%20ENERGIES:${encodeURIComponent(user.email)}?secret=${secret}&issuer=GFN%20ENERGIES%20MANAGER`;
    res.json({ secret, otpauth_url: otpauthUrl });
  });

  app.post('/api/me/mfa/enable', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const { totp_code } = req.body ?? {};
    const row = await dbGet<{ mfa_secret: string | null }>(
      db,
      'SELECT mfa_secret FROM user_profiles WHERE id = ?',
      [user.id],
    );

    if (!row?.mfa_secret) {
      res.status(400).json({ error: "Veuillez d'abord générer une clé MFA." });
      return;
    }
    if (!verifyTotpCode(row.mfa_secret, String(totp_code || ''))) {
      res.status(400).json({ error: 'Code de vérification TOTP à 6 chiffres invalide.' });
      return;
    }
    await dbRun(db, 'UPDATE user_profiles SET mfa_enabled = 1, updated_at = ? WHERE id = ?', [
      new Date().toISOString(),
      user.id,
    ]);
    await writeAuditLog(db, {
      actor: user,
      action: 'MFA_ENABLED',
      targetType: 'user_profiles',
      targetId: user.id,
      targetLabel: user.email,
      outcome: 'ALLOWED',
    });
    res.json({ success: true });
  });

  app.post('/api/me/mfa/disable', requireAuth, async (req, res) => {
    const user = req.authUser!;
    const { current_password } = req.body ?? {};
    const row = await dbGet<{ password_hash: string | null }>(
      db,
      'SELECT password_hash FROM user_profiles WHERE id = ?',
      [user.id],
    );
    if (!row?.password_hash || !verifyPassword(String(current_password || ''), row.password_hash)) {
      res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
      return;
    }
    const sec = await getSecuritySettingsRow(db);
    if (
      Number(sec.require_mfa_all) === 1 ||
      (user.is_super_admin && Number(sec.require_mfa_admins) === 1)
    ) {
      res.status(403).json({
        error: "La politique de sécurité de l'entreprise exige la MFA pour votre compte.",
      });
      return;
    }
    await dbRun(
      db,
      'UPDATE user_profiles SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?',
      [new Date().toISOString(), user.id],
    );
    await writeAuditLog(db, {
      actor: user,
      action: 'MFA_DISABLED',
      targetType: 'user_profiles',
      targetId: user.id,
      targetLabel: user.email,
      outcome: 'ALLOWED',
    });
    res.json({ success: true });
  });

  // =========================================================================
  // 4. SUPER ADMIN — UTILISATEURS, RÔLES, PERMISSIONS & SÉCURITÉ
  // =========================================================================
  app.get('/api/users', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'read' },
        { action: 'LIST_USERS', targetType: 'user_profiles', targetLabel: 'Annuaire utilisateurs' },
      ))
    ) {
      return;
    }

    const users = await dbAll<Record<string, unknown>>(
      db,
      'SELECT id, full_name, email, phone, department, status, mfa_enabled, must_change_password, created_at, updated_at FROM user_profiles ORDER BY created_at DESC',
    );

    const enriched = await Promise.all(
      users.map(async (u) => {
        const roles = await dbAll(
          db,
          `SELECT r.id, r.code, r.name FROM roles r INNER JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?`,
          [String(u.id)],
        );
        const projects = await dbAll(
          db,
          `SELECT p.id, p.code, p.name, up.site_role FROM projects p INNER JOIN user_projects up ON up.project_id = p.id WHERE up.user_id = ?`,
          [String(u.id)],
        );
        return {
          ...u,
          mfa_enabled: Boolean(u.mfa_enabled),
          must_change_password: Boolean(u.must_change_password),
          roles,
          projects,
        };
      }),
    );

    res.json({ users: enriched });
  });

  app.post('/api/users', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'create' },
        {
          action: 'CREATE_USER',
          targetType: 'user_profiles',
          targetLabel: String(req.body?.email || 'Nouvel utilisateur'),
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const { full_name, email, phone, department, role_ids, project_ids, mode, initial_password } =
      req.body ?? {};
    const cleanName = String(full_name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const roleIds: string[] = Array.isArray(role_ids) ? role_ids.map(String) : [];
    const projectIds: string[] = Array.isArray(project_ids) ? project_ids.map(String) : [];
    const sec = await getSecuritySettingsRow(db);

    if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Nom complet et e-mail professionnel valide requis.' });
      return;
    }
    if (roleIds.length === 0) {
      res.status(400).json({ error: 'Veuillez attribuer au moins un rôle.' });
      return;
    }

    const existing = await dbGet(db, 'SELECT id FROM user_profiles WHERE LOWER(email) = ?', [
      cleanEmail,
    ]);
    if (existing) {
      res.status(409).json({ error: 'Un compte avec cette adresse e-mail existe déjà.' });
      return;
    }

    const placeholders = roleIds.map(() => '?').join(',');
    const targetRoles = await dbAll<{ id: string; code: string; name: string }>(
      db,
      `SELECT id, code, name FROM roles WHERE id IN (${placeholders})`,
      roleIds,
    );

    if (targetRoles.length !== roleIds.length) {
      res.status(400).json({ error: 'Un ou plusieurs rôles sélectionnés sont introuvables.' });
      return;
    }

    const assignGuard = canAssignRole(
      actor,
      targetRoles.map((r) => r.code),
    );
    if (!assignGuard.allowed) {
      await writeAuditLog(db, {
        actor,
        action: 'ASSIGN_PROTECTED_ROLE',
        targetType: 'user_profiles',
        targetLabel: cleanEmail,
        outcome: 'DENIED',
        reason: assignGuard.reason,
      });
      res.status(403).json({ error: assignGuard.reason });
      return;
    }

    const isDirect = mode === 'direct';
    if (isDirect && String(initial_password || '').length < Number(sec.min_password_length)) {
      res.status(400).json({
        error: `Le mot de passe initial doit contenir au moins ${sec.min_password_length} caractères.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const userId = createId('usr');
    const status: AccountStatus = isDirect ? 'active' : 'invited';
    const pwdHash = isDirect ? hashPassword(String(initial_password)) : null;

    await dbRun(
      db,
      `INSERT INTO user_profiles (id, full_name, email, phone, department, password_hash, status, mfa_enabled, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        userId,
        cleanName,
        cleanEmail,
        String(phone || '').trim(),
        String(department || '').trim(),
        pwdHash,
        status,
        isDirect ? 1 : 0,
        now,
        now,
      ],
    );

    for (const rid of roleIds) {
      await dbRun(
        db,
        'INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)',
        [userId, rid, actor.id, now],
      );
    }

    for (const pid of projectIds) {
      await dbRun(
        db,
        'INSERT OR IGNORE INTO user_projects (user_id, project_id, site_role, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)',
        [userId, pid, targetRoles[0].name, actor.id, now],
      );
    }

    await dbRun(
      db,
      `INSERT INTO account_status_history (id, user_id, previous_status, new_status, reason, changed_by, changed_at)
       VALUES (?, ?, NULL, ?, 'Création de compte par Super Administrateur', ?, ?)`,
      [createId('st'), userId, status, actor.id, now],
    );

    let activationToken: string | null = null;
    if (!isDirect) {
      activationToken = generateOpaqueToken();
      const expiresAt = new Date(Date.now() + 72 * 3600_000).toISOString();
      await dbRun(
        db,
        `INSERT INTO invitations (id, user_id, email, token_hash, type, expires_at, created_by, created_at)
         VALUES (?, ?, ?, ?, 'activation', ?, ?, ?)`,
        [createId('inv'), userId, cleanEmail, hashToken(activationToken), expiresAt, actor.id, now],
      );
    }

    await writeAuditLog(db, {
      actor,
      action: 'CREATE_USER',
      targetType: 'user_profiles',
      targetId: userId,
      targetLabel: `${cleanName} (${cleanEmail})`,
      newState: {
        status,
        roles: targetRoles.map((r) => r.name),
        projects_count: projectIds.length,
      },
      outcome: 'ALLOWED',
    });

    res.status(201).json({
      user_id: userId,
      status,
      activation_token: activationToken,
    });
  });

  app.put('/api/users/:id/roles', requireAuth, async (req, res) => {
    const targetUserId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'roles', action: 'admin' },
        {
          action: 'UPDATE_USER_ROLES',
          targetType: 'user_profiles',
          targetId: targetUserId,
          targetLabel: targetUserId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const roleIds: string[] = Array.isArray(req.body?.role_ids) ? req.body.role_ids.map(String) : [];
    if (roleIds.length === 0) {
      res.status(400).json({ error: 'Au moins un rôle est requis.' });
      return;
    }

    const targetUser = await dbGet<{ id: string; full_name: string; email: string }>(
      db,
      'SELECT id, full_name, email FROM user_profiles WHERE id = ?',
      [targetUserId],
    );
    if (!targetUser) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    const currentRoles = await dbAll<{ id: string; code: string; name: string }>(
      db,
      'SELECT r.id, r.code, r.name FROM roles r INNER JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?',
      [targetUserId],
    );

    if (currentRoles.some((r) => r.code === SUPER_ADMIN_ROLE_CODE)) {
      res.status(403).json({
        error: 'Le rôle du Super Administrateur fondateur ne peut pas être modifié depuis cette interface.',
      });
      return;
    }

    const placeholders = roleIds.map(() => '?').join(',');
    const nextRoles = await dbAll<{ id: string; code: string; name: string }>(
      db,
      `SELECT id, code, name FROM roles WHERE id IN (${placeholders})`,
      roleIds,
    );

    const guard = canAssignRole(
      actor,
      nextRoles.map((r) => r.code),
    );
    if (!guard.allowed) {
      await writeAuditLog(db, {
        actor,
        action: 'ASSIGN_PROTECTED_ROLE',
        targetType: 'user_profiles',
        targetId: targetUserId,
        targetLabel: targetUser.email,
        outcome: 'DENIED',
        reason: guard.reason,
      });
      res.status(403).json({ error: guard.reason });
      return;
    }

    const now = new Date().toISOString();
    await dbRun(db, 'DELETE FROM user_roles WHERE user_id = ?', [targetUserId]);
    for (const r of nextRoles) {
      await dbRun(
        db,
        'INSERT INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)',
        [targetUserId, r.id, actor.id, now],
      );
    }

    await writeAuditLog(db, {
      actor,
      action: 'UPDATE_USER_ROLES',
      targetType: 'user_profiles',
      targetId: targetUserId,
      targetLabel: `${targetUser.full_name} (${targetUser.email})`,
      previousState: currentRoles.map((r) => r.name),
      newState: nextRoles.map((r) => r.name),
      outcome: 'ALLOWED',
    });

    res.json({ success: true, roles: nextRoles });
  });

  app.put('/api/users/:id/projects', requireAuth, async (req, res) => {
    const targetUserId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'update' },
        {
          action: 'ASSIGN_USER_PROJECTS',
          targetType: 'user_profiles',
          targetId: targetUserId,
          targetLabel: targetUserId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const assignments: Array<{ project_id: string; site_role?: string }> = Array.isArray(
      req.body?.assignments,
    )
      ? req.body.assignments
      : [];

    const targetUser = await dbGet<{ id: string; full_name: string; email: string }>(
      db,
      'SELECT id, full_name, email FROM user_profiles WHERE id = ?',
      [targetUserId],
    );
    if (!targetUser) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    const prevProjects = await dbAll<{ project_id: string }>(
      db,
      'SELECT project_id FROM user_projects WHERE user_id = ?',
      [targetUserId],
    );

    const now = new Date().toISOString();
    await dbRun(db, 'DELETE FROM user_projects WHERE user_id = ?', [targetUserId]);
    for (const a of assignments) {
      await dbRun(
        db,
        'INSERT OR IGNORE INTO user_projects (user_id, project_id, site_role, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)',
        [targetUserId, String(a.project_id), String(a.site_role || 'Intervenant'), actor.id, now],
      );
    }

    await writeAuditLog(db, {
      actor,
      action: 'ASSIGN_USER_PROJECTS',
      targetType: 'user_profiles',
      targetId: targetUserId,
      targetLabel: `${targetUser.full_name} (${targetUser.email})`,
      previousState: prevProjects.map((p) => p.project_id),
      newState: assignments.map((a) => a.project_id),
      outcome: 'ALLOWED',
    });

    res.json({ success: true });
  });

  app.post('/api/users/:id/status', requireAuth, async (req, res) => {
    const targetUserId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'update' },
        {
          action: 'CHANGE_ACCOUNT_STATUS',
          targetType: 'user_profiles',
          targetId: targetUserId,
          targetLabel: targetUserId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const { status, reason } = req.body ?? {};
    const nextStatus = String(status || '') as AccountStatus;

    const targetUser = await dbGet<{
      id: string;
      full_name: string;
      email: string;
      status: AccountStatus;
    }>(db, 'SELECT id, full_name, email, status FROM user_profiles WHERE id = ?', [targetUserId]);

    if (!targetUser) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    const targetRoles = await dbAll<{ code: string }>(
      db,
      'SELECT r.code FROM roles r INNER JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?',
      [targetUserId],
    );

    if (targetRoles.some((r) => r.code === SUPER_ADMIN_ROLE_CODE)) {
      res
        .status(403)
        .json({ error: 'Le compte Super Administrateur ne peut pas être suspendu ou désactivé.' });
      return;
    }

    if (!isValidStatusTransition(targetUser.status, nextStatus)) {
      res.status(400).json({
        error: `Transition de statut invalide : ${targetUser.status} → ${nextStatus}.`,
      });
      return;
    }

    const now = new Date().toISOString();
    await dbRun(db, 'UPDATE user_profiles SET status = ?, updated_at = ? WHERE id = ?', [
      nextStatus,
      now,
      targetUserId,
    ]);

    if (nextStatus === 'suspended' || nextStatus === 'disabled' || nextStatus === 'expired') {
      await dbRun(
        db,
        'UPDATE user_sessions SET is_revoked = 1, revoked_reason = ? WHERE user_id = ? AND is_revoked = 0',
        [`Compte passé au statut ${nextStatus}`, targetUserId],
      );
    }

    await dbRun(
      db,
      `INSERT INTO account_status_history (id, user_id, previous_status, new_status, reason, changed_by, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        createId('st'),
        targetUserId,
        targetUser.status,
        nextStatus,
        String(reason || 'Décision administrative'),
        actor.id,
        now,
      ],
    );

    await writeAuditLog(db, {
      actor,
      action: nextStatus === 'disabled' ? 'DEACTIVATE_EMPLOYEE_ACCOUNT' : 'CHANGE_ACCOUNT_STATUS',
      targetType: 'user_profiles',
      targetId: targetUserId,
      targetLabel: `${targetUser.full_name} (${targetUser.email})`,
      previousState: { status: targetUser.status },
      newState: { status: nextStatus, sessions_revoked: nextStatus !== 'active' },
      outcome: 'ALLOWED',
      reason: String(reason || ''),
    });

    res.json({ success: true, status: nextStatus });
  });

  app.post('/api/users/:id/reset-password', requireAuth, async (req, res) => {
    const targetUserId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'update' },
        {
          action: 'TRIGGER_PASSWORD_RESET',
          targetType: 'user_profiles',
          targetId: targetUserId,
          targetLabel: targetUserId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const targetUser = await dbGet<{
      id: string;
      full_name: string;
      email: string;
      status: AccountStatus;
    }>(db, 'SELECT id, full_name, email, status FROM user_profiles WHERE id = ?', [targetUserId]);

    if (!targetUser) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (targetUser.status === 'disabled') {
      res.status(400).json({ error: 'Impossible de réinitialiser un compte désactivé.' });
      return;
    }

    const rawToken = generateOpaqueToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();

    await dbRun(
      db,
      `INSERT INTO invitations (id, user_id, email, token_hash, type, expires_at, created_by, created_at)
       VALUES (?, ?, ?, ?, 'password_reset', ?, ?, ?)`,
      [createId('inv'), targetUser.id, targetUser.email, hashToken(rawToken), expiresAt, actor.id, now],
    );

    await writeAuditLog(db, {
      actor,
      action: 'TRIGGER_PASSWORD_RESET',
      targetType: 'user_profiles',
      targetId: targetUser.id,
      targetLabel: `${targetUser.full_name} (${targetUser.email})`,
      outcome: 'ALLOWED',
      reason: 'Jeton sécurisé de réinitialisation généré (valide 24h)',
    });

    res.json({
      success: true,
      reset_token: rawToken,
      expires_at: expiresAt,
    });
  });

  app.post('/api/users/:id/revoke-sessions', requireAuth, async (req, res) => {
    const targetUserId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'update' },
        {
          action: 'REVOKE_USER_SESSIONS',
          targetType: 'user_profiles',
          targetId: targetUserId,
          targetLabel: targetUserId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    await dbRun(
      db,
      "UPDATE user_sessions SET is_revoked = 1, revoked_reason = 'Révocation forcée par Super Administrateur' WHERE user_id = ? AND is_revoked = 0",
      [targetUserId],
    );

    await writeAuditLog(db, {
      actor,
      action: 'ADMIN_REVOKE_SESSIONS',
      targetType: 'user_profiles',
      targetId: targetUserId,
      targetLabel: targetUserId,
      outcome: 'ALLOWED',
    });

    res.json({ success: true });
  });

  app.get('/api/roles', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'roles', action: 'admin' },
        { action: 'LIST_ROLES', targetType: 'roles', targetLabel: 'Catalogue des rôles' },
      ))
    ) {
      return;
    }

    const roles = await dbAll<Record<string, unknown>>(
      db,
      'SELECT * FROM roles ORDER BY is_system DESC, created_at ASC',
    );
    const enriched = await Promise.all(
      roles.map(async (r) => {
        const perms = await dbAll<Record<string, unknown>>(
          db,
          `SELECT p.* FROM permissions p INNER JOIN role_permissions rp ON rp.permission_id = p.id WHERE rp.role_id = ?`,
          [String(r.id)],
        );
        return {
          ...r,
          is_system: Boolean(r.is_system),
          is_assignable: Boolean(r.is_assignable),
          permissions: perms.map((p) => ({ ...p, requires_approval: Boolean(p.requires_approval) })),
        };
      }),
    );

    const permissions = await dbAll<Record<string, unknown>>(
      db,
      'SELECT * FROM permissions ORDER BY module ASC, action ASC',
    );

    res.json({
      roles: enriched,
      permissions: permissions.map((p) => ({ ...p, requires_approval: Boolean(p.requires_approval) })),
    });
  });

  app.post('/api/roles', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'roles', action: 'admin' },
        {
          action: 'CREATE_CUSTOM_ROLE',
          targetType: 'roles',
          targetLabel: String(req.body?.name || 'Nouveau rôle'),
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const { name, description, permission_ids } = req.body ?? {};
    const cleanName = String(name || '').trim();
    const permIds: string[] = Array.isArray(permission_ids) ? permission_ids.map(String) : [];

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Le nom du rôle personnalisé est requis.' });
      return;
    }
    if (permIds.length === 0) {
      res.status(400).json({ error: 'Sélectionnez au moins une permission.' });
      return;
    }

    const code = cleanName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    if (code === SUPER_ADMIN_ROLE_CODE) {
      res.status(403).json({ error: 'Nom de rôle réservé au système.' });
      return;
    }

    const existing = await dbGet(
      db,
      'SELECT id FROM roles WHERE code = ? OR LOWER(name) = LOWER(?)',
      [code, cleanName],
    );
    if (existing) {
      res.status(409).json({ error: 'Un rôle avec ce nom ou code existe déjà.' });
      return;
    }

    const roleId = createId('role');
    const now = new Date().toISOString();

    await dbRun(
      db,
      'INSERT INTO roles (id, code, name, description, is_system, is_assignable, created_at) VALUES (?, ?, ?, ?, 0, 1, ?)',
      [roleId, code || roleId, cleanName, String(description || '').trim(), now],
    );

    for (const pid of permIds) {
      await dbRun(
        db,
        'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
        [roleId, pid],
      );
    }

    await writeAuditLog(db, {
      actor,
      action: 'CREATE_CUSTOM_ROLE',
      targetType: 'roles',
      targetId: roleId,
      targetLabel: cleanName,
      newState: { permissions_count: permIds.length },
      outcome: 'ALLOWED',
    });

    res.status(201).json({ role_id: roleId, name: cleanName, code });
  });

  app.put('/api/roles/:id', requireAuth, async (req, res) => {
    const roleId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'roles', action: 'admin' },
        {
          action: 'UPDATE_ROLE_PERMISSIONS',
          targetType: 'roles',
          targetId: roleId,
          targetLabel: roleId,
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const roleRow = await dbGet<{ id: string; code: string; name: string }>(
      db,
      'SELECT * FROM roles WHERE id = ?',
      [roleId],
    );

    if (!roleRow) {
      res.status(404).json({ error: 'Rôle introuvable.' });
      return;
    }
    if (roleRow.code === SUPER_ADMIN_ROLE_CODE) {
      res.status(403).json({ error: 'Les permissions du Super Administrateur sont immuables.' });
      return;
    }

    const { name, description, permission_ids } = req.body ?? {};
    const permIds: string[] = Array.isArray(permission_ids) ? permission_ids.map(String) : [];
    const prevPerms = await dbAll<{ permission_id: string }>(
      db,
      'SELECT permission_id FROM role_permissions WHERE role_id = ?',
      [roleId],
    );

    if (name && String(name).trim().length >= 2) {
      await dbRun(db, 'UPDATE roles SET name = ?, description = ? WHERE id = ?', [
        String(name).trim(),
        String(description ?? '').trim(),
        roleId,
      ]);
    }
    await dbRun(db, 'DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
    for (const pid of permIds) {
      await dbRun(
        db,
        'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
        [roleId, pid],
      );
    }

    await writeAuditLog(db, {
      actor,
      action: 'UPDATE_ROLE_PERMISSIONS',
      targetType: 'roles',
      targetId: roleId,
      targetLabel: roleRow.name,
      previousState: { permissions_count: prevPerms.length },
      newState: { permissions_count: permIds.length },
      outcome: 'ALLOWED',
      reason: 'Droits actualisés immédiatement côté serveur pour toutes les sessions actives.',
    });

    res.json({ success: true });
  });

  app.get('/api/audit-logs', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'audit', action: 'read' },
        { action: 'READ_AUDIT_LOGS', targetType: 'audit_logs', targetLabel: "Journal d'audit" },
      ))
    ) {
      return;
    }
    const logs = await dbAll(db, 'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 150');
    res.json({ logs });
  });

  app.get('/api/login-history', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'users', action: 'read' },
        {
          action: 'READ_GLOBAL_LOGIN_HISTORY',
          targetType: 'login_history',
          targetLabel: 'Historique des connexions',
        },
      ))
    ) {
      return;
    }
    const history = await dbAll(
      db,
      'SELECT * FROM login_history ORDER BY created_at DESC LIMIT 100',
    );
    res.json({ history });
  });

  app.get('/api/security-settings', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'security_settings', action: 'admin' },
        {
          action: 'READ_SECURITY_SETTINGS',
          targetType: 'security_settings',
          targetLabel: 'Paramètres de sécurité',
        },
      ))
    ) {
      return;
    }
    const sec = await getSecuritySettingsRow(db);
    res.json({
      settings: {
        ...sec,
        require_mfa_admins: Boolean(sec.require_mfa_admins),
        require_mfa_all: Boolean(sec.require_mfa_all),
      },
    });
  });

  app.put('/api/security-settings', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'security_settings', action: 'admin' },
        {
          action: 'UPDATE_SECURITY_SETTINGS',
          targetType: 'security_settings',
          targetLabel: 'Paramètres de sécurité',
        },
      ))
    ) {
      return;
    }

    const actor = req.authUser!;
    const prev = await getSecuritySettingsRow(db);
    const {
      require_mfa_admins,
      require_mfa_all,
      min_password_length,
      session_timeout_minutes,
      max_failed_logins,
      offline_sync_retention_days,
    } = req.body ?? {};

    const nextMinPwd = Math.max(
      8,
      Math.min(32, Number(min_password_length ?? prev.min_password_length)),
    );
    const nextTimeout = Math.max(
      15,
      Math.min(1440, Number(session_timeout_minutes ?? prev.session_timeout_minutes)),
    );
    const nextMaxFail = Math.max(3, Math.min(20, Number(max_failed_logins ?? prev.max_failed_logins)));
    const nextRetention = Math.max(
      7,
      Math.min(365, Number(offline_sync_retention_days ?? prev.offline_sync_retention_days)),
    );
    const now = new Date().toISOString();

    await dbRun(
      db,
      `UPDATE security_settings
       SET require_mfa_admins = ?, require_mfa_all = ?, min_password_length = ?, session_timeout_minutes = ?, max_failed_logins = ?, offline_sync_retention_days = ?, updated_by = ?, updated_at = ?
       WHERE id = 'default'`,
      [
        require_mfa_admins ? 1 : 0,
        require_mfa_all ? 1 : 0,
        nextMinPwd,
        nextTimeout,
        nextMaxFail,
        nextRetention,
        actor.full_name,
        now,
      ],
    );

    await writeAuditLog(db, {
      actor,
      action: 'UPDATE_SECURITY_SETTINGS',
      targetType: 'security_settings',
      targetId: 'default',
      targetLabel: 'Politique de sécurité globale',
      previousState: {
        require_mfa_admins: Boolean(prev.require_mfa_admins),
        min_password_length: prev.min_password_length,
      },
      newState: {
        require_mfa_admins: Boolean(require_mfa_admins),
        require_mfa_all: Boolean(require_mfa_all),
        min_password_length: nextMinPwd,
      },
      outcome: 'ALLOWED',
    });

    res.json({ success: true });
  });

  // =========================================================================
  // 5. CHANTIERS & PROJETS (Niveau 2 & Niveau 3 Périmètre)
  // =========================================================================
  app.get('/api/projects', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const evalRes = evaluateAccess(evalUser, { module: 'projects', action: 'read' });
    if (!evalRes.allowed) {
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'READ_PROJECTS',
        targetType: 'projects',
        targetLabel: 'Liste des chantiers',
        outcome: 'DENIED',
        reason: evalRes.reason,
      });
      res.status(403).json({ error: evalRes.reason });
      return;
    }

    let projects: Array<Record<string, unknown>>;
    if (evalRes.matchedScope === 'all') {
      projects = await dbAll<Record<string, unknown>>(
        db,
        'SELECT * FROM projects ORDER BY created_at ASC',
      );
    } else {
      const assigned = evalUser.assigned_project_ids;
      if (assigned.length === 0) {
        res.json({ projects: [], scope: 'assigned_projects' });
        return;
      }
      const ph = assigned.map(() => '?').join(',');
      projects = await dbAll<Record<string, unknown>>(
        db,
        `SELECT * FROM projects WHERE id IN (${ph}) ORDER BY created_at ASC`,
        assigned,
      );
    }

    const enriched = await Promise.all(
      projects.map(async (p) => {
        const members = await dbAll(
          db,
          `SELECT up.user_id, u.full_name, up.site_role, u.status
           FROM user_projects up
           INNER JOIN user_profiles u ON u.id = up.user_id
           WHERE up.project_id = ?`,
          [String(p.id)],
        );
        return { ...p, assigned_members: members };
      }),
    );

    res.json({ projects: enriched, scope: evalRes.matchedScope });
  });

  app.get('/api/projects/:id', requireAuth, async (req, res) => {
    const projectId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'projects', action: 'read', projectId },
        {
          action: 'ACCESS_PROJECT_DETAIL',
          targetType: 'projects',
          targetId: projectId,
          targetLabel: projectId,
        },
      ))
    ) {
      return;
    }

    const project = await dbGet(db, 'SELECT * FROM projects WHERE id = ?', [projectId]);
    if (!project) {
      res.status(404).json({ error: 'Chantier introuvable.' });
      return;
    }
    res.json({ project });
  });

  app.post('/api/projects', requireAuth, async (req, res) => {
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'projects', action: 'create' },
        {
          action: 'CREATE_PROJECT',
          targetType: 'projects',
          targetLabel: String(req.body?.name || 'Nouveau chantier'),
        },
      ))
    ) {
      return;
    }

    const { code, name, client_name, location, budget_xaf, start_date } = req.body ?? {};
    if (!code || !name || !client_name || !location) {
      res.status(400).json({ error: 'Code, nom, client et localisation requis.' });
      return;
    }
    const id = createId('proj');
    const now = new Date().toISOString();
    await dbRun(
      db,
      `INSERT INTO projects (id, code, name, client_name, location, image_url, budget_xaf, spent_xaf, progress_pct, status, start_date, created_at)
       VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 'active', ?, ?)`,
      [
        id,
        String(code).trim().toUpperCase(),
        String(name).trim(),
        String(client_name).trim(),
        String(location).trim(),
        Math.max(0, Number(budget_xaf || 0)),
        String(start_date || now.slice(0, 10)),
        now,
      ],
    );

    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'CREATE_PROJECT',
      targetType: 'projects',
      targetId: id,
      targetLabel: `${code} — ${name}`,
      outcome: 'ALLOWED',
    });

    res.status(201).json({ id });
  });

  // =========================================================================
  // 6. RAPPORTS JOURNALIERS & SYNCHRONISATION HORS CONNEXION
  // =========================================================================
  app.get('/api/daily-reports', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const projectIdFilter = req.query.project_id ? String(req.query.project_id) : undefined;
    const evalRes = evaluateAccess(evalUser, {
      module: 'daily_reports',
      action: 'read',
      projectId: projectIdFilter,
    });
    if (!evalRes.allowed) {
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'READ_DAILY_REPORTS',
        targetType: 'daily_reports',
        targetId: projectIdFilter ?? null,
        targetLabel: projectIdFilter ?? 'Rapports journaliers',
        outcome: 'DENIED',
        reason: evalRes.reason,
      });
      res.status(403).json({ error: evalRes.reason });
      return;
    }

    let rows: Array<Record<string, unknown>> = [];
    if (evalRes.matchedScope === 'all') {
      rows = projectIdFilter
        ? await dbAll<Record<string, unknown>>(
            db,
            `SELECT r.*, p.name as project_name, p.code as project_code
             FROM daily_reports r INNER JOIN projects p ON p.id = r.project_id
             WHERE r.project_id = ? ORDER BY r.report_date DESC, r.created_at DESC`,
            [projectIdFilter],
          )
        : await dbAll<Record<string, unknown>>(
            db,
            `SELECT r.*, p.name as project_name, p.code as project_code
             FROM daily_reports r INNER JOIN projects p ON p.id = r.project_id
             ORDER BY r.report_date DESC, r.created_at DESC`,
          );
    } else {
      const assigned = evalUser.assigned_project_ids;
      if (assigned.length > 0) {
        const ph = assigned.map(() => '?').join(',');
        rows = await dbAll<Record<string, unknown>>(
          db,
          `SELECT r.*, p.name as project_name, p.code as project_code
           FROM daily_reports r INNER JOIN projects p ON p.id = r.project_id
           WHERE r.project_id IN (${ph}) ORDER BY r.report_date DESC, r.created_at DESC`,
          assigned,
        );
      }
    }

    res.json({
      reports: rows.map((r) => ({ ...r, synced_from_offline: Boolean(r.synced_from_offline) })),
    });
  });

  app.post('/api/daily-reports', requireAuth, async (req, res) => {
    const { project_id, report_date, weather, workers_count, summary, issues, progress_delta } =
      req.body ?? {};
    const projectId = String(project_id || '');
    if (!projectId || !summary) {
      res.status(400).json({ error: 'Chantier et résumé des travaux requis.' });
      return;
    }

    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'daily_reports', action: 'create', projectId },
        {
          action: 'CREATE_DAILY_REPORT',
          targetType: 'projects',
          targetId: projectId,
          targetLabel: `Rapport chantier ${projectId}`,
        },
      ))
    ) {
      return;
    }

    const user = req.authUser!;
    const id = createId('rep');
    const now = new Date().toISOString();

    await dbRun(
      db,
      `INSERT INTO daily_reports (id, project_id, author_id, author_name, report_date, weather, workers_count, summary, issues, progress_delta, synced_from_offline, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'submitted', ?)`,
      [
        id,
        projectId,
        user.id,
        user.full_name,
        String(report_date || now.slice(0, 10)),
        String(weather || 'Ensoleillé'),
        Math.max(0, Number(workers_count || 0)),
        String(summary).trim(),
        String(issues || '').trim(),
        Math.max(0, Math.min(25, Number(progress_delta || 0))),
        now,
      ],
    );

    if (Number(progress_delta || 0) > 0) {
      await dbRun(db, 'UPDATE projects SET progress_pct = MIN(100, progress_pct + ?) WHERE id = ?', [
        Math.min(25, Number(progress_delta)),
        projectId,
      ]);
    }

    await writeAuditLog(db, {
      actor: user,
      previewInfo: req.previewInfo ?? null,
      action: 'CREATE_DAILY_REPORT',
      targetType: 'daily_reports',
      targetId: id,
      targetLabel: `Rapport ${projectId}`,
      outcome: 'ALLOWED',
    });

    res.status(201).json({ id });
  });

  app.post('/api/daily-reports/sync', requireAuth, async (req, res) => {
    const items = Array.isArray(req.body?.reports) ? req.body.reports : [];
    const user = req.authUser!;
    const evalUser = req.effectiveUser ?? user;
    const syncedIds: string[] = [];
    const rejected: Array<{ client_offline_id: string; reason: string }> = [];
    const now = new Date().toISOString();

    for (const item of items) {
      const clientId = String(item.client_offline_id || '');
      const projectId = String(item.project_id || '');
      const evalRes = evaluateAccess(evalUser, {
        module: 'daily_reports',
        action: 'create',
        projectId,
      });
      if (!evalRes.allowed) {
        rejected.push({ client_offline_id: clientId, reason: evalRes.reason ?? 'Accès refusé' });
        await writeAuditLog(db, {
          actor: user,
          previewInfo: req.previewInfo ?? null,
          action: 'SYNC_OFFLINE_REPORT',
          targetType: 'projects',
          targetId: projectId,
          targetLabel: `Sync hors ligne ${projectId}`,
          outcome: 'DENIED',
          reason: evalRes.reason,
        });
        continue;
      }

      const dup = clientId
        ? await dbGet(db, 'SELECT id FROM daily_reports WHERE client_offline_id = ?', [clientId])
        : null;
      if (dup) {
        syncedIds.push(clientId);
        continue;
      }

      const id = createId('rep');
      await dbRun(
        db,
        `INSERT INTO daily_reports (id, project_id, author_id, author_name, report_date, weather, workers_count, summary, issues, progress_delta, client_offline_id, synced_from_offline, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'submitted', ?)`,
        [
          id,
          projectId,
          user.id,
          user.full_name,
          String(item.report_date || now.slice(0, 10)),
          String(item.weather || 'Ensoleillé'),
          Math.max(0, Number(item.workers_count || 0)),
          String(item.summary || '').trim(),
          String(item.issues || '').trim(),
          Math.max(0, Math.min(25, Number(item.progress_delta || 0))),
          clientId || null,
          now,
        ],
      );
      syncedIds.push(clientId);
    }

    if (syncedIds.length > 0) {
      await writeAuditLog(db, {
        actor: user,
        previewInfo: req.previewInfo ?? null,
        action: 'SYNC_OFFLINE_REPORTS',
        targetType: 'daily_reports',
        targetLabel: `${syncedIds.length} rapport(s) terrain synchronisé(s)`,
        outcome: 'ALLOWED',
      });
    }

    res.json({ synced_ids: syncedIds, rejected });
  });

  app.post('/api/daily-reports/:id/validate', requireAuth, async (req, res) => {
    const reportId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'daily_reports', action: 'approve' },
        {
          action: 'VALIDATE_DAILY_REPORT',
          targetType: 'daily_reports',
          targetId: reportId,
          targetLabel: reportId,
        },
      ))
    ) {
      return;
    }
    await dbRun(db, "UPDATE daily_reports SET status = 'validated' WHERE id = ?", [reportId]);
    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'VALIDATE_DAILY_REPORT',
      targetType: 'daily_reports',
      targetId: reportId,
      targetLabel: `Rapport ${reportId}`,
      outcome: 'ALLOWED',
    });
    res.json({ success: true });
  });

  // =========================================================================
  // 7. PLANS ÉLECTRIQUES & DOCUMENTS TECHNIQUES
  // =========================================================================
  app.get('/api/plans', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const evalRes = evaluateAccess(evalUser, { module: 'plans', action: 'read' });
    if (!evalRes.allowed) {
      res.status(403).json({ error: evalRes.reason });
      return;
    }

    let plans: Array<Record<string, unknown>> = [];
    if (evalRes.matchedScope === 'all') {
      plans = await dbAll<Record<string, unknown>>(
        db,
        `SELECT tp.*, p.name as project_name FROM technical_plans tp INNER JOIN projects p ON p.id = tp.project_id ORDER BY tp.updated_at DESC`,
      );
    } else {
      const assigned = evalUser.assigned_project_ids;
      if (assigned.length > 0) {
        const ph = assigned.map(() => '?').join(',');
        plans = await dbAll<Record<string, unknown>>(
          db,
          `SELECT tp.*, p.name as project_name FROM technical_plans tp INNER JOIN projects p ON p.id = tp.project_id WHERE tp.project_id IN (${ph}) ORDER BY tp.updated_at DESC`,
          assigned,
        );
      }
    }
    res.json({ plans });
  });

  app.post('/api/plans', requireAuth, async (req, res) => {
    const { project_id, title, reference_code, version, category } = req.body ?? {};
    const projectId = String(project_id || '');
    if (!projectId || !title || !reference_code) {
      res.status(400).json({ error: 'Chantier, titre et référence requis.' });
      return;
    }
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'plans', action: 'create', projectId },
        {
          action: 'CREATE_TECHNICAL_PLAN',
          targetType: 'technical_plans',
          targetId: projectId,
          targetLabel: String(title),
        },
      ))
    ) {
      return;
    }
    const id = createId('pln');
    const now = new Date().toISOString();
    await dbRun(
      db,
      `INSERT INTO technical_plans (id, project_id, title, reference_code, version, category, status, author_id, author_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
      [
        id,
        projectId,
        String(title).trim(),
        String(reference_code).trim().toUpperCase(),
        String(version || 'v1.0'),
        String(category || 'Schéma Électrique'),
        req.authUser!.id,
        req.authUser!.full_name,
        now,
        now,
      ],
    );
    await writeAuditLog(db, {
      actor: req.authUser!,
      action: 'CREATE_TECHNICAL_PLAN',
      targetType: 'technical_plans',
      targetId: id,
      targetLabel: `${reference_code} — ${title}`,
      outcome: 'ALLOWED',
    });
    res.status(201).json({ id });
  });

  app.post('/api/plans/:id/publish', requireAuth, async (req, res) => {
    const planId = String(req.params.id);
    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'plans', action: 'approve' },
        {
          action: 'PUBLISH_TECHNICAL_PLAN',
          targetType: 'technical_plans',
          targetId: planId,
          targetLabel: planId,
        },
      ))
    ) {
      return;
    }
    const plan = await dbGet<{ id: string; title: string; reference_code: string }>(
      db,
      'SELECT id, title, reference_code FROM technical_plans WHERE id = ?',
      [planId],
    );
    if (!plan) {
      res.status(404).json({ error: 'Plan introuvable.' });
      return;
    }
    await dbRun(
      db,
      "UPDATE technical_plans SET status = 'published', approved_by = ?, updated_at = ? WHERE id = ?",
      [req.authUser!.full_name, new Date().toISOString(), planId],
    );
    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'PUBLISH_TECHNICAL_PLAN',
      targetType: 'technical_plans',
      targetId: planId,
      targetLabel: `${plan.reference_code} — ${plan.title}`,
      outcome: 'ALLOWED',
    });
    res.json({ success: true });
  });

  // =========================================================================
  // 7B. MATRICE DES DOCUMENTS SOCIÉTÉ (Unifilaire, Bilan, Check-List, PV, DOE)
  // =========================================================================
  app.get('/api/documents', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const projectIdFilter = req.query.project_id ? String(req.query.project_id) : undefined;
    const evalRes = evaluateAccess(evalUser, {
      module: 'documents',
      action: 'read',
      projectId: projectIdFilter,
    });
    if (!evalRes.allowed) {
      res.status(403).json({ error: evalRes.reason });
      return;
    }

    let rows: Array<Record<string, unknown>> = [];
    const baseSelect = `SELECT d.*, p.name as project_name, p.code as project_code, p.client_name as project_client, p.location as project_location
      FROM site_documents d INNER JOIN projects p ON p.id = d.project_id`;

    if (evalRes.matchedScope === 'all') {
      rows = projectIdFilter
        ? await dbAll<Record<string, unknown>>(
            db,
            `${baseSelect} WHERE d.project_id = ? ORDER BY d.updated_at DESC`,
            [projectIdFilter],
          )
        : await dbAll<Record<string, unknown>>(db, `${baseSelect} ORDER BY d.updated_at DESC`);
    } else {
      const assigned = evalUser.assigned_project_ids;
      if (assigned.length > 0) {
        const ph = assigned.map(() => '?').join(',');
        rows = await dbAll<Record<string, unknown>>(
          db,
          `${baseSelect} WHERE d.project_id IN (${ph}) ORDER BY d.updated_at DESC`,
          assigned,
        );
      }
    }

    const documents = rows.map((r) => {
      let parsedPayload: Record<string, unknown> = {};
      try {
        parsedPayload = JSON.parse(String(r.payload_json || '{}'));
      } catch {
        parsedPayload = {};
      }
      return {
        ...r,
        payload: parsedPayload,
        synced_from_offline: Boolean(r.synced_from_offline),
      };
    });

    res.json({ documents });
  });

  app.post('/api/documents', requireAuth, async (req, res) => {
    const { project_id, doc_type, reference_code, title, version, payload, submit_now } =
      req.body ?? {};
    const projectId = String(project_id || '').trim();
    const docTypeRaw = String(doc_type || '').trim();

    if (!projectId || !isValidCompanyDocType(docTypeRaw) || !title || !reference_code) {
      res
        .status(400)
        .json({ error: 'Chantier, type de document valide, référence et titre requis.' });
      return;
    }

    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'documents', action: 'create', projectId },
        {
          action: 'CREATE_SITE_DOCUMENT',
          targetType: 'site_documents',
          targetId: projectId,
          targetLabel: `${reference_code} — ${title}`,
        },
      ))
    ) {
      return;
    }

    const evalUser = req.effectiveUser ?? req.authUser!;
    const roleCodes = evalUser.roles.map((r) => r.code);
    if (!canRoleAuthorDocType(roleCodes, evalUser.is_super_admin, docTypeRaw)) {
      const def = DOC_MATRIX_BY_TYPE[docTypeRaw];
      const reason = `Matrice GFN : ce document (${def.title}) doit être rédigé par ${def.primary_author_label}.`;
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'CREATE_SITE_DOCUMENT',
        targetType: 'site_documents',
        targetId: projectId,
        targetLabel: `${def.title} (${reference_code})`,
        outcome: 'DENIED',
        reason,
      });
      res.status(403).json({ error: reason });
      return;
    }

    const def = DOC_MATRIX_BY_TYPE[docTypeRaw];
    const id = createId('doc');
    const now = new Date().toISOString();
    const status = submit_now === false ? 'draft' : 'submitted';
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const authorRoleName = evalUser.roles.map((r) => r.name).join(', ') || def.primary_author_label;

    await dbRun(
      db,
      `INSERT INTO site_documents (
        id, project_id, doc_type, reference_code, title, domain, version, payload_json,
        status, author_id, author_name, author_role_name, synced_from_offline, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        id,
        projectId,
        docTypeRaw,
        String(reference_code).trim().toUpperCase(),
        String(title).trim(),
        def.domain,
        String(version || 'v1.0').trim(),
        JSON.stringify(safePayload),
        status,
        req.authUser!.id,
        req.authUser!.full_name,
        authorRoleName,
        now,
        now,
      ],
    );

    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'CREATE_SITE_DOCUMENT',
      targetType: 'site_documents',
      targetId: id,
      targetLabel: `${reference_code} — ${def.title}`,
      newState: { status, doc_type: docTypeRaw },
      outcome: 'ALLOWED',
    });

    res.status(201).json({ id, status });
  });

  app.post('/api/documents/sync', requireAuth, async (req, res) => {
    const items = Array.isArray(req.body?.documents) ? req.body.documents : [];
    const user = req.authUser!;
    const evalUser = req.effectiveUser ?? user;
    const roleCodes = evalUser.roles.map((r) => r.code);
    const syncedIds: string[] = [];
    const rejected: Array<{ client_offline_id: string; reason: string }> = [];
    const now = new Date().toISOString();

    for (const item of items) {
      const clientId = String(item.client_offline_id || '');
      const projectId = String(item.project_id || '');
      const docTypeRaw = String(item.doc_type || '');

      if (!isValidCompanyDocType(docTypeRaw)) {
        rejected.push({ client_offline_id: clientId, reason: 'Type de document invalide.' });
        continue;
      }

      const evalRes = evaluateAccess(evalUser, { module: 'documents', action: 'create', projectId });
      if (!evalRes.allowed) {
        rejected.push({ client_offline_id: clientId, reason: evalRes.reason ?? 'Accès refusé' });
        await writeAuditLog(db, {
          actor: user,
          previewInfo: req.previewInfo ?? null,
          action: 'SYNC_OFFLINE_DOCUMENT',
          targetType: 'site_documents',
          targetId: projectId,
          targetLabel: `${docTypeRaw} (${projectId})`,
          outcome: 'DENIED',
          reason: evalRes.reason,
        });
        continue;
      }

      if (!canRoleAuthorDocType(roleCodes, evalUser.is_super_admin, docTypeRaw)) {
        const reason = `Rôle non autorisé à produire ${DOC_MATRIX_BY_TYPE[docTypeRaw].title}.`;
        rejected.push({ client_offline_id: clientId, reason });
        continue;
      }

      const dup = clientId
        ? await dbGet(db, 'SELECT id FROM site_documents WHERE client_offline_id = ?', [clientId])
        : null;
      if (dup) {
        syncedIds.push(clientId);
        continue;
      }

      const def = DOC_MATRIX_BY_TYPE[docTypeRaw];
      const id = createId('doc');
      const safePayload = item.payload && typeof item.payload === 'object' ? item.payload : {};
      await dbRun(
        db,
        `INSERT INTO site_documents (
          id, project_id, doc_type, reference_code, title, domain, version, payload_json,
          status, author_id, author_name, author_role_name, client_offline_id, synced_from_offline, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, 1, ?, ?)`,
        [
          id,
          projectId,
          docTypeRaw,
          String(item.reference_code || `${def.default_prefix}-OFF`).trim().toUpperCase(),
          String(item.title || def.title).trim(),
          def.domain,
          String(item.version || 'v1.0'),
          JSON.stringify(safePayload),
          user.id,
          user.full_name,
          evalUser.roles.map((r) => r.name).join(', ') || def.primary_author_label,
          clientId || null,
          now,
          now,
        ],
      );
      syncedIds.push(clientId);
    }

    if (syncedIds.length > 0) {
      await writeAuditLog(db, {
        actor: user,
        previewInfo: req.previewInfo ?? null,
        action: 'SYNC_OFFLINE_DOCUMENTS',
        targetType: 'site_documents',
        targetLabel: `${syncedIds.length} fiche(s) technique(s) synchronisée(s)`,
        outcome: 'ALLOWED',
      });
    }

    res.json({ synced_ids: syncedIds, rejected });
  });

  app.post('/api/documents/:id/decision', requireAuth, async (req, res) => {
    const docId = String(req.params.id);
    const doc = await dbGet<{
      id: string;
      project_id: string;
      doc_type: string;
      reference_code: string;
      title: string;
      status: string;
    }>(
      db,
      'SELECT id, project_id, doc_type, reference_code, title, status FROM site_documents WHERE id = ?',
      [docId],
    );

    if (!doc || !isValidCompanyDocType(doc.doc_type)) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }

    if (
      !(await enforceAccess(
        req,
        res,
        { module: 'documents', action: 'approve', projectId: doc.project_id },
        {
          action: 'DECIDE_SITE_DOCUMENT',
          targetType: 'site_documents',
          targetId: docId,
          targetLabel: `${doc.reference_code} — ${doc.title}`,
        },
      ))
    ) {
      return;
    }

    const evalUser = req.effectiveUser ?? req.authUser!;
    const roleCodes = evalUser.roles.map((r) => r.code);
    if (!canRoleValidateDocType(roleCodes, evalUser.is_super_admin, doc.doc_type)) {
      const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
      const reason = `Matrice GFN : la validation finale de « ${def.title} » est réservée à : ${def.final_validator_label}.`;
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'DECIDE_SITE_DOCUMENT',
        targetType: 'site_documents',
        targetId: docId,
        targetLabel: `${doc.reference_code} — ${doc.title}`,
        outcome: 'DENIED',
        reason,
      });
      res.status(403).json({ error: reason });
      return;
    }

    const decision = req.body?.decision === 'rejected' ? 'rejected' : 'validated';
    const comment = req.body?.comment ? String(req.body.comment).trim() : null;
    const clientApprovalName = req.body?.client_approval_name
      ? String(req.body.client_approval_name).trim()
      : null;
    const now = new Date().toISOString();

    await dbRun(
      db,
      `UPDATE site_documents
       SET status = ?, validator_id = ?, validator_name = ?, validator_comment = ?, validated_at = ?,
           client_approval_name = COALESCE(?, client_approval_name),
           client_approved_at = CASE WHEN ? IS NOT NULL THEN ? ELSE client_approved_at END,
           updated_at = ?
       WHERE id = ?`,
      [
        decision,
        req.authUser!.id,
        req.authUser!.full_name,
        comment,
        now,
        clientApprovalName,
        clientApprovalName,
        now,
        now,
        docId,
      ],
    );

    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: decision === 'validated' ? 'DOCUMENT_VALIDATED' : 'DOCUMENT_REJECTED',
      targetType: 'site_documents',
      targetId: docId,
      targetLabel: `${doc.reference_code} — ${doc.title}`,
      previousState: { status: doc.status },
      newState: { status: decision, client_approval_name: clientApprovalName },
      outcome: 'ALLOWED',
    });

    res.json({ success: true, status: decision });
  });

  // =========================================================================
  // 7C. BIBLIOTHÈQUE CLOUD PLANS PDF (Unifilaire / Multifilaire / Implantation)
  // =========================================================================
  app.get('/api/cloud-plans/status', requireAuth, (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    res.json({
      storage_mode: cloudStorage.provider,
      bucket_label: cloudStorage.bucketLabel,
      max_file_mb: Math.round(MAX_PDF_BYTES / (1024 * 1024)),
      can_upload: canRoleManageCloudPlans(evalUser),
    });
  });

  app.get('/api/cloud-plans', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const projectFilter = req.query.project_id ? String(req.query.project_id) : undefined;
    const categoryFilter = req.query.category ? String(req.query.category) : undefined;

    const allRows = await dbAll<Record<string, unknown>>(
      db,
      `SELECT pf.*, p.code as project_code, p.name as project_name
       FROM plan_pdf_files pf
       INNER JOIN projects p ON p.id = pf.project_id
       ORDER BY pf.created_at DESC`,
    );

    const hasAllRead =
      evalUser.is_super_admin ||
      evalUser.permissions.some(
        (p) => p.module === 'plans' && p.action === 'read' && p.scope === 'all',
      );

    const visible = allRows.filter((row) => {
      if (projectFilter && String(row.project_id) !== projectFilter) return false;
      if (categoryFilter && categoryFilter !== 'all' && String(row.plan_category) !== categoryFilter) {
        return false;
      }
      if (String(row.visibility) === 'all_staff') return true;
      if (hasAllRead) return true;
      return evalUser.assigned_project_ids.includes(String(row.project_id));
    });

    res.json({
      files: visible.map(({ object_key: _ignored, ...rest }) => rest),
      storage_mode: cloudStorage.provider,
      bucket_label: cloudStorage.bucketLabel,
    });
  });

  app.post('/api/cloud-plans', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const {
      project_id,
      document_id,
      plan_category,
      reference_code,
      title,
      version,
      file_name,
      mime_type,
      file_base64,
      visibility,
    } = req.body ?? {};

    const projectId = String(project_id || '').trim();
    const categoryRaw = String(plan_category || '').trim();
    const cleanTitle = String(title || '').trim();
    const cleanRef = String(reference_code || '').trim().toUpperCase();
    const cleanVersion = String(version || 'v1.0').trim() || 'v1.0';
    const cleanVisibility = visibility === 'assigned_projects' ? 'assigned_projects' : 'all_staff';

    if (
      !projectId ||
      !['unifilaire', 'multifilaire', 'implantation'].includes(categoryRaw) ||
      !cleanTitle ||
      !cleanRef ||
      !file_base64
    ) {
      res.status(400).json({
        error:
          'Chantier, catégorie (unifilaire/multifilaire/implantation), référence, titre et fichier PDF requis.',
      });
      return;
    }

    if (!canRoleManageCloudPlans(evalUser)) {
      const reason =
        'Seuls les Ingénieurs Énergie, Chefs de chantier et le Super Administrateur peuvent déposer des plans PDF.';
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'UPLOAD_CLOUD_PLAN_PDF',
        targetType: 'plan_pdf_files',
        targetId: projectId,
        targetLabel: `${cleanRef} — ${cleanTitle}`,
        outcome: 'DENIED',
        reason,
      });
      res.status(403).json({ error: reason });
      return;
    }

    const accessPlans = evaluateAccess(evalUser, { module: 'plans', action: 'create', projectId });
    const accessDocs = evaluateAccess(evalUser, {
      module: 'documents',
      action: 'create',
      projectId,
    });
    if (!accessPlans.allowed && !accessDocs.allowed) {
      const reason =
        accessPlans.reason ?? accessDocs.reason ?? 'Chantier hors de votre périmètre.';
      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'UPLOAD_CLOUD_PLAN_PDF',
        targetType: 'plan_pdf_files',
        targetId: projectId,
        targetLabel: `${cleanRef} — ${cleanTitle}`,
        outcome: 'DENIED',
        reason,
      });
      res.status(403).json({ error: reason });
      return;
    }

    const projRow = await dbGet<{ id: string; name: string }>(
      db,
      'SELECT id, name FROM projects WHERE id = ?',
      [projectId],
    );
    if (!projRow) {
      res.status(404).json({ error: 'Chantier introuvable.' });
      return;
    }

    const rawB64 = String(file_base64).replace(/^data:[^;]+;base64,/, '').trim();
    const pdfBuffer = Buffer.from(rawB64, 'base64');
    const validation = validatePdfUpload(
      pdfBuffer,
      String(file_name || `${cleanRef}.pdf`),
      mime_type ? String(mime_type) : undefined,
    );
    if (!validation.ok) {
      res.status(400).json({ error: validation.reason });
      return;
    }

    const objectKey = buildPlanObjectKey({
      projectId,
      category: categoryRaw as 'unifilaire' | 'multifilaire' | 'implantation',
      referenceCode: cleanRef,
      version: cleanVersion,
    });

    try {
      await cloudStorage.putPdf(objectKey, pdfBuffer);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error ? err.message : 'Erreur lors du transfert vers le stockage cloud.',
      });
      return;
    }

    const id = createId('pdf');
    const now = new Date().toISOString();
    const uploaderRoleName = evalUser.roles.map((r) => r.name).join(', ') || 'Ingénieur / Chef';

    await dbRun(
      db,
      `INSERT INTO plan_pdf_files (
        id, project_id, document_id, plan_category, reference_code, title, version,
        file_name, file_size_bytes, sha256_hex, storage_provider, storage_bucket,
        object_key, visibility, uploaded_by, uploader_name, uploader_role_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        projectId,
        document_id ? String(document_id) : null,
        categoryRaw,
        cleanRef,
        cleanTitle,
        cleanVersion,
        validation.safeFileName,
        pdfBuffer.length,
        validation.sha256Hex,
        cloudStorage.provider,
        cloudStorage.bucketLabel,
        objectKey,
        cleanVisibility,
        req.authUser!.id,
        req.authUser!.full_name,
        uploaderRoleName,
        now,
      ],
    );

    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'UPLOAD_CLOUD_PLAN_PDF',
      targetType: 'plan_pdf_files',
      targetId: id,
      targetLabel: `${cleanRef} — ${validation.safeFileName}`,
      newState: {
        category: categoryRaw,
        visibility: cleanVisibility,
        provider: cloudStorage.provider,
        size_bytes: pdfBuffer.length,
      },
      outcome: 'ALLOWED',
    });

    res.status(201).json({
      id,
      file_name: validation.safeFileName,
      storage_provider: cloudStorage.provider,
      storage_bucket: cloudStorage.bucketLabel,
    });
  });

  app.get('/api/cloud-plans/:id/file', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const fileId = String(req.params.id);
    const row = await dbGet<{
      id: string;
      project_id: string;
      project_name: string;
      plan_category: string;
      reference_code: string;
      title: string;
      file_name: string;
      object_key: string;
      visibility: string;
      uploader_name: string;
    }>(
      db,
      `SELECT pf.*, p.name as project_name
       FROM plan_pdf_files pf
       INNER JOIN projects p ON p.id = pf.project_id
       WHERE pf.id = ?`,
      [fileId],
    );

    if (!row) {
      res.status(404).json({ error: 'Fichier plan PDF introuvable.' });
      return;
    }

    const hasAllRead =
      evalUser.is_super_admin ||
      evalUser.permissions.some(
        (p) => p.module === 'plans' && p.action === 'read' && p.scope === 'all',
      );
    const canRead =
      row.visibility === 'all_staff' ||
      hasAllRead ||
      evalUser.assigned_project_ids.includes(row.project_id);

    if (!canRead) {
      res.status(403).json({ error: 'Accès refusé à ce plan PDF.' });
      return;
    }

    let pdfBuffer: Buffer | null = null;
    try {
      pdfBuffer = await cloudStorage.getPdf(row.object_key);
    } catch {
      pdfBuffer = null;
    }

    if (!pdfBuffer && row.id.startsWith('pdf_seed_')) {
      const catLabel =
        row.plan_category === 'multifilaire'
          ? 'PLAN MULTIFILAIRE'
          : row.plan_category === 'implantation'
            ? 'PLAN IMPLANTATION'
            : 'PLAN UNIFILAIRE';
      pdfBuffer = buildSamplePlanPdfBuffer({
        referenceCode: row.reference_code,
        title: row.title,
        projectName: row.project_name,
        categoryLabel: catLabel,
        authorName: row.uploader_name,
      });
    }

    if (!pdfBuffer) {
      res.status(404).json({ error: 'Contenu PDF introuvable dans le stockage cloud.' });
      return;
    }

    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const safeDownloadName = row.file_name.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeDownloadName}"`);
    res.send(pdfBuffer);
  });

  app.delete('/api/cloud-plans/:id', requireAuth, async (req, res) => {
    const evalUser = req.effectiveUser ?? req.authUser!;
    const fileId = String(req.params.id);
    const row = await dbGet<{
      id: string;
      project_id: string;
      reference_code: string;
      title: string;
      file_name: string;
      object_key: string;
      uploaded_by: string;
    }>(
      db,
      'SELECT id, project_id, reference_code, title, file_name, object_key, uploaded_by FROM plan_pdf_files WHERE id = ?',
      [fileId],
    );

    if (!row) {
      res.status(404).json({ error: 'Plan PDF introuvable.' });
      return;
    }

    const canManage = canRoleManageCloudPlans(evalUser);
    const inScope =
      evalUser.is_super_admin ||
      evalUser.assigned_project_ids.includes(row.project_id) ||
      row.uploaded_by === req.authUser!.id;

    if (!canManage || !inScope) {
      res.status(403).json({ error: 'Droits insuffisants pour supprimer ce plan PDF.' });
      return;
    }

    await cloudStorage.deletePdf(row.object_key).catch(() => {});
    await dbRun(db, 'DELETE FROM plan_pdf_files WHERE id = ?', [fileId]);

    await writeAuditLog(db, {
      actor: req.authUser!,
      previewInfo: req.previewInfo ?? null,
      action: 'DELETE_CLOUD_PLAN_PDF',
      targetType: 'plan_pdf_files',
      targetId: fileId,
      targetLabel: `${row.reference_code} — ${row.file_name}`,
      outcome: 'ALLOWED',
    });

    res.json({ success: true });
  });

  // =========================================================================
  // 8. STOCKS, ACHATS, FINANCES (XAF) & MAINTENANCE
  // =========================================================================
  // Vérification stricte : Comptable, Directeur Général ou Super Administrateur uniquement
    function canAccessExecutiveStock(evalUser: AuthenticatedSessionUser): boolean {
      if (evalUser.is_super_admin || evalUser.is_dg) return true;
      const allowedCodes = new Set(['comptable', 'directeur_general', 'dg', 'super_admin']);
      return evalUser.roles.some((r) => allowedCodes.has(r.code.toLowerCase()));
    }

    // 1. État du stock mensuel + alertes + mouvements
    app.get('/api/inventory', requireAuth, async (req, res) => {
      const evalUser = req.effectiveUser ?? req.authUser!;
      if (!canAccessExecutiveStock(evalUser)) {
        await writeAuditLog(db, {
          actor: req.authUser!,
          previewInfo: req.previewInfo ?? null,
          action: 'READ_INVENTORY_RESTRICTED',
          targetType: 'inventory',
          targetLabel: 'Gestion des stocks',
          outcome: 'DENIED',
          reason: 'Accès réservé au Comptable, Directeur Général et Super Administrateur.',
        });
        res.status(403).json({
          error: 'Accès restreint : module réservé à la Comptabilité et à la Direction Générale.',
        });
        return;
      }

      const currentMonth = String(req.query.month || new Date().toISOString().slice(0, 7));

      const items = await dbAll<Record<string, unknown>>(
        db,
        `SELECT i.*,
                s.id AS snapshot_id,
                COALESCE(s.initial_qty, i.quantity) AS initial_qty,
                COALESCE(s.min_threshold, i.min_quantity, 5) AS min_threshold,
                COALESCE(s.unit_price_xaf, i.unit_price_xaf, 0) AS effective_unit_price_xaf,
                s.recorded_by AS inventory_recorded_by,
                s.created_at AS inventory_recorded_at
        FROM inventory_items i
        LEFT JOIN inventory_monthly_snapshots s
          ON s.item_id = i.id AND s.period_month = ?
        ORDER BY i.category ASC, i.name ASC`,
        [currentMonth],
      );

      const movements = await dbAll<Record<string, unknown>>(
        db,
        `SELECT m.*, i.name AS item_name, i.sku AS item_sku, i.unit AS item_unit, p.name AS project_name
        FROM stock_movements m
        INNER JOIN inventory_items i ON i.id = m.item_id
        LEFT JOIN projects p ON p.id = m.project_id
        WHERE substr(m.created_at, 1, 7) = ?
        ORDER BY m.created_at DESC
        LIMIT 150`,
        [currentMonth],
      );

      // Calcul des totaux du mois par article
      const enrichedItems = items.map((item) => {
        const itemMoves = movements.filter((m) => m.item_id === item.id);
        const totalIn = itemMoves
          .filter((m) => m.movement_type === 'in')
          .reduce((acc, m) => acc + Number(m.quantity || 0), 0);
        const totalOut = itemMoves
          .filter((m) => m.movement_type === 'out')
          .reduce((acc, m) => acc + Number(m.quantity || 0), 0);

        const currentQty = Number(item.quantity || 0);
        const minThreshold = Number(item.min_threshold || 0);
        const unitPrice = Number(item.effective_unit_price_xaf || 0);

        let alertLevel: 'ok' | 'low' | 'out' = 'ok';
        if (currentQty <= 0) alertLevel = 'out';
        else if (currentQty <= minThreshold) alertLevel = 'low';

        return {
          ...item,
          total_in_month: totalIn,
          total_out_month: totalOut,
          valuation_xaf: Math.round(currentQty * unitPrice),
          alert_level: alertLevel,
          has_monthly_init: Boolean(item.snapshot_id),
        };
      });

      res.json({
        period_month: currentMonth,
        items: enrichedItems,
        movements,
        alerts_count: enrichedItems.filter((i) => i.alert_level !== 'ok').length,
      });
    });

    // 2. Enregistrer / Mettre à jour le stock initial du mois après inventaire physique
    app.post('/api/inventory/monthly-init', requireAuth, async (req, res) => {
      const evalUser = req.effectiveUser ?? req.authUser!;
      if (!canAccessExecutiveStock(evalUser)) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }

      const { period_month, item_id, new_item, initial_qty, min_threshold, unit_price_xaf, notes } =
        req.body ?? {};
      const month = String(period_month || new Date().toISOString().slice(0, 7)).trim();
      const qty = Math.max(0, Number(initial_qty ?? 0));
      const minQty = Math.max(0, Number(min_threshold ?? 5));
      const priceXaf = Math.max(0, Math.round(Number(unit_price_xaf ?? 0)));
      const now = new Date().toISOString();

      let targetItemId = String(item_id || '').trim();

      // Création d'un nouvel article au catalogue si demandé
      if (!targetItemId && new_item?.name) {
        targetItemId = createId('itm');
        const sku = String(new_item.sku || `MAT-${Date.now().toString().slice(-5)}`)
          .trim()
          .toUpperCase();
        await dbRun(
          db,
          `INSERT INTO inventory_items (id, sku, name, category, unit, quantity, min_quantity, unit_price_xaf, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            targetItemId,
            sku,
            String(new_item.name).trim(),
            String(new_item.category || 'Matériel Électrique').trim(),
            String(new_item.unit || 'Unité').trim(),
            qty,
            minQty,
            priceXaf,
            now,
          ],
        );
      }

      if (!targetItemId) {
        res.status(400).json({ error: 'Article existant ou nouvel article requis.' });
        return;
      }

      const existingSnap = await dbGet<{ id: string }>(
        db,
        'SELECT id FROM inventory_monthly_snapshots WHERE period_month = ? AND item_id = ?',
        [month, targetItemId],
      );

      if (existingSnap) {
        await dbRun(
          db,
          `UPDATE inventory_monthly_snapshots
          SET initial_qty = ?, min_threshold = ?, unit_price_xaf = ?, recorded_by = ?, notes = ?, created_at = ?
          WHERE id = ?`,
          [qty, minQty, priceXaf, req.authUser!.full_name, String(notes || '').trim(), now, existingSnap.id],
        );
      } else {
        await dbRun(
          db,
          `INSERT INTO inventory_monthly_snapshots (id, period_month, item_id, initial_qty, min_threshold, unit_price_xaf, recorded_by, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            createId('snap'),
            month,
            targetItemId,
            qty,
            minQty,
            priceXaf,
            req.authUser!.full_name,
            String(notes || '').trim(),
            now,
          ],
        );
      }

      // Recalage du stock courant sur l'inventaire physique validé
      await dbRun(
        db,
        `UPDATE inventory_items
        SET quantity = ?, min_quantity = ?, unit_price_xaf = ?, updated_at = ?
        WHERE id = ?`,
        [qty, minQty, priceXaf, now, targetItemId],
      );

      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'INVENTORY_MONTHLY_INITIALIZATION',
        targetType: 'inventory_monthly_snapshots',
        targetId: targetItemId,
        targetLabel: `Inventaire initial ${month} — Article ${targetItemId}`,
        newState: { period_month: month, initial_qty: qty, min_threshold: minQty, unit_price_xaf: priceXaf },
        outcome: 'ALLOWED',
      });

      res.status(201).json({ success: true, item_id: targetItemId });
    });

    // 3. Enregistrer un mouvement de stock (Entrée fournisseur ou Sortie chantier)
    app.post('/api/inventory/movements', requireAuth, async (req, res) => {
      const evalUser = req.effectiveUser ?? req.authUser!;
      if (!canAccessExecutiveStock(evalUser)) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }

      const { item_id, project_id, movement_type, quantity, reference, note } = req.body ?? {};
      const qty = Number(quantity || 0);
      if (!item_id || !['in', 'out'].includes(movement_type) || qty <= 0) {
        res.status(400).json({ error: 'Article, sens (entrée/sortie) et quantité positive requis.' });
        return;
      }

      const item = await dbGet<{ id: string; name: string; quantity: number; min_quantity: number }>(
        db,
        'SELECT id, name, quantity, min_quantity FROM inventory_items WHERE id = ?',
        [String(item_id)],
      );
      if (!item) {
        res.status(404).json({ error: 'Article introuvable.' });
        return;
      }

      const currentQty = Number(item.quantity);
      if (movement_type === 'out' && currentQty < qty) {
        res.status(400).json({
          error: `Stock insuffisant pour « ${item.name} » (disponible : ${currentQty}, demandé : ${qty}).`,
        });
        return;
      }

      const nextQty = movement_type === 'in' ? currentQty + qty : currentQty - qty;
      const now = new Date().toISOString();
      const refLabel = [String(reference || '').trim(), String(note || '').trim()]
        .filter(Boolean)
        .join(' — ') || (movement_type === 'in' ? 'BON-ENTREE' : 'BON-SORTIE');

      await dbRun(db, 'UPDATE inventory_items SET quantity = ?, updated_at = ? WHERE id = ?', [
        nextQty,
        now,
        item.id,
      ]);

      await dbRun(
        db,
        `INSERT INTO stock_movements (id, item_id, project_id, movement_type, quantity, reference, actor_id, actor_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          createId('mov'),
          item.id,
          project_id ? String(project_id) : null,
          movement_type,
          qty,
          refLabel,
          req.authUser!.id,
          req.authUser!.full_name,
          now,
        ],
      );

      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: movement_type === 'in' ? 'STOCK_ENTRY' : 'STOCK_EXIT',
        targetType: 'inventory_items',
        targetId: item.id,
        targetLabel: `${item.name} (${movement_type === 'in' ? '+' : '-'}${qty})`,
        previousState: { quantity: currentQty },
        newState: { quantity: nextQty, alert_triggered: nextQty <= Number(item.min_quantity || 0) },
        outcome: 'ALLOWED',
      });

      res.status(201).json({
        success: true,
        quantity: nextQty,
        low_stock_alert: nextQty <= Number(item.min_quantity || 0),
      });
    });

    // 4. Export CSV structuré pour import / saisie dans SAGE
    app.get('/api/inventory/export-sage', requireAuth, async (req, res) => {
      const evalUser = req.effectiveUser ?? req.authUser!;
      if (!canAccessExecutiveStock(evalUser)) {
        res.status(403).json({ error: 'Accès refusé.' });
        return;
      }

      const month = String(req.query.month || new Date().toISOString().slice(0, 7));
      const items = await dbAll<Record<string, unknown>>(
        db,
        `SELECT i.*,
                COALESCE(s.initial_qty, i.quantity) AS initial_qty,
                COALESCE(s.min_threshold, i.min_quantity, 5) AS min_threshold,
                COALESCE(s.unit_price_xaf, i.unit_price_xaf, 0) AS effective_unit_price_xaf
        FROM inventory_items i
        LEFT JOIN inventory_monthly_snapshots s
          ON s.item_id = i.id AND s.period_month = ?
        ORDER BY i.sku ASC`,
        [month],
      );

      const movements = await dbAll<Record<string, unknown>>(
        db,
        `SELECT * FROM stock_movements WHERE substr(created_at, 1, 7) = ?`,
        [month],
      );

      const headers = [
        'Periode_Comptable',
        'Code_Article_SKU',
        'Designation',
        'Categorie',
        'Unite',
        'Stock_Initial_Mois',
        'Total_Entrees_Mois',
        'Total_Sorties_Mois',
        'Stock_Final_Reel',
        'Seuil_Alerte',
        'Statut_Stock',
        'Prix_Unitaire_XAF',
        'Valorisation_Stock_XAF',
      ];

      const lines = [headers.join(';')];
      for (const it of items) {
        const itemMoves = movements.filter((m) => m.item_id === it.id);
        const totalIn = itemMoves
          .filter((m) => m.movement_type === 'in')
          .reduce((acc, m) => acc + Number(m.quantity || 0), 0);
        const totalOut = itemMoves
          .filter((m) => m.movement_type === 'out')
          .reduce((acc, m) => acc + Number(m.quantity || 0), 0);
        const finalQty = Number(it.quantity || 0);
        const minTh = Number(it.min_threshold || 0);
        const unitPrice = Number(it.effective_unit_price_xaf || 0);
        const statusLabel =
          finalQty <= 0 ? 'RUPTURE' : finalQty <= minTh ? 'ALERTE_STOCK_BAS' : 'NORMAL';

        lines.push(
          [
            month,
            `"${String(it.sku || it.id).replace(/"/g, '""')}"`,
            `"${String(it.name || '').replace(/"/g, '""')}"`,
            `"${String(it.category || '').replace(/"/g, '""')}"`,
            `"${String(it.unit || 'U').replace(/"/g, '""')}"`,
            Number(it.initial_qty || 0),
            totalIn,
            totalOut,
            finalQty,
            minTh,
            statusLabel,
            unitPrice,
            Math.round(finalQty * unitPrice),
          ].join(';'),
        );
      }

      await writeAuditLog(db, {
        actor: req.authUser!,
        previewInfo: req.previewInfo ?? null,
        action: 'EXPORT_INVENTORY_SAGE_CSV',
        targetType: 'inventory',
        targetLabel: `Export SAGE ${month}`,
        outcome: 'ALLOWED',
      });

      const csvContent = '\uFEFF' + lines.join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="GFN_ENERGIES_Stock_SAGE_${month}.csv"`);
      res.send(csvContent);
    });

  return app;
}