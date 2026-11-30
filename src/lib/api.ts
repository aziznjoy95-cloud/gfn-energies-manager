import type {
  AccountStatus,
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
  Permission,
  PlanPdfCategory,
  PlanPdfVisibility,
  Project,
  PurchaseRequest,
  Role,
  RoleViewPreviewInfo,
  SecuritySettings,
  SiteDocument,
  StockMovement,
  TechnicalPlan,
  UserProfile,
  UserSessionInfo,
} from '../shared/types';

// Session token & preview state live strictly in JS memory (never localStorage/sessionStorage).
let memoryToken: string | null = null;
let memoryPreviewRoleId: string | null = null;
let memoryPreviewUserId: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  if (!token) {
    memoryPreviewRoleId = null;
    memoryPreviewUserId = null;
  }
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setPreviewRoleContext(roleId: string | null, userId: string | null = null): void {
  memoryPreviewRoleId = roleId;
  memoryPreviewUserId = roleId ? userId : null;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; skipPreview?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  if (!options.skipPreview && memoryPreviewRoleId) {
    headers['X-Preview-Role-Id'] = memoryPreviewRoleId;
    if (memoryPreviewUserId) {
      headers['X-Preview-User-Id'] = memoryPreviewUserId;
    }
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, payload.error || `Erreur serveur (${res.status})`);
  }
  return payload as T;
}

export const apiClient = {
  getBootstrapStatus: () =>
    request<{ is_completed: boolean; bootstrapped_at: string | null; min_password_length: number }>(
      '/api/bootstrap/status',
    ),

  bootstrap: (body: {
    full_name: string;
    email: string;
    password: string;
    enable_mfa: boolean;
    seed_demo_team: boolean;
    demo_team_password?: string;
  }) =>
    request<{ token: string; user: AuthenticatedSessionUser; mfa_secret: string | null }>(
      '/api/bootstrap',
      { method: 'POST', body },
    ),

  login: (body: { email: string; password: string; totp_code?: string }) =>
    request<{ token?: string; user?: AuthenticatedSessionUser; mfa_required?: boolean }>(
      '/api/auth/login',
      { method: 'POST', body },
    ),

  activateAccount: (body: { token: string; new_password: string }) =>
    request<{ success: boolean; email: string }>('/api/auth/activate', { method: 'POST', body }),

  logout: () => request<{ success: boolean }>('/api/auth/logout', { method: 'POST' }),

  getMe: () =>
    request<{
      user: AuthenticatedSessionUser;
      effective_user?: AuthenticatedSessionUser;
      preview?: RoleViewPreviewInfo | null;
    }>('/api/me'),

  recordRoleViewAudit: (body: {
    role_id: string | null;
    role_name?: string;
    scoped_user_name?: string | null;
  }) =>
    request<{ success: boolean }>('/api/admin/role-view-audit', {
      method: 'POST',
      body,
      skipPreview: true,
    }),

  changeMyPassword: (body: { current_password: string; new_password: string }) =>
    request<{ success: boolean }>('/api/me/change-password', { method: 'POST', body, skipPreview: true }),

  getMySecurity: () =>
    request<{ login_history: LoginHistoryEntry[]; sessions: UserSessionInfo[] }>('/api/me/security', {
      skipPreview: true,
    }),

  revokeMySession: (sessionId: string) =>
    request<{ success: boolean }>(`/api/me/sessions/${sessionId}/revoke`, {
      method: 'POST',
      skipPreview: true,
    }),

  setupMfa: () =>
    request<{ secret: string; otpauth_url: string }>('/api/me/mfa/setup', {
      method: 'POST',
      skipPreview: true,
    }),

  enableMfa: (totp_code: string) =>
    request<{ success: boolean }>('/api/me/mfa/enable', {
      method: 'POST',
      body: { totp_code },
      skipPreview: true,
    }),

  disableMfa: (current_password: string) =>
    request<{ success: boolean }>('/api/me/mfa/disable', {
      method: 'POST',
      body: { current_password },
      skipPreview: true,
    }),

  // Admin: Users & Roles (skipPreview allows Super Admin catalog refresh regardless of active role preview)
  getUsers: (skipPreview = false) => request<{ users: UserProfile[] }>('/api/users', { skipPreview }),

  createUser: (body: {
    full_name: string;
    email: string;
    phone: string;
    department: string;
    role_ids: string[];
    project_ids: string[];
    mode: 'invite' | 'direct';
    initial_password?: string;
  }) =>
    request<{ user_id: string; status: AccountStatus; activation_token: string | null }>('/api/users', {
      method: 'POST',
      body,
    }),

  updateUserRoles: (userId: string, role_ids: string[]) =>
    request<{ success: boolean }>(`/api/users/${userId}/roles`, { method: 'PUT', body: { role_ids } }),

  updateUserProjects: (userId: string, assignments: { project_id: string; site_role: string }[]) =>
    request<{ success: boolean }>(`/api/users/${userId}/projects`, {
      method: 'PUT',
      body: { assignments },
    }),

  updateUserStatus: (userId: string, status: AccountStatus, reason: string) =>
    request<{ success: boolean; status: AccountStatus }>(`/api/users/${userId}/status`, {
      method: 'POST',
      body: { status, reason },
    }),

  resetUserPassword: (userId: string) =>
    request<{ success: boolean; reset_token: string; expires_at: string }>(
      `/api/users/${userId}/reset-password`,
      { method: 'POST' },
    ),

  revokeUserSessions: (userId: string) =>
    request<{ success: boolean }>(`/api/users/${userId}/revoke-sessions`, { method: 'POST' }),

  getRolesAndPermissions: (skipPreview = false) =>
    request<{ roles: Role[]; permissions: Permission[] }>('/api/roles', { skipPreview }),

  createRole: (body: { name: string; description: string; permission_ids: string[] }) =>
    request<{ role_id: string; name: string; code: string }>('/api/roles', { method: 'POST', body }),

  updateRole: (roleId: string, body: { name?: string; description?: string; permission_ids: string[] }) =>
    request<{ success: boolean }>(`/api/roles/${roleId}`, { method: 'PUT', body }),

  getAuditLogs: () => request<{ logs: AuditLogEntry[] }>('/api/audit-logs'),

  getGlobalLoginHistory: () => request<{ history: LoginHistoryEntry[] }>('/api/login-history'),

  getSecuritySettings: () => request<{ settings: SecuritySettings }>('/api/security-settings'),

  updateSecuritySettings: (body: Partial<SecuritySettings>) =>
    request<{ success: boolean }>('/api/security-settings', { method: 'PUT', body }),

  // ERP Modules
  getProjects: () => request<{ projects: Project[]; scope: 'all' | 'assigned_projects' }>('/api/projects'),

  createProject: (body: {
    code: string;
    name: string;
    client_name: string;
    location: string;
    budget_xaf: number;
    start_date: string;
  }) => request<{ id: string }>('/api/projects', { method: 'POST', body }),

  getDailyReports: (projectId?: string) =>
    request<{ reports: DailyReport[] }>(
      projectId ? `/api/daily-reports?project_id=${encodeURIComponent(projectId)}` : '/api/daily-reports',
    ),

  createDailyReport: (body: {
    project_id: string;
    report_date: string;
    weather: string;
    workers_count: number;
    summary: string;
    issues: string;
    progress_delta: number;
  }) => request<{ id: string }>('/api/daily-reports', { method: 'POST', body }),

  syncOfflineReports: (reports: unknown[]) =>
    request<{ synced_ids: string[]; rejected: { client_offline_id: string; reason: string }[] }>(
      '/api/daily-reports/sync',
      { method: 'POST', body: { reports } },
    ),

  validateDailyReport: (id: string) =>
    request<{ success: boolean }>(`/api/daily-reports/${id}/validate`, { method: 'POST' }),

  getPlans: () => request<{ plans: TechnicalPlan[] }>('/api/plans'),

  createPlan: (body: {
    project_id: string;
    title: string;
    reference_code: string;
    version: string;
    category: string;
  }) => request<{ id: string }>('/api/plans', { method: 'POST', body }),

  publishPlan: (id: string) =>
    request<{ success: boolean }>(`/api/plans/${id}/publish`, { method: 'POST' }),

  getDocuments: (projectId?: string) =>
    request<{ documents: SiteDocument[] }>(
      projectId ? `/api/documents?project_id=${encodeURIComponent(projectId)}` : '/api/documents',
    ),

  createDocument: (body: {
    project_id: string;
    doc_type: CompanyDocType;
    reference_code: string;
    title: string;
    version: string;
    payload: Record<string, unknown>;
    submit_now?: boolean;
  }) => request<{ id: string; status: string }>('/api/documents', { method: 'POST', body }),

  syncOfflineDocuments: (documents: unknown[]) =>
    request<{ synced_ids: string[]; rejected: { client_offline_id: string; reason: string }[] }>(
      '/api/documents/sync',
      { method: 'POST', body: { documents } },
    ),

  decideDocument: (
    id: string,
    body: { decision: 'validated' | 'rejected'; comment?: string; client_approval_name?: string },
  ) => request<{ success: boolean; status: string }>(`/api/documents/${id}/decision`, { method: 'POST', body }),

  getInventory: (month?: string) =>
    request<{
      period_month: string;
      items: InventoryItem[];
      movements: StockMovement[];
      alerts_count: number;
    }>(month ? `/api/inventory?month=${encodeURIComponent(month)}` : '/api/inventory'),

  saveMonthlyInventoryInit: (body: Record<string, unknown>) =>
    request<{ success: boolean; item_id: string }>('/api/inventory/monthly-init', {
      method: 'POST',
      body,
    }),

  createStockMovement: (body: {
    item_id: string;
    project_id?: string | null;
    movement_type: 'in' | 'out' | 'transfer';
    quantity: number;
    reference: string;
    note?: string;
  }) =>
    request<{ success: boolean; quantity: number; low_stock_alert?: boolean }>(
      '/api/inventory/movements',
      { method: 'POST', body },
    ),

    exportInventorySageCsv: async (month: string): Promise<Blob> => {
      const headers: Record<string, string> = {};
      if (memoryToken) {
        headers.Authorization = `Bearer ${memoryToken}`;
      }
      if (memoryPreviewRoleId) {
        headers['X-Preview-Role-Id'] = memoryPreviewRoleId;
        if (memoryPreviewUserId) {
          headers['X-Preview-User-Id'] = memoryPreviewUserId;
        }
      }
      const res = await fetch(
        `/api/inventory/export-sage?month=${encodeURIComponent(month)}`,
        { headers },
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new ApiError(res.status, payload.error || `Erreur export SAGE (${res.status})`);
      }
      return res.blob();
    },

  getPurchases: () => request<{ purchases: PurchaseRequest[] }>('/api/purchases'),

  createPurchase: (body: { project_id: string; title: string; supplier: string; amount_xaf: number }) =>
    request<{ id: string }>('/api/purchases', { method: 'POST', body }),

  decidePurchase: (id: string, decision: 'approved' | 'rejected') =>
    request<{ success: boolean }>(`/api/purchases/${id}/decision`, { method: 'POST', body: { decision } }),

  getFinance: () => request<{ entries: FinancialEntry[] }>('/api/finance'),

  createFinanceEntry: (body: {
    project_id: string;
    entry_type: 'quote' | 'expense' | 'invoice';
    reference: string;
    label: string;
    amount_xaf: number;
  }) => request<{ id: string }>('/api/finance', { method: 'POST', body }),

  decideFinanceEntry: (id: string, decision: 'approved' | 'rejected') =>
    request<{ success: boolean }>(`/api/finance/${id}/decision`, { method: 'POST', body: { decision } }),

  getMaintenance: () => request<{ tasks: MaintenanceTask[] }>('/api/maintenance'),

  createMaintenanceTask: (body: {
    project_id: string;
    equipment: string;
    task_type: 'preventive' | 'corrective' | 'quality_check';
    priority: 'low' | 'medium' | 'high';
    scheduled_date: string;
    notes: string;
  }) => request<{ id: string }>('/api/maintenance', { method: 'POST', body }),

  updateMaintenanceStatus: (id: string, status: 'open' | 'in_progress' | 'completed') =>
    request<{ success: boolean }>(`/api/maintenance/${id}`, { method: 'PATCH', body: { status } }),

  // Cloud PDF Plans (Unifilaire / Multifilaire / Implantation)
  getCloudPlanStatus: () => request<CloudStorageStatus>('/api/cloud-plans/status'),

  getCloudPlans: (filters?: { project_id?: string; category?: string }) => {
    const params = new URLSearchParams();
    if (filters?.project_id) params.set('project_id', filters.project_id);
    if (filters?.category && filters.category !== 'all') params.set('category', filters.category);
    const qs = params.toString();
    return request<{
      files: CloudPlanFile[];
      storage_mode: CloudStorageStatus['storage_mode'];
      bucket_label: string;
    }>(qs ? `/api/cloud-plans?${qs}` : '/api/cloud-plans');
  },

  uploadCloudPlan: (body: {
    project_id: string;
    document_id?: string | null;
    plan_category: PlanPdfCategory;
    reference_code: string;
    title: string;
    version: string;
    file_name: string;
    mime_type: string;
    file_base64: string;
    visibility: PlanPdfVisibility;
  }) =>
    request<{
      id: string;
      file_name: string;
      storage_provider: CloudStorageStatus['storage_mode'];
      storage_bucket: string;
    }>('/api/cloud-plans', { method: 'POST', body }),

  fetchCloudPlanBlob: async (id: string, download = false): Promise<Blob> => {
    const headers: Record<string, string> = {};
    if (memoryToken) {
      headers.Authorization = `Bearer ${memoryToken}`;
    }
    if (memoryPreviewRoleId) {
      headers['X-Preview-Role-Id'] = memoryPreviewRoleId;
      if (memoryPreviewUserId) {
        headers['X-Preview-User-Id'] = memoryPreviewUserId;
      }
    }
    const url = `/api/cloud-plans/${encodeURIComponent(id)}/file${download ? '?download=1' : ''}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new ApiError(res.status, payload.error || `Erreur téléchargement (${res.status})`);
    }
    return res.blob();
  },

  deleteCloudPlan: (id: string) =>
    request<{ success: boolean }>(`/api/cloud-plans/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
