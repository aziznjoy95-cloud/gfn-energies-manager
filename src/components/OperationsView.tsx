import React, { useState } from 'react';
import { Check, Download, X } from 'lucide-react';
import type {
  AuthenticatedSessionUser,
  FinancialEntry,
  InventoryItem,
  MaintenanceTask,
  Project,
  PurchaseRequest,
  StockMovement,
} from '../shared/types';
import { formatDoualaDateTime, formatXAF } from '../shared/types';
import { apiClient, ApiError } from '../lib/api';
import { WorkflowStatusText } from './UiPrimitives';

interface OperationsViewProps {
  mode: 'inventory' | 'finance' | 'maintenance';
  user: AuthenticatedSessionUser;
  projects: Project[];
  inventoryItems: InventoryItem[];
  movements: StockMovement[];
  purchases: PurchaseRequest[];
  financeEntries: FinancialEntry[];
  maintenanceTasks: MaintenanceTask[];
  onRefresh: () => Promise<void>;
}

export function OperationsView({
  mode,
  user,
  projects,
  inventoryItems,
  movements,
  purchases,
  financeEntries,
  maintenanceTasks,
  onRefresh,
}: OperationsViewProps) {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Stock movement form
  const [movItemId, setMovItemId] = useState(inventoryItems[0]?.id ?? '');
  const [movType, setMovType] = useState<'in' | 'out' | 'transfer'>('in');
  const [movQty, setMovQty] = useState('5');
  const [movProjId, setMovProjId] = useState(projects[0]?.id ?? '');
  const [movRef, setMovRef] = useState('');

  // Purchase request form
  const [purProjId, setPurProjId] = useState(projects[0]?.id ?? '');
  const [purTitle, setPurTitle] = useState('');
  const [purSupplier, setPurSupplier] = useState('');
  const [purAmount, setPurAmount] = useState('');

  // Finance entry form
  const [finProjId, setFinProjId] = useState(projects[0]?.id ?? '');
  const [finType, setFinType] = useState<'quote' | 'expense' | 'invoice'>('expense');
  const [finRef, setFinRef] = useState('');
  const [finLabel, setFinLabel] = useState('');
  const [finAmount, setFinAmount] = useState('');

  // Maintenance task form
  const [mntProjId, setMntProjId] = useState(projects[0]?.id ?? '');
  const [mntEquip, setMntEquip] = useState('');
  const [mntType, setMntType] = useState<'preventive' | 'corrective' | 'quality_check'>('preventive');
  const [mntPriority, setMntPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [mntDate, setMntDate] = useState(new Date().toISOString().slice(0, 10));
  const [mntNotes, setMntNotes] = useState('');

  const hasPerm = (module: string, action: string) =>
    user.is_super_admin ||
    user.permissions.some((p) => p.module === module && (p.action === action || p.action === 'admin'));

  const handleStockMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createStockMovement({
        item_id: movItemId || inventoryItems[0]?.id || '',
        project_id: movProjId || null,
        movement_type: movType,
        quantity: Number(movQty),
        reference: movRef || 'BON-STOCK',
      });
      setMovRef('');
      setSuccess('Mouvement de stock enregistré et journalisé.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur mouvement stock.');
    }
  };

  const effectivePurProjId = projects.some((p) => p.id === purProjId)
    ? purProjId
    : (projects[0]?.id ?? '');
  const effectiveFinProjId = projects.some((p) => p.id === finProjId)
    ? finProjId
    : (projects[0]?.id ?? '');
  const effectiveMntProjId = projects.some((p) => p.id === mntProjId)
    ? mntProjId
    : (projects[0]?.id ?? '');

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createPurchase({
        project_id: effectivePurProjId,
        title: purTitle,
        supplier: purSupplier,
        amount_xaf: Number(purAmount),
      });
      setPurTitle('');
      setPurSupplier('');
      setPurAmount('');
      setSuccess('Demande d\'achat soumise pour validation.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur demande d\'achat.');
    }
  };

  const handlePurchaseDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    try {
      await apiClient.decidePurchase(id, decision);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action refusée.');
    }
  };

  const handleCreateFinance = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createFinanceEntry({
        project_id: effectiveFinProjId,
        entry_type: finType,
        reference: finRef,
        label: finLabel,
        amount_xaf: Number(finAmount),
      });
      setFinRef('');
      setFinLabel('');
      setFinAmount('');
      setSuccess('Écriture financière enregistrée.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur écriture financière.');
    }
  };

  const handleFinanceDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setError(null);
    try {
      await apiClient.decideFinanceEntry(id, decision);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Validation refusée.');
    }
  };

  const handleExportFinanceCsv = () => {
    const header = 'Reference,Type,Chantier,Libelle,Montant_XAF,Statut,Auteur,Date\n';
    const rows = financeEntries
      .map(
        (f) =>
          `"${f.reference}","${f.entry_type}","${f.project_name ?? ''}","${f.label.replace(/"/g, '""')}",${f.amount_xaf},"${f.status}","${f.creator_name}","${f.created_at}"`,
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gfn-finances-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.createMaintenanceTask({
        project_id: effectiveMntProjId,
        equipment: mntEquip,
        task_type: mntType,
        priority: mntPriority,
        scheduled_date: mntDate,
        notes: mntNotes,
      });
      setMntEquip('');
      setMntNotes('');
      setSuccess('Intervention planifiée.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur planification.');
    }
  };

  const handleAdvanceMaintenance = async (id: string, nextStatus: 'in_progress' | 'completed') => {
    setError(null);
    try {
      await apiClient.updateMaintenanceStatus(id, nextStatus);
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Mise à jour impossible.');
    }
  };

  if (mode === 'inventory') {
    const canMoveStock = hasPerm('inventory', 'create') || hasPerm('inventory', 'update');
    const canCreatePurchase = hasPerm('purchases', 'create');
    const canApprovePurchase = hasPerm('purchases', 'approve');

    return (
      <div className="space-y-6">
        <div className="pb-5 border-b border-slate-200">
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Stocks, Logistique & Achats
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Suivi du matériel photovoltaïque, mouvements inter-chantiers et validation des commandes en XAF.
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

        {/* Inventory table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              État des stocks ({inventoryItems.length} références)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Matériel</th>
                  <th className="py-3 px-4">Localisation</th>
                  <th className="py-3 px-4 text-right">Quantité</th>
                  <th className="py-3 px-4 text-right">Coût unitaire</th>
                  <th className="py-3 px-4">Alerte</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {inventoryItems.map((item) => {
                  const low = item.quantity <= item.min_threshold;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{item.name}</p>
                        <p className="text-xs text-slate-500">{item.category}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {item.project_name ?? 'Entrepôt Central Douala'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {formatXAF(item.unit_cost_xaf)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {low ? (
                          <span className="text-amber-700">Stock bas (seuil {item.min_threshold})</span>
                        ) : (
                          <span className="text-emerald-700">Nominal</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          {canMoveStock && inventoryItems.length > 0 && (
            <form
              onSubmit={handleStockMovement}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="font-display text-base font-bold text-slate-900">
                Enregistrer un mouvement de stock
              </h2>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="m-item" className="block text-xs font-medium text-slate-700 mb-1">
                    Article
                  </label>
                  <select
                    id="m-item"
                    value={movItemId || inventoryItems[0]?.id}
                    onChange={(e) => setMovItemId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {inventoryItems.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku} — {i.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="m-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Type d'opération
                  </label>
                  <select
                    id="m-type"
                    value={movType}
                    onChange={(e) => setMovType(e.target.value as 'in' | 'out' | 'transfer')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="in">Entrée en stock</option>
                    <option value="out">Sortie vers chantier</option>
                    <option value="transfer">Transfert inter-sites</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="m-qty" className="block text-xs font-medium text-slate-700 mb-1">
                    Quantité
                  </label>
                  <input
                    id="m-qty"
                    type="number"
                    min={1}
                    required
                    value={movQty}
                    onChange={(e) => setMovQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="m-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    Référence bon
                  </label>
                  <input
                    id="m-ref"
                    value={movRef}
                    onChange={(e) => setMovRef(e.target.value)}
                    placeholder="BON-2026-41"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="m-proj" className="block text-xs font-medium text-slate-700 mb-1">
                  Chantier concerné
                </label>
                <select
                  id="m-proj"
                  value={movProjId}
                  onChange={(e) => setMovProjId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Entrepôt Central</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg"
              >
                Valider le mouvement
              </button>
            </form>
          )}

          {canCreatePurchase && (
            <form
              onSubmit={handleCreatePurchase}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="font-display text-base font-bold text-slate-900">
                Nouvelle demande d'achat
              </h2>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pur-proj" className="block text-xs font-medium text-slate-700 mb-1">
                    Chantier
                  </label>
                  <select
                    id="pur-proj"
                    value={effectivePurProjId}
                    onChange={(e) => setPurProjId(e.target.value)}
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
                  <label htmlFor="pur-amt" className="block text-xs font-medium text-slate-700 mb-1">
                    Montant estimé (XAF)
                  </label>
                  <input
                    id="pur-amt"
                    type="number"
                    min={1000}
                    required
                    value={purAmount}
                    onChange={(e) => setPurAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <input
                type="text"
                required
                aria-label="Désignation de la commande"
                value={purTitle}
                onChange={(e) => setPurTitle(e.target.value)}
                placeholder="Objet de la demande d'achat"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                aria-label="Fournisseur proposé"
                value={purSupplier}
                onChange={(e) => setPurSupplier(e.target.value)}
                placeholder="Fournisseur"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg"
              >
                Soumettre la demande
              </button>
            </form>
          )}
        </div>

        {/* Purchases list */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              Demandes d'achat ({purchases.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {purchases.map((pur) => (
              <div key={pur.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{pur.title}</p>
                  <p className="text-xs text-slate-500">
                    {pur.project_name} · {pur.supplier} · Demandé par {pur.requester_name}
                  </p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                    {formatXAF(pur.amount_xaf)}
                  </span>
                  <WorkflowStatusText status={pur.status} />
                  {canApprovePurchase && pur.status === 'pending' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Approuver ${pur.title}`}
                        onClick={() => handlePurchaseDecision(pur.id, 'approved')}
                        className="p-1.5 text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-md"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Rejeter ${pur.title}`}
                        onClick={() => handlePurchaseDecision(pur.id, 'rejected')}
                        className="p-1.5 text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-md"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {movements.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="font-display text-sm font-bold text-slate-900 mb-3">
              Derniers mouvements de stock
            </h3>
            <div className="space-y-2 text-xs">
              {movements.slice(0, 6).map((m) => (
                <div key={m.id} className="flex items-center justify-between text-slate-600">
                  <span>
                    <strong className="text-slate-900">{m.item_name}</strong> ({m.movement_type} · {m.quantity}) — {m.reference}
                  </span>
                  <span className="font-mono tabular-nums">{formatDoualaDateTime(m.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'finance') {
    const canCreateFin = hasPerm('finance', 'create');
    const canApproveFin = hasPerm('finance', 'approve');
    const canExportFin = hasPerm('finance', 'export');

    const totalApproved = financeEntries
      .filter((f) => f.status === 'approved' || f.status === 'paid')
      .reduce((acc, f) => acc + f.amount_xaf, 0);

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Finances & Comptabilité intégrées (XAF)
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Devis, facturation et contrôle des dépenses chantiers avec circuit de validation.
            </p>
          </div>
          {canExportFin && (
            <button
              type="button"
              onClick={handleExportFinanceCsv}
              className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              <span>Exporter CSV comptable</span>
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

        <div className="grid sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500 font-medium">Volume validé / payé</p>
            <p className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
              {formatXAF(totalApproved)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500 font-medium">Écritures en attente</p>
            <p className="mt-2 font-mono text-xl font-bold text-amber-700 tabular-nums">
              {financeEntries.filter((f) => f.status === 'pending').length}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500 font-medium">Total écritures</p>
            <p className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
              {financeEntries.length}
            </p>
          </div>
        </div>

        {canCreateFin && (
          <form onSubmit={handleCreateFinance} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900">
              Nouvelle écriture financière
            </h2>
            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="f-proj" className="block text-xs font-medium text-slate-700 mb-1">
                  Chantier
                </label>
                <select
                  id="f-proj"
                  value={effectiveFinProjId}
                  onChange={(e) => setFinProjId(e.target.value)}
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
                <label htmlFor="f-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Nature
                </label>
                <select
                  id="f-type"
                  value={finType}
                  onChange={(e) => setFinType(e.target.value as 'quote' | 'expense' | 'invoice')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="quote">Devis</option>
                  <option value="invoice">Facture client</option>
                  <option value="expense">Dépense chantier</option>
                </select>
              </div>
              <div>
                <label htmlFor="f-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  Référence pièce
                </label>
                <input
                  id="f-ref"
                  required
                  value={finRef}
                  onChange={(e) => setFinRef(e.target.value)}
                  placeholder="FAC-2026-102"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="f-amt" className="block text-xs font-medium text-slate-700 mb-1">
                  Montant (XAF)
                </label>
                <input
                  id="f-amt"
                  type="number"
                  min={100}
                  required
                  value={finAmount}
                  onChange={(e) => setFinAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                required
                aria-label="Libellé de l'écriture"
                value={finLabel}
                onChange={(e) => setFinLabel(e.target.value)}
                placeholder="Libellé comptable détaillé"
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg whitespace-nowrap"
              >
                Enregistrer l'écriture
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
                  <th className="py-3 px-4">Libellé & Chantier</th>
                  <th className="py-3 px-4 text-right">Montant (XAF)</th>
                  <th className="py-3 px-4">Statut</th>
                  <th className="py-3 px-4 text-right">Décision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {financeEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {entry.reference} ·{' '}
                      {entry.entry_type === 'quote'
                        ? 'Devis'
                        : entry.entry_type === 'invoice'
                          ? 'Facture'
                          : 'Dépense'}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{entry.label}</p>
                      <p className="text-xs text-slate-500">
                        {entry.project_name} · Saisi par {entry.creator_name}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatXAF(entry.amount_xaf)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <WorkflowStatusText status={entry.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canApproveFin && entry.status === 'pending' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleFinanceDecision(entry.id, 'approved')}
                            className="px-2.5 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-md"
                          >
                            Valider
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFinanceDecision(entry.id, 'rejected')}
                            className="px-2.5 py-1 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-md"
                          >
                            Rejeter
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          {entry.approved_by ? `Par ${entry.approved_by}` : '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // Maintenance & Quality view
  const canCreateMaint = hasPerm('maintenance', 'create');
  const canUpdateMaint = hasPerm('maintenance', 'update');

  return (
    <div className="space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Qualité, Maintenance & Conformité
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Interventions préventives, correctives et contrôles de conformité sur les installations.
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

      {canCreateMaint && projects.length > 0 && (
        <form onSubmit={handleCreateMaintenance} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            Planifier une intervention
          </h2>
          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="mt-proj" className="block text-xs font-medium text-slate-700 mb-1">
                Chantier
              </label>
              <select
                id="mt-proj"
                value={effectiveMntProjId}
                onChange={(e) => setMntProjId(e.target.value)}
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
              <label htmlFor="mt-type" className="block text-xs font-medium text-slate-700 mb-1">
                Type
              </label>
              <select
                id="mt-type"
                value={mntType}
                onChange={(e) => setMntType(e.target.value as 'preventive' | 'corrective' | 'quality_check')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="preventive">Préventive</option>
                <option value="corrective">Corrective</option>
                <option value="quality_check">Contrôle Qualité</option>
              </select>
            </div>
            <div>
              <label htmlFor="mt-prio" className="block text-xs font-medium text-slate-700 mb-1">
                Priorité
              </label>
              <select
                id="mt-prio"
                value={mntPriority}
                onChange={(e) => setMntPriority(e.target.value as 'low' | 'medium' | 'high')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="low">Normale</option>
                <option value="medium">Moyenne</option>
                <option value="high">Haute</option>
              </select>
            </div>
            <div>
              <label htmlFor="mt-date" className="block text-xs font-medium text-slate-700 mb-1">
                Date prévue
              </label>
              <input
                id="mt-date"
                type="date"
                value={mntDate}
                onChange={(e) => setMntDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              aria-label="Équipement concerné"
              value={mntEquip}
              onChange={(e) => setMntEquip(e.target.value)}
              placeholder="Équipement (ex. Onduleur 50 kVA)"
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              aria-label="Consignes d'intervention"
              value={mntNotes}
              onChange={(e) => setMntNotes(e.target.value)}
              placeholder="Notes et vérifications à effectuer"
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg"
          >
            Créer la tâche
          </button>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {maintenanceTasks.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Aucune intervention dans votre périmètre.
          </div>
        ) : (
          maintenanceTasks.map((t) => (
            <div key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-slate-500">
                  {t.scheduled_date} · {t.project_name} · Priorité{' '}
                  {t.priority === 'high' ? 'Haute' : t.priority === 'medium' ? 'Moyenne' : 'Normale'}
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{t.equipment}</p>
                {t.notes && <p className="mt-0.5 text-xs text-slate-600">{t.notes}</p>}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <WorkflowStatusText status={t.status} />
                {canUpdateMaint && t.status === 'open' && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceMaintenance(t.id, 'in_progress')}
                    className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Démarrer
                  </button>
                )}
                {canUpdateMaint && t.status === 'in_progress' && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceMaintenance(t.id, 'completed')}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg"
                  >
                    Clôturer
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
