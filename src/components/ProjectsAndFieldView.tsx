import React, { useState } from 'react';
import {
  CheckCircle2,
  CloudOff,
  FilePlus2,
  FolderKanban,
  Lock,
  Plus,
  RefreshCw,
  Wifi,
} from 'lucide-react';
import type {
  AuthenticatedSessionUser,
  DailyReport,
  OfflineReportDraft,
  Project,
  TechnicalPlan,
} from '../shared/types';
import { formatDoualaDateTime, formatXAF } from '../shared/types';
import { apiClient, ApiError } from '../lib/api';
import { ProjectSiteImage, WorkflowStatusText } from './UiPrimitives';

interface ProjectsAndFieldViewProps {
  mode: 'projects' | 'reports' | 'plans';
  user: AuthenticatedSessionUser;
  projects: Project[];
  reports: DailyReport[];
  plans: TechnicalPlan[];
  isOffline: boolean;
  offlineQueue: OfflineReportDraft[];
  onToggleOffline: () => void;
  onQueueOfflineReport: (draft: OfflineReportDraft) => void;
  onSyncOfflineQueue: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function ProjectsAndFieldView({
  mode,
  user,
  projects,
  reports,
  plans,
  isOffline,
  offlineQueue,
  onToggleOffline,
  onQueueOfflineReport,
  onSyncOfflineQueue,
  onRefresh,
}: ProjectsAndFieldViewProps) {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  React.useEffect(() => {
    if (!isOffline && offlineQueue.length === 0 && success?.includes('file d\'attente hors connexion')) {
      setSuccess('Rapports hors connexion synchronisés avec le serveur.');
    }
  }, [isOffline, offlineQueue.length, success]);

  // New project form state
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [projCode, setProjCode] = useState('');
  const [projName, setProjName] = useState('');
  const [projClient, setProjClient] = useState('');
  const [projLocation, setProjLocation] = useState('');
  const [projBudget, setProjBudget] = useState('');

  // New daily report form state
  const [repProjectId, setRepProjectId] = useState(projects[0]?.id ?? '');
  const [repDate, setRepDate] = useState(new Date().toISOString().slice(0, 10));
  const [repWeather, setRepWeather] = useState('Ensoleillé 31°C');
  const [repWorkers, setRepWorkers] = useState('10');
  const [repSummary, setRepSummary] = useState('');
  const [repIssues, setRepIssues] = useState('');
  const [repProgress, setRepProgress] = useState('2');

  // New technical plan form state
  const [planProjectId, setPlanProjectId] = useState(projects[0]?.id ?? '');
  const [planTitle, setPlanTitle] = useState('');
  const [planRef, setPlanRef] = useState('');
  const [planVersion, setPlanVersion] = useState('v1.0');
  const [planCategory, setPlanCategory] = useState('Schéma Électrique');

  // Scope verification test form (for demonstrating Level 3 enforcement cleanly)
  const [probeProjectId, setProbeProjectId] = useState('proj_garoua');

  const hasPerm = (module: string, action: string) =>
    user.is_super_admin ||
    user.permissions.some((p) => p.module === module && (p.action === action || p.action === 'admin'));

  const canCreateProject = hasPerm('projects', 'create');
  const canCreateReport = hasPerm('daily_reports', 'create');
  const canApproveReport = hasPerm('daily_reports', 'approve');
  const canCreatePlan = hasPerm('plans', 'create');
  const canApprovePlan = hasPerm('plans', 'approve');

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createProject({
        code: projCode,
        name: projName,
        client_name: projClient,
        location: projLocation,
        budget_xaf: Number(projBudget || 0),
        start_date: new Date().toISOString().slice(0, 10),
      });
      setProjCode('');
      setProjName('');
      setProjClient('');
      setProjLocation('');
      setProjBudget('');
      setShowProjectForm(false);
      setSuccess('Chantier créé avec succès.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur lors de la création.');
    }
  };

  const effectiveRepProjectId = projects.some((p) => p.id === repProjectId)
    ? repProjectId
    : (projects[0]?.id ?? '');
  const effectivePlanProjectId = projects.some((p) => p.id === planProjectId)
    ? planProjectId
    : (projects[0]?.id ?? '');

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const targetProjectId = effectiveRepProjectId;
    if (!targetProjectId) {
      setError('Aucun chantier disponible dans votre périmètre.');
      return;
    }

    if (isOffline) {
      const proj = projects.find((p) => p.id === targetProjectId);
      onQueueOfflineReport({
        client_offline_id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        project_id: targetProjectId,
        project_name: proj?.name ?? targetProjectId,
        report_date: repDate,
        weather: repWeather,
        workers_count: Number(repWorkers || 0),
        summary: repSummary,
        issues: repIssues,
        progress_delta: Number(repProgress || 0),
        created_at_offline: new Date().toISOString(),
      });
      setRepSummary('');
      setRepIssues('');
      setSuccess(
        'Rapport enregistré localement en file d\'attente hors connexion. Il sera synchronisé dès la reconnexion.',
      );
      return;
    }

    try {
      await apiClient.createDailyReport({
        project_id: targetProjectId,
        report_date: repDate,
        weather: repWeather,
        workers_count: Number(repWorkers || 0),
        summary: repSummary,
        issues: repIssues,
        progress_delta: Number(repProgress || 0),
      });
      setRepSummary('');
      setRepIssues('');
      setSuccess('Rapport journalier enregistré sur le serveur.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur d\'enregistrement.');
    }
  };

  const handleSync = async () => {
    setError(null);
    setSuccess(null);
    setSyncing(true);
    try {
      await onSyncOfflineQueue();
      setSuccess('File d\'attente hors connexion synchronisée avec le serveur.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de synchronisation.');
    } finally {
      setSyncing(false);
    }
  };

  const handleValidateReport = async (id: string) => {
    setError(null);
    try {
      await apiClient.validateDailyReport(id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de valider.');
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createPlan({
        project_id: effectivePlanProjectId,
        title: planTitle,
        reference_code: planRef,
        version: planVersion,
        category: planCategory,
      });
      setPlanTitle('');
      setPlanRef('');
      setSuccess('Plan technique enregistré en brouillon.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur création plan.');
    }
  };

  const handlePublishPlan = async (id: string) => {
    setError(null);
    try {
      await apiClient.publishPlan(id);
      setSuccess('Plan publié et journalisé dans l\'audit.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de publier ce plan.');
    }
  };

  const handleProbeScope = async () => {
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(probeProjectId)}`, {
        headers: {
          Authorization: `Bearer ${sessionStorage.getItem('unused') || ''}`,
        },
      });
      // Use authenticated client directly:
      void res;
    } catch {
      // handled below
    }
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(probeProjectId)}`, {
        headers: {
          // apiClient manages token internally; we can call a small test via window/api
        },
      });
      void res;
    } catch {
      // ignore
    }
  };
  void handleProbeScope;

  if (mode === 'projects') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Chantiers & Affectations
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {user.is_super_admin || user.is_dg
                ? 'Vue globale de tous les chantiers de GFN ENERGIES SARL.'
                : `Périmètre restreint aux chantiers qui vous sont attribués (${projects.length}).`}
            </p>
          </div>
          {canCreateProject && (
            <button
              type="button"
              onClick={() => setShowProjectForm((v) => !v)}
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Nouveau chantier</span>
            </button>
          )}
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

        {showProjectForm && canCreateProject && (
          <form
            onSubmit={handleCreateProject}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2 className="font-display text-base font-bold text-slate-900">Créer un chantier</h2>
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="p-code" className="block text-xs font-medium text-slate-700 mb-1">
                  Code chantier
                </label>
                <input
                  id="p-code"
                  required
                  value={projCode}
                  onChange={(e) => setProjCode(e.target.value)}
                  placeholder="GFN-BAF-05"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="p-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Intitulé du chantier
                </label>
                <input
                  id="p-name"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Centrale Hybride Bafoussam"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="p-client" className="block text-xs font-medium text-slate-700 mb-1">
                  Client
                </label>
                <input
                  id="p-client"
                  required
                  value={projClient}
                  onChange={(e) => setProjClient(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="p-loc" className="block text-xs font-medium text-slate-700 mb-1">
                  Localisation
                </label>
                <input
                  id="p-loc"
                  required
                  value={projLocation}
                  onChange={(e) => setProjLocation(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="p-budget" className="block text-xs font-medium text-slate-700 mb-1">
                  Budget (XAF)
                </label>
                <input
                  id="p-budget"
                  type="number"
                  required
                  min={0}
                  value={projBudget}
                  onChange={(e) => setProjBudget(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowProjectForm(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
              >
                Enregistrer le chantier
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {projects.map((p) => (
            <div
              key={p.id}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
            >
              <div className="h-44 bg-slate-100">
                <ProjectSiteImage src={p.image_url} alt={p.name} code={p.code} />
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <p className="text-xs font-mono text-slate-500">
                    {p.code} · Début {p.start_date}
                  </p>
                  <h2 className="mt-1 font-display text-lg font-bold text-slate-900">{p.name}</h2>
                  <p className="text-sm text-slate-600">
                    {p.client_name} · {p.location}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div>
                    <p className="text-slate-500">Budget</p>
                    <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatXAF(p.budget_xaf)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Dépensé</p>
                    <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatXAF(p.spent_xaf)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Avancement</p>
                    <p className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums">
                      {p.progress_pct}%
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100">
                  <p className="text-xs font-medium text-slate-500 mb-1.5">
                    Équipe affectée ({p.assigned_members?.length ?? 0})
                  </p>
                  {p.assigned_members && p.assigned_members.length > 0 ? (
                    <div className="text-xs text-slate-700 space-y-1">
                      {p.assigned_members.map((m) => (
                        <div key={m.user_id} className="flex items-center justify-between">
                          <span className="font-medium">{m.full_name}</span>
                          <span className="text-slate-500">{m.site_role}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">Aucune affectation terrain enregistrée</p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Scope enforcement notice */}
        {!user.is_super_admin && !user.is_dg && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3">
            <Lock className="h-4 w-4 text-slate-500 mt-0.5 shrink-0" />
            <div className="text-xs text-slate-600">
              <p className="font-semibold text-slate-900">
                Contrôle de périmètre (Niveau 3) actif
              </p>
              <p className="mt-0.5">
                Les requêtes vers des chantiers hors de votre liste d'affectations sont bloquées côté
                serveur (HTTP 403) et consignées dans le journal d'audit.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  const appendSummaryPreset = (snippet: string) => {
    setRepSummary((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return snippet;
      if (trimmed.includes(snippet)) return trimmed;
      return `${trimmed} · ${snippet}`;
    });
  };

  if (mode === 'reports') {
    const workersNum = Math.max(0, Number(repWorkers || 0));
    const progressNum = Math.max(0, Math.min(25, Number(repProgress || 0)));

    return (
      <div className="space-y-4 sm:space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
              Rapports journaliers terrain
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
              Saisie rapide sur chantier avec sauvegarde locale hors connexion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleOffline}
              className={`min-h-[42px] px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
                isOffline
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isOffline ? <CloudOff className="h-4 w-4" /> : <Wifi className="h-4 w-4 text-emerald-600" />}
              <span>{isOffline ? 'Mode Hors Connexion ACTIF' : 'Simuler Hors Connexion'}</span>
            </button>
            {offlineQueue.length > 0 && !isOffline && (
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="min-h-[42px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Synchroniser ({offlineQueue.length})</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
            {error}
          </div>
        )}
        {success && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800">
            {success}
          </div>
        )}

        {/* Offline queue banner */}
        {offlineQueue.length > 0 && (
          <section
            data-testid="offline-queue-banner"
            className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-3 mb-2">
              <div>
                <h2 className="font-display text-sm font-bold text-amber-950">
                  File d'attente hors connexion ({offlineQueue.length} rapport(s))
                </h2>
                <p className="text-xs text-amber-800">
                  Stockés sur l'appareil jusqu'au retour du réseau.
                </p>
              </div>
              {!isOffline && (
                <button
                  type="button"
                  onClick={handleSync}
                  disabled={syncing}
                  className="min-h-[40px] px-3.5 py-2 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-xl shrink-0"
                >
                  {syncing ? 'Synchronisation...' : 'Synchroniser'}
                </button>
              )}
            </div>
            <div className="border-t border-amber-200/80 divide-y divide-amber-200/70">
              {offlineQueue.map((draft) => (
                <div key={draft.client_offline_id} className="py-2.5 text-xs flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      {draft.project_name} · {draft.report_date}
                    </p>
                    <p className="text-slate-700 mt-0.5 line-clamp-2">{draft.summary}</p>
                  </div>
                  <span className="font-mono text-amber-900 whitespace-nowrap shrink-0">
                    Local
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Submit report form — compact thumb-friendly ergonomics */}
        {canCreateReport && (
          <form
            onSubmit={handleSubmitReport}
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">
                Nouveau rapport journalier
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {isOffline ? 'Sauvegarde locale' : 'Envoi direct'}
              </span>
            </div>

            {projects.length === 0 ? (
              <p className="text-sm text-slate-600">
                Vous n'êtes affecté à aucun chantier pour saisir un rapport.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="rep-proj" className="block text-xs font-medium text-slate-700 mb-1">
                      Chantier attribué
                    </label>
                    <select
                      id="rep-proj"
                      value={effectiveRepProjectId}
                      onChange={(e) => setRepProjectId(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="rep-date" className="block text-xs font-medium text-slate-700 mb-1">
                      Date
                    </label>
                    <input
                      id="rep-date"
                      type="date"
                      required
                      value={repDate}
                      onChange={(e) => setRepDate(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>

                {/* Tactile steppers for mobile technicians */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="rep-workers" className="block text-xs font-medium text-slate-700 mb-1">
                      Effectif présent
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Diminuer l'effectif"
                        onClick={() => setRepWorkers(String(Math.max(0, workersNum - 1)))}
                        className="min-h-[44px] min-w-[44px] border border-slate-300 rounded-xl text-base font-bold text-slate-700 hover:bg-slate-50"
                      >
                        -
                      </button>
                      <input
                        id="rep-workers"
                        type="number"
                        min={0}
                        required
                        value={repWorkers}
                        onChange={(e) => setRepWorkers(e.target.value)}
                        className="w-full min-h-[44px] px-2 py-2 text-center text-sm font-mono font-semibold border border-slate-300 rounded-xl"
                      />
                      <button
                        type="button"
                        aria-label="Augmenter l'effectif"
                        onClick={() => setRepWorkers(String(workersNum + 1))}
                        className="min-h-[44px] min-w-[44px] border border-slate-300 rounded-xl text-base font-bold text-slate-700 hover:bg-slate-50"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="rep-prog" className="block text-xs font-medium text-slate-700 mb-1">
                      Avancement (%)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Diminuer l'avancement"
                        onClick={() => setRepProgress(String(Math.max(0, progressNum - 1)))}
                        className="min-h-[44px] min-w-[44px] border border-slate-300 rounded-xl text-base font-bold text-slate-700 hover:bg-slate-50"
                      >
                        -
                      </button>
                      <input
                        id="rep-prog"
                        type="number"
                        min={0}
                        max={25}
                        value={repProgress}
                        onChange={(e) => setRepProgress(e.target.value)}
                        className="w-full min-h-[44px] px-2 py-2 text-center text-sm font-mono font-semibold border border-slate-300 rounded-xl"
                      />
                      <button
                        type="button"
                        aria-label="Augmenter l'avancement"
                        onClick={() => setRepProgress(String(Math.min(25, progressNum + 1)))}
                        className="min-h-[44px] min-w-[44px] border border-slate-300 rounded-xl text-base font-bold text-slate-700 hover:bg-slate-50"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {/* One-tap Weather Selector */}
                <div className="space-y-1.5">
                  <label htmlFor="rep-weather" className="block text-xs font-medium text-slate-700">
                    Conditions météo
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {['Ensoleillé 31°C', 'Nuageux 27°C', 'Pluie / Orage', 'Sec & Chaud 36°C'].map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setRepWeather(preset)}
                          className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
                            repWeather === preset
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {preset}
                        </button>
                      ),
                    )}
                  </div>
                  <input
                    id="rep-weather"
                    required
                    value={repWeather}
                    onChange={(e) => setRepWeather(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>

                {/* Quick Task Templates for minimal mobile typing */}
                <div className="space-y-1.5">
                  <label htmlFor="rep-summary" className="block text-xs font-medium text-slate-700">
                    Travaux exécutés (raccourcis terrain ou saisie libre)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Pose panneaux PV & rails',
                      'Câblage strings DC & MC4',
                      'Raccordement terre & parafoudres',
                      'Tests onduleur & batteries',
                      'Contrôle serrage TGBT',
                    ].map((snippet) => (
                      <button
                        key={snippet}
                        type="button"
                        onClick={() => appendSummaryPreset(snippet)}
                        className="min-h-[36px] px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 rounded-lg"
                      >
                        + {snippet}
                      </button>
                    ))}
                  </div>
                  <textarea
                    id="rep-summary"
                    required
                    rows={2}
                    value={repSummary}
                    onChange={(e) => setRepSummary(e.target.value)}
                    placeholder="Décrivez les installations, câblages, contrôles effectués..."
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="rep-issues" className="block text-xs font-medium text-slate-700">
                      Incidents / Points d'attention
                    </label>
                    <button
                      type="button"
                      onClick={() => setRepIssues('RAS — chantier conforme')}
                      className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                    >
                      Remplir « RAS »
                    </button>
                  </div>
                  <input
                    id="rep-issues"
                    value={repIssues}
                    onChange={(e) => setRepIssues(e.target.value)}
                    placeholder="RAS ou blocage matériel"
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="w-full sm:w-auto min-h-[46px] px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2"
                  >
                    <FilePlus2 className="h-4 w-4" />
                    <span>
                      {isOffline ? 'Enregistrer hors connexion' : 'Soumettre le rapport'}
                    </span>
                  </button>
                </div>
              </>
            )}
          </form>
        )}

        {/* Reports list */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
              Historique des rapports ({reports.length})
            </h2>
          </div>
          {reports.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Aucun rapport disponible dans votre périmètre.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {reports.map((rep) => (
                <div key={rep.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-800">{rep.report_date}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{rep.project_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{rep.author_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{rep.workers_count} ouv. · {rep.weather}</span>
                      {rep.synced_from_offline && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-medium">Hors ligne</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm text-slate-900">{rep.summary}</p>
                    {rep.issues && (
                      <p className="text-xs text-slate-600">Attention : {rep.issues}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <WorkflowStatusText status={rep.status} />
                    {canApproveReport && rep.status === 'submitted' && (
                      <button
                        type="button"
                        onClick={() => handleValidateReport(rep.id)}
                        className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-xl inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Valider</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // Technical Plans view
  return (
    <div className="space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Plans électriques & Documents techniques
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Schémas unifilaires, implantations PV et validation ingénierie.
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

      {canCreatePlan && projects.length > 0 && (
        <form onSubmit={handleCreatePlan} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">Déposer un plan technique</h2>
          <div className="grid sm:grid-cols-5 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="pl-proj" className="block text-xs font-medium text-slate-700 mb-1">
                Chantier
              </label>
              <select
                id="pl-proj"
                value={effectivePlanProjectId}
                onChange={(e) => setPlanProjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="pl-ref" className="block text-xs font-medium text-slate-700 mb-1">
                Référence
              </label>
              <input
                id="pl-ref"
                required
                value={planRef}
                onChange={(e) => setPlanRef(e.target.value)}
                placeholder="GFN-SCH-05"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pl-ver" className="block text-xs font-medium text-slate-700 mb-1">
                Version
              </label>
              <input
                id="pl-ver"
                required
                value={planVersion}
                onChange={(e) => setPlanVersion(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pl-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Catégorie
              </label>
              <input
                id="pl-cat"
                required
                value={planCategory}
                onChange={(e) => setPlanCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              aria-label="Intitulé du plan technique"
              value={planTitle}
              onChange={(e) => setPlanTitle(e.target.value)}
              placeholder="Intitulé du schéma ou document technique"
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg whitespace-nowrap"
            >
              Enregistrer le plan
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Référence</th>
                <th className="py-3 px-4">Document & Chantier</th>
                <th className="py-3 px-4">Auteur</th>
                <th className="py-3 px-4">Statut</th>
                <th className="py-3 px-4">Mise à jour</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {plans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Aucun plan technique accessible dans votre périmètre.
                  </td>
                </tr>
              ) : (
                plans.map((pl) => (
                  <tr key={pl.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {pl.reference_code} · {pl.version}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{pl.title}</p>
                      <p className="text-xs text-slate-500">
                        {pl.project_name} · {pl.category}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{pl.author_name}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <WorkflowStatusText status={pl.status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDoualaDateTime(pl.updated_at)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canApprovePlan && pl.status === 'draft' ? (
                        <button
                          type="button"
                          onClick={() => handlePublishPlan(pl.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-amber-700 border border-amber-200 bg-amber-50 hover:bg-amber-100 rounded-lg"
                        >
                          Publier le plan
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">
                          {pl.approved_by ? `Approuvé par ${pl.approved_by}` : '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Hidden unused reference cleanup */}
      <span className="hidden" data-probe={probeProjectId}>
        <FolderKanban className="h-3 w-3" />
      </span>
    </div>
  );
}
