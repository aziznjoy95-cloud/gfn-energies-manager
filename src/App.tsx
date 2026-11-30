import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  ClipboardCheck,
  ClipboardList,
  CloudOff,
  Eye,
  FileCode2,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  ShieldCheck,
  SlidersHorizontal,
  SunMedium,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AuditLogEntry,
  AuthenticatedSessionUser,
  CloudPlanFile,
  CloudStorageStatus,
  CompanyDocType,
  DailyReport,
  FinancialEntry,
  InventoryItem,
  LoginHistoryEntry,
  MaintenanceTask,
  OfflineDocumentDraft,
  OfflineReportDraft,
  Permission,
  Project,
  PurchaseRequest,
  Role,
  RoleViewPreviewInfo,
  SecuritySettings,
  SiteDocument,
  StockMovement,
  TechnicalPlan,
  UserProfile,
} from './shared/types';
import { apiClient, ApiError, setAuthToken, setPreviewRoleContext } from './lib/api';
import {
  addOfflineDocDraft,
  addOfflineReportDraft,
  cacheAssignedProjects,
  getCachedProjects,
  getOfflineDocQueue,
  getOfflineQueue,
  removeSyncedOfflineDocDrafts,
  removeSyncedOfflineDrafts,
} from './lib/offline';
import { BootstrapView, LoginView } from './components/AuthViews';
import { DashboardOverview } from './components/DashboardOverview';
import { ProjectsAndFieldView } from './components/ProjectsAndFieldView';
import { DocumentsMatrixView } from './components/DocumentsMatrixView';
import { OperationsView } from './components/OperationsView';
import { AdminGovernanceView } from './components/AdminGovernanceView';
import { PersonalSecurityView } from './components/PersonalSecurityView';

type NavTab =
  | 'overview'
  | 'projects'
  | 'reports'
  | 'plans'
  | 'inventory'
  | 'finance'
  | 'maintenance'
  | 'admin_users'
  | 'admin_roles'
  | 'admin_audit'
  | 'admin_security'
  | 'my_security';

const TAB_TITLES: Record<NavTab, string> = {
  overview: 'Tableau de bord',
  projects: 'Chantiers & Projets',
  reports: 'Rapports journaliers',
  plans: 'Documents & Matrice',
  inventory: 'Stocks & Achats',
  finance: 'Finances & Comptabilité (XAF)',
  maintenance: 'Qualité & Maintenance',
  admin_users: 'Utilisateurs & Affectations',
  admin_roles: 'Rôles & Permissions',
  admin_audit: 'Journal d\'audit',
  admin_security: 'Paramètres de sécurité',
  my_security: 'Mon espace sécurité',
};

// Partie gestion des stock
interface StockItemRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  initial_qty: number;
  min_threshold: number;
  effective_unit_price_xaf: number;
  total_in_month: number;
  total_out_month: number;
  valuation_xaf: number;
  alert_level: 'ok' | 'low' | 'out';
  has_monthly_init: boolean;
  inventory_recorded_by?: string | null;
}

interface StockMovementRow {
  id: string;
  item_id: string;
  item_name: string;
  item_sku?: string;
  item_unit?: string;
  project_id?: string | null;
  project_name?: string | null;
  movement_type: 'in' | 'out' | 'transfer';
  quantity: number;
  reference: string;
  actor_name: string;
  created_at: string;
}

function StockManagementPanel({
  token,
  previewHeaders = {},
  projects,
}: {
  token?: string | null;
  previewHeaders?: Record<string, string>;
  projects: Array<{ id: string; code: string; name: string }>;
}) {
  const resolvedToken = React.useMemo(() => {
    if (token) return token;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const val = localStorage.getItem(k);
      if (
        val &&
        (k.toLowerCase().includes('token') ||
          k.toLowerCase().includes('session') ||
          k.toLowerCase().includes('gfn'))
      ) {
        try {
          const parsed = JSON.parse(val);
          if (typeof parsed === 'string' && parsed.includes('.')) return parsed;
          if (parsed && typeof parsed.token === 'string') return parsed.token;
        } catch {
          if (val.includes('.')) return val;
        }
      }
    }
    return '';
  }, [token]);
  const [selectedMonth, setSelectedMonth] = React.useState<string>(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [activeSubTab, setActiveSubTab] = React.useState<'status' | 'monthly_init' | 'movement'>(
    'status',
  );
  const [items, setItems] = React.useState<StockItemRow[]>([]);
  const [movements, setMovements] = React.useState<StockMovementRow[]>([]);
  const [loading, setLoading] = React.useState<boolean>(false);
  const [submitting, setSubmitting] = React.useState<boolean>(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  // Formulaire 1 : Stock initial mensuel après inventaire physique
  const [initMode, setInitMode] = React.useState<'existing' | 'new'>('existing');
  const [initItemId, setInitItemId] = React.useState<string>('');
  const [newSku, setNewSku] = React.useState<string>('');
  const [newName, setNewName] = React.useState<string>('');
  const [newCategory, setNewCategory] = React.useState<string>('Matériel Électrique');
  const [newUnit, setNewUnit] = React.useState<string>('Unité');
  const [initQty, setInitQty] = React.useState<string>('0');
  const [initMinThreshold, setInitMinThreshold] = React.useState<string>('5');
  const [initUnitPriceXaf, setInitUnitPriceXaf] = React.useState<string>('0');
  const [initNotes, setInitNotes] = React.useState<string>('');

  // Formulaire 2 : Mouvement de stock (Entrée / Sortie)
  const [movItemId, setMovItemId] = React.useState<string>('');
  const [movType, setMovType] = React.useState<'in' | 'out'>('out');
  const [movProjectId, setMovProjectId] = React.useState<string>('');
  const [movQuantity, setMovQuantity] = React.useState<string>('1');
  const [movReference, setMovReference] = React.useState<string>('');
  const [movNote, setMovNote] = React.useState<string>('');

  const authHeaders = React.useMemo(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${resolvedToken}`,
      ...previewHeaders,
    }),
    [resolvedToken, previewHeaders],
  );

  const loadInventory = React.useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/inventory?month=${encodeURIComponent(selectedMonth)}`, {
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Impossible de charger la gestion des stocks.');
      }
      const loadedItems: StockItemRow[] = Array.isArray(data.items) ? data.items : [];
      setItems(loadedItems);
      setMovements(Array.isArray(data.movements) ? data.movements : []);
      if (loadedItems.length > 0) {
        if (!initItemId) {
          setInitItemId(loadedItems[0].id);
          setInitQty(String(loadedItems[0].quantity ?? 0));
          setInitMinThreshold(String(loadedItems[0].min_threshold ?? 5));
          setInitUnitPriceXaf(String(loadedItems[0].effective_unit_price_xaf ?? 0));
        }
        if (!movItemId) {
          setMovItemId(loadedItems[0].id);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setLoading(false);
    }
  }, [selectedMonth, authHeaders, initItemId, movItemId]);

  React.useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const handleSelectExistingInitItem = (id: string) => {
    setInitItemId(id);
    const found = items.find((it) => it.id === id);
    if (found) {
      setInitQty(String(found.quantity ?? 0));
      setInitMinThreshold(String(found.min_threshold ?? 5));
      setInitUnitPriceXaf(String(found.effective_unit_price_xaf ?? 0));
    }
  };

  const handleSubmitMonthlyInit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const payload =
        initMode === 'existing'
          ? {
              period_month: selectedMonth,
              item_id: initItemId,
              initial_qty: Number(initQty),
              min_threshold: Number(initMinThreshold),
              unit_price_xaf: Number(initUnitPriceXaf),
              notes: initNotes,
            }
          : {
              period_month: selectedMonth,
              new_item: {
                sku: newSku,
                name: newName,
                category: newCategory,
                unit: newUnit,
              },
              initial_qty: Number(initQty),
              min_threshold: Number(initMinThreshold),
              unit_price_xaf: Number(initUnitPriceXaf),
              notes: initNotes,
            };

      const res = await fetch('/api/inventory/monthly-init', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de l'enregistrement de l'inventaire.");
      }
      setSuccessMsg(`Stock initial du mois ${selectedMonth} enregistré avec succès.`);
      setNewSku('');
      setNewName('');
      setInitNotes('');
      await loadInventory();
      setActiveSubTab('status');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur inattendue.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/inventory/movements', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          item_id: movItemId,
          movement_type: movType,
          project_id: movProjectId || null,
          quantity: Number(movQuantity),
          reference: movReference,
          note: movNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de l'enregistrement du mouvement.");
      }
      setSuccessMsg(
        data.low_stock_alert
          ? 'Mouvement enregistré. ATTENTION : cet article vient de passer sous son seuil d’alerte !'
          : 'Mouvement de stock enregistré et valorisation actualisée.',
      );
      setMovQuantity('1');
      setMovReference('');
      setMovNote('');
      await loadInventory();
      setActiveSubTab('status');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur inattendue.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportSageCsv = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/inventory/export-sage?month=${encodeURIComponent(selectedMonth)}`,
        {
          headers: {
            Authorization: `Bearer ${resolvedToken}`,
            ...previewHeaders,
          },
        },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Échec de l'export CSV SAGE.");
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GFN_ENERGIES_Stock_SAGE_${selectedMonth}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setSuccessMsg(`Fichier SAGE téléchargé : GFN_ENERGIES_Stock_SAGE_${selectedMonth}.csv`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de l'export SAGE.");
    }
  };

  const alertItems = items.filter((i) => i.alert_level !== 'ok');
  const totalValuationXaf = items.reduce((sum, i) => sum + Number(i.valuation_xaf || 0), 0);
  const initializedCount = items.filter((i) => i.has_monthly_init).length;

  return (
    <div className="space-y-6">
      {/* En-tête + Sélecteur de période comptable + Export SAGE */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 mb-1">
            Accès restreint — Comptabilité & Direction Générale
          </span>
          <h2 className="text-xl font-bold text-slate-900">
            Gestion des Stocks & Préparation Comptable SAGE
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Suivi mensuel des inventaires initiaux, mouvements magasin/chantiers, alertes de seuil et
            export CSV pour saisie dans SAGE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5">
            <label htmlFor="stock-month" className="text-xs font-semibold text-slate-600">
              Période :
            </label>
            <input
              id="stock-month"
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-sm font-semibold text-slate-900 bg-transparent focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleExportSageCsv}
            className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold shadow-sm transition"
          >
            Exporter pour SAGE (.CSV)
          </button>
        </div>
      </div>

      {/* Bandeau d'alerte automatique si stocks bas ou en rupture */}
      {alertItems.length > 0 && (
        <div className="bg-red-50 border-l-4 border-red-600 rounded-r-xl p-4 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-red-900">
                Signalement Réapprovisionnement : {alertItems.length} article(s) proche(s) de
                finir ou en rupture
              </h3>
              <ul className="mt-2 space-y-1 text-xs text-red-800">
                {alertItems.map((it) => (
                  <li key={it.id} className="font-medium">
                    • <span className="font-bold">{it.name}</span> ({it.sku}) :{' '}
                    <span className="underline">
                      {it.quantity} {it.unit} restant(s)
                    </span>{' '}
                    (seuil d&apos;alerte : {it.min_threshold} {it.unit}) —{' '}
                    {it.alert_level === 'out' ? 'RUPTURE TOTALE' : 'STOCK CRITIQUE'}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Messages de retour */}
      {errorMsg && (
        <div className="bg-red-100 border border-red-300 text-red-900 px-4 py-3 rounded-lg text-sm font-medium">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-4 py-3 rounded-lg text-sm font-medium">
          {successMsg}
        </div>
      )}

      {/* Indicateurs clés (KPI) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500 uppercase">Références actives</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{items.length}</div>
          <div className="text-xs text-slate-500 mt-1">
            {initializedCount}/{items.length} inventorié(s) ce mois
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500 uppercase">
            Valorisation Stock Actuel
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {totalValuationXaf.toLocaleString('fr-FR')} <span className="text-sm">XAF</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Base de saisie comptable SAGE</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500 uppercase">Alertes Seuil Bas</div>
          <div
            className={`text-2xl font-bold mt-1 ${alertItems.length > 0 ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {alertItems.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Articles à commander rapidement</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500 uppercase">
            Mouvements ({selectedMonth})
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{movements.length}</div>
          <div className="text-xs text-slate-500 mt-1">Entrées & sorties enregistrées</div>
        </div>
      </div>

      {/* Navigation par sous-onglets */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveSubTab('status')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
            activeSubTab === 'status'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          1. État du Stock & Journal ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('monthly_init')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
            activeSubTab === 'monthly_init'
              ? 'bg-amber-600 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          2. Enregistrer Stock Initial du Mois
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('movement')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
            activeSubTab === 'movement'
              ? 'bg-blue-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          3. Entrée / Sortie de Stock
        </button>
      </div>

      {/* SOUS-ONGLET 1 : TABLEAU ÉTAT DU STOCK + HISTORIQUE DU MOIS */}
      {activeSubTab === 'status' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm">
                Fiche de Stock Mensuelle — Période {selectedMonth}
              </h3>
              {loading && <span className="text-xs text-slate-500">Actualisation...</span>}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th className="py-3 px-4">Réf / Article</th>
                    <th className="py-3 px-3 text-right">Stock Initial</th>
                    <th className="py-3 px-3 text-right text-emerald-700">+ Entrées</th>
                    <th className="py-3 px-3 text-right text-amber-700">- Sorties</th>
                    <th className="py-3 px-3 text-right font-bold">Stock Actuel</th>
                    <th className="py-3 px-3 text-right">Seuil Alerte</th>
                    <th className="py-3 px-3 text-right">PU (XAF)</th>
                    <th className="py-3 px-3 text-right">Valeur (XAF)</th>
                    <th className="py-3 px-4 text-center">État</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Aucun article enregistré. Utilisez l&apos;onglet « Enregistrer Stock Initial
                        du Mois » pour démarrer l&apos;inventaire.
                      </td>
                    </tr>
                  ) : (
                    items.map((it) => (
                      <tr
                        key={it.id}
                        className={
                          it.alert_level === 'out'
                            ? 'bg-red-50/70'
                            : it.alert_level === 'low'
                              ? 'bg-amber-50/60'
                              : 'hover:bg-slate-50'
                        }
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{it.name}</div>
                          <div className="text-xs text-slate-500">
                            {it.sku} • {it.category}
                            {it.has_monthly_init ? (
                              <span className="ml-2 text-emerald-700 font-medium">
                                ✓ Inventaire {selectedMonth} validé
                              </span>
                            ) : (
                              <span className="ml-2 text-slate-400">
                                (Report mois précédent)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-medium text-slate-700">
                          {it.initial_qty} {it.unit}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-emerald-700">
                          +{it.total_in_month}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-amber-700">
                          -{it.total_out_month}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-slate-900">
                          {it.quantity} {it.unit}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600">
                          {it.min_threshold} {it.unit}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-700">
                          {Number(it.effective_unit_price_xaf || 0).toLocaleString('fr-FR')}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-900">
                          {Number(it.valuation_xaf || 0).toLocaleString('fr-FR')}
                        </td>
                        <td className="py-3 px-4 text-center">
                          {it.alert_level === 'out' && (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white">
                              Rupture
                            </span>
                          )}
                          {it.alert_level === 'low' && (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500 text-white">
                              Stock bas
                            </span>
                          )}
                          {it.alert_level === 'ok' && (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                              Normal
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

          {/* Journal des mouvements du mois */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="font-bold text-slate-900 text-sm">
                Journal des Entrées & Sorties ({selectedMonth})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Sens</th>
                    <th className="py-2.5 px-3">Article</th>
                    <th className="py-2.5 px-3 text-right">Quantité</th>
                    <th className="py-2.5 px-3">Chantier / Destination</th>
                    <th className="py-2.5 px-3">Bon / Référence</th>
                    <th className="py-2.5 px-4">Enregistré par</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        Aucun mouvement enregistré pour {selectedMonth}.
                      </td>
                    </tr>
                  ) : (
                    movements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 text-xs text-slate-600">
                          {new Date(m.created_at).toLocaleDateString('fr-FR')}
                        </td>
                        <td className="py-2.5 px-3">
                          {m.movement_type === 'in' ? (
                            <span className="px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-800">
                              ENTRÉE
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-800">
                              SORTIE
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{m.item_name}</td>
                        <td className="py-2.5 px-3 text-right font-bold">
                          {m.movement_type === 'in' ? `+${m.quantity}` : `-${m.quantity}`}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {m.project_name || 'Magasin Central'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{m.reference}</td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">{m.actor_name}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SOUS-ONGLET 2 : ENREGISTRER LE STOCK INITIAL DU MOIS APRÈS INVENTAIRE */}
      {activeSubTab === 'monthly_init' && (
        <form
          onSubmit={handleSubmitMonthlyInit}
          className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5 max-w-3xl"
        >
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Saisie de l&apos;Inventaire Initial — Période {selectedMonth}
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              À renseigner en début de mois après comptage physique au magasin pour caler le stock
              de départ et le prix unitaire de valorisation SAGE.
            </p>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setInitMode('existing')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                initMode === 'existing'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              Article existant au catalogue
            </button>
            <button
              type="button"
              onClick={() => setInitMode('new')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                initMode === 'new'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              + Créer un nouvel article
            </button>
          </div>

          {initMode === 'existing' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Article concerné
              </label>
              <select
                value={initItemId}
                onChange={(e) => handleSelectExistingInitItem(e.target.value)}
                required
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.sku} — {it.name} (Stock actuel : {it.quantity} {it.unit})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Code Article / Réf SAGE
                </label>
                <input
                  type="text"
                  placeholder="Ex: CAB-4X16"
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Désignation du matériel *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Câble U1000 R2V 4x16mm²"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Catégorie</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="Matériel Électrique">Matériel Électrique</option>
                  <option value="Solaire Photovoltaïque">Solaire Photovoltaïque</option>
                  <option value="Courant Faible & Sécurité">Courant Faible & Sécurité</option>
                  <option value="Outillage & Consommables">Outillage & Consommables</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unité</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Mètre, Unité, Rouleau, Boîte"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Stock Initial Compté ({selectedMonth}) *
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={initQty}
                onChange={(e) => setInitQty(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Seuil d&apos;Alerte Stock Bas *
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={initMinThreshold}
                onChange={(e) => setInitMinThreshold(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Prix Unitaire Moyen (XAF) *
              </label>
              <input
                type="number"
                min="0"
                step="1"
                required
                value={initUnitPriceXaf}
                onChange={(e) => setInitUnitPriceXaf(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Observation d&apos;inventaire (écart constaté, état magasin...)
            </label>
            <input
              type="text"
              placeholder="Ex: Inventaire physique validé le 01 du mois"
              value={initNotes}
              onChange={(e) => setInitNotes(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold shadow-sm disabled:opacity-50"
            >
              {submitting
                ? 'Enregistrement...'
                : `Valider le Stock Initial (${selectedMonth})`}
            </button>
          </div>
        </form>
      )}

      {/* SOUS-ONGLET 3 : ENREGISTRER UN MOUVEMENT (ENTRÉE / SORTIE) */}
      {activeSubTab === 'movement' && (
        <form
          onSubmit={handleSubmitMovement}
          className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5 max-w-3xl"
        >
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Enregistrer un Mouvement de Stock
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              Toute sortie décrémente immédiatement le stock disponible et déclenche un signalement
              si le seuil minimum est atteint.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Type de mouvement *
              </label>
              <select
                value={movType}
                onChange={(e) => setMovType(e.target.value as 'in' | 'out')}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-semibold"
              >
                <option value="out">Sortie de stock (Affectation chantier)</option>
                <option value="in">Entrée en stock (Réception fournisseur)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Article *</label>
              <select
                value={movItemId}
                onChange={(e) => setMovItemId(e.target.value)}
                required
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} — Dispo : {it.quantity} {it.unit}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Quantité *</label>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={movQuantity}
                onChange={(e) => setMovQuantity(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Chantier concerné (optionnel)
              </label>
              <select
                value={movProjectId}
                onChange={(e) => setMovProjectId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Magasin Central (aucun chantier)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                N° Bon de Livraison / Bon de Sortie *
              </label>
              <input
                type="text"
                required
                placeholder="Ex: BS-2026-048 ou BL-Fournisseur"
                value={movReference}
                onChange={(e) => setMovReference(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Motif / Technicien récepteur
              </label>
              <input
                type="text"
                placeholder="Ex: Remis au chef d'équipe terrain"
                value={movNote}
                onChange={(e) => setMovNote(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold shadow-sm disabled:opacity-50"
            >
              {submitting ? 'Enregistrement...' : 'Valider le Mouvement'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function App() {
  const [bootStatus, setBootStatus] = useState<{
    loaded: boolean;
    isCompleted: boolean;
    minPasswordLength: number;
  }>({ loaded: false, isCompleted: false, minPasswordLength: 8 });

  const [user, setUser] = useState<AuthenticatedSessionUser | null>(null);
  const [effectiveUser, setEffectiveUser] = useState<AuthenticatedSessionUser | null>(null);
  const [previewRoleId, setPreviewRoleId] = useState<string | null>(null);
  const [previewUserId, setPreviewUserId] = useState<string | null>(null);
  const [previewInfo, setPreviewInfo] = useState<RoleViewPreviewInfo | null>(null);

  const [bootstrapMfaSecret, setBootstrapMfaSecret] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [pendingDocType, setPendingDocType] = useState<CompanyDocType | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Offline state (real browser offline + manual field simulator)
  const [browserOffline, setBrowserOffline] = useState(!navigator.onLine);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const isOffline = browserOffline || simulatedOffline;
  const [offlineQueue, setOfflineQueue] = useState<OfflineReportDraft[]>([]);
  const [offlineDocQueue, setOfflineDocQueue] = useState<OfflineDocumentDraft[]>([]);

  // Workspace data
  const [projects, setProjects] = useState<Project[]>([]);
  const [reports, setReports] = useState<DailyReport[]>([]);
  const [plans, setPlans] = useState<TechnicalPlan[]>([]);
  const [documents, setDocuments] = useState<SiteDocument[]>([]);
  const [cloudPlans, setCloudPlans] = useState<CloudPlanFile[]>([]);
  const [cloudStatus, setCloudStatus] = useState<CloudStorageStatus | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRequest[]>([]);
  const [financeEntries, setFinanceEntries] = useState<FinancialEntry[]>([]);
  const [maintenanceTasks, setMaintenanceTasks] = useState<MaintenanceTask[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);
  const [securitySettings, setSecuritySettings] = useState<SecuritySettings | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [sessionAlert, setSessionAlert] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .getBootstrapStatus()
      .then((res) => {
        setBootStatus({
          loaded: true,
          isCompleted: res.is_completed,
          minPasswordLength: res.min_password_length,
        });
      })
      .catch(() => {
        setBootStatus({ loaded: true, isCompleted: true, minPasswordLength: 8 });
      });
  }, []);

  useEffect(() => {
    const onOnline = () => setBrowserOffline(false);
    const onOffline = () => setBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const activeUser = effectiveUser ?? user;

  const hasAccess = useCallback(
    (module: string, action: string) => {
      if (!activeUser) return false;
      if (
        activeUser.is_dg &&
        !activeUser.is_super_admin &&
        ['users', 'roles', 'security_settings'].includes(module)
      ) {
        return false;
      }
      if (activeUser.is_super_admin) return true;
      return activeUser.permissions.some(
        (p) => p.module === module && (p.action === action || p.action === 'admin'),
      );
    },
    [activeUser],
  );

  const loadWorkspaceData = useCallback(
    async (currentUser: AuthenticatedSessionUser) => {
      setOfflineQueue(getOfflineQueue(currentUser.id));
      setOfflineDocQueue(getOfflineDocQueue(currentUser.id));

      if (isOffline) {
        const cached = getCachedProjects(currentUser.id);
        if (cached.length > 0) setProjects(cached);
        return;
      }

      setLoadingData(true);
      try {
        const meRes = await apiClient.getMe();
        setUser(meRes.user);
        const eff = meRes.effective_user ?? meRes.user;
        setEffectiveUser(eff);
        setPreviewInfo(meRes.preview ?? null);

        const check = (m: string, a: string) =>
          eff.is_super_admin ||
          (!(eff.is_dg && ['users', 'roles', 'security_settings'].includes(m)) &&
            eff.permissions.some((p) => p.module === m && (p.action === a || p.action === 'admin')));

        const tasks: Promise<void>[] = [];

        if (check('projects', 'read')) {
          tasks.push(
            apiClient.getProjects().then((r) => {
              setProjects(r.projects);
              cacheAssignedProjects(meRes.user.id, r.projects);
            }),
          );
        } else {
          setProjects([]);
        }

        if (check('daily_reports', 'read')) {
          tasks.push(apiClient.getDailyReports().then((r) => setReports(r.reports)));
        } else {
          setReports([]);
        }

        if (check('plans', 'read')) {
          tasks.push(apiClient.getPlans().then((r) => setPlans(r.plans)));
        } else {
          setPlans([]);
        }

        if (check('documents', 'read') || check('plans', 'read')) {
          tasks.push(apiClient.getDocuments().then((r) => setDocuments(r.documents)));
        } else {
          setDocuments([]);
        }

        // Tous les utilisateurs actifs peuvent accéder aux Plans PDF partagés dans le Cloud
        tasks.push(apiClient.getCloudPlans().then((r) => setCloudPlans(r.files)));
        tasks.push(apiClient.getCloudPlanStatus().then((s) => setCloudStatus(s)));

        if (check('inventory', 'read')) {
          tasks.push(
            apiClient.getInventory().then((r) => {
              setInventoryItems(r.items);
              setMovements(r.movements);
            }),
          );
        } else {
          setInventoryItems([]);
          setMovements([]);
        }

        if (check('purchases', 'read')) {
          tasks.push(apiClient.getPurchases().then((r) => setPurchases(r.purchases)));
        } else {
          setPurchases([]);
        }

        if (check('finance', 'read')) {
          tasks.push(apiClient.getFinance().then((r) => setFinanceEntries(r.entries)));
        } else {
          setFinanceEntries([]);
        }

        if (check('maintenance', 'read')) {
          tasks.push(apiClient.getMaintenance().then((r) => setMaintenanceTasks(r.tasks)));
        } else {
          setMaintenanceTasks([]);
        }

        if (check('audit', 'read')) {
          tasks.push(apiClient.getAuditLogs().then((r) => setAuditLogs(r.logs)));
        } else {
          setAuditLogs([]);
        }

        // Always keep roles & users catalog refreshed for Super Admin (via skipPreview) so role switcher works
        if (meRes.user.is_super_admin) {
          tasks.push(apiClient.getUsers(true).then((r) => setAdminUsers(r.users)));
          tasks.push(
            apiClient.getRolesAndPermissions(true).then((r) => {
              setRoles(r.roles);
              setPermissions(r.permissions);
            }),
          );
          if (eff.is_super_admin) {
            tasks.push(apiClient.getGlobalLoginHistory().then((r) => setLoginHistory(r.history)));
            tasks.push(apiClient.getSecuritySettings().then((r) => setSecuritySettings(r.settings)));
          } else {
            setLoginHistory([]);
            setSecuritySettings(null);
          }
        } else {
          setAdminUsers([]);
          setRoles([]);
          setPermissions([]);
          setLoginHistory([]);
          setSecuritySettings(null);
        }

        await Promise.allSettled(tasks);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setSessionAlert('Votre session a été révoquée ou a expiré.');
          setAuthToken(null);
          setUser(null);
          setEffectiveUser(null);
          setPreviewRoleId(null);
          setPreviewUserId(null);
          setPreviewInfo(null);
        }
      } finally {
        setLoadingData(false);
      }
    },
    [isOffline],
  );

  useEffect(() => {
    if (user) {
      void loadWorkspaceData(user);
    }
  }, [user?.id, activeTab, previewRoleId, previewUserId]); // refresh fresh server state on tab navigation or role view switch!

  const handleSwitchRoleView = useCallback(
    (nextRoleId: string | null, nextUserId: string | null = null) => {
      if (!user?.is_super_admin) return;
      const cleanRoleId = nextRoleId && nextRoleId !== 'role_super_admin' ? nextRoleId : null;
      const cleanUserId = cleanRoleId ? nextUserId : null;
      setPreviewRoleContext(cleanRoleId, cleanUserId);
      setPreviewRoleId(cleanRoleId);
      setPreviewUserId(cleanUserId);

      const targetRole = cleanRoleId ? roles.find((r) => r.id === cleanRoleId) : null;
      const targetUser =
        cleanUserId && cleanUserId !== '__none__'
          ? adminUsers.find((u) => u.id === cleanUserId)
          : null;
      void apiClient
        .recordRoleViewAudit({
          role_id: cleanRoleId,
          role_name: targetRole?.name,
          scoped_user_name: targetUser?.full_name ?? null,
        })
        .catch(() => {});
    },
    [user?.is_super_admin, roles, adminUsers],
  );

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!user || isOffline) return;
    const queue = getOfflineQueue(user.id);
    if (queue.length === 0) return;
    const res = await apiClient.syncOfflineReports(queue);
    const nextQueue = removeSyncedOfflineDrafts(user.id, res.synced_ids);
    setOfflineQueue(nextQueue);
    await loadWorkspaceData(user);
    if (res.rejected.length > 0) {
      throw new Error(
        `${res.rejected.length} rapport(s) rejeté(s) par le contrôle d'accès serveur (${res.rejected[0].reason}).`,
      );
    }
  }, [user, isOffline, loadWorkspaceData]);

  const handleSyncOfflineDocs = useCallback(async () => {
    if (!user || isOffline) return;
    const queue = getOfflineDocQueue(user.id);
    if (queue.length === 0) return;
    const res = await apiClient.syncOfflineDocuments(queue);
    const nextQueue = removeSyncedOfflineDocDrafts(user.id, res.synced_ids);
    setOfflineDocQueue(nextQueue);
    await loadWorkspaceData(user);
    if (res.rejected.length > 0) {
      throw new Error(
        `${res.rejected.length} document(s) rejeté(s) par le contrôle d'accès serveur (${res.rejected[0].reason}).`,
      );
    }
  }, [user, isOffline, loadWorkspaceData]);

  // Auto-sync when connectivity returns
  useEffect(() => {
    if (!isOffline && user && offlineQueue.length > 0) {
      void handleSyncOfflineQueue().catch(() => {});
    }
  }, [isOffline, user, offlineQueue.length, handleSyncOfflineQueue]);

  useEffect(() => {
    if (!isOffline && user && offlineDocQueue.length > 0) {
      void handleSyncOfflineDocs().catch(() => {});
    }
  }, [isOffline, user, offlineDocQueue.length, handleSyncOfflineDocs]);

  const handleAuthenticated = (authUser: AuthenticatedSessionUser, mfaSecret?: string | null) => {
    setSessionAlert(null);
    setBootStatus((s) => ({ ...s, isCompleted: true }));
    setBootstrapMfaSecret(mfaSecret ?? null);
    setPreviewRoleContext(null, null);
    setPreviewRoleId(null);
    setPreviewUserId(null);
    setPreviewInfo(null);
    setUser(authUser);
    setEffectiveUser(authUser);
    setActiveTab('overview');
  };

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      // ignore
    }
    setPreviewRoleContext(null, null);
    setAuthToken(null);
    setUser(null);
    setEffectiveUser(null);
    setPreviewRoleId(null);
    setPreviewUserId(null);
    setPreviewInfo(null);
    setBootstrapMfaSecret(null);
  };

  const navSections = useMemo(() => {
    if (!activeUser) return [];
    const operations: Array<{ id: NavTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
      { id: 'overview', label: 'Tableau de bord', Icon: LayoutDashboard },
    ];
    if (hasAccess('projects', 'read')) {
      operations.push({ id: 'projects', label: 'Chantiers', Icon: Building2 });
    }
    if (hasAccess('daily_reports', 'read') || hasAccess('daily_reports', 'create')) {
      operations.push({ id: 'reports', label: 'Rapports terrain', Icon: ClipboardList });
    }
    operations.push({
      id: 'plans',
      label: hasAccess('plans', 'read') || hasAccess('documents', 'read') ? 'Documents & Matrice' : 'Plans PDF (Cloud)',
      Icon: FileCode2,
    });
    if (hasAccess('inventory', 'read') || hasAccess('purchases', 'read')) {
      operations.push({ id: 'inventory', label: 'Stocks & Achats', Icon: Package });
    }
    if (hasAccess('finance', 'read')) {
      operations.push({ id: 'finance', label: 'Finances (XAF)', Icon: Wallet });
    }
    if (hasAccess('maintenance', 'read')) {
      operations.push({ id: 'maintenance', label: 'Maintenance', Icon: Wrench });
    }

    const admin: Array<{ id: NavTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [];
    if (activeUser.is_super_admin) {
      admin.push({ id: 'admin_users', label: 'Utilisateurs', Icon: Users });
      admin.push({ id: 'admin_roles', label: 'Rôles & Droits', Icon: ShieldCheck });
      admin.push({ id: 'admin_audit', label: 'Journal d\'audit', Icon: Activity });
      admin.push({ id: 'admin_security', label: 'Sécurité système', Icon: SlidersHorizontal });
    } else if (hasAccess('audit', 'read')) {
      admin.push({ id: 'admin_audit', label: 'Journal d\'audit', Icon: Activity });
    }

    const personal: Array<{ id: NavTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
      { id: 'my_security', label: 'Ma sécurité', Icon: KeyRound },
    ];

    return [
      { title: 'Pilotage & Opérations', items: operations },
      ...(admin.length > 0 ? [{ title: 'Gouvernance & Audit', items: admin }] : []),
      { title: 'Compte personnel', items: personal },
    ];
  }, [activeUser, hasAccess]);

  const mobileBottomItems = useMemo(() => {
    if (!activeUser) return [];
    const isTechnicien = activeUser.roles.some((r) => r.code === 'technicien');
    if (isTechnicien) {
      const items: Array<{
        key: string;
        label: string;
        Icon: React.ComponentType<{ className?: string }>;
        active: boolean;
        onSelect: () => void;
      }> = [
        {
          key: 'overview',
          label: 'Accueil',
          Icon: LayoutDashboard,
          active: activeTab === 'overview',
          onSelect: () => {
            setPendingDocType(null);
            setActiveTab('overview');
          },
        },
      ];
      if (hasAccess('daily_reports', 'read') || hasAccess('daily_reports', 'create')) {
        items.push({
          key: 'reports',
          label: 'Rapport',
          Icon: ClipboardList,
          active: activeTab === 'reports',
          onSelect: () => {
            setPendingDocType(null);
            setActiveTab('reports');
          },
        });
      }
      if (hasAccess('documents', 'read') || hasAccess('plans', 'read')) {
        items.push({
          key: 'checklist',
          label: 'Check-List',
          Icon: ClipboardCheck,
          active: activeTab === 'plans',
          onSelect: () => {
            setPendingDocType('checklist_dc_terre');
            setActiveTab('plans');
          },
        });
      }
      if (hasAccess('projects', 'read')) {
        items.push({
          key: 'projects',
          label: 'Chantiers',
          Icon: Building2,
          active: activeTab === 'projects',
          onSelect: () => {
            setPendingDocType(null);
            setActiveTab('projects');
          },
        });
      }
      if (hasAccess('maintenance', 'read')) {
        items.push({
          key: 'maintenance',
          label: 'Maint.',
          Icon: Wrench,
          active: activeTab === 'maintenance',
          onSelect: () => {
            setPendingDocType(null);
            setActiveTab('maintenance');
          },
        });
      } else {
        items.push({
          key: 'menu',
          label: 'Menu',
          Icon: Menu,
          active: mobileMenuOpen,
          onSelect: () => setMobileMenuOpen(true),
        });
      }
      return items;
    }

    const items: Array<{
      key: string;
      label: string;
      Icon: React.ComponentType<{ className?: string }>;
      active: boolean;
      onSelect: () => void;
    }> = [
      {
        key: 'overview',
        label: 'Accueil',
        Icon: LayoutDashboard,
        active: activeTab === 'overview',
        onSelect: () => {
          setPendingDocType(null);
          setActiveTab('overview');
        },
      },
    ];
    if (hasAccess('daily_reports', 'read') || hasAccess('daily_reports', 'create')) {
      items.push({
        key: 'reports',
        label: 'Rapports',
        Icon: ClipboardList,
        active: activeTab === 'reports',
        onSelect: () => {
          setPendingDocType(null);
          setActiveTab('reports');
        },
      });
    } else if (hasAccess('projects', 'read')) {
      items.push({
        key: 'projects',
        label: 'Chantiers',
        Icon: Building2,
        active: activeTab === 'projects',
        onSelect: () => {
          setPendingDocType(null);
          setActiveTab('projects');
        },
      });
    }
    items.push({
      key: 'plans',
      label: hasAccess('documents', 'read') || hasAccess('plans', 'read') ? 'Documents' : 'Plans PDF',
      Icon: FileCode2,
      active: activeTab === 'plans',
      onSelect: () => {
        setPendingDocType(null);
        setActiveTab('plans');
      },
    });
    if (hasAccess('finance', 'read')) {
      items.push({
        key: 'finance',
        label: 'Finances',
        Icon: Wallet,
        active: activeTab === 'finance',
        onSelect: () => {
          setPendingDocType(null);
          setActiveTab('finance');
        },
      });
    } else if (
      effectiveUser &&
      (effectiveUser.is_super_admin ||
        effectiveUser.is_dg ||
        effectiveUser.roles.some((r) =>
          ['comptable', 'directeur_general', 'dg', 'super_admin'].includes(r.code.toLowerCase()),
        ))
    ) {
      items.push({
        key: 'inventory',
        label: 'Stocks & SAGE',
        Icon: Package,
        active: activeTab === 'inventory',
        onSelect: () => {
          setPendingDocType(null);
          setActiveTab('inventory');
        },
      });
    }
    items.push({
      key: 'menu',
      label: 'Menu',
      Icon: Menu,
      active: mobileMenuOpen,
      onSelect: () => setMobileMenuOpen(true),
    });
    return items.slice(0, 5);
  }, [activeUser, activeTab, mobileMenuOpen, hasAccess]);

  // Keep activeTab valid whenever activeUser changes via role-view switching
  useEffect(() => {
    if (!activeUser || navSections.length === 0) return;
    const allowedIds = new Set(navSections.flatMap((s) => s.items.map((i) => i.id)));
    if (!allowedIds.has(activeTab)) {
      setActiveTab('overview');
    }
  }, [activeUser, navSections, activeTab]);

  const inspectableRoles = useMemo(
    () => roles.filter((r) => r.code !== 'super_admin'),
    [roles],
  );

  const activePreviewRole = useMemo(
    () => inspectableRoles.find((r) => r.id === previewRoleId) ?? null,
    [inspectableRoles, previewRoleId],
  );

  const roleMatchingUsers = useMemo(() => {
    if (!previewRoleId) return [];
    return adminUsers.filter((u) => u.roles.some((r) => r.id === previewRoleId));
  }, [adminUsers, previewRoleId]);

  if (!bootStatus.loaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        Initialisation de GFN ENERGIES MANAGER...
      </div>
    );
  }

  if (!bootStatus.isCompleted) {
    return (
      <BootstrapView
        minPasswordLength={bootStatus.minPasswordLength}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!user) {
    return (
      <div>
        {sessionAlert && (
          <div className="bg-red-700 text-white text-xs text-center py-2 px-4 font-medium">
            {sessionAlert}
          </div>
        )}
        <LoginView onAuthenticated={(u) => handleAuthenticated(u)} />
      </div>
    );
  }

  return (
    <div data-testid="workspace-shell" className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-slate-900 text-slate-200 border-r border-slate-800 shrink-0">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-800">
          <SunMedium className="h-5 w-5 text-amber-400 shrink-0" />
          <span className="font-display text-sm font-bold text-white tracking-tight whitespace-nowrap">
            GFN ENERGIES SOFTWARE
          </span>
        </div>

        {/* Logo GFN ENERGIES bord à bord */}
        <div className="w-full h-29 border-b border-slate-800/80 overflow-hidden">
          <img
            src="/logo-gfn.jpeg"
            alt="Logo GFN ENERGIES SARL"
            className="w-full h-full object-cover block"
          />
        </div>

        <nav aria-label="Navigation principale" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
          {navSections.map((sec) => (
            <div key={sec.title}>
              <p className="px-3 text-[11px] font-semibold text-slate-400 tracking-wide mb-2">
                {sec.title}
              </p>
              <div className="space-y-1">
                {sec.items.map((item) => {
                  const Icon = item.Icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPendingDocType(null);
                        setActiveTab(item.id);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs">
          <p className="font-semibold text-white truncate">{activeUser?.full_name}</p>
          <p className="text-slate-400 truncate mt-0.5">
            {activeUser?.roles.map((r) => r.name).join(', ')}
          </p>
          {previewInfo && (
            <p className="text-amber-400 truncate mt-1">
              Mode contrôle Super Admin
            </p>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-slate-900 text-slate-200 flex flex-col h-full">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="font-display text-sm font-bold text-white">GFN ENERGIES SOFTWARE</span>
              <button
                type="button"
                aria-label="Fermer le menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
              {navSections.map((sec) => (
                <div key={sec.title}>
                  <p className="px-3 text-[11px] font-semibold text-slate-400 mb-2">{sec.title}</p>
                  <div className="space-y-1">
                    {sec.items.map((item) => {
                      const Icon = item.Icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setPendingDocType(null);
                            setActiveTab(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                            active ? 'bg-amber-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Compact on mobile Android/iOS (48px) and full on desktop (64px) */}
        <header className="sticky top-0 z-30 lg:static h-12 lg:h-16 bg-white border-b border-slate-200 px-3 lg:px-8 flex items-center justify-between gap-2 lg:gap-8 shrink-0">
          <div className="flex items-center gap-2 lg:gap-3 min-w-0">
            <button
              type="button"
              aria-label="Ouvrir le menu de navigation"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-700 hover:bg-slate-100 rounded-lg shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0 whitespace-nowrap">
              <span className="font-display font-bold text-slate-900 hidden sm:inline">
                GFN ENERGIES MANAGER
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold lg:font-medium text-slate-800 lg:text-slate-600 truncate">
                {TAB_TITLES[activeTab]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 lg:gap-3 shrink-0">
            {user.is_super_admin && inspectableRoles.length > 0 && (
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-slate-500 hidden sm:block shrink-0" aria-hidden="true" />
                <select
                  aria-label="Basculer vers la vue d'un rôle"
                  value={previewRoleId ?? ''}
                  onChange={(e) => handleSwitchRoleView(e.target.value || null, null)}
                  className="px-2 lg:px-2.5 py-1.5 min-h-[36px] text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800 max-w-[140px] sm:max-w-[210px]"
                >
                  <option value="">Vue : Super Administrateur</option>
                  {inspectableRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      Vue : {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {isOffline && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 whitespace-nowrap">
                <CloudOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Hors connexion</span>
                <span>({offlineQueue.length + offlineDocQueue.length})</span>
              </span>
            )}
            <button
              type="button"
              aria-label="Déconnexion"
              onClick={handleLogout}
              className="min-h-[40px] min-w-[40px] px-2.5 lg:px-3.5 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Déconnexion</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1280px] w-full mx-auto">
          {user.is_super_admin && previewRoleId && activePreviewRole && (
            <section
              data-testid="role-preview-banner"
              className="mb-4 lg:mb-6 bg-slate-900 text-white rounded-xl p-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 lg:gap-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Eye className="h-4 w-4 shrink-0" />
                  <span>Contrôle de vue métier · Rôle inspecté : {activePreviewRole.name}</span>
                </div>
                <p className="text-xs text-slate-300">
                  {activePreviewRole.description || 'Simulation active des permissions et menus du rôle.'}{' '}
                  ({activeUser?.permissions.length ?? 0} permission(s) actives)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  <label htmlFor="preview-scope-user" className="text-xs text-slate-300 whitespace-nowrap">
                    Périmètre :
                  </label>
                  <select
                    id="preview-scope-user"
                    aria-label="Périmètre chantier simulé"
                    value={previewUserId ?? ''}
                    onChange={(e) => handleSwitchRoleView(previewRoleId, e.target.value || null)}
                    className="px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 text-white rounded-lg"
                  >
                    <option value="">Tous les chantiers (simulation)</option>
                    {roleMatchingUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.projects.length} chantier{u.projects.length > 1 ? 's' : ''})
                      </option>
                    ))}
                    <option value="__none__">Aucun chantier affecté</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleSwitchRoleView(null, null)}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                >
                  Revenir en vue Super Admin
                </button>
              </div>
            </section>
          )}

          {bootstrapMfaSecret && (
            <div className="mb-6 p-4 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs">
                <p className="font-semibold text-amber-400">
                  Clé MFA TOTP générée lors du Bootstrap initial
                </p>
                <p className="mt-1 font-mono select-all">{bootstrapMfaSecret}</p>
              </div>
              <button
                type="button"
                onClick={() => setBootstrapMfaSecret(null)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg shrink-0"
              >
                Fermer
              </button>
            </div>
          )}

          {loadingData && projects.length === 0 && activeTab === 'overview' ? (
            <div className="space-y-4">
              <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
                <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
                <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
                <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
                <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && activeUser && (
                <DashboardOverview
                  user={activeUser}
                  roles={inspectableRoles}
                  projects={projects}
                  reports={reports}
                  documents={documents}
                  financeEntries={financeEntries}
                  maintenanceTasks={maintenanceTasks}
                  auditLogs={auditLogs}
                  onNavigate={(tab) => {
                    setPendingDocType(null);
                    setActiveTab(tab as NavTab);
                  }}
                  onOpenDocType={(docType) => {
                    setPendingDocType(docType);
                    setActiveTab('plans');
                  }}
                  onInspectRole={(roleId) => handleSwitchRoleView(roleId, null)}
                />
              )}

              {(activeTab === 'projects' || activeTab === 'reports') && activeUser && (
                <ProjectsAndFieldView
                  mode={activeTab}
                  user={activeUser}
                  projects={projects}
                  reports={reports}
                  plans={plans}
                  isOffline={isOffline}
                  offlineQueue={offlineQueue}
                  onToggleOffline={() => setSimulatedOffline((v) => !v)}
                  onQueueOfflineReport={(draft) => {
                    const next = addOfflineReportDraft(user.id, draft);
                    setOfflineQueue(next);
                  }}
                  onSyncOfflineQueue={handleSyncOfflineQueue}
                  onRefresh={() => loadWorkspaceData(user)}
                />
              )}

              {activeTab === 'plans' && activeUser && (
                <DocumentsMatrixView
                  user={activeUser}
                  projects={projects}
                  documents={documents}
                  plans={plans}
                  cloudFiles={cloudPlans}
                  cloudStatus={cloudStatus}
                  isOffline={isOffline}
                  offlineDocQueue={offlineDocQueue}
                  initialDocType={pendingDocType}
                  onToggleOffline={() => setSimulatedOffline((v) => !v)}
                  onQueueOfflineDoc={(draft) => {
                    const next = addOfflineDocDraft(user.id, draft);
                    setOfflineDocQueue(next);
                  }}
                  onSyncOfflineDocs={handleSyncOfflineDocs}
                  onRefresh={() => loadWorkspaceData(user)}
                />
              )}

          {activeTab === 'inventory' &&
          activeUser &&
          (activeUser.is_super_admin ||
            activeUser.is_dg ||
            activeUser.roles.some((r) =>
              ['comptable', 'directeur_general', 'dg', 'super_admin'].includes(
                r.code.toLowerCase(),
              ),
            )) && (
            <StockManagementPanel
              previewHeaders={
                typeof previewRoleId !== 'undefined' && previewRoleId
                  ? { 'X-Preview-Role-Id': previewRoleId }
                  : {}
              }
              projects={projects}
            />
          )}

          {(activeTab === 'finance' || activeTab === 'maintenance') &&
            activeUser && (
              <OperationsView
                mode={activeTab}
                user={activeUser}
                projects={projects}
                inventoryItems={inventoryItems}
                movements={movements}
                purchases={purchases}
                financeEntries={financeEntries}
                maintenanceTasks={maintenanceTasks}
                onRefresh={() => loadWorkspaceData(user)}
              />
            )}

              {(activeTab === 'admin_users' ||
                activeTab === 'admin_roles' ||
                activeTab === 'admin_audit' ||
                activeTab === 'admin_security') && (
                <AdminGovernanceView
                  mode={activeTab}
                  users={adminUsers}
                  roles={roles}
                  permissions={permissions}
                  projects={projects}
                  auditLogs={auditLogs}
                  loginHistory={loginHistory}
                  securitySettings={securitySettings}
                  onInspectRole={(roleId, userId) => handleSwitchRoleView(roleId, userId ?? null)}
                  onRefresh={() => loadWorkspaceData(user)}
                />
              )}

              {activeTab === 'my_security' && (
                <PersonalSecurityView user={user} onRefreshMe={() => loadWorkspaceData(user)} />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Android/iOS Fixed Bottom Thumb Tab Bar (< 1024px) */}
      {mobileBottomItems.length > 0 && (
        <nav
          data-testid="mobile-bottom-nav"
          aria-label="Navigation rapide mobile"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid"
          style={{ gridTemplateColumns: `repeat(${mobileBottomItems.length}, minmax(0, 1fr))` }}
        >
          {mobileBottomItems.map((item) => {
            const Icon = item.Icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onSelect}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  item.active ? 'text-amber-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-5 w-5 ${item.active ? 'text-amber-600' : 'text-slate-500'}`} />
                <span className="truncate max-w-full px-1">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Unused icon tidy */}
      <Lock className="hidden" />
    </div>
  );
}
