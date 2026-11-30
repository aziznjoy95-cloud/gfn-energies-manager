export type AccountStatus = 'invited' | 'active' | 'expired' | 'suspended' | 'disabled';

export type PermissionModule =
  | 'users'
  | 'roles'
  | 'projects'
  | 'daily_reports'
  | 'plans'
  | 'documents'
  | 'inventory'
  | 'purchases'
  | 'finance'
  | 'maintenance'
  | 'audit'
  | 'security_settings';

export type PermissionAction =
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'export'
  | 'admin';

export type PermissionScope = 'all' | 'assigned_projects';

export interface Permission {
  id: string;
  code: string;
  module: PermissionModule;
  action: PermissionAction;
  resource: string;
  scope: PermissionScope;
  requires_approval: boolean;
  label_fr: string;
}

export interface Role {
  id: string;
  code: string;
  name: string;
  description: string;
  is_system: boolean;
  is_assignable: boolean;
  created_at: string;
  permissions?: Permission[];
}

export interface UserRoleSummary {
  id: string;
  code: string;
  name: string;
}

export interface UserProjectSummary {
  id: string;
  code: string;
  name: string;
  site_role: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  department: string;
  status: AccountStatus;
  mfa_enabled: boolean;
  must_change_password: boolean;
  created_at: string;
  updated_at: string;
  roles: UserRoleSummary[];
  projects: UserProjectSummary[];
}

export interface AuthenticatedSessionUser {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  department: string;
  status: AccountStatus;
  mfa_enabled: boolean;
  must_change_password: boolean;
  roles: UserRoleSummary[];
  permissions: Permission[];
  assigned_project_ids: string[];
  is_super_admin: boolean;
  is_dg: boolean;
  session_id: string;
}

export interface RoleViewPreviewInfo {
  role_id: string;
  role_code: string;
  role_name: string;
  scoped_user_id: string | null;
  scoped_user_name: string | null;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  client_name: string;
  location: string;
  image_url: string;
  budget_xaf: number;
  spent_xaf: number;
  progress_pct: number;
  status: 'planned' | 'active' | 'completed' | 'on_hold';
  start_date: string;
  created_at: string;
  assigned_members?: { user_id: string; full_name: string; site_role: string; status: AccountStatus }[];
}

export interface DailyReport {
  id: string;
  project_id: string;
  project_name?: string;
  project_code?: string;
  author_id: string;
  author_name: string;
  report_date: string;
  weather: string;
  workers_count: number;
  summary: string;
  issues: string;
  progress_delta: number;
  client_offline_id?: string | null;
  synced_from_offline: boolean;
  status: 'submitted' | 'validated';
  created_at: string;
}

export interface TechnicalPlan {
  id: string;
  project_id: string;
  project_name?: string;
  title: string;
  reference_code: string;
  version: string;
  category: string;
  status: 'draft' | 'published' | 'archived';
  author_id: string;
  author_name: string;
  approved_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  min_threshold: number;
  unit_cost_xaf: number;
  project_id: string | null;
  project_name?: string;
  updated_at: string;
}

export interface StockMovement {
  id: string;
  item_id: string;
  item_name?: string;
  project_id: string | null;
  project_name?: string;
  movement_type: 'in' | 'out' | 'transfer';
  quantity: number;
  reference: string;
  actor_id: string;
  actor_name: string;
  created_at: string;
}

export interface PurchaseRequest {
  id: string;
  project_id: string;
  project_name?: string;
  title: string;
  supplier: string;
  amount_xaf: number;
  status: 'pending' | 'approved' | 'rejected';
  requested_by: string;
  requester_name: string;
  approved_by?: string | null;
  created_at: string;
}

export interface FinancialEntry {
  id: string;
  project_id: string;
  project_name?: string;
  entry_type: 'quote' | 'expense' | 'invoice';
  reference: string;
  label: string;
  amount_xaf: number;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  created_by: string;
  creator_name: string;
  approved_by?: string | null;
  created_at: string;
}

export interface MaintenanceTask {
  id: string;
  project_id: string;
  project_name?: string;
  equipment: string;
  task_type: 'preventive' | 'corrective' | 'quality_check';
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_progress' | 'completed';
  assigned_to_name: string;
  scheduled_date: string;
  notes: string;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  target_label: string;
  session_id: string | null;
  previous_state: string | null;
  new_state: string | null;
  outcome: 'ALLOWED' | 'DENIED';
  reason: string | null;
  created_at: string;
}

export interface LoginHistoryEntry {
  id: string;
  user_id: string | null;
  email: string;
  outcome: 'SUCCESS' | 'FAILED' | 'MFA_REQUIRED';
  reason: string | null;
  ip_address: string;
  user_agent: string;
  created_at: string;
}

export interface UserSessionInfo {
  id: string;
  user_id: string;
  user_agent: string;
  ip_address: string;
  is_revoked: boolean;
  revoked_reason: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current?: boolean;
}

export interface SecuritySettings {
  id: string;
  require_mfa_admins: boolean;
  require_mfa_all: boolean;
  min_password_length: number;
  session_timeout_minutes: number;
  max_failed_logins: number;
  offline_sync_retention_days: number;
  updated_by: string | null;
  updated_at: string;
}

export interface OfflineReportDraft {
  client_offline_id: string;
  project_id: string;
  project_name: string;
  report_date: string;
  weather: string;
  workers_count: number;
  summary: string;
  issues: string;
  progress_delta: number;
  created_at_offline: string;
}

export type CompanyDocType =
  | 'plan_unifilaire'
  | 'bilan_solaire'
  | 'checklist_dc_terre'
  | 'pv_reception'
  | 'doe';

export type SiteDocumentStatus = 'draft' | 'submitted' | 'validated' | 'rejected';

export interface SiteDocument {
  id: string;
  project_id: string;
  project_name?: string;
  project_code?: string;
  project_client?: string;
  project_location?: string;
  doc_type: CompanyDocType;
  reference_code: string;
  title: string;
  domain: string;
  version: string;
  payload: Record<string, unknown>;
  status: SiteDocumentStatus;
  author_id: string;
  author_name: string;
  author_role_name: string;
  validator_id?: string | null;
  validator_name?: string | null;
  validator_comment?: string | null;
  validated_at?: string | null;
  client_approval_name?: string | null;
  client_approved_at?: string | null;
  client_offline_id?: string | null;
  synced_from_offline: boolean;
  created_at: string;
  updated_at: string;
}

export interface OfflineDocumentDraft {
  client_offline_id: string;
  project_id: string;
  project_name: string;
  doc_type: CompanyDocType;
  reference_code: string;
  title: string;
  version: string;
  payload: Record<string, unknown>;
  created_at_offline: string;
}

export type PlanPdfCategory = 'unifilaire' | 'multifilaire' | 'implantation';

export type PlanPdfVisibility = 'all_staff' | 'assigned_projects';

export interface CloudPlanFile {
  id: string;
  project_id: string;
  project_code?: string;
  project_name?: string;
  document_id?: string | null;
  plan_category: PlanPdfCategory;
  reference_code: string;
  title: string;
  version: string;
  file_name: string;
  file_size_bytes: number;
  sha256_hex: string;
  storage_provider: 's3_compatible' | 'local_vault';
  storage_bucket: string;
  visibility: PlanPdfVisibility;
  uploaded_by: string;
  uploader_name: string;
  uploader_role_name: string;
  created_at: string;
}

export interface CloudStorageStatus {
  storage_mode: 's3_compatible' | 'local_vault';
  bucket_label: string;
  max_file_mb: number;
  can_upload: boolean;
}

export function formatXAF(amount: number): string {
  return `${new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount))} XAF`;
}

export function formatDoualaDateTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Africa/Douala',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return isoString;
  }
}

export function formatDoualaDate(isoString: string): string {
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Africa/Douala',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  } catch {
    return isoString;
  }
}

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  invited: 'Invitation',
  active: 'Actif',
  expired: 'Expiré',
  suspended: 'Suspendu',
  disabled: 'Désactivé',
};
