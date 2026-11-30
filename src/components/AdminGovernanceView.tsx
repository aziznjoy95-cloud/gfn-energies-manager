import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Copy,
  Eye,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  Shield,
  SlidersHorizontal,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AuditLogEntry,
  LoginHistoryEntry,
  Permission,
  Project,
  Role,
  SecuritySettings,
  UserProfile,
} from '../shared/types';
import { formatDoualaDateTime } from '../shared/types';
import { apiClient, ApiError } from '../lib/api';
import { OutcomeIndicator, StatusIndicator } from './UiPrimitives';

interface AdminGovernanceViewProps {
  mode: 'admin_users' | 'admin_roles' | 'admin_audit' | 'admin_security';
  users: UserProfile[];
  roles: Role[];
  permissions: Permission[];
  projects: Project[];
  auditLogs: AuditLogEntry[];
  loginHistory: LoginHistoryEntry[];
  securitySettings: SecuritySettings | null;
  onInspectRole?: (roleId: string, userId?: string | null) => void;
  onRefresh: () => Promise<void>;
}

const MODULE_LABELS: Record<string, string> = {
  users: 'Utilisateurs',
  roles: 'Rôles & Permissions',
  projects: 'Chantiers',
  daily_reports: 'Rapports journaliers',
  plans: 'Plans électriques',
  documents: 'Matrice des documents',
  inventory: 'Stocks',
  purchases: 'Achats',
  finance: 'Finances & Comptabilité',
  maintenance: 'Maintenance & Qualité',
  audit: 'Audit & Traçabilité',
  security_settings: 'Paramètres de sécurité',
};

export function AdminGovernanceView({
  mode,
  users,
  roles,
  permissions,
  projects,
  auditLogs,
  loginHistory,
  securitySettings,
  onInspectRole,
  onRefresh,
}: AdminGovernanceViewProps) {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [issuedTokenInfo, setIssuedTokenInfo] = useState<{ label: string; token: string } | null>(null);

  // Create user form state
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newMode, setNewMode] = useState<'invite' | 'direct'>('invite');
  const [newInitialPwd, setNewInitialPwd] = useState('');
  const [newRoleIds, setNewRoleIds] = useState<string[]>([]);
  const [newProjectIds, setNewProjectIds] = useState<string[]>([]);

  // User editor modal state
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editRoleIds, setEditRoleIds] = useState<string[]>([]);
  const [editProjectIds, setEditProjectIds] = useState<string[]>([]);

  // Role builder state
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [selectedPermIds, setSelectedPermIds] = useState<string[]>([]);

  // Audit filter state
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'ALLOWED' | 'DENIED'>('ALL');
  const [auditSearch, setAuditSearch] = useState('');

  // Security settings form state
  const [secForm, setSecForm] = useState<SecuritySettings | null>(securitySettings);
  React.useEffect(() => {
    setSecForm(securitySettings);
  }, [securitySettings]);

  const assignableRoles = useMemo(
    () => roles.filter((r) => r.is_assignable && r.code !== 'super_admin'),
    [roles],
  );

  const groupedPermissions = useMemo(() => {
    const groups: Record<string, Permission[]> = {};
    for (const p of permissions) {
      if (p.module === 'users' || p.module === 'roles' || p.module === 'security_settings') {
        continue;
      }
      if (!groups[p.module]) groups[p.module] = [];
      groups[p.module].push(p);
    }
    return groups;
  }, [permissions]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setIssuedTokenInfo(null);
    try {
      const res = await apiClient.createUser({
        full_name: newFullName,
        email: newEmail,
        phone: newPhone,
        department: newDept,
        role_ids: newRoleIds,
        project_ids: newProjectIds,
        mode: newMode,
        initial_password: newMode === 'direct' ? newInitialPwd : undefined,
      });
      setNewFullName('');
      setNewEmail('');
      setNewPhone('');
      setNewDept('');
      setNewInitialPwd('');
      setNewRoleIds([]);
      setNewProjectIds([]);
      setShowCreateUser(false);
      setSuccess(`Compte créé (${res.status}).`);
      if (res.activation_token) {
        setIssuedTokenInfo({
          label: `Jeton d'activation à transmettre à ${newEmail}`,
          token: res.activation_token,
        });
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur création utilisateur.');
    }
  };

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditRoleIds(u.roles.map((r) => r.id));
    setEditProjectIds(u.projects.map((p) => p.id));
    setError(null);
  };

  const handleSaveUserAssignments = async () => {
    if (!editingUser) return;
    setError(null);
    setSuccess(null);
    try {
      const isSA = editingUser.roles.some((r) => r.code === 'super_admin');
      if (!isSA) {
        await apiClient.updateUserRoles(editingUser.id, editRoleIds);
      }
      await apiClient.updateUserProjects(
        editingUser.id,
        editProjectIds.map((pid) => ({ project_id: pid, site_role: 'Affecté' })),
      );
      setEditingUser(null);
      setSuccess('Rôles et affectations chantiers mis à jour immédiatement côté serveur.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec mise à jour.');
    }
  };

  const handleStatusChange = async (
    u: UserProfile,
    nextStatus: 'active' | 'suspended' | 'disabled',
  ) => {
    setError(null);
    setSuccess(null);
    try {
      const reason =
        nextStatus === 'disabled'
          ? 'Départ employé — révocation immédiate des sessions'
          : nextStatus === 'suspended'
            ? 'Suspension administrative'
            : 'Réactivation du compte';
      await apiClient.updateUserStatus(u.id, nextStatus, reason);
      setSuccess(`Statut de ${u.full_name} mis à jour : ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Transition refusée.');
    }
  };

  const handleResetPassword = async (u: UserProfile) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await apiClient.resetUserPassword(u.id);
      setIssuedTokenInfo({
        label: `Jeton de réinitialisation sécurisée pour ${u.email} (valide 24h)`,
        token: res.reset_token,
      });
      setSuccess(`Procédure de réinitialisation déclenchée pour ${u.full_name}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec réinitialisation.');
    }
  };

  const handleRevokeSessions = async (u: UserProfile) => {
    setError(null);
    try {
      await apiClient.revokeUserSessions(u.id);
      setSuccess(`Toutes les sessions actives de ${u.full_name} ont été révoquées.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec révocation.');
    }
  };

  const applyLogisticsPreset = () => {
    setEditingRoleId(null);
    setRoleName('Responsable logistique');
    setRoleDesc(
      'Gestion des entrées/sorties/transferts de stocks, demandes d\'achat, consultation finances et rapports.',
    );
    const presetCodes = new Set([
      'inventory.read',
      'inventory.create',
      'inventory.approve',
      'purchases.create',
      'purchases.approve',
      'finance.read',
      'daily_reports.read.all',
    ]);
    setSelectedPermIds(permissions.filter((p) => presetCodes.has(p.code)).map((p) => p.id));
  };

  const loadRoleForEdit = (r: Role) => {
    if (r.code === 'super_admin') return;
    setEditingRoleId(r.id);
    setRoleName(r.name);
    setRoleDesc(r.description);
    setSelectedPermIds((r.permissions ?? []).map((p) => p.id));
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      if (editingRoleId) {
        await apiClient.updateRole(editingRoleId, {
          name: roleName,
          description: roleDesc,
          permission_ids: selectedPermIds,
        });
        setSuccess(
          `Rôle "${roleName}" mis à jour. Les droits des sessions actives sont actualisés côté serveur.`,
        );
      } else {
        await apiClient.createRole({
          name: roleName,
          description: roleDesc,
          permission_ids: selectedPermIds,
        });
        setSuccess(`Rôle personnalisé "${roleName}" créé avec ${selectedPermIds.length} permission(s).`);
      }
      setEditingRoleId(null);
      setRoleName('');
      setRoleDesc('');
      setSelectedPermIds([]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur sauvegarde rôle.');
    }
  };

  const handleSaveSecuritySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secForm) return;
    setError(null);
    setSuccess(null);
    try {
      await apiClient.updateSecuritySettings(secForm);
      setSuccess('Paramètres de sécurité enregistrés et journalisés.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur mise à jour sécurité.');
    }
  };

  if (mode === 'admin_users') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Comptes utilisateurs & Cycle de vie
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Administration exclusive Super Administrateur : création, rôles, affectations chantiers,
              suspension et départ employé.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateUser((v) => !v)}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <UserPlus className="h-4 w-4" />
            <span>Créer un utilisateur</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
            {error}
          </div>
        )}
        {success && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
            {success}
          </div>
        )}
        {issuedTokenInfo && (
          <div className="p-4 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-amber-400">{issuedTokenInfo.label}</p>
              <p className="mt-1 font-mono text-xs break-all select-all">{issuedTokenInfo.token}</p>
            </div>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(issuedTokenInfo.token)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copier</span>
            </button>
          </div>
        )}

        {showCreateUser && (
          <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Nouveau compte collaborateur
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="cu-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Nom complet
                </label>
                <input
                  id="cu-name"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cu-email" className="block text-xs font-medium text-slate-700 mb-1">
                  E-mail professionnel
                </label>
                <input
                  id="cu-email"
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cu-phone" className="block text-xs font-medium text-slate-700 mb-1">
                  Téléphone
                </label>
                <input
                  id="cu-phone"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+237 6..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="cu-dept" className="block text-xs font-medium text-slate-700 mb-1">
                  Département
                </label>
                <input
                  id="cu-dept"
                  value={newDept}
                  onChange={(e) => setNewDept(e.target.value)}
                  placeholder="Logistique / Terrain"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-6 pt-2 border-t border-slate-100">
              <div>
                <p className="text-xs font-semibold text-slate-800 mb-2">
                  Rôles à attribuer (Super Admin protégé et non attribuable)
                </p>
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-2">
                  {assignableRoles.map((r) => (
                    <label key={r.id} className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newRoleIds.includes(r.id)}
                        onChange={(e) =>
                          setNewRoleIds((prev) =>
                            e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id),
                          )
                        }
                        className="h-4 w-4 accent-amber-600"
                      />
                      <span>{r.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-800 mb-2">
                  Affectation aux chantiers (Périmètre Niveau 3)
                </p>
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-2">
                  {projects.map((p) => (
                    <label key={p.id} className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newProjectIds.includes(p.id)}
                        onChange={(e) =>
                          setNewProjectIds((prev) =>
                            e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                          )
                        }
                        className="h-4 w-4 accent-amber-600"
                      />
                      <span>
                        {p.code} — {p.name}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label htmlFor="cu-mode" className="block text-xs font-medium text-slate-700 mb-1">
                  Mode d'activation
                </label>
                <select
                  id="cu-mode"
                  value={newMode}
                  onChange={(e) => setNewMode(e.target.value as 'invite' | 'direct')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="invite">Invitation sécurisée (jeton d'activation unique)</option>
                  <option value="direct">Activation directe avec mot de passe initial</option>
                </select>
              </div>
              {newMode === 'direct' && (
                <div>
                  <label htmlFor="cu-pwd" className="block text-xs font-medium text-slate-700 mb-1">
                    Mot de passe initial temporaire
                  </label>
                  <input
                    id="cu-pwd"
                    type="password"
                    required
                    minLength={8}
                    value={newInitialPwd}
                    onChange={(e) => setNewInitialPwd(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreateUser(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
              >
                Créer le compte
              </button>
            </div>
          </form>
        )}

        {/* Users table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Collaborateur</th>
                  <th className="py-3 px-4">Rôles</th>
                  <th className="py-3 px-4">Chantiers affectés</th>
                  <th className="py-3 px-4">Statut</th>
                  <th className="py-3 px-4">MFA</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {users.map((u) => {
                  const isSA = u.roles.some((r) => r.code === 'super_admin');
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{u.full_name}</p>
                        <p className="text-xs text-slate-500">
                          {u.email} · {u.department || 'GFN'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-800 font-medium">
                        {u.roles.map((r) => r.name).join(', ')}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {isSA || u.roles.some((r) => r.code === 'directeur_general')
                          ? 'Tous les chantiers'
                          : u.projects.length > 0
                            ? u.projects.map((p) => p.code).join(', ')
                            : 'Aucun'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusIndicator status={u.status} />
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {u.mfa_enabled ? 'Active' : 'Inactive'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50"
                          >
                            Rôles & Chantiers
                          </button>
                          <button
                            type="button"
                            aria-label={`Réinitialiser mot de passe de ${u.full_name}`}
                            title="Déclencher réinitialisation mot de passe"
                            onClick={() => handleResetPassword(u)}
                            className="p-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          {!isSA && u.status === 'active' && (
                            <>
                              <button
                                type="button"
                                aria-label={`Suspendre ${u.full_name}`}
                                title="Suspendre le compte"
                                onClick={() => handleStatusChange(u, 'suspended')}
                                className="p-1.5 border border-amber-200 bg-amber-50 text-amber-800 rounded-md hover:bg-amber-100"
                              >
                                <PauseCircle className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Désactiver ${u.full_name}`}
                                title="Départ employé — Désactiver définitivement"
                                onClick={() => handleStatusChange(u, 'disabled')}
                                className="p-1.5 border border-red-200 bg-red-50 text-red-700 rounded-md hover:bg-red-100"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {!isSA && u.status === 'suspended' && (
                            <button
                              type="button"
                              aria-label={`Réactiver ${u.full_name}`}
                              title="Réactiver le compte"
                              onClick={() => handleStatusChange(u, 'active')}
                              className="p-1.5 border border-emerald-200 bg-emerald-50 text-emerald-700 rounded-md hover:bg-emerald-100"
                            >
                              <PlayCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {!isSA && onInspectRole && u.roles.length > 0 && (
                            <button
                              type="button"
                              aria-label={`Tester la vue de ${u.full_name}`}
                              title="Ouvrir l'interface avec le rôle et le périmètre de ce collaborateur"
                              onClick={() => onInspectRole(u.roles[0].id, u.id)}
                              className="px-2.5 py-1 text-xs font-medium text-amber-800 border border-amber-200 bg-amber-50 hover:bg-amber-100 rounded-md inline-flex items-center gap-1"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Tester la vue</span>
                            </button>
                          )}
                          {!isSA && (
                            <button
                              type="button"
                              onClick={() => handleRevokeSessions(u)}
                              className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 underline"
                            >
                              Révoquer sessions
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Assignment modal */}
        {editingUser && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Gérer ${editingUser.full_name}`}
              className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-5"
            >
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {editingUser.full_name}
                </h3>
                <p className="text-xs text-slate-500">{editingUser.email}</p>
              </div>

              {!editingUser.roles.some((r) => r.code === 'super_admin') && (
                <div>
                  <p className="text-xs font-semibold text-slate-800 mb-2">Rôles attribués</p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {assignableRoles.map((r) => (
                      <label key={r.id} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editRoleIds.includes(r.id)}
                          onChange={(e) =>
                            setEditRoleIds((prev) =>
                              e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id),
                            )
                          }
                          className="h-4 w-4 accent-amber-600"
                        />
                        <span>{r.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-slate-800 mb-2">Chantiers attribués</p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {projects.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editProjectIds.includes(p.id)}
                        onChange={(e) =>
                          setEditProjectIds((prev) =>
                            e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                          )
                        }
                        className="h-4 w-4 accent-amber-600"
                      />
                      <span>
                        {p.code} — {p.name}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Fermer
                </button>
                <button
                  type="button"
                  onClick={handleSaveUserAssignments}
                  className="px-4 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                >
                  Enregistrer les droits
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'admin_roles') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Rôles personnalisés & Matrice de permissions
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Créez des rôles sur mesure selon l'évolution de GFN ENERGIES SARL. Toute modification est
              appliquée immédiatement côté serveur.
            </p>
          </div>
          <button
            type="button"
            onClick={applyLogisticsPreset}
            className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            Utiliser l'exemple : Responsable logistique
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
            {error}
          </div>
        )}
        {success && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
            {success}
          </div>
        )}

        <div className="grid lg:grid-cols-12 gap-6">
          {/* Role Builder */}
          <form
            onSubmit={handleSaveRole}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900">
                {editingRoleId ? `Modifier le rôle : ${roleName}` : 'Créer un rôle personnalisé'}
              </h2>
              <span className="font-mono text-xs font-semibold text-amber-700 tabular-nums">
                {selectedPermIds.length} sélectionnée(s)
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="role-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Nom du rôle
                </label>
                <input
                  id="role-name"
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Ex. Responsable logistique"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="role-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  id="role-desc"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  placeholder="Responsabilités métier"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-4 max-h-[420px] overflow-y-auto pr-2 border-t border-slate-100 pt-4">
              {Object.entries(groupedPermissions).map(([mod, perms]) => (
                <div key={mod} className="pb-3 border-b border-slate-100 last:border-b-0">
                  <p className="text-xs font-bold text-slate-900 mb-2">
                    {MODULE_LABELS[mod] ?? mod}
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {perms.map((p) => (
                      <label
                        key={p.id}
                        className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer p-1.5 rounded hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={selectedPermIds.includes(p.id)}
                          onChange={(e) =>
                            setSelectedPermIds((prev) =>
                              e.target.checked
                                ? [...prev, p.id]
                                : prev.filter((id) => id !== p.id),
                            )
                          }
                          className="mt-0.5 h-3.5 w-3.5 accent-amber-600"
                        />
                        <span>
                          <span className="font-medium text-slate-900">{p.label_fr}</span>
                          <span className="block text-[11px] text-slate-400">
                            {p.scope === 'all' ? 'Périmètre global' : 'Chantiers attribués'}
                            {p.requires_approval ? ' · Avec approbation' : ''}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
              {editingRoleId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingRoleId(null);
                    setRoleName('');
                    setRoleDesc('');
                    setSelectedPermIds([]);
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Nouveau rôle
                </button>
              )}
              <button
                type="submit"
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2"
              >
                <Plus className="h-4 w-4" />
                <span>{editingRoleId ? 'Mettre à jour les permissions' : 'Enregistrer le rôle'}</span>
              </button>
            </div>
          </form>

          {/* Existing roles list */}
          <div className="lg:col-span-5 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Rôles configurés ({roles.length})
            </h2>
            {roles.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{r.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{r.description}</p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                    {r.permissions?.length ?? 0} droits
                  </span>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    {r.code === 'super_admin'
                      ? 'Système non attribuable'
                      : r.is_system
                        ? 'Rôle prédéfini'
                        : 'Rôle personnalisé'}
                  </span>
                  {r.code !== 'super_admin' && (
                    <div className="flex items-center gap-3">
                      {onInspectRole && (
                        <button
                          type="button"
                          aria-label={`Inspecter la vue de ${r.name}`}
                          onClick={() => onInspectRole(r.id, null)}
                          className="font-semibold text-slate-700 hover:text-slate-900 inline-flex items-center gap-1"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Inspecter la vue</span>
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Configurer les permissions de ${r.name}`}
                        onClick={() => loadRoleForEdit(r)}
                        className="font-semibold text-amber-700 hover:text-amber-800"
                      >
                        Configurer les permissions
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'admin_audit') {
    const filteredLogs = auditLogs.filter((l) => {
      if (auditFilter !== 'ALL' && l.outcome !== auditFilter) return false;
      if (auditSearch.trim()) {
        const q = auditSearch.toLowerCase();
        return (
          l.actor_name.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.target_label.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Journal d'audit immuable & Connexions
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Traçabilité complète protégée contre toute modification ou suppression (Africa/Douala).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'ALLOWED', 'DENIED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAuditFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    auditFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'ALL' ? 'Tout' : st === 'ALLOWED' ? 'Autorisés' : 'Refusés'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <input
            type="search"
            aria-label="Rechercher dans le journal d'audit"
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="Filtrer par acteur, opération ou cible..."
            className="w-full max-w-md px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Horodatage</th>
                  <th className="py-3 px-4">Acteur</th>
                  <th className="py-3 px-4">Opération</th>
                  <th className="py-3 px-4">Cible & Détails</th>
                  <th className="py-3 px-4">Décision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDoualaDateTime(log.created_at)}
                    </td>
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-slate-900">{log.actor_name}</p>
                      <p className="text-slate-500">{log.actor_role}</p>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800">{log.action}</td>
                    <td className="py-2.5 px-4 text-slate-700">
                      <p>{log.target_label}</p>
                      {log.reason && <p className="text-slate-500 mt-0.5">{log.reason}</p>}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <OutcomeIndicator outcome={log.outcome} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {loginHistory.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Historique global des connexions
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Horodatage</th>
                    <th className="py-2.5 px-4">E-mail</th>
                    <th className="py-2.5 px-4">Résultat</th>
                    <th className="py-2.5 px-4">Motif</th>
                    <th className="py-2.5 px-4">Adresse IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {loginHistory.slice(0, 20).map((h) => (
                    <tr key={h.id}>
                      <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDoualaDateTime(h.created_at)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{h.email}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {h.outcome === 'SUCCESS' ? (
                          <span className="text-emerald-700">Succès</span>
                        ) : (
                          <span className="text-red-700">{h.outcome}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{h.reason ?? '—'}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{h.ip_address}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Security Settings view (Super Admin only)
  return (
    <div className="space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Paramètres techniques & Politique de sécurité
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configuration globale réservée au Super Administrateur (exigences MFA, mots de passe, sessions).
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {success}
        </div>
      )}

      {secForm && (
        <form onSubmit={handleSaveSecuritySettings} className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
          <div className="flex items-center gap-2 text-slate-900">
            <SlidersHorizontal className="h-4 w-4 text-amber-600" />
            <h2 className="font-display text-base font-bold">Règles de sécurité de la plateforme</h2>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-100">
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={secForm.require_mfa_admins}
                onChange={(e) => setSecForm({ ...secForm, require_mfa_admins: e.target.checked })}
                className="h-4 w-4 accent-amber-600"
              />
              <span>Exiger l'authentification multifacteur (MFA) pour le Super Administrateur</span>
            </label>

            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={secForm.require_mfa_all}
                onChange={(e) => setSecForm({ ...secForm, require_mfa_all: e.target.checked })}
                className="h-4 w-4 accent-amber-600"
              />
              <span>Exiger la MFA pour tous les collaborateurs</span>
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="sec-minpwd" className="block text-xs font-medium text-slate-700 mb-1">
                Longueur minimale mot de passe
              </label>
              <input
                id="sec-minpwd"
                type="number"
                min={8}
                max={32}
                value={secForm.min_password_length}
                onChange={(e) =>
                  setSecForm({ ...secForm, min_password_length: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sec-timeout" className="block text-xs font-medium text-slate-700 mb-1">
                Durée de session (minutes)
              </label>
              <input
                id="sec-timeout"
                type="number"
                min={15}
                max={1440}
                value={secForm.session_timeout_minutes}
                onChange={(e) =>
                  setSecForm({ ...secForm, session_timeout_minutes: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sec-fails" className="block text-xs font-medium text-slate-700 mb-1">
                Seuil tentatives de connexion
              </label>
              <input
                id="sec-fails"
                type="number"
                min={3}
                max={20}
                value={secForm.max_failed_logins}
                onChange={(e) =>
                  setSecForm({ ...secForm, max_failed_logins: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sec-offline" className="block text-xs font-medium text-slate-700 mb-1">
                Rétention file hors ligne (jours)
              </label>
              <input
                id="sec-offline"
                type="number"
                min={7}
                max={365}
                value={secForm.offline_sync_retention_days}
                onChange={(e) =>
                  setSecForm({ ...secForm, offline_sync_retention_days: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              Dernière mise à jour : {formatDoualaDateTime(secForm.updated_at)}
            </span>
            <button
              type="submit"
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>Enregistrer la politique</span>
            </button>
          </div>
        </form>
      )}
      {/* Unused icons keep tidy */}
      <span className="hidden">
        <Shield />
        <Users />
      </span>
    </div>
  );
}
