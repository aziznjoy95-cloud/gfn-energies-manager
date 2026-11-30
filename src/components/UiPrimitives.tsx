import React, { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  PauseCircle,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import type { AccountStatus } from '../shared/types';

export function StatusIndicator({ status }: { status: AccountStatus }) {
  const map: Record<
    AccountStatus,
    { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
  > = {
    active: { label: 'Actif', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
    invited: { label: 'Invitation en attente', colorClass: 'text-amber-700', Icon: Clock },
    expired: { label: 'Invitation expirée', colorClass: 'text-slate-500', Icon: AlertTriangle },
    suspended: { label: 'Suspendu', colorClass: 'text-amber-700', Icon: PauseCircle },
    disabled: { label: 'Désactivé', colorClass: 'text-red-700', Icon: Ban },
  };
  const cfg = map[status] ?? map.active;
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${cfg.colorClass}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function OutcomeIndicator({ outcome }: { outcome: 'ALLOWED' | 'DENIED' }) {
  if (outcome === 'ALLOWED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Autorisé</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
      <span>Refusé</span>
    </span>
  );
}

export function WorkflowStatusText({
  status,
}: {
  status: 'pending' | 'approved' | 'rejected' | 'paid' | 'submitted' | 'validated' | 'draft' | 'published' | 'archived' | 'open' | 'in_progress' | 'completed';
}) {
  const labels: Record<string, { label: string; cls: string }> = {
    pending: { label: 'En attente', cls: 'text-amber-700' },
    approved: { label: 'Validé', cls: 'text-emerald-700' },
    rejected: { label: 'Rejeté', cls: 'text-red-700' },
    paid: { label: 'Payé', cls: 'text-emerald-700' },
    submitted: { label: 'Soumis', cls: 'text-amber-700' },
    validated: { label: 'Validé', cls: 'text-emerald-700' },
    draft: { label: 'Brouillon', cls: 'text-slate-600' },
    published: { label: 'Publié', cls: 'text-emerald-700' },
    archived: { label: 'Archivé', cls: 'text-slate-500' },
    open: { label: 'À traiter', cls: 'text-amber-700' },
    in_progress: { label: 'En cours', cls: 'text-slate-900' },
    completed: { label: 'Terminé', cls: 'text-emerald-700' },
  };
  const cfg = labels[status] ?? { label: status, cls: 'text-slate-700' };
  return <span className={`text-xs font-medium ${cfg.cls}`}>{cfg.label}</span>;
}

export function ProjectSiteImage({
  src,
  alt,
  code,
  className = '',
}: {
  src?: string;
  alt: string;
  code: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`w-full h-full flex flex-col items-center justify-center bg-slate-100 border-b border-slate-200 text-slate-500 ${className}`}
      >
        <Sun className="h-7 w-7 text-amber-600 mb-1.5" />
        <span className="font-mono text-xs font-medium text-slate-600">{code}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover w-full h-full ${className}`}
    />
  );
}
