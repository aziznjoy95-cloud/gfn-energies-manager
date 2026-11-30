import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  CloudOff,
  Eye,
  FilePlus2,
  RefreshCw,
  ShieldCheck,
  Sun,
  Wifi,
  XCircle,
} from 'lucide-react';
import type {
  AuthenticatedSessionUser,
  CloudPlanFile,
  CloudStorageStatus,
  CompanyDocType,
  OfflineDocumentDraft,
  PlanPdfCategory,
  PlanPdfVisibility,
  Project,
  SiteDocument,
  TechnicalPlan,
} from '../shared/types';
import { formatDoualaDateTime, formatXAF } from '../shared/types';
import {
  calculateSolarSizing,
  canRoleAuthorDocType,
  canRoleValidateDocType,
  COMPANY_DOCUMENT_MATRIX,
  defaultPayloadForDocType,
  DOC_MATRIX_BY_TYPE,
  evaluateEarthCheck,
  generateReferenceCode,
} from '../shared/documentMatrix';
import { apiClient, ApiError } from '../lib/api';
import { WorkflowStatusText } from './UiPrimitives';
import { DocumentPrintSheet } from './DocumentPrintSheet';
import { CloudPlansLibrary } from './CloudPlansLibrary';

interface DocumentsMatrixViewProps {
  user: AuthenticatedSessionUser;
  projects: Project[];
  documents: SiteDocument[];
  plans: TechnicalPlan[];
  cloudFiles: CloudPlanFile[];
  cloudStatus: CloudStorageStatus | null;
  isOffline: boolean;
  offlineDocQueue: OfflineDocumentDraft[];
  initialDocType?: CompanyDocType | null;
  onToggleOffline: () => void;
  onQueueOfflineDoc: (draft: OfflineDocumentDraft) => void;
  onSyncOfflineDocs: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

const USAGE_TEXT_CLASSES: Record<string, string> = {
  emerald: 'text-emerald-700 font-semibold',
  slate: 'text-slate-600 font-medium',
  amber: 'text-amber-700 font-semibold',
  indigo: 'text-indigo-700 font-semibold',
};

const HSP_PRESETS = [
  { label: 'Douala (4.4 h)', value: 4.4 },
  { label: 'Kribi (4.5 h)', value: 4.5 },
  { label: 'Yaoundé (4.6 h)', value: 4.6 },
  { label: 'Garoua (5.8 h)', value: 5.8 },
];

export function DocumentsMatrixView({
  user,
  projects,
  documents,
  plans,
  cloudFiles,
  cloudStatus,
  isOffline,
  offlineDocQueue,
  initialDocType = null,
  onToggleOffline,
  onQueueOfflineDoc,
  onSyncOfflineDocs,
  onRefresh,
}: DocumentsMatrixViewProps) {
  const roleCodes = useMemo(() => user.roles.map((r) => r.code), [user.roles]);
  const hasMatrixAccess =
    user.is_super_admin ||
    user.permissions.some(
      (p) => (p.module === 'documents' || p.module === 'plans') && p.action === 'read',
    );
  const isFieldCompactRole =
    !user.is_super_admin &&
    !user.is_dg &&
    (roleCodes.includes('technicien') || roleCodes.includes('chef_chantier'));

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [activeFilter, setActiveFilter] = useState<'all' | CompanyDocType>('all');
  const [previewDoc, setPreviewDoc] = useState<SiteDocument | null>(null);

  // Generator state
  const authorableTypes = useMemo(
    () =>
      COMPANY_DOCUMENT_MATRIX.filter((m) =>
        canRoleAuthorDocType(roleCodes, user.is_super_admin, m.doc_type),
      ),
    [roleCodes, user.is_super_admin],
  );

  const [generatorOpen, setGeneratorOpen] = useState<boolean>(
    Boolean(initialDocType) || (isFieldCompactRole && authorableTypes.length > 0),
  );
  const [selectedDocType, setSelectedDocType] = useState<CompanyDocType>(
    initialDocType && canRoleAuthorDocType(roleCodes, user.is_super_admin, initialDocType)
      ? initialDocType
      : (authorableTypes[0]?.doc_type ?? 'checklist_dc_terre'),
  );
  const [docProjectId, setDocProjectId] = useState<string>(projects[0]?.id ?? '');
  const [docRef, setDocRef] = useState<string>('');
  const [docTitle, setDocTitle] = useState<string>('');
  const [docVersion, setDocVersion] = useState<string>('v1.0');
  const [payload, setPayload] = useState<Record<string, unknown>>(() =>
    defaultPayloadForDocType(
      initialDocType ?? authorableTypes[0]?.doc_type ?? 'checklist_dc_terre',
      projects[0],
    ),
  );

  // Validation input state per document
  const [clientVisaInputs, setClientVisaInputs] = useState<Record<string, string>>({});

  // Legacy technical plan quick form toggle (for Ingénieur / Super Admin)
  const [showLegacyPlans, setShowLegacyPlans] = useState(false);

  // Optional PDF attachment when authoring Plan Unifilaire / Multifilaire & Implantation
  const [attachedPdfFile, setAttachedPdfFile] = useState<File | null>(null);
  const [attachedPdfCategory, setAttachedPdfCategory] = useState<PlanPdfCategory>('unifilaire');
  const [attachedPdfVisibility, setAttachedPdfVisibility] = useState<PlanPdfVisibility>('all_staff');

  const effectiveProjectId = projects.some((p) => p.id === docProjectId)
    ? docProjectId
    : (projects[0]?.id ?? '');
  const activeProject = useMemo(
    () => projects.find((p) => p.id === effectiveProjectId) ?? null,
    [projects, effectiveProjectId],
  );

  useEffect(() => {
    if (initialDocType && canRoleAuthorDocType(roleCodes, user.is_super_admin, initialDocType)) {
      openGeneratorForType(initialDocType);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocType]);

  // Keep selectedDocType valid when role switches (e.g. Super Admin inspection)
  useEffect(() => {
    if (
      authorableTypes.length > 0 &&
      !authorableTypes.some((t) => t.doc_type === selectedDocType)
    ) {
      const next = authorableTypes[0].doc_type;
      setSelectedDocType(next);
      setPayload(defaultPayloadForDocType(next, activeProject));
    }
  }, [authorableTypes, selectedDocType, activeProject]);

  const openGeneratorForType = (docType: CompanyDocType, projectOverride?: Project | null) => {
    const targetProj = projectOverride ?? activeProject;
    const seq = documents.filter((d) => d.doc_type === docType).length + 1;
    const def = DOC_MATRIX_BY_TYPE[docType];
    setSelectedDocType(docType);
    setDocRef(generateReferenceCode(docType, targetProj?.code ?? 'GFN', seq));
    setDocTitle(`${def.title}${targetProj ? ` — ${targetProj.code}` : ''}`);
    setDocVersion('v1.0');
    setPayload(defaultPayloadForDocType(docType, targetProj));
    setGeneratorOpen(true);
    setError(null);
    setSuccess(null);
  };

  // Auto-populate suggested ref/title when generator opens empty
  useEffect(() => {
    if (generatorOpen && !docRef && activeProject) {
      const seq = documents.filter((d) => d.doc_type === selectedDocType).length + 1;
      const def = DOC_MATRIX_BY_TYPE[selectedDocType];
      setDocRef(generateReferenceCode(selectedDocType, activeProject.code, seq));
      setDocTitle(`${def.title} — ${activeProject.code}`);
    }
  }, [generatorOpen, docRef, activeProject, documents, selectedDocType]);

  const handleProjectSwitch = (nextPid: string) => {
    setDocProjectId(nextPid);
    const nextProj = projects.find((p) => p.id === nextPid) ?? null;
    if (nextProj) {
      const seq = documents.filter((d) => d.doc_type === selectedDocType).length + 1;
      const def = DOC_MATRIX_BY_TYPE[selectedDocType];
      setDocRef(generateReferenceCode(selectedDocType, nextProj.code, seq));
      setDocTitle(`${def.title} — ${nextProj.code}`);
      if (selectedDocType === 'bilan_solaire') {
        const nextPayload = defaultPayloadForDocType('bilan_solaire', nextProj);
        setPayload((prev) => ({
          ...prev,
          peak_sun_hours: nextPayload.peak_sun_hours,
          estimated_capex_xaf: nextProj.budget_xaf,
        }));
      }
    }
  };

  const updateSolarSizingField = (field: string, numValue: number) => {
    setPayload((prev) => {
      const daily = field === 'daily_consumption_kwh' ? numValue : Number(prev.daily_consumption_kwh ?? 180);
      const hsp = field === 'peak_sun_hours' ? numValue : Number(prev.peak_sun_hours ?? 4.5);
      const autonomy = field === 'autonomy_days' ? numValue : Number(prev.autonomy_days ?? 1.5);
      const sizing = calculateSolarSizing(daily, hsp, autonomy);
      return {
        ...prev,
        [field]: numValue,
        recommended_pv_kwp: sizing.recommended_pv_kwp,
        recommended_storage_kwh: sizing.recommended_storage_kwh,
      };
    });
  };

  const earthCheckEvaluation = useMemo(() => {
    if (selectedDocType !== 'checklist_dc_terre') return null;
    return evaluateEarthCheck(
      Number(payload.earth_resistance_ohm ?? 0),
      Number(payload.insulation_mohm ?? 0),
      {
        dc_polarity_ok: Boolean(payload.dc_polarity_ok),
        mc4_crimping_ok: Boolean(payload.mc4_crimping_ok),
        surge_arrester_ok: Boolean(payload.surge_arrester_ok),
        cable_labeling_ok: Boolean(payload.cable_labeling_ok),
        ppe_epi_ok: Boolean(payload.ppe_epi_ok),
      },
    );
  }, [selectedDocType, payload]);

  const handleSubmitDocument = async (submitNow: boolean) => {
    setError(null);
    setSuccess(null);
    if (!effectiveProjectId) {
      setError('Aucun chantier disponible dans votre périmètre.');
      return;
    }
    const cleanRef =
      docRef.trim() ||
      generateReferenceCode(
        selectedDocType,
        activeProject?.code ?? 'GFN',
        documents.filter((d) => d.doc_type === selectedDocType).length + 1,
      );
    const cleanTitle = docTitle.trim() || DOC_MATRIX_BY_TYPE[selectedDocType].title;

    if (isOffline) {
      onQueueOfflineDoc({
        client_offline_id: `offdoc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        project_id: effectiveProjectId,
        project_name: activeProject?.name ?? effectiveProjectId,
        doc_type: selectedDocType,
        reference_code: cleanRef,
        title: cleanTitle,
        version: docVersion || 'v1.0',
        payload,
        created_at_offline: new Date().toISOString(),
      });
      setSuccess(
        'Document enregistré localement hors connexion. Il sera transmis automatiquement dès le retour du réseau.',
      );
      return;
    }

    try {
      const created = await apiClient.createDocument({
        project_id: effectiveProjectId,
        doc_type: selectedDocType,
        reference_code: cleanRef,
        title: cleanTitle,
        version: docVersion || 'v1.0',
        payload,
        submit_now: submitNow,
      });

      let pdfAttachedMessage = '';
      if (selectedDocType === 'plan_unifilaire' && attachedPdfFile) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const resStr = typeof reader.result === 'string' ? reader.result : '';
            const idx = resStr.indexOf(',');
            resolve(idx >= 0 ? resStr.slice(idx + 1) : resStr);
          };
          reader.onerror = () => reject(new Error('Impossible de lire le PDF joint.'));
          reader.readAsDataURL(attachedPdfFile);
        });
        await apiClient.uploadCloudPlan({
          project_id: effectiveProjectId,
          document_id: created.id,
          plan_category: attachedPdfCategory,
          reference_code: cleanRef,
          title: cleanTitle,
          version: docVersion || 'v1.0',
          file_name: attachedPdfFile.name,
          mime_type: attachedPdfFile.type || 'application/pdf',
          file_base64: base64,
          visibility: attachedPdfVisibility,
        });
        pdfAttachedMessage = ' Plan PDF déposé dans le Cloud.';
        setAttachedPdfFile(null);
      }

      setSuccess(
        (submitNow
          ? 'Document généré et soumis pour validation finale.'
          : 'Document enregistré en brouillon.') + pdfAttachedMessage,
      );
      setDocRef('');
      setGeneratorOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur lors de la génération du document.');
    }
  };

  const handleDecideDocument = async (doc: SiteDocument, decision: 'validated' | 'rejected') => {
    setError(null);
    setSuccess(null);
    try {
      const visaName = clientVisaInputs[doc.id]?.trim();
      await apiClient.decideDocument(doc.id, {
        decision,
        client_approval_name: visaName || undefined,
      });
      setSuccess(
        decision === 'validated'
          ? `Document ${doc.reference_code} validé et signé dans le journal d'audit.`
          : `Document ${doc.reference_code} renvoyé pour correction.`,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de valider ce document.');
    }
  };

  const handleSyncDocs = async () => {
    setError(null);
    setSuccess(null);
    setSyncing(true);
    try {
      await onSyncOfflineDocs();
      setSuccess('Fiches hors connexion synchronisées avec le serveur.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de synchronisation.');
    } finally {
      setSyncing(false);
    }
  };

  const pendingForMyValidation = useMemo(
    () =>
      documents.filter(
        (d) =>
          d.status === 'submitted' &&
          canRoleValidateDocType(roleCodes, user.is_super_admin, d.doc_type),
      ),
    [documents, roleCodes, user.is_super_admin],
  );

  const filteredDocuments = useMemo(
    () =>
      activeFilter === 'all' ? documents : documents.filter((d) => d.doc_type === activeFilter),
    [documents, activeFilter],
  );

  const currentDocDef = DOC_MATRIX_BY_TYPE[selectedDocType];

  if (!hasMatrixAccess) {
    return (
      <div className="space-y-5 lg:space-y-6">
        <div className="pb-4 border-b border-slate-200">
          <p className="text-xs font-semibold text-emerald-700 tracking-wide">
            DIFFUSION TECHNIQUE · GFN ENERGIES
          </p>
          <h1 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-slate-900">
            Plans Unifilaires, Multifilaires &amp; Implantation (PDF)
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Consultation et téléchargement des plans PDF mis à disposition par les Ingénieurs et Chefs de chantier.
          </p>
        </div>

        <CloudPlansLibrary
          user={user}
          projects={projects}
          files={cloudFiles}
          storageStatus={cloudStatus}
          onRefresh={onRefresh}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <p className="text-xs font-semibold text-emerald-700 tracking-wide">
            SYNTHÈSE DE TRANSMISSION · GFN ENERGIES
          </p>
          <h1 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-slate-900">
            Matrice Récapitulative des Documents
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Génération guidée, check-lists terrain et circuit de validation officielle par rôle.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isFieldCompactRole && (
            <button
              type="button"
              onClick={onToggleOffline}
              className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 whitespace-nowrap ${
                isOffline
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isOffline ? <CloudOff className="h-4 w-4" /> : <Wifi className="h-4 w-4 text-emerald-600" />}
              <span>{isOffline ? 'Hors ligne actif' : 'Simuler Hors ligne'}</span>
            </button>
          )}
          {offlineDocQueue.length > 0 && !isOffline && (
            <button
              type="button"
              onClick={handleSyncDocs}
              disabled={syncing}
              className="min-h-[42px] px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Sync fiches ({offlineDocQueue.length})</span>
            </button>
          )}
          {authorableTypes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (generatorOpen) {
                  setGeneratorOpen(false);
                } else {
                  openGeneratorForType(selectedDocType);
                }
              }}
              className="min-h-[42px] px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>{generatorOpen ? 'Masquer le formulaire' : 'Nouveau document'}</span>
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

      {/* Offline Document Queue */}
      {offlineDocQueue.length > 0 && (
        <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-bold text-amber-950">
              Fiches techniques en attente hors connexion ({offlineDocQueue.length})
            </p>
            {!isOffline && (
              <button
                type="button"
                onClick={handleSyncDocs}
                disabled={syncing}
                className="px-3 py-1.5 bg-amber-700 text-white text-xs font-semibold rounded-lg"
              >
                Synchroniser
              </button>
            )}
          </div>
          <div className="divide-y divide-amber-200/70 text-xs">
            {offlineDocQueue.map((d) => (
              <div key={d.client_offline_id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-900 truncate">
                  {d.reference_code} · {d.title}
                </span>
                <span className="font-mono text-amber-900 shrink-0">Local</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Role Validation Queue (DG / Chef de Chantier / Ingénieur) */}
      {pendingForMyValidation.length > 0 && (
        <section
          data-testid="documents-validation-queue"
          className="bg-white border border-amber-200 rounded-xl overflow-hidden"
        >
          <div className="px-4 sm:px-6 py-3.5 bg-amber-50/70 border-b border-amber-200/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0" />
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                À valider pour votre rôle ({pendingForMyValidation.length})
              </h2>
            </div>
            <span className="text-xs text-slate-600 hidden sm:inline">
              Circuit officiel GFN ENERGIES
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {pendingForMyValidation.map((doc) => {
              const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
              return (
                <div
                  key={doc.id}
                  className="p-4 sm:px-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900">{doc.reference_code}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{def.title}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.project_name}</span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 truncate">{doc.title}</p>
                    <p className="text-xs text-slate-500">
                      Rédigé par {doc.author_name} ({def.primary_author_label}) · Valideur attendu :{' '}
                      <strong className="text-slate-700">{def.final_validator_label}</strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {def.includes_client_validation && (
                      <input
                        type="text"
                        aria-label={`Visa client pour ${doc.reference_code}`}
                        placeholder="Nom visa Client / ENEO"
                        value={clientVisaInputs[doc.id] ?? doc.client_approval_name ?? ''}
                        onChange={(e) =>
                          setClientVisaInputs((prev) => ({ ...prev, [doc.id]: e.target.value }))
                        }
                        className="min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg w-44"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(doc)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Aperçu</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDecideDocument(doc, 'validated')}
                      className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Valider</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDecideDocument(doc, 'rejected')}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-lg inline-flex items-center gap-1"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Refuser</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Cloud PDF Library (Plans Unifilaires, Multifilaires & Implantation) */}
      <CloudPlansLibrary
        user={user}
        projects={projects}
        files={cloudFiles}
        storageStatus={cloudStatus}
        onRefresh={onRefresh}
      />

      {/* Guided Document Generator Form (shown upfront for field roles or when opened) */}
      {generatorOpen && authorableTypes.length > 0 && (
        <section
          data-testid="document-generator-form"
          className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <p className="text-xs font-semibold text-amber-700">
                Assistant de création · {currentDocDef.field_usage}
              </p>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                {currentDocDef.title}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{currentDocDef.helper_summary}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {authorableTypes.map((t) => (
                <button
                  key={t.doc_type}
                  type="button"
                  onClick={() => openGeneratorForType(t.doc_type)}
                  className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    selectedDocType === t.doc_type
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t.short_label}
                </button>
              ))}
            </div>
          </div>

          {projects.length === 0 ? (
            <p className="text-sm text-slate-600">
              Aucun chantier attribué à votre profil pour rédiger ce document.
            </p>
          ) : (
            <div className="space-y-4">
              {/* Project & Document Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="doc-proj" className="block text-xs font-medium text-slate-700 mb-1">
                    Chantier concerné
                  </label>
                  <select
                    id="doc-proj"
                    value={effectiveProjectId}
                    onChange={(e) => handleProjectSwitch(e.target.value)}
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
                  <label htmlFor="doc-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    Référence auto
                  </label>
                  <input
                    id="doc-ref"
                    value={docRef}
                    onChange={(e) => setDocRef(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label htmlFor="doc-ver" className="block text-xs font-medium text-slate-700 mb-1">
                    Version
                  </label>
                  <input
                    id="doc-ver"
                    value={docVersion}
                    onChange={(e) => setDocVersion(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="doc-title" className="block text-xs font-medium text-slate-700 mb-1">
                  Intitulé du document
                </label>
                <input
                  id="doc-title"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>

              {/* Specialized Guided Fields per Document Type */}
              {selectedDocType === 'plan_unifilaire' && (
                <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label htmlFor="uni-arch" className="block text-xs font-medium text-slate-700 mb-1">
                      Architecture système
                    </label>
                    <select
                      id="uni-arch"
                      value={String(payload.system_type ?? 'Autoconsommation Hybride')}
                      onChange={(e) => setPayload((p) => ({ ...p, system_type: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="Autoconsommation Hybride">Autoconsommation Hybride</option>
                      <option value="Injection Réseau ENEO">Injection Réseau ENEO</option>
                      <option value="Micro-réseau Isolé">Micro-réseau Isolé</option>
                      <option value="Back-up Triphasé">Back-up Triphasé</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="uni-kwc" className="block text-xs font-medium text-slate-700 mb-1">
                      Puissance installée (kWc)
                    </label>
                    <input
                      id="uni-kwc"
                      type="number"
                      min={1}
                      value={Number(payload.installed_power_kwp ?? 0)}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, installed_power_kwp: Number(e.target.value) }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label htmlFor="uni-str" className="block text-xs font-medium text-slate-700 mb-1">
                      Configuration strings PV
                    </label>
                    <input
                      id="uni-str"
                      value={String(payload.strings_config ?? '')}
                      onChange={(e) => setPayload((p) => ({ ...p, strings_config: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label htmlFor="uni-inv" className="block text-xs font-medium text-slate-700 mb-1">
                      Onduleurs / Conversion
                    </label>
                    <input
                      id="uni-inv"
                      value={String(payload.inverter_model ?? '')}
                      onChange={(e) => setPayload((p) => ({ ...p, inverter_model: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label htmlFor="uni-prot" className="block text-xs font-medium text-slate-700 mb-1">
                      Protections AC / DC
                    </label>
                    <input
                      id="uni-prot"
                      value={String(payload.protection_ac_dc ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, protection_ac_dc: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="uni-terre" className="block text-xs font-medium text-slate-700 mb-1">
                        Schéma de terre
                      </label>
                      <select
                        id="uni-terre"
                        value={String(payload.earthing_scheme ?? 'TT')}
                        onChange={(e) => setPayload((p) => ({ ...p, earthing_scheme: e.target.value }))}
                        className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                      >
                        <option value="TT">TT</option>
                        <option value="TN-S">TN-S</option>
                        <option value="IT">IT</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="uni-eneo" className="block text-xs font-medium text-slate-700 mb-1">
                        Réf. Client / ENEO
                      </label>
                      <input
                        id="uni-eneo"
                        value={String(payload.eneo_client_ref ?? '')}
                        onChange={(e) => setPayload((p) => ({ ...p, eneo_client_ref: e.target.value }))}
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="uni-notes" className="block text-xs font-medium text-slate-700 mb-1">
                      Consignes d&apos;implantation sur site
                    </label>
                    <input
                      id="uni-notes"
                      value={String(payload.implantation_notes ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, implantation_notes: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  {!isOffline && cloudStatus?.can_upload && (
                    <div className="sm:col-span-2 p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                      <p className="text-xs font-semibold text-slate-800">
                        Joindre le fichier PDF au coffre Cloud (optionnel · diffusé à l&apos;équipe)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          aria-label="Catégorie du plan PDF joint"
                          value={attachedPdfCategory}
                          onChange={(e) => setAttachedPdfCategory(e.target.value as PlanPdfCategory)}
                          className="min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="unifilaire">Plan Unifilaire</option>
                          <option value="multifilaire">Plan Multifilaire</option>
                          <option value="implantation">Plan d&apos;Implantation</option>
                        </select>
                        <select
                          aria-label="Visibilité du plan PDF joint"
                          value={attachedPdfVisibility}
                          onChange={(e) => setAttachedPdfVisibility(e.target.value as PlanPdfVisibility)}
                          className="min-h-[40px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="all_staff">Tout le personnel GFN</option>
                          <option value="assigned_projects">Chantier affecté uniquement</option>
                        </select>
                        <input
                          type="file"
                          aria-label="Fichier PDF du plan à joindre"
                          accept="application/pdf,.pdf"
                          onChange={(e) => setAttachedPdfFile(e.target.files?.[0] ?? null)}
                          className="min-h-[40px] px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {selectedDocType === 'bilan_solaire' && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Irradiation zone :</span>
                    {HSP_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => updateSolarSizingField('peak_sun_hours', preset.value)}
                        className={`min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-lg border ${
                          Number(payload.peak_sun_hours) === preset.value
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor="bil-kwh" className="block text-xs font-medium text-slate-700 mb-1">
                        Besoin (kWh/jour)
                      </label>
                      <input
                        id="bil-kwh"
                        type="number"
                        min={1}
                        value={Number(payload.daily_consumption_kwh ?? 0)}
                        onChange={(e) =>
                          updateSolarSizingField('daily_consumption_kwh', Number(e.target.value))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="bil-hsp" className="block text-xs font-medium text-slate-700 mb-1">
                        HSP (h/jour)
                      </label>
                      <input
                        id="bil-hsp"
                        type="number"
                        step="0.1"
                        min={1}
                        value={Number(payload.peak_sun_hours ?? 4.5)}
                        onChange={(e) =>
                          updateSolarSizingField('peak_sun_hours', Number(e.target.value))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="bil-aut" className="block text-xs font-medium text-slate-700 mb-1">
                        Autonomie (jours)
                      </label>
                      <input
                        id="bil-aut"
                        type="number"
                        step="0.5"
                        min={0.5}
                        value={Number(payload.autonomy_days ?? 1.5)}
                        onChange={(e) =>
                          updateSolarSizingField('autonomy_days', Number(e.target.value))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="bil-capex" className="block text-xs font-medium text-slate-700 mb-1">
                        Budget estimatif (XAF)
                      </label>
                      <input
                        id="bil-capex"
                        type="number"
                        min={0}
                        value={Number(payload.estimated_capex_xaf ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, estimated_capex_xaf: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>

                  {/* Live Calculated Sizing Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-900 text-white rounded-xl p-4">
                    <div>
                      <p className="text-xs text-slate-400">Champ PV recommandé</p>
                      <p className="mt-1 font-mono text-xl font-bold text-amber-400 tabular-nums">
                        {String(payload.recommended_pv_kwp ?? 0)} kWc
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">Parc batteries conseillé</p>
                      <p className="mt-1 font-mono text-xl font-bold text-emerald-400 tabular-nums">
                        {String(payload.recommended_storage_kwh ?? 0)} kWh
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">CAPEX estimé</p>
                      <p className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
                        {formatXAF(Number(payload.estimated_capex_xaf ?? 0))}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {selectedDocType === 'checklist_dc_terre' && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="chk-earth" className="block text-xs font-medium text-slate-700 mb-1">
                        Prise de terre (Ω · Seuil ≤ 10 Ω)
                      </label>
                      <input
                        id="chk-earth"
                        type="number"
                        step="0.1"
                        min={0}
                        value={Number(payload.earth_resistance_ohm ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, earth_resistance_ohm: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="chk-voc" className="block text-xs font-medium text-slate-700 mb-1">
                        Tension Voc mesurée (V DC)
                      </label>
                      <input
                        id="chk-voc"
                        type="number"
                        min={0}
                        value={Number(payload.voc_measured_v ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, voc_measured_v: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="chk-ins" className="block text-xs font-medium text-slate-700 mb-1">
                        Isolement DC (MΩ · Seuil ≥ 1 MΩ)
                      </label>
                      <input
                        id="chk-ins"
                        type="number"
                        min={0}
                        value={Number(payload.insulation_mohm ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, insulation_mohm: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>

                  {/* Live Norm Verdict */}
                  {earthCheckEvaluation && (
                    <div
                      className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                        earthCheckEvaluation.overall_conform
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold">
                        {earthCheckEvaluation.overall_conform ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                        )}
                        <span>
                          {earthCheckEvaluation.overall_conform
                            ? 'Contrôles conformes aux normes électriques terrain'
                            : 'Attention : un seuil de mesure ou un point de contrôle est non conforme'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Thumb-Friendly Touch Checklist Switches */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[
                      { key: 'dc_polarity_ok', label: 'Polarité DC (+/-) vérifiée avant raccordement' },
                      { key: 'mc4_crimping_ok', label: 'Sertissage MC4 & étanchéité presse-étoupes' },
                      { key: 'surge_arrester_ok', label: 'Parafoudres DC/AC raccordés à la terre' },
                      { key: 'cable_labeling_ok', label: 'Repérage strings & sectionneurs DC' },
                      { key: 'ppe_epi_ok', label: 'Port des EPI isolés & consignation respectés' },
                    ].map((item) => {
                      const checked = Boolean(payload[item.key]);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={checked}
                          onClick={() => setPayload((p) => ({ ...p, [item.key]: !checked }))}
                          className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                            checked
                              ? 'bg-emerald-50/70 border-emerald-300 text-slate-900'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <span className="text-xs sm:text-sm font-medium">{item.label}</span>
                          <span
                            className={`text-xs font-semibold shrink-0 ${
                              checked ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {checked ? 'OK' : 'Non'}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label htmlFor="chk-obs" className="block text-xs font-medium text-slate-700 mb-1">
                      Observations terrain
                    </label>
                    <input
                      id="chk-obs"
                      value={String(payload.field_observations ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, field_observations: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}

              {selectedDocType === 'pv_reception' && (
                <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label htmlFor="pvr-type" className="block text-xs font-medium text-slate-700 mb-1">
                      Type de réception
                    </label>
                    <select
                      id="pvr-type"
                      value={String(payload.reception_type ?? 'Réception Provisoire')}
                      onChange={(e) => setPayload((p) => ({ ...p, reception_type: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="Réception Provisoire">Réception Provisoire</option>
                      <option value="Réception Définitive">Réception Définitive</option>
                      <option value="Réception avec Réserves">Réception avec Réserves</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pvr-kw" className="block text-xs font-medium text-slate-700 mb-1">
                        Charge testée (kW)
                      </label>
                      <input
                        id="pvr-kw"
                        type="number"
                        min={0}
                        value={Number(payload.load_test_kw ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, load_test_kw: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                    <div>
                      <label htmlFor="pvr-ms" className="block text-xs font-medium text-slate-700 mb-1">
                        Basculement (ms)
                      </label>
                      <input
                        id="pvr-ms"
                        type="number"
                        min={0}
                        value={Number(payload.switchover_test_ms ?? 0)}
                        onChange={(e) =>
                          setPayload((p) => ({ ...p, switchover_test_ms: Number(e.target.value) }))
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="pvr-cli" className="block text-xs font-medium text-slate-700 mb-1">
                      Représentant Client présent
                    </label>
                    <input
                      id="pvr-cli"
                      value={String(payload.client_representative ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, client_representative: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      aria-pressed={Boolean(payload.grid_sync_ok)}
                      onClick={() => setPayload((p) => ({ ...p, grid_sync_ok: !p.grid_sync_ok }))}
                      className={`flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl border ${
                        payload.grid_sync_ok
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      Synchro réseau : {payload.grid_sync_ok ? 'OK' : 'Non'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={Boolean(payload.client_signed)}
                      onClick={() => setPayload((p) => ({ ...p, client_signed: !p.client_signed }))}
                      className={`flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl border ${
                        payload.client_signed
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      Visa Client : {payload.client_signed ? 'Signé' : 'À signer'}
                    </button>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="pvr-res" className="block text-xs font-medium text-slate-700 mb-1">
                      Réserves ou remarques de clôture
                    </label>
                    <input
                      id="pvr-res"
                      value={String(payload.reserves ?? '')}
                      onChange={(e) => setPayload((p) => ({ ...p, reserves: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}

              {selectedDocType === 'doe' && (
                <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label htmlFor="doe-plan" className="block text-xs font-medium text-slate-700 mb-1">
                      Plan de récolement associé
                    </label>
                    <input
                      id="doe-plan"
                      value={String(payload.included_plan_ref ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, included_plan_ref: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label htmlFor="doe-war" className="block text-xs font-medium text-slate-700 mb-1">
                      Durée garantie GFN (mois)
                    </label>
                    <input
                      id="doe-war"
                      type="number"
                      min={1}
                      value={Number(payload.warranty_months ?? 24)}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, warranty_months: Number(e.target.value) }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="doe-sn" className="block text-xs font-medium text-slate-700 mb-1">
                      Numéros de série onduleurs, batteries & modules
                    </label>
                    <input
                      id="doe-sn"
                      value={String(payload.serial_numbers_summary ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, serial_numbers_summary: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="doe-sav" className="block text-xs font-medium text-slate-700 mb-1">
                      Programme d'archivage & SAV GFN
                    </label>
                    <input
                      id="doe-sav"
                      value={String(payload.sav_maintenance_plan ?? '')}
                      onChange={(e) =>
                        setPayload((p) => ({ ...p, sav_maintenance_plan: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:justify-end gap-2.5 pt-2">
                {!isOffline && (
                  <button
                    type="button"
                    onClick={() => handleSubmitDocument(false)}
                    className="min-h-[44px] px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl"
                  >
                    Enregistrer brouillon
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSubmitDocument(true)}
                  className="min-h-[44px] px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl inline-flex items-center justify-center gap-2"
                >
                  <ClipboardCheck className="h-4 w-4" />
                  <span>
                    {isOffline
                      ? 'Enregistrer hors connexion'
                      : `Générer & Soumettre (${currentDocDef.final_validator_label})`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Official Company Document Matrix (Desktop Table + Compact Mobile Cards) */}
      <section data-testid="company-document-matrix" className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
            Matrice officielle des 5 documents société
          </h2>
          <span className="text-xs text-slate-500">{documents.length} fiche(s) active(s)</span>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-900 text-white text-xs font-semibold">
                <th className="py-3 px-4">Type de Document</th>
                <th className="py-3 px-4">Domaine</th>
                <th className="py-3 px-4">Rédacteur Principal</th>
                <th className="py-3 px-4">Valideur Final</th>
                <th className="py-3 px-4">Utilisation Terrain</th>
                <th className="py-3 px-4 text-right">Dossiers & Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {COMPANY_DOCUMENT_MATRIX.map((row) => {
                const count = documents.filter((d) => d.doc_type === row.doc_type).length;
                const canAuthor = canRoleAuthorDocType(roleCodes, user.is_super_admin, row.doc_type);
                return (
                  <tr key={row.doc_type} className="hover:bg-slate-50/80">
                    <td className="py-3.5 px-4 font-semibold text-slate-900">{row.title}</td>
                    <td className={`py-3.5 px-4 text-xs ${row.domain === 'Solaire PV' ? 'text-emerald-700 font-semibold' : 'text-slate-600'}`}>
                      {row.domain}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">{row.primary_author_label}</td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">{row.final_validator_label}</td>
                    <td className={`py-3.5 px-4 text-xs ${USAGE_TEXT_CLASSES[row.usage_tone]}`}>
                      {row.field_usage}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveFilter(row.doc_type)}
                          className="text-xs font-mono text-slate-500 hover:text-slate-900 tabular-nums"
                        >
                          {count} fiche(s)
                        </button>
                        {canAuthor && (
                          <button
                            type="button"
                            onClick={() => openGeneratorForType(row.doc_type)}
                            className="px-3 py-1.5 text-xs font-semibold text-amber-800 border border-amber-200 bg-amber-50 hover:bg-amber-100 rounded-lg"
                          >
                            Générer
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

        {/* Mobile Compact Cards */}
        <div className="md:hidden divide-y divide-slate-100">
          {COMPANY_DOCUMENT_MATRIX.map((row) => {
            const count = documents.filter((d) => d.doc_type === row.doc_type).length;
            const canAuthor = canRoleAuthorDocType(roleCodes, user.is_super_admin, row.doc_type);
            return (
              <div key={row.doc_type} className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{row.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    <span className={USAGE_TEXT_CLASSES[row.usage_tone]}>{row.field_usage}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{row.primary_author_label}</span>
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Valideur : {row.final_validator_label} · {count} fiche(s)
                  </p>
                </div>
                {canAuthor ? (
                  <button
                    type="button"
                    onClick={() => openGeneratorForType(row.doc_type)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shrink-0"
                  >
                    Remplir
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveFilter(row.doc_type)}
                    className="min-h-[44px] px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl shrink-0"
                  >
                    Voir ({count})
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Documents List */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
            Dossiers & fiches générées ({filteredDocuments.length})
          </h2>
          <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                activeFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              Tous
            </button>
            {COMPANY_DOCUMENT_MATRIX.map((m) => (
              <button
                key={m.doc_type}
                type="button"
                onClick={() => setActiveFilter(m.doc_type)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                  activeFilter === m.doc_type
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {m.short_label}
              </button>
            ))}
          </div>
        </div>

        {filteredDocuments.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Aucun document trouvé dans cette catégorie pour votre périmètre.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredDocuments.map((doc) => {
              const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
              const canValidate =
                doc.status === 'submitted' &&
                canRoleValidateDocType(roleCodes, user.is_super_admin, doc.doc_type);
              return (
                <div
                  key={doc.id}
                  className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900">{doc.reference_code}</span>
                      <span aria-hidden="true">·</span>
                      <span className={USAGE_TEXT_CLASSES[def.usage_tone]}>{def.short_label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.project_name}</span>
                      {doc.synced_from_offline && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-medium">Hors ligne</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900">{doc.title}</p>
                    <p className="text-xs text-slate-500">
                      Rédacteur : {doc.author_name} · Maj {formatDoualaDateTime(doc.updated_at)}
                      {doc.validator_name ? ` · Visa : ${doc.validator_name}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <WorkflowStatusText status={doc.status} />
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(doc)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-800 border border-slate-300 bg-white hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Aperçu / PDF</span>
                    </button>
                    {canValidate && (
                      <button
                        type="button"
                        onClick={() => handleDecideDocument(doc, 'validated')}
                        className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Valider</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Legacy Technical Plans Archive (cleanly accessible without cluttering mobile technicians) */}
      {plans.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowLegacyPlans((v) => !v)}
            className="w-full px-4 sm:px-6 py-3.5 flex items-center justify-between text-left hover:bg-slate-50"
          >
            <div className="flex items-center gap-2">
              <Sun className="h-4 w-4 text-amber-600" />
              <span className="font-display text-sm font-bold text-slate-900">
                Plans électriques de référence ({plans.length})
              </span>
            </div>
            <span className="text-xs font-semibold text-amber-700">
              {showLegacyPlans ? 'Masquer' : 'Afficher'}
            </span>
          </button>
          {showLegacyPlans && (
            <div className="border-t border-slate-200 divide-y divide-slate-100">
              {plans.map((pl) => (
                <div key={pl.id} className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      <span className="font-mono">{pl.reference_code}</span> · {pl.title}
                    </p>
                    <p className="text-slate-500">
                      {pl.project_name} · {pl.version} · {pl.author_name}
                    </p>
                  </div>
                  <WorkflowStatusText status={pl.status} />
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {previewDoc && (
        <DocumentPrintSheet document={previewDoc} onClose={() => setPreviewDoc(null)} />
      )}
    </div>
  );
}
