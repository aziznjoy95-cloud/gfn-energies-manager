import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AuthenticatedSessionUser,
  CloudPlanFile,
  CloudStorageStatus,
  PlanPdfCategory,
  PlanPdfVisibility,
  Project,
} from '../shared/types';
import { formatDoualaDateTime } from '../shared/types';
import { apiClient, ApiError } from '../lib/api';
import { downloadBlobFile } from '../lib/downloadBlob';

interface CloudPlansLibraryProps {
  user: AuthenticatedSessionUser;
  projects: Project[];
  files: CloudPlanFile[];
  storageStatus: CloudStorageStatus | null;
  onRefresh: () => Promise<void>;
}

const CATEGORY_LABELS: Record<PlanPdfCategory, string> = {
  unifilaire: 'Plan Unifilaire',
  multifilaire: 'Plan Multifilaire',
  implantation: "Plan d'Implantation",
};

const CATEGORY_SHORT_PREFIX: Record<PlanPdfCategory, string> = {
  unifilaire: 'UNI',
  multifilaire: 'MUL',
  implantation: 'IMP',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Impossible de lire le fichier PDF sélectionné.'));
    reader.readAsDataURL(file);
  });
}

export function CloudPlansLibrary({
  user,
  projects,
  files,
  storageStatus,
  onRefresh,
}: CloudPlansLibraryProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | PlanPdfCategory>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [uploadOpen, setUploadOpen] = useState(false);

  const [uploadProjectId, setUploadProjectId] = useState<string>(projects[0]?.id ?? '');
  const [uploadCategory, setUploadCategory] = useState<PlanPdfCategory>('unifilaire');
  const [uploadRef, setUploadRef] = useState<string>('');
  const [uploadTitle, setUploadTitle] = useState<string>('');
  const [uploadVersion, setUploadVersion] = useState<string>('v1.0');
  const [uploadVisibility, setUploadVisibility] = useState<PlanPdfVisibility>('all_staff');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);

  const [previewFile, setPreviewFile] = useState<{ file: CloudPlanFile; blobUrl: string } | null>(null);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<CloudPlanFile | null>(null);

  const effectiveUploadProjectId = projects.some((p) => p.id === uploadProjectId)
    ? uploadProjectId
    : (projects[0]?.id ?? '');

  // Clean up object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (previewFile?.blobUrl) {
        URL.revokeObjectURL(previewFile.blobUrl);
      }
    };
  }, [previewFile]);

  const projectOptionsForFilter = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, `${p.code} — ${p.name}`);
    }
    for (const f of files) {
      if (!map.has(f.project_id)) {
        map.set(f.project_id, `${f.project_code ?? ''} — ${f.project_name ?? f.project_id}`.trim());
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [projects, files]);

  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      if (categoryFilter !== 'all' && f.plan_category !== categoryFilter) return false;
      if (projectFilter !== 'all' && f.project_id !== projectFilter) return false;
      return true;
    });
  }, [files, categoryFilter, projectFilter]);

  const canUpload = Boolean(storageStatus?.can_upload);
  const maxFileMb = storageStatus?.max_file_mb ?? 15;

  const canDeleteFile = (file: CloudPlanFile): boolean => {
    if (!canUpload) return false;
    if (user.is_super_admin) return true;
    return user.assigned_project_ids.includes(file.project_id) || file.uploaded_by === user.id;
  };

  const handleOpenUpload = () => {
    setError(null);
    setSuccess(null);
    if (!uploadOpen && !uploadRef) {
      const targetProj = projects.find((p) => p.id === effectiveUploadProjectId) ?? projects[0];
      const shortProj = (targetProj?.code ?? 'GFN').replace(/[^A-Z0-9]/gi, '').slice(0, 8).toUpperCase();
      const seq = String(files.length + 1).padStart(3, '0');
      setUploadRef(`GFN-${CATEGORY_SHORT_PREFIX[uploadCategory]}-${shortProj}-${seq}`);
      setUploadTitle(`${CATEGORY_LABELS[uploadCategory]}${targetProj ? ` — ${targetProj.name}` : ''}`);
    }
    setUploadOpen((v) => !v);
  };

  const handleCategoryChange = (nextCat: PlanPdfCategory) => {
    setUploadCategory(nextCat);
    const targetProj = projects.find((p) => p.id === effectiveUploadProjectId) ?? projects[0];
    const shortProj = (targetProj?.code ?? 'GFN').replace(/[^A-Z0-9]/gi, '').slice(0, 8).toUpperCase();
    const seq = String(files.length + 1).padStart(3, '0');
    setUploadRef(`GFN-${CATEGORY_SHORT_PREFIX[nextCat]}-${shortProj}-${seq}`);
    setUploadTitle(`${CATEGORY_LABELS[nextCat]}${targetProj ? ` — ${targetProj.name}` : ''}`);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Seuls les fichiers PDF (.pdf) sont acceptés dans la bibliothèque des plans.');
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    if (file.size > maxFileMb * 1024 * 1024) {
      setError(`Le fichier dépasse la limite autorisée de ${maxFileMb} Mo.`);
      e.target.value = '';
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!effectiveUploadProjectId) {
      setError('Aucun chantier attribué pour déposer un plan PDF.');
      return;
    }
    if (!selectedFile) {
      setError('Veuillez sélectionner un fichier PDF à déposer.');
      return;
    }
    if (!uploadRef.trim() || !uploadTitle.trim()) {
      setError('Référence et intitulé du plan requis.');
      return;
    }

    setUploading(true);
    try {
      const base64 = await fileToBase64(selectedFile);
      await apiClient.uploadCloudPlan({
        project_id: effectiveUploadProjectId,
        plan_category: uploadCategory,
        reference_code: uploadRef.trim().toUpperCase(),
        title: uploadTitle.trim(),
        version: uploadVersion.trim() || 'v1.0',
        file_name: selectedFile.name,
        mime_type: selectedFile.type || 'application/pdf',
        file_base64: base64,
        visibility: uploadVisibility,
      });
      setSuccess(
        uploadVisibility === 'all_staff'
          ? 'Plan PDF déposé dans le cloud et mis à disposition de toute l’équipe.'
          : 'Plan PDF déposé dans le cloud pour l’équipe du chantier.',
      );
      setSelectedFile(null);
      setUploadRef('');
      setUploadTitle('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur lors de l’envoi du plan PDF.');
    } finally {
      setUploading(false);
    }
  };

  const handlePreviewPdf = async (file: CloudPlanFile) => {
    setError(null);
    setBusyFileId(file.id);
    try {
      const blob = await apiClient.fetchCloudPlanBlob(file.id, false);
      const blobUrl = URL.createObjectURL(blob);
      setPreviewFile((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { file, blobUrl };
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible d’ouvrir cet aperçu PDF.');
    } finally {
      setBusyFileId(null);
    }
  };

  const handleDownloadPdf = async (file: CloudPlanFile) => {
    setError(null);
    setSuccess(null);
    setBusyFileId(file.id);
    try {
      const blob = await apiClient.fetchCloudPlanBlob(file.id, true);
      downloadBlobFile(blob, file.file_name);
      setSuccess(`Téléchargement du plan PDF ${file.file_name} lancé.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de télécharger ce PDF.');
    } finally {
      setBusyFileId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteFile) return;
    setError(null);
    setSuccess(null);
    setBusyFileId(confirmDeleteFile.id);
    try {
      await apiClient.deleteCloudPlan(confirmDeleteFile.id);
      setSuccess(`Plan PDF ${confirmDeleteFile.reference_code} supprimé du stockage cloud.`);
      setConfirmDeleteFile(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur lors de la suppression du plan PDF.');
    } finally {
      setBusyFileId(null);
    }
  };

  return (
    <section
      data-testid="cloud-plans-library"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
    >
      {/* Top Bar */}
      <div className="p-4 sm:px-6 sm:py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-emerald-700 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
              Bibliothèque Cloud des Plans PDF ({filteredFiles.length})
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Plans unifilaires, multifilaires et d&apos;implantation partagés par les Ingénieurs et Chefs de chantier ·{' '}
            <span className="font-medium text-slate-800">
              {storageStatus?.storage_mode === 's3_compatible'
                ? `Bucket Cloud S3/R2 actif (${storageStatus.bucket_label})`
                : `Coffre Cloud prêt (${storageStatus?.bucket_label ?? 'gfn-vault'} · S3/R2 configurable)`}
            </span>
          </p>
        </div>

        {canUpload && (
          <button
            type="button"
            data-testid="toggle-upload-cloud-plan"
            onClick={handleOpenUpload}
            className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4" />
            <span>{uploadOpen ? 'Fermer le dépôt' : 'Déposer un plan PDF'}</span>
          </button>
        )}
      </div>

      {/* Feedback */}
      {(error || success) && (
        <div className="px-4 sm:px-6 pt-4 space-y-2">
          {error && (
            <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs sm:text-sm text-red-800">
              {error}
            </div>
          )}
          {success && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs sm:text-sm text-emerald-800">
              {success}
            </div>
          )}
        </div>
      )}

      {/* Upload Form (Ingénieur / Chef de chantier / Super Admin) */}
      {uploadOpen && canUpload && (
        <form
          onSubmit={handleUploadSubmit}
          data-testid="cloud-plan-upload-form"
          className="p-4 sm:p-6 bg-slate-50 border-b border-slate-200 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="cloud-proj" className="block text-xs font-medium text-slate-700 mb-1">
                Chantier concerné
              </label>
              <select
                id="cloud-proj"
                value={effectiveUploadProjectId}
                onChange={(e) => setUploadProjectId(e.target.value)}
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
              <label htmlFor="cloud-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Type de plan PDF
              </label>
              <select
                id="cloud-cat"
                value={uploadCategory}
                onChange={(e) => handleCategoryChange(e.target.value as PlanPdfCategory)}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <option value="unifilaire">Plan Unifilaire</option>
                <option value="multifilaire">Plan Multifilaire</option>
                <option value="implantation">Plan d&apos;Implantation</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="cloud-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  Référence
                </label>
                <input
                  id="cloud-ref"
                  value={uploadRef}
                  onChange={(e) => setUploadRef(e.target.value)}
                  required
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white"
                />
              </div>
              <div>
                <label htmlFor="cloud-ver" className="block text-xs font-medium text-slate-700 mb-1">
                  Indice / Ver.
                </label>
                <input
                  id="cloud-ver"
                  value={uploadVersion}
                  onChange={(e) => setUploadVersion(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl bg-white"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cloud-title" className="block text-xs font-medium text-slate-700 mb-1">
                Intitulé du plan
              </label>
              <input
                id="cloud-title"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                required
                placeholder="Ex : Schéma multifilaire TGBT + onduleurs 30 kVA"
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              />
            </div>

            <div>
              <label htmlFor="cloud-pdf-input" className="block text-xs font-medium text-slate-700 mb-1">
                Fichier PDF (max {maxFileMb} Mo)
              </label>
              <input
                ref={fileInputRef}
                id="cloud-pdf-input"
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileInputChange}
                className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-amber-50 file:text-amber-800"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={uploadVisibility === 'all_staff'}
                onChange={(e) =>
                  setUploadVisibility(e.target.checked ? 'all_staff' : 'assigned_projects')
                }
                className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Diffuser à tout le personnel GFN (tous rôles confondus)</span>
            </label>

            <button
              type="submit"
              disabled={uploading || projects.length === 0}
              className="min-h-[44px] px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2"
            >
              <Upload className="h-4 w-4" />
              <span>{uploading ? 'Transfert cloud en cours...' : 'Publier le PDF dans le Cloud'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter Strip */}
      <div className="px-4 sm:px-6 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Tous' },
              { id: 'unifilaire', label: 'Unifilaire' },
              { id: 'multifilaire', label: 'Multifilaire' },
              { id: 'implantation', label: 'Implantation' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                categoryFilter === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {projectOptionsForFilter.length > 0 && (
          <select
            aria-label="Filtrer les plans PDF par chantier"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 sm:max-w-[260px]"
          >
            <option value="all">Tous les chantiers</option>
            {projectOptionsForFilter.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Files List */}
      {filteredFiles.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <FolderOpen className="h-7 w-7 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600">
            Aucun plan PDF disponible pour ce filtre.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filteredFiles.map((file) => {
            const busy = busyFileId === file.id;
            return (
              <div
                key={file.id}
                data-testid={`cloud-plan-row-${file.reference_code}`}
                className="p-4 sm:px-6 flex flex-col md:flex-row md:items-center md:justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                      <FileText className="h-3.5 w-3.5" />
                      {CATEGORY_LABELS[file.plan_category]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {file.reference_code} ({file.version})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{file.project_name ?? file.project_id}</span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900 truncate">{file.title}</p>

                  <p className="text-xs text-slate-500">
                    {file.file_name} ({formatBytes(file.file_size_bytes)}) · Déposé par{' '}
                    <span className="font-medium text-slate-700">{file.uploader_name}</span> (
                    {file.uploader_role_name}) · {formatDoualaDateTime(file.created_at)} ·{' '}
                    <span className="font-medium text-slate-700">
                      {file.visibility === 'all_staff' ? 'Diffusé à tous' : 'Chantier uniquement'}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handlePreviewPdf(file)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-slate-800 border border-slate-300 bg-white hover:bg-slate-100 rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Eye className="h-4 w-4" />
                    <span>Aperçu PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDownloadPdf(file)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl inline-flex items-center gap-1.5"
                  >
                    <Download className="h-4 w-4" />
                    <span>Télécharger</span>
                  </button>
                  {canDeleteFile(file) && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Supprimer ${file.reference_code}`}
                      onClick={() => setConfirmDeleteFile(file)}
                      className="min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-xl inline-flex items-center justify-center"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline PDF Viewer Modal */}
      {previewFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Aperçu PDF ${previewFile.file.reference_code}`}
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-2 sm:p-6"
        >
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-mono font-semibold text-emerald-700">
                  {previewFile.file.reference_code} · {CATEGORY_LABELS[previewFile.file.plan_category]}
                </p>
                <p className="text-sm font-bold text-slate-900 truncate">{previewFile.file.title}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(previewFile.file)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Télécharger</span>
                </button>
                <button
                  type="button"
                  aria-label="Fermer l'aperçu PDF"
                  onClick={() => {
                    URL.revokeObjectURL(previewFile.blobUrl);
                    setPreviewFile(null);
                  }}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 flex flex-col">
              <object
                data={previewFile.blobUrl}
                type="application/pdf"
                aria-label={previewFile.file.title}
                className="w-full h-full flex-1"
              >
                <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-4">
                  <FileText className="h-10 w-10 text-emerald-700" />
                  <div className="max-w-md space-y-1.5">
                    <p className="text-sm font-bold text-slate-900">
                      {previewFile.file.file_name} ({formatBytes(previewFile.file.file_size_bytes)})
                    </p>
                    <p className="text-xs text-slate-600">
                      Chantier : {previewFile.file.project_name ?? previewFile.file.project_id} · Déposé par{' '}
                      {previewFile.file.uploader_name}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 break-all">
                      SHA-256 : {previewFile.file.sha256_hex}
                    </p>
                    <p className="text-xs text-slate-500 pt-1">
                      Votre navigateur ne prend pas en charge l&apos;affichage PDF intégré dans cette fenêtre.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadPdf(previewFile.file)}
                    className="min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl inline-flex items-center gap-2"
                  >
                    <Download className="h-4 w-4" />
                    <span>Télécharger le plan PDF</span>
                  </button>
                </div>
              </object>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Delete (no window.confirm) */}
      {confirmDeleteFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmer la suppression du plan PDF"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 border border-slate-200">
            <h3 className="font-display text-base font-bold text-slate-900">
              Supprimer ce plan PDF du Cloud ?
            </h3>
            <p className="text-sm text-slate-600">
              Le fichier <span className="font-mono font-semibold text-slate-900">{confirmDeleteFile.reference_code}</span> ({confirmDeleteFile.file_name}) sera retiré pour l&apos;ensemble des utilisateurs. Cette action est enregistrée dans le journal d&apos;audit.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFile(null)}
                className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busyFileId === confirmDeleteFile.id}
                onClick={handleConfirmDelete}
                className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl"
              >
                Confirmer la suppression
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
