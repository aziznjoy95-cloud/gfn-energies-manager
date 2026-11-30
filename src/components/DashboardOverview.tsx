import React from 'react';
import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  Eye,
  FileCode2,
  FileText,
  ShieldCheck,
  Wallet,
  Wrench,
} from 'lucide-react';
import type {
  AuditLogEntry,
  AuthenticatedSessionUser,
  CompanyDocType,
  DailyReport,
  FinancialEntry,
  MaintenanceTask,
  Project,
  Role,
  SiteDocument,
} from '../shared/types';
import { formatDoualaDateTime, formatXAF } from '../shared/types';
import { canRoleValidateDocType } from '../shared/documentMatrix';
import { OutcomeIndicator, ProjectSiteImage } from './UiPrimitives';

interface DashboardOverviewProps {
  user: AuthenticatedSessionUser;
  roles?: Role[];
  projects: Project[];
  reports: DailyReport[];
  documents?: SiteDocument[];
  financeEntries: FinancialEntry[];
  maintenanceTasks: MaintenanceTask[];
  auditLogs: AuditLogEntry[];
  onNavigate: (tab: string) => void;
  onOpenDocType?: (docType: CompanyDocType) => void;
  onInspectRole?: (roleId: string) => void;
}

export function DashboardOverview({
  user,
  roles = [],
  projects = [],
  reports = [],
  documents = [],
  financeEntries = [],
  maintenanceTasks = [],
  auditLogs = [],
  onNavigate,
  onOpenDocType,
  onInspectRole,
}: DashboardOverviewProps) {
  const safeProjects = Array.isArray(projects) ? projects : [];
  const safeReports = Array.isArray(reports) ? reports : [];
  const safeDocuments = Array.isArray(documents) ? documents : [];
  const safeFinanceEntries = Array.isArray(financeEntries) ? financeEntries : [];
  const safeMaintenanceTasks = Array.isArray(maintenanceTasks) ? maintenanceTasks : [];
  const safeAuditLogs = Array.isArray(auditLogs) ? auditLogs : [];
  const safeRoles = Array.isArray(roles) ? roles : [];

  const totalBudget = safeProjects.reduce((acc, p) => acc + (p.budget_xaf || 0), 0);
  const totalSpent = safeProjects.reduce((acc, p) => acc + (p.spent_xaf || 0), 0);
  const pendingApprovals = safeFinanceEntries.filter((e) => e.status === 'pending').length;
  const openMaintenance = safeMaintenanceTasks.filter((t) => t.status !== 'completed').length;
  const roleCodes = Array.isArray(user?.roles) ? user.roles.map((r) => r.code) : [];
  const pendingDocsToValidate = safeDocuments.filter(
    (d) =>
      d.status === 'submitted' &&
      canRoleValidateDocType(roleCodes, Boolean(user?.is_super_admin), d.doc_type),
  ).length;
  const isFieldUser =
    !user?.is_super_admin &&
    !user?.is_dg &&
    (roleCodes.includes('technicien') || roleCodes.includes('chef_chantier'));;

  return (
    <div className="space-y-5 sm:space-y-8">
      {/* Header banner with clear governance role statement */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3 sm:gap-4 pb-4 sm:pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-slate-500">
            GFN ENERGIES SARL · {user.roles.map((r) => r.name).join(' / ')}
          </p>
          <h1 className="mt-1 font-display text-xl sm:text-2xl lg:text-3xl font-bold text-slate-900 tracking-tight">
            Bonjour, {user.full_name}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 max-w-2xl">
            {user.is_super_admin
              ? 'Console technique Super Administrateur : gestion exclusive des comptes, rôles personnalisés, sécurité et traçabilité.'
              : user.is_dg
                ? 'Pilotage exécutif global : supervision des chantiers, validation des documents et finances XAF, achats et maintenance.'
                : `Périmètre opérationnel : ${projects.length} chantier(s) accessible(s) selon vos rôles et affectations.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {user.is_super_admin ? (
            <button
              type="button"
              onClick={() => onNavigate('admin_users')}
              className="min-h-[42px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Gérer les comptes & rôles</span>
            </button>
          ) : user.is_dg ? (
            <button
              type="button"
              onClick={() => onNavigate(pendingDocsToValidate > 0 ? 'plans' : 'finance')}
              className="min-h-[42px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Wallet className="h-4 w-4" />
              <span>
                {pendingDocsToValidate > 0
                  ? `Valider documents (${pendingDocsToValidate})`
                  : 'Valider les finances (XAF)'}
              </span>
            </button>
          ) : user.permissions.some((p) => p.module === 'daily_reports' && p.action === 'create') ? (
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="min-h-[44px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <FileText className="h-4 w-4" />
              <span>Saisir un rapport terrain</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="min-h-[42px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Building2 className="h-4 w-4" />
              <span>Voir les chantiers</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Android/iOS Field Quick Actions (Technicien & Chef de chantier) */}
      {isFieldUser && (
        <section
          data-testid="mobile-field-quick-actions"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3"
        >
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[68px] p-3.5 bg-slate-900 text-white rounded-2xl text-left flex flex-col justify-between gap-1.5 hover:bg-slate-800"
          >
            <FileText className="h-4 w-4 text-amber-400" />
            <span className="text-xs font-semibold leading-tight">Rapport du jour</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onOpenDocType) {
                onOpenDocType(roleCodes.includes('chef_chantier') ? 'pv_reception' : 'checklist_dc_terre');
              } else {
                onNavigate('plans');
              }
            }}
            className="min-h-[68px] p-3.5 bg-white border border-slate-200 text-slate-900 rounded-2xl text-left flex flex-col justify-between gap-1.5 hover:bg-slate-50"
          >
            <ClipboardCheck className="h-4 w-4 text-emerald-700" />
            <span className="text-xs font-semibold leading-tight">
              {roleCodes.includes('chef_chantier') ? 'PV Réception / Docs' : 'Check-List DC & Terre'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('plans')}
            className="min-h-[68px] p-3.5 bg-white border border-slate-200 text-slate-900 rounded-2xl text-left flex flex-col justify-between gap-1.5 hover:bg-slate-50"
          >
            <FileCode2 className="h-4 w-4 text-amber-700" />
            <span className="text-xs font-semibold leading-tight">
              {pendingDocsToValidate > 0
                ? `À valider (${pendingDocsToValidate})`
                : 'Plans & Matrice'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('maintenance')}
            className="min-h-[68px] p-3.5 bg-white border border-slate-200 text-slate-900 rounded-2xl text-left flex flex-col justify-between gap-1.5 hover:bg-slate-50"
          >
            <Wrench className="h-4 w-4 text-slate-700" />
            <span className="text-xs font-semibold leading-tight">
              Maintenance ({openMaintenance})
            </span>
          </button>
        </section>
      )}

      {/* Compact 2-column mobile KPI strip -> 4 columns on desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Chantiers visibles</span>
            <Building2 className="h-4 w-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-3 font-mono text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">
            {projects.length}
          </p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">
            {user.is_super_admin || user.is_dg ? 'Portefeuille complet' : 'Périmètre attribué'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span className="truncate">Documents & Fiches</span>
            <ClipboardCheck className="h-4 w-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-3 font-mono text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">
            {documents.length}
          </p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">
            {pendingDocsToValidate > 0
              ? `${pendingDocsToValidate} à valider`
              : 'Matrice GFN active'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span className="truncate">Rapports terrain</span>
            <FileText className="h-4 w-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-3 font-mono text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">
            {reports.length}
          </p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">
            {pendingApprovals > 0 ? `${pendingApprovals} écriture(s) XAF` : 'Suivi terrain à jour'}
          </p>
        </div>

        {isFieldUser ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Interventions</span>
              <Wrench className="h-4 w-4 text-slate-400 shrink-0" />
            </div>
            <p className="mt-2 sm:mt-3 font-mono text-xl sm:text-2xl font-semibold text-slate-900 tabular-nums">
              {openMaintenance}
            </p>
            <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">
              Maintenance & qualité
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span className="truncate">Budget cumulé (XAF)</span>
              <Wallet className="h-4 w-4 text-slate-400 shrink-0" />
            </div>
            <p className="mt-2 sm:mt-3 font-mono text-lg sm:text-2xl font-semibold text-slate-900 tabular-nums truncate">
              {formatXAF(totalBudget)}
            </p>
            <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
              Engagé : {formatXAF(totalSpent)}
            </p>
          </div>
        )}
      </div>

      {/* Separation of Responsibilities matrix for Super Admin & DG */}
      {(user.is_super_admin || user.is_dg) && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Séparation des responsabilités (Gouvernance v1.1)
              </h2>
              <p className="text-xs text-slate-500">
                Architecture de contrôle à deux piliers indépendants vérifiée côté serveur.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-600">
              {user.is_super_admin ? 'Votre périmètre : Système & Identités' : 'Votre périmètre : Direction Métier'}
            </span>
          </div>
          <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
            <div>
              <p className="text-sm font-semibold text-slate-900">Super Administrateur · Système</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Comptes utilisateurs · Rôles personnalisés · Permissions granulaires · Réinitialisation ·
                Paramètres de sécurité · Journaux d'audit.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Directeur Général · Entreprise</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Supervision de tous les chantiers · Validation des devis et finances XAF · Achats et stocks ·
                Performance. Aucun accès à la création de comptes ou modification de rôles.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Role-view inspection panel (Super Admin only) */}
      {user.is_super_admin && roles.length > 0 && onInspectRole && (
        <section
          data-testid="role-inspection-panel"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Contrôle des vues & processus métier par rôle
              </h2>
              <p className="text-xs text-slate-500">
                Basculez sur l'interface réelle de chaque rôle pour vérifier ses écrans, permissions et
                parcours de travail.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('admin_roles')}
              className="text-xs font-semibold text-amber-700 hover:text-amber-800 whitespace-nowrap"
            >
              Configurer les rôles
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
            {roles.map((r) => (
              <div
                key={r.id}
                className="p-3.5 border border-slate-200 rounded-lg flex items-center justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{r.name}</p>
                  <p className="text-xs text-slate-500 truncate mt-0.5">
                    {r.permissions?.length ?? 0} permission(s)
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Ouvrir la vue ${r.name}`}
                  onClick={() => onInspectRole(r.id)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-800 border border-slate-300 bg-white hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Eye className="h-3.5 w-3.5 text-amber-700" />
                  <span>Ouvrir la vue</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Chantiers Grid */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            Chantiers & Centrales en cours
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="text-xs font-semibold text-amber-700 hover:text-amber-800 inline-flex items-center gap-1"
          >
            <span>Voir tous les chantiers</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {projects.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <p className="text-sm font-medium text-slate-700">Aucun chantier affecté à votre profil.</p>
            <p className="mt-1 text-xs text-slate-500">
              Contactez le Super Administrateur pour obtenir une affectation projet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {projects.map((p) => (
              <div
                key={p.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="h-36 bg-slate-100 overflow-hidden">
                  <ProjectSiteImage src={p.image_url} alt={p.name} code={p.code} />
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-slate-500 font-mono">
                      {p.code} · {p.location.split('—')[0].trim()}
                    </p>
                    <h3 className="mt-1 font-display text-sm font-bold text-slate-900 leading-snug">
                      {p.name}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">{p.client_name}</p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Avancement</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {p.progress_pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-600 rounded-full"
                        style={{ width: `${p.progress_pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-slate-500">Budget</span>
                      <span className="font-mono text-slate-700 tabular-nums">
                        {formatXAF(p.budget_xaf)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Audit entries if authorized */}
      {auditLogs.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Journal d'audit récent (Africa/Douala)
              </h2>
              <p className="text-xs text-slate-500">
                Opérations sensibles et tentatives d'accès refusées enregistrées en temps réel.
              </p>
            </div>
            {user.is_super_admin && (
              <button
                type="button"
                onClick={() => onNavigate('admin_audit')}
                className="text-xs font-semibold text-amber-700 hover:text-amber-800"
              >
                Journal complet
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Date & heure</th>
                  <th className="py-2.5 px-4">Acteur</th>
                  <th className="py-2.5 px-4">Opération</th>
                  <th className="py-2.5 px-4">Cible</th>
                  <th className="py-2.5 px-4">Décision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {auditLogs.slice(0, 6).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDoualaDateTime(log.created_at)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {log.actor_name} <span className="text-slate-400">·</span>{' '}
                      <span className="font-normal text-slate-500">{log.actor_role}</span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{log.action}</td>
                    <td className="py-2.5 px-4 text-slate-700">{log.target_label}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <OutcomeIndicator outcome={log.outcome} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
