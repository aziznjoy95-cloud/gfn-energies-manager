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
    } else if (hasAccess('inventory', 'read')) {
      items.push({
        key: 'inventory',
        label: 'Stocks',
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
              <span className="font-display text-sm font-bold text-white">GFN ENERGIES</span>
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

              {(activeTab === 'inventory' ||
                activeTab === 'finance' ||
                activeTab === 'maintenance') && activeUser && (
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
