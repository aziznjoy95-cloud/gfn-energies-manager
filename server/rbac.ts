import type {
  AccountStatus,
  AuthenticatedSessionUser,
  Permission,
  PermissionAction,
  PermissionModule,
} from '../src/shared/types';

export const SUPER_ADMIN_ROLE_CODE = 'super_admin';
export const DG_ROLE_CODE = 'directeur_general';

export const SYSTEM_ADMIN_MODULES: ReadonlySet<PermissionModule> = new Set([
  'users',
  'roles',
  'security_settings',
]);

export interface AccessRequirement {
  module: PermissionModule;
  action: PermissionAction;
  projectId?: string | null;
}

export interface AccessEvaluation {
  allowed: boolean;
  level: 1 | 2 | 3;
  reason?: string;
  matchedScope?: 'all' | 'assigned_projects';
}

/**
 * Évaluation stricte à 3 niveaux (Section 7 du Cahier des charges) :
 * - Niveau 1 : Identité & statut actif du compte
 * - Niveau 2 : Rôle et permissions (avec séparation stricte DG vs Super Admin)
 * - Niveau 3 : Périmètre d'accès (projets/chantiers affectés)
 */
export function evaluateAccess(
  user: AuthenticatedSessionUser | null,
  requirement: AccessRequirement,
): AccessEvaluation {
  // Niveau 1 : Authentification et statut du compte
  if (!user) {
    return { allowed: false, level: 1, reason: 'Session non authentifiée ou expirée.' };
  }
  if (user.status !== 'active') {
    return {
      allowed: false,
      level: 1,
      reason: `Compte non actif (statut actuel : ${user.status}).`,
    };
  }

  // Règle fondamentale : Le Directeur Général ne peut JAMAIS administrer les comptes,
  // modifier les rôles/permissions ou accéder aux paramètres de sécurité techniques.
  if (
    user.is_dg &&
    !user.is_super_admin &&
    SYSTEM_ADMIN_MODULES.has(requirement.module)
  ) {
    return {
      allowed: false,
      level: 2,
      reason:
        'Séparation des responsabilités : le Directeur Général ne dispose pas des privilèges d\'administration technique.',
    };
  }

  // Niveau 2 : Super Administrateur possède l'administration système et peut superviser
  if (user.is_super_admin) {
    return { allowed: true, level: 3, matchedScope: 'all' };
  }

  const matchingPermissions: Permission[] = user.permissions.filter(
    (p) =>
      p.module === requirement.module &&
      (p.action === requirement.action || p.action === 'admin'),
  );

  if (matchingPermissions.length === 0) {
    return {
      allowed: false,
      level: 2,
      reason: `Permission manquante : ${requirement.module}.${requirement.action}`,
    };
  }

  const hasGlobalScope = matchingPermissions.some((p) => p.scope === 'all');
  if (hasGlobalScope) {
    return { allowed: true, level: 3, matchedScope: 'all' };
  }

  // Niveau 3 : Périmètre d'accès aux chantiers attribués
  if (requirement.projectId) {
    if (!user.assigned_project_ids.includes(requirement.projectId)) {
      return {
        allowed: false,
        level: 3,
        reason: 'Accès refusé : chantier non attribué à votre périmètre d\'accès.',
      };
    }
  }

  return { allowed: true, level: 3, matchedScope: 'assigned_projects' };
}

/**
 * Règle de protection Section 3 :
 * - Le rôle Super Administrateur n'est jamais attribuable depuis l'interface normale de gestion des rôles.
 * - Seul le Super Administrateur peut attribuer/retirer des rôles métier ou personnalisés.
 */
export function canAssignRole(
  actor: AuthenticatedSessionUser,
  targetRoleCodes: string[],
): { allowed: boolean; reason?: string } {
  if (!actor.is_super_admin || actor.is_dg) {
    return {
      allowed: false,
      reason: 'Seul le Super Administrateur peut attribuer ou modifier les rôles.',
    };
  }
  if (targetRoleCodes.includes(SUPER_ADMIN_ROLE_CODE)) {
    return {
      allowed: false,
      reason:
        'Le rôle Super Administrateur est unique et ne peut pas être attribué depuis la gestion des rôles.',
    };
  }
  return { allowed: true };
}

export interface PreviewTarget {
  role: { id: string; code: string; name: string };
  permissions: Permission[];
  assignedProjectIds: string[];
}

/**
 * Construit un profil effectif pour l'inspection d'une vue métier par le Super Administrateur.
 * Bloque strictement toute tentative par un autre rôle (y compris le DG) ou vers super_admin.
 */
export function buildPreviewUser(
  realActor: AuthenticatedSessionUser | null,
  target: PreviewTarget,
): { allowed: boolean; effectiveUser?: AuthenticatedSessionUser; reason?: string } {
  if (!realActor || realActor.status !== 'active') {
    return { allowed: false, reason: 'Session non authentifiée ou inactive.' };
  }
  if (!realActor.is_super_admin || realActor.is_dg) {
    return {
      allowed: false,
      reason: 'Seul le Super Administrateur peut inspecter les vues des autres rôles.',
    };
  }
  if (target.role.code === SUPER_ADMIN_ROLE_CODE) {
    return {
      allowed: false,
      reason: 'Utilisez le mode standard pour la vue Super Administrateur.',
    };
  }

  return {
    allowed: true,
    effectiveUser: {
      ...realActor,
      roles: [target.role],
      permissions: target.permissions,
      assigned_project_ids: target.assignedProjectIds,
      is_super_admin: false,
      is_dg: target.role.code === DG_ROLE_CODE,
    },
  };
}

/**
 * Machine à états du cycle de vie des comptes (Section 4)
 */
const ALLOWED_STATUS_TRANSITIONS: Record<AccountStatus, readonly AccountStatus[]> = {
  invited: ['active', 'expired', 'suspended', 'disabled'],
  active: ['suspended', 'disabled'],
  expired: ['invited', 'disabled'],
  suspended: ['active', 'disabled'],
  disabled: [],
};

export function isValidStatusTransition(from: AccountStatus, to: AccountStatus): boolean {
  if (from === to) return true;
  return ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canUserAuthenticate(status: AccountStatus): { allowed: boolean; reason?: string } {
  switch (status) {
    case 'active':
      return { allowed: true };
    case 'invited':
      return {
        allowed: false,
        reason: 'Compte en attente d\'activation. Utilisez votre lien d\'invitation.',
      };
    case 'expired':
      return {
        allowed: false,
        reason: 'Invitation expirée. Contactez le Super Administrateur.',
      };
    case 'suspended':
      return {
        allowed: false,
        reason: 'Compte suspendu. Accès temporairement bloqué par l\'administrateur.',
      };
    case 'disabled':
      return {
        allowed: false,
        reason: 'Compte désactivé définitivement (départ ou clôture).',
      };
  }
}

export interface PermissionSeed {
  code: string;
  module: PermissionModule;
  action: PermissionAction;
  resource: string;
  scope: 'all' | 'assigned_projects';
  requires_approval: boolean;
  label_fr: string;
}

export const PERMISSION_CATALOG: PermissionSeed[] = [
  // Utilisateurs & Rôles (Super Admin uniquement)
  { code: 'users.read', module: 'users', action: 'read', resource: 'Comptes utilisateurs', scope: 'all', requires_approval: false, label_fr: 'Consulter les comptes utilisateurs' },
  { code: 'users.create', module: 'users', action: 'create', resource: 'Comptes utilisateurs', scope: 'all', requires_approval: false, label_fr: 'Créer des comptes utilisateurs' },
  { code: 'users.update', module: 'users', action: 'update', resource: 'Comptes utilisateurs', scope: 'all', requires_approval: false, label_fr: 'Modifier ou suspendre des comptes' },
  { code: 'roles.admin', module: 'roles', action: 'admin', resource: 'Rôles et permissions', scope: 'all', requires_approval: false, label_fr: 'Créer et configurer les rôles personnalisés' },
  { code: 'security_settings.admin', module: 'security_settings', action: 'admin', resource: 'Paramètres sécurité', scope: 'all', requires_approval: false, label_fr: 'Administrer la politique de sécurité' },
  { code: 'audit.read', module: 'audit', action: 'read', resource: 'Journaux d\'audit', scope: 'all', requires_approval: false, label_fr: 'Consulter les journaux d\'audit et connexions' },

  // Projets / Chantiers
  { code: 'projects.read.all', module: 'projects', action: 'read', resource: 'Tous les chantiers', scope: 'all', requires_approval: false, label_fr: 'Superviser tous les chantiers' },
  { code: 'projects.read.assigned', module: 'projects', action: 'read', resource: 'Chantiers attribués', scope: 'assigned_projects', requires_approval: false, label_fr: 'Consulter les chantiers attribués' },
  { code: 'projects.create', module: 'projects', action: 'create', resource: 'Chantiers', scope: 'all', requires_approval: false, label_fr: 'Créer de nouveaux chantiers' },
  { code: 'projects.update', module: 'projects', action: 'update', resource: 'Chantiers', scope: 'all', requires_approval: false, label_fr: 'Mettre à jour les chantiers' },

  // Rapports journaliers
  { code: 'daily_reports.read.all', module: 'daily_reports', action: 'read', resource: 'Tous les rapports', scope: 'all', requires_approval: false, label_fr: 'Consulter tous les rapports journaliers' },
  { code: 'daily_reports.read.assigned', module: 'daily_reports', action: 'read', resource: 'Rapports des chantiers attribués', scope: 'assigned_projects', requires_approval: false, label_fr: 'Consulter les rapports des chantiers attribués' },
  { code: 'daily_reports.create.assigned', module: 'daily_reports', action: 'create', resource: 'Rapports terrain', scope: 'assigned_projects', requires_approval: false, label_fr: 'Saisir des rapports journaliers (chantiers attribués)' },
  { code: 'daily_reports.approve', module: 'daily_reports', action: 'approve', resource: 'Rapports journaliers', scope: 'all', requires_approval: false, label_fr: 'Valider les rapports journaliers' },

  // Plans électriques & documents techniques
  { code: 'plans.read.all', module: 'plans', action: 'read', resource: 'Tous les plans', scope: 'all', requires_approval: false, label_fr: 'Consulter tous les documents techniques' },
  { code: 'plans.read.assigned', module: 'plans', action: 'read', resource: 'Plans des chantiers attribués', scope: 'assigned_projects', requires_approval: false, label_fr: 'Consulter les plans des chantiers attribués' },
  { code: 'plans.create.assigned', module: 'plans', action: 'create', resource: 'Plans électriques', scope: 'assigned_projects', requires_approval: true, label_fr: 'Créer et publier des plans électriques' },
  { code: 'plans.approve', module: 'plans', action: 'approve', resource: 'Plans électriques', scope: 'all', requires_approval: false, label_fr: 'Approuver les plans techniques' },

  // Matrice des documents société (Unifilaire, Bilan solaire, Check-List DC/Terre, PV Réception, DOE)
  { code: 'documents.read.all', module: 'documents', action: 'read', resource: 'Tous les dossiers documents', scope: 'all', requires_approval: false, label_fr: 'Consulter la matrice complète des documents société' },
  { code: 'documents.read.assigned', module: 'documents', action: 'read', resource: 'Documents des chantiers attribués', scope: 'assigned_projects', requires_approval: false, label_fr: 'Consulter les documents des chantiers attribués' },
  { code: 'documents.create.assigned', module: 'documents', action: 'create', resource: 'Fiches et check-lists chantier', scope: 'assigned_projects', requires_approval: true, label_fr: 'Rédiger et générer les documents selon son rôle' },
  { code: 'documents.approve', module: 'documents', action: 'approve', resource: 'Validation documents société', scope: 'all', requires_approval: false, label_fr: 'Valider les documents (Chef de chantier / Gérant)' },

  // Stocks
  { code: 'inventory.read', module: 'inventory', action: 'read', resource: 'Stocks et entrepôts', scope: 'all', requires_approval: false, label_fr: 'Consulter les stocks' },
  { code: 'inventory.create', module: 'inventory', action: 'create', resource: 'Mouvements de stock', scope: 'all', requires_approval: false, label_fr: 'Enregistrer les entrées et sorties de stock' },
  { code: 'inventory.update', module: 'inventory', action: 'update', resource: 'Stocks d\'un chantier', scope: 'assigned_projects', requires_approval: false, label_fr: 'Modifier le stock des chantiers attribués' },
  { code: 'inventory.approve', module: 'inventory', action: 'approve', resource: 'Transferts de stock', scope: 'all', requires_approval: false, label_fr: 'Valider les transferts de stock' },

  // Achats
  { code: 'purchases.read', module: 'purchases', action: 'read', resource: 'Demandes d\'achat', scope: 'all', requires_approval: false, label_fr: 'Consulter les achats' },
  { code: 'purchases.create', module: 'purchases', action: 'create', resource: 'Demandes d\'achat', scope: 'all', requires_approval: true, label_fr: 'Créer des demandes d\'achat' },
  { code: 'purchases.approve', module: 'purchases', action: 'approve', resource: 'Commandes fournisseurs', scope: 'all', requires_approval: false, label_fr: 'Valider les commandes d\'achat' },

  // Finances & Comptabilité
  { code: 'finance.read', module: 'finance', action: 'read', resource: 'Budgets, devis et factures', scope: 'all', requires_approval: false, label_fr: 'Consulter les finances et budgets' },
  { code: 'finance.create', module: 'finance', action: 'create', resource: 'Écritures et devis', scope: 'all', requires_approval: true, label_fr: 'Créer des devis et écritures comptables' },
  { code: 'finance.approve', module: 'finance', action: 'approve', resource: 'Opérations financières', scope: 'all', requires_approval: false, label_fr: 'Valider les devis et opérations financières' },
  { code: 'finance.export', module: 'finance', action: 'export', resource: 'États financiers', scope: 'all', requires_approval: false, label_fr: 'Exporter les journaux comptables' },

  // Maintenance & Qualité
  { code: 'maintenance.read.all', module: 'maintenance', action: 'read', resource: 'Toutes les maintenances', scope: 'all', requires_approval: false, label_fr: 'Piloter toute la maintenance et conformité' },
  { code: 'maintenance.read.assigned', module: 'maintenance', action: 'read', resource: 'Maintenances attribuées', scope: 'assigned_projects', requires_approval: false, label_fr: 'Consulter la maintenance des chantiers attribués' },
  { code: 'maintenance.create.assigned', module: 'maintenance', action: 'create', resource: 'Interventions', scope: 'assigned_projects', requires_approval: false, label_fr: 'Déclarer des interventions de maintenance' },
  { code: 'maintenance.update.assigned', module: 'maintenance', action: 'update', resource: 'Interventions', scope: 'assigned_projects', requires_approval: false, label_fr: 'Mettre à jour les interventions terrain' },
];
