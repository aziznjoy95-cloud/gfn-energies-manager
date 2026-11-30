import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient, type Client, type InValue } from '@libsql/client';
import { PERMISSION_CATALOG } from './rbac';
import { buildSamplePlanPdfBuffer } from './cloudStorage';

export type DbClient = Client;

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export async function initDatabase(dbFilePath?: string): Promise<Client> {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoAuthToken = process.env.TURSO_AUTH_TOKEN?.trim();

  let url: string;
  if (tursoUrl) {
    url = tursoUrl;
  } else {
    const targetPath = dbFilePath ?? path.resolve(process.cwd(), 'data', 'gfn-energies.sqlite');
    if (targetPath === ':memory:') {
      url = ':memory:';
    } else {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      url = `file:${targetPath}`;
    }
  }

  const db = createClient({
    url,
    authToken: tursoUrl ? tursoAuthToken : undefined,
  });

  await db.execute('PRAGMA foreign_keys = ON;');
  if (!tursoUrl && url !== ':memory:') {
    await db.execute('PRAGMA journal_mode = WAL;');
  }

  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      status TEXT NOT NULL DEFAULT 'invited',
      mfa_enabled INTEGER NOT NULL DEFAULT 0,
      mfa_secret TEXT,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_assignable INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      scope TEXT NOT NULL,
      requires_approval INTEGER NOT NULL DEFAULT 0,
      label_fr TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_id)
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      assigned_by TEXT,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      client_name TEXT NOT NULL,
      location TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      budget_xaf INTEGER NOT NULL,
      spent_xaf INTEGER NOT NULL DEFAULT 0,
      progress_pct INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      start_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_projects (
      user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_role TEXT NOT NULL DEFAULT 'Intervenant',
      assigned_by TEXT,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY (user_id, project_id)
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'activation',
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      is_revoked INTEGER NOT NULL DEFAULT 0,
      revoked_reason TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_status_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      changed_by TEXT,
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_history (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      email TEXT NOT NULL,
      outcome TEXT NOT NULL,
      reason TEXT,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      target_label TEXT NOT NULL,
      session_id TEXT,
      previous_state TEXT,
      new_state TEXT,
      outcome TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_settings (
      id TEXT PRIMARY KEY,
      require_mfa_admins INTEGER NOT NULL DEFAULT 0,
      require_mfa_all INTEGER NOT NULL DEFAULT 0,
      min_password_length INTEGER NOT NULL DEFAULT 8,
      session_timeout_minutes INTEGER NOT NULL DEFAULT 480,
      max_failed_logins INTEGER NOT NULL DEFAULT 5,
      offline_sync_retention_days INTEGER NOT NULL DEFAULT 30,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_bootstrap (
      id TEXT PRIMARY KEY,
      is_completed INTEGER NOT NULL DEFAULT 0,
      super_admin_id TEXT,
      bootstrapped_at TEXT,
      operator_note TEXT
    );

    CREATE TABLE IF NOT EXISTS daily_reports (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES user_profiles(id),
      author_name TEXT NOT NULL,
      report_date TEXT NOT NULL,
      weather TEXT NOT NULL,
      workers_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      issues TEXT NOT NULL DEFAULT '',
      progress_delta INTEGER NOT NULL DEFAULT 0,
      client_offline_id TEXT,
      synced_from_offline INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'submitted',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS technical_plans (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      version TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      author_id TEXT NOT NULL REFERENCES user_profiles(id),
      author_name TEXT NOT NULL,
      approved_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      min_threshold INTEGER NOT NULL DEFAULT 5,
      unit_cost_xaf INTEGER NOT NULL DEFAULT 0,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      movement_type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      reference TEXT NOT NULL,
      actor_id TEXT NOT NULL REFERENCES user_profiles(id),
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_requests (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      supplier TEXT NOT NULL,
      amount_xaf INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT NOT NULL REFERENCES user_profiles(id),
      requester_name TEXT NOT NULL,
      approved_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_entries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL,
      reference TEXT NOT NULL,
      label TEXT NOT NULL,
      amount_xaf INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_by TEXT NOT NULL REFERENCES user_profiles(id),
      creator_name TEXT NOT NULL,
      approved_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      equipment TEXT NOT NULL,
      task_type TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'open',
      assigned_to_name TEXT NOT NULL,
      scheduled_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_documents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      title TEXT NOT NULL,
      domain TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT 'v1.0',
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft',
      author_id TEXT NOT NULL REFERENCES user_profiles(id),
      author_name TEXT NOT NULL,
      author_role_name TEXT NOT NULL DEFAULT '',
      validator_id TEXT,
      validator_name TEXT,
      validator_comment TEXT,
      validated_at TEXT,
      client_approval_name TEXT,
      client_approved_at TEXT,
      client_offline_id TEXT,
      synced_from_offline INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plan_pdf_files (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id TEXT,
      plan_category TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      title TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT 'v1.0',
      file_name TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      sha256_hex TEXT NOT NULL,
      storage_provider TEXT NOT NULL DEFAULT 'local_vault',
      storage_bucket TEXT NOT NULL DEFAULT '',
      object_key TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'all_staff',
      uploaded_by TEXT NOT NULL REFERENCES user_profiles(id),
      uploader_name TEXT NOT NULL,
      uploader_role_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_monthly_snapshots (
      id TEXT PRIMARY KEY,
      period_month TEXT NOT NULL,           -- Format 'YYYY-MM', ex: '2026-12'
      item_id TEXT NOT NULL,
      initial_qty REAL NOT NULL DEFAULT 0,
      min_threshold REAL NOT NULL DEFAULT 0,
      unit_price_xaf INTEGER NOT NULL DEFAULT 0,
      recorded_by TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(period_month, item_id)
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_login_history_created ON login_history(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_daily_reports_project ON daily_reports(project_id, report_date DESC);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, is_revoked);
    CREATE INDEX IF NOT EXISTS idx_site_documents_project ON site_documents(project_id, doc_type, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_plan_pdf_project ON plan_pdf_files(project_id, plan_category, created_at DESC);
  `);

  const inventoryAlterStatements = [
    'ALTER TABLE inventory_items ADD COLUMN min_quantity REAL NOT NULL DEFAULT 5',
    'ALTER TABLE inventory_items ADD COLUMN unit_price_xaf INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE inventory_items ADD COLUMN updated_at TEXT',
  ];
  for (const stmt of inventoryAlterStatements) {
    try {
      await db.execute(stmt);
    } catch {
      // Spalte existiert bereits
    }
  }
  
  await seedInitialCatalogAndSites(db);
  return db;
}

async function queryOne<T = Record<string, unknown>>(
  db: Client,
  sql: string,
  args: InValue[] = [],
): Promise<T | undefined> {
  const res = await db.execute({ sql, args });
  return res.rows[0] as unknown as T | undefined;
}

async function seedInitialCatalogAndSites(db: Client): Promise<void> {
  const now = new Date().toISOString();

  // Bootstrap state row
  const bootstrapRow = await queryOne(db, 'SELECT id FROM admin_bootstrap WHERE id = ?', ['singleton']);
  if (!bootstrapRow) {
    await db.execute({
      sql: 'INSERT INTO admin_bootstrap (id, is_completed, super_admin_id, bootstrapped_at, operator_note) VALUES (?, 0, NULL, NULL, NULL)',
      args: ['singleton'],
    });
  }

  // Default security settings
  const secRow = await queryOne(db, 'SELECT id FROM security_settings WHERE id = ?', ['default']);
  if (!secRow) {
    await db.execute({
      sql: `INSERT INTO security_settings (id, require_mfa_admins, require_mfa_all, min_password_length, session_timeout_minutes, max_failed_logins, offline_sync_retention_days, updated_by, updated_at)
            VALUES ('default', 0, 0, 8, 480, 5, 30, 'Système', ?)`,
      args: [now],
    });
  }

  // Upsert permission catalog
  await db.batch(
    PERMISSION_CATALOG.map((p) => ({
      sql: `INSERT OR IGNORE INTO permissions (id, code, module, action, resource, scope, requires_approval, label_fr)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        `perm_${p.code.replace(/\./g, '_')}`,
        p.code,
        p.module,
        p.action,
        p.resource,
        p.scope,
        p.requires_approval ? 1 : 0,
        p.label_fr,
      ],
    })),
    'write',
  );

  // Seed predefined roles
  const existingRoles = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM roles');
  if (Number(existingRoles?.cnt ?? 0) === 0) {
    const rolesSeed = [
      {
        id: 'role_super_admin',
        code: 'super_admin',
        name: 'Super Administrateur',
        description: 'Propriétaire technique de la plateforme : comptes, rôles, permissions, sécurité et audit.',
        is_system: 1,
        is_assignable: 0,
        perms: PERMISSION_CATALOG.map((p) => p.code),
      },
      {
        id: 'role_directeur_general',
        code: 'directeur_general',
        name: 'Directeur Général',
        description: 'Direction exécutive globale des chantiers, finances XAF, stocks, maintenance et performance sans accès admin technique.',
        is_system: 1,
        is_assignable: 1,
        perms: [
          'projects.read.all',
          'projects.create',
          'projects.update',
          'daily_reports.read.all',
          'daily_reports.approve',
          'plans.read.all',
          'plans.approve',
          'documents.read.all',
          'documents.approve',
          'inventory.read',
          'inventory.approve',
          'purchases.read',
          'purchases.approve',
          'finance.read',
          'finance.approve',
          'finance.export',
          'maintenance.read.all',
          'audit.read',
        ],
      },
      {
        id: 'role_ingenieur',
        code: 'ingenieur',
        name: 'Ingénieur Énergie',
        description: 'Conception et publication des plans électriques, supervision technique et validation des rapports sur chantiers attribués.',
        is_system: 1,
        is_assignable: 1,
        perms: [
          'projects.read.assigned',
          'daily_reports.read.assigned',
          'daily_reports.create.assigned',
          'daily_reports.approve',
          'plans.read.assigned',
          'plans.create.assigned',
          'plans.approve',
          'documents.read.assigned',
          'documents.create.assigned',
          'documents.approve',
          'inventory.read',
          'maintenance.read.assigned',
          'maintenance.create.assigned',
          'maintenance.update.assigned',
        ],
      },
      {
        id: 'role_chef_chantier',
        code: 'chef_chantier',
        name: 'Chef de chantier',
        description: 'Coordination terrain, gestion du stock chantier, demandes d\'achat et validation quotidienne.',
        is_system: 1,
        is_assignable: 1,
        perms: [
          'projects.read.assigned',
          'daily_reports.read.assigned',
          'daily_reports.create.assigned',
          'daily_reports.approve',
          'plans.read.assigned',
          'plans.create.assigned',
          'documents.read.assigned',
          'documents.create.assigned',
          'documents.approve',
          'inventory.read',
          'inventory.update',
          'purchases.read',
          'purchases.create',
          'maintenance.read.assigned',
          'maintenance.create.assigned',
        ],
      },
      {
        id: 'role_technicien',
        code: 'technicien',
        name: 'Technicien Terrain',
        description: 'Exécution sur site, saisie des rapports journaliers (y compris hors connexion) et interventions sur chantiers attribués.',
        is_system: 1,
        is_assignable: 1,
        perms: [
          'projects.read.assigned',
          'daily_reports.read.assigned',
          'daily_reports.create.assigned',
          'plans.read.assigned',
          'documents.read.assigned',
          'documents.create.assigned',
          'maintenance.read.assigned',
          'maintenance.update.assigned',
        ],
      },
      {
        id: 'role_comptable',
        code: 'comptable',
        name: 'Comptable & Finance',
        description: 'Saisie des factures, devis, écritures XAF et suivi budgétaire des chantiers.',
        is_system: 1,
        is_assignable: 1,
        perms: [
          'projects.read.all',
          'purchases.read',
          'finance.read',
          'finance.create',
          'finance.export',
          'inventory.read',
        ],
      },
    ];

    const statements: Array<{ sql: string; args: InValue[] }> = [];
    for (const r of rolesSeed) {
      statements.push({
        sql: 'INSERT INTO roles (id, code, name, description, is_system, is_assignable, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [r.id, r.code, r.name, r.description, r.is_system, r.is_assignable, now],
      });
      for (const permCode of r.perms) {
        statements.push({
          sql: 'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
          args: [r.id, `perm_${permCode.replace(/\./g, '_')}`],
        });
      }
    }
    await db.batch(statements, 'write');
  }

  // Idempotent migration: ensure system roles receive documents.* permissions on existing DBs
  const hasDocPermsLinked = await queryOne<{ cnt: number }>(
    db,
    "SELECT COUNT(*) as cnt FROM role_permissions WHERE role_id != 'role_super_admin' AND permission_id LIKE 'perm_documents_%'",
  );
  if (Number(hasDocPermsLinked?.cnt ?? 0) === 0) {
    const grants: Array<[string, string[]]> = [
      ['role_super_admin', ['perm_documents_read_all', 'perm_documents_read_assigned', 'perm_documents_create_assigned', 'perm_documents_approve']],
      ['role_directeur_general', ['perm_documents_read_all', 'perm_documents_approve']],
      ['role_ingenieur', ['perm_documents_read_assigned', 'perm_documents_create_assigned', 'perm_documents_approve']],
      ['role_chef_chantier', ['perm_documents_read_assigned', 'perm_documents_create_assigned', 'perm_documents_approve']],
      ['role_technicien', ['perm_documents_read_assigned', 'perm_documents_create_assigned']],
    ];
    for (const [roleId, permIds] of grants) {
      const roleExists = await queryOne(db, 'SELECT id FROM roles WHERE id = ?', [roleId]);
      if (roleExists) {
        await db.batch(
          permIds.map((pid) => ({
            sql: 'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
            args: [roleId, pid],
          })),
          'write',
        );
      }
    }
  }

  // Idempotent migration: Chef de chantier can upload/publish plans
  const chefExists = await queryOne(db, "SELECT id FROM roles WHERE id = 'role_chef_chantier'");
  if (chefExists) {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
      args: ['role_chef_chantier', 'perm_plans_create_assigned'],
    });
  }

  // Seed 4 realistic GFN ENERGIES SARL projects
  const existingProjects = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM projects');
  if (Number(existingProjects?.cnt ?? 0) === 0) {
    const projSql = `INSERT INTO projects (id, code, name, client_name, location, image_url, budget_xaf, spent_xaf, progress_pct, status, start_date, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        {
          sql: projSql,
          args: [
            'proj_douala',
            'GFN-DLA-01',
            'Centrale Solaire Douala Bonabéri',
            'Industries Brasseries du Littoral',
            'Douala — Zone Industrielle Bonabéri',
            '/src/assets/images/site_douala_substation_1796027640783.jpg',
            185000000,
            124500000,
            68,
            'active',
            '2026-08-15',
            now,
          ],
        },
        {
          sql: projSql,
          args: [
            'proj_garoua',
            'GFN-GAR-02',
            'Micro-réseau Solaire Garoua Nord',
            'Commune Urbaine de Garoua',
            'Garoua — Secteur Djamboutou',
            '/src/assets/images/site_garoua_microgrid_1796027640826.jpg',
            240000000,
            108000000,
            45,
            'active',
            '2026-09-10',
            now,
          ],
        },
        {
          sql: projSql,
          args: [
            'proj_kribi',
            'GFN-KBI-03',
            'Poste Hybride Port Autonome Kribi',
            'Terminal Logistique de Kribi',
            'Kribi — Mboro Zone Portuaire',
            '/src/assets/images/site_kribi_port_1796027640795.jpg',
            310000000,
            268000000,
            86,
            'active',
            '2026-06-02',
            now,
          ],
        },
        {
          sql: projSql,
          args: [
            'proj_yaounde',
            'GFN-YDE-04',
            'Back-up Photovoltaïque Yaoundé Mvan',
            'Clinique Centrale du Centre',
            'Yaoundé — Quartier Mvan',
            '',
            78000000,
            21500000,
            28,
            'active',
            '2026-10-20',
            now,
          ],
        },
      ],
      'write',
    );
  }

  // Seed inventory items
  const existingInv = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM inventory_items');
  if (Number(existingInv?.cnt ?? 0) === 0) {
    const invSql = `INSERT INTO inventory_items (id, sku, name, category, unit, quantity, min_threshold, unit_cost_xaf, project_id, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        { sql: invSql, args: ['inv_pv550', 'PV-MONO-550W', 'Panneaux Solaires Monocristallins 550Wc', 'Modules PV', 'Unité', 142, 40, 92000, 'proj_douala', now] },
        { sql: invSql, args: ['inv_inv50', 'OND-HYB-50K', 'Onduleur Triphasé Hybride 50 kVA', 'Conversion', 'Unité', 6, 2, 3450000, 'proj_kribi', now] },
        { sql: invSql, args: ['inv_bat200', 'BAT-LFP-15K', 'Rack Batterie Lithium LiFePO4 15.3 kWh', 'Stockage', 'Module', 18, 6, 2850000, 'proj_garoua', now] },
        { sql: invSql, args: ['inv_cab6', 'CAB-SOL-6MM', 'Câble Solaire Unipolaire 6mm² Rouge/Noir', 'Câblage', 'Rouleau 100m', 14, 15, 68000, null, now] },
        { sql: invSql, args: ['inv_disj', 'PROT-DC-1000', 'Coffret Protection Parafoudre DC 1000V', 'Protection', 'Coffret', 22, 8, 145000, 'proj_douala', now] },
      ],
      'write',
    );
  }

  await seedInitialSiteDocumentsIfNeeded(db);
  await seedInitialPlanPdfsIfNeeded(db);
}

async function seedInitialSiteDocumentsIfNeeded(db: Client): Promise<void> {
  const existingDocs = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM site_documents');
  if (Number(existingDocs?.cnt ?? 0) > 0) return;

  const techRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_tech'");
  const ingRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_ing'");
  const chefRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_chef'");
  const dgRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_dg'");

  if (!ingRow) return;

  const now = new Date().toISOString();
  const docSql = `INSERT INTO site_documents (
    id, project_id, doc_type, reference_code, title, domain, version, payload_json,
    status, author_id, author_name, author_role_name, validator_id, validator_name,
    validator_comment, validated_at, client_approval_name, client_approved_at,
    synced_from_offline, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`;

  const statements: Array<{ sql: string; args: InValue[] }> = [
    {
      sql: docSql,
      args: [
        'doc_uni_dla',
        'proj_douala',
        'plan_unifilaire',
        'GFN-UNI-DLA01-001',
        'Plan Unifilaire & Implantation — Centrale Douala Bonabéri',
        'Domestique / Solaire',
        'v2.1',
        JSON.stringify({
          system_type: 'Autoconsommation Hybride',
          installed_power_kwp: 450,
          strings_config: '28 strings x 29 modules 550Wc (Voc 742V)',
          inverter_model: '4x Onduleur Triphasé Hybride 100 kVA',
          protection_ac_dc: 'Parafoudre DC Type 2 1000V + Cellule HTA + DDR 30mA',
          earthing_scheme: 'TT',
          eneo_client_ref: 'ENEO-DLA-BON-882',
          implantation_notes: 'Obligatoire affiché au local TGBT chantier Bonabéri.',
        }),
        'validated',
        ingRow.id,
        ingRow.full_name,
        'Ingénieur Énergie',
        dgRow?.id ?? ingRow.id,
        dgRow?.full_name ?? ingRow.full_name,
        'Schéma approuvé avec visa ENEO.',
        now,
        'Direction Technique Brasseries / ENEO',
        now,
        now,
        now,
      ],
    },
    {
      sql: docSql,
      args: [
        'doc_bil_yde',
        'proj_yaounde',
        'bilan_solaire',
        'GFN-BIL-YDE04-001',
        'Bilan Solaire & Dimensionnement — Back-up Clinique Yaoundé Mvan',
        'Solaire PV',
        'v1.0',
        JSON.stringify({
          daily_consumption_kwh: 165,
          peak_sun_hours: 4.6,
          autonomy_days: 1.5,
          battery_voltage_v: 400,
          recommended_pv_kwp: 46,
          recommended_storage_kwh: 291.2,
          estimated_capex_xaf: 78000000,
          sizing_notes: 'Couverture blocs opératoires et chaîne du froid 24h/24.',
        }),
        'submitted',
        ingRow.id,
        ingRow.full_name,
        'Ingénieur Énergie',
        null,
        null,
        null,
        null,
        null,
        null,
        now,
        now,
      ],
    },
  ];

  if (techRow) {
    statements.push({
      sql: docSql,
      args: [
        'doc_chk_dla',
        'proj_douala',
        'checklist_dc_terre',
        'GFN-CHK-DLA01-001',
        'Check-List DC & Prise de Terre — Zone Toiture Bâtiment B',
        'Domestique / Solaire',
        'v1.0',
        JSON.stringify({
          earth_resistance_ohm: 2.8,
          voc_measured_v: 735,
          insulation_mohm: 145,
          dc_polarity_ok: true,
          mc4_crimping_ok: true,
          surge_arrester_ok: true,
          cable_labeling_ok: true,
          ppe_epi_ok: true,
          field_observations: 'Sertissage MC4 et mesure prise de terre < 3 Ohms validés avant couplage.',
        }),
        'submitted',
        techRow.id,
        techRow.full_name,
        'Technicien Terrain',
        null,
        null,
        null,
        null,
        null,
        null,
        now,
        now,
      ],
    });
  }

  if (chefRow) {
    statements.push({
      sql: docSql,
      args: [
        'doc_pvr_kbi',
        'proj_kribi',
        'pv_reception',
        'GFN-PVR-KBI03-001',
        'PV de Réception & Essais — Poste Hybride Port Kribi',
        'Domestique / Solaire',
        'v1.0',
        JSON.stringify({
          reception_type: 'Réception Provisoire',
          load_test_kw: 280,
          switchover_test_ms: 14,
          grid_sync_ok: true,
          client_representative: 'Ing. Etoa — Terminal Logistique Kribi',
          client_signed: true,
          reserves: 'Sans réserve majeure — clôture administrative soumise au Gérant.',
        }),
        'submitted',
        chefRow.id,
        chefRow.full_name,
        'Chef de chantier',
        null,
        null,
        null,
        null,
        'Terminal Logistique de Kribi',
        now,
        now,
        now,
      ],
    });
  }

  statements.push({
    sql: docSql,
    args: [
      'doc_doe_kbi',
      'proj_kribi',
      'doe',
      'GFN-DOE-KBI03-001',
      "DOE (Dossier d'Ouvrage Exécuté) — Poste Hybride Kribi",
      'Tous Projets',
      'v1.0',
      JSON.stringify({
        included_plan_ref: 'GFN-SCH-KBI-02',
        serial_numbers_summary: 'Onduleurs SMA #KBI-01..04 · Batteries LFP #B201..B216',
        warranty_months: 24,
        sav_maintenance_plan: 'Inspection trimestrielle + nettoyage filtres & contrôle serrage DC/AC.',
        as_built_deviations: 'Passage chemin de câble Nord décalé de 1.2m selon plan récolement.',
      }),
      'draft',
      ingRow.id,
      ingRow.full_name,
      'Ingénieur Énergie',
      null,
      null,
      null,
      null,
      null,
      null,
      now,
      now,
    ],
  });

  await db.batch(statements, 'write');
}

export async function seedDemoTeamAndOperations(
  db: Client,
  superAdminId: string,
  teamPasswordHash: string,
): Promise<void> {
  const now = new Date().toISOString();

  const teamMembers = [
    {
      id: 'usr_dg',
      full_name: 'Alain Nkoulou',
      email: 'dg@gfn-energies.cm',
      phone: '+237 699 41 20 10',
      department: 'Direction Générale',
      role_id: 'role_directeur_general',
      projects: [],
    },
    {
      id: 'usr_ing',
      full_name: 'Claire Fotso',
      email: 'ingenieur@gfn-energies.cm',
      phone: '+237 677 82 14 55',
      department: 'Ingénierie & Études',
      role_id: 'role_ingenieur',
      projects: [
        { project_id: 'proj_douala', site_role: 'Ingénieur Chef de Projet' },
        { project_id: 'proj_kribi', site_role: 'Ingénieur Électrique' },
      ],
    },
    {
      id: 'usr_tech',
      full_name: 'Jean-Paul Mbarga',
      email: 'technicien@gfn-energies.cm',
      phone: '+237 655 19 88 30',
      department: 'Opérations Terrain',
      role_id: 'role_technicien',
      projects: [{ project_id: 'proj_douala', site_role: 'Technicien Solaire' }],
    },
    {
      id: 'usr_comp',
      full_name: 'Serge Tchinda',
      email: 'comptable@gfn-energies.cm',
      phone: '+237 690 33 71 04',
      department: 'Finances & Comptabilité',
      role_id: 'role_comptable',
      projects: [],
    },
    {
      id: 'usr_chef',
      full_name: 'Mireille Biya',
      email: 'chef@gfn-energies.cm',
      phone: '+237 674 11 09 42',
      department: 'Conduite de Travaux',
      role_id: 'role_chef_chantier',
      projects: [
        { project_id: 'proj_garoua', site_role: 'Chef de Chantier' },
        { project_id: 'proj_yaounde', site_role: 'Chef de Chantier' },
      ],
    },
  ];

  const teamStatements: Array<{ sql: string; args: InValue[] }> = [];
  for (const m of teamMembers) {
    teamStatements.push({
      sql: `INSERT OR IGNORE INTO user_profiles (id, full_name, email, phone, department, password_hash, status, mfa_enabled, must_change_password, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, ?, ?)`,
      args: [m.id, m.full_name, m.email, m.phone, m.department, teamPasswordHash, now, now],
    });
    teamStatements.push({
      sql: `INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)`,
      args: [m.id, m.role_id, superAdminId, now],
    });
    teamStatements.push({
      sql: `INSERT INTO account_status_history (id, user_id, previous_status, new_status, reason, changed_by, changed_at) VALUES (?, ?, NULL, 'active', 'Création initiale équipe métier', ?, ?)`,
      args: [createId('st'), m.id, superAdminId, now],
    });
    for (const p of m.projects) {
      teamStatements.push({
        sql: `INSERT OR IGNORE INTO user_projects (user_id, project_id, site_role, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)`,
        args: [m.id, p.project_id, p.site_role, superAdminId, now],
      });
    }
  }
  await db.batch(teamStatements, 'write');

  // Seed historical business records
  const existingReports = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM daily_reports');
  if (Number(existingReports?.cnt ?? 0) === 0) {
    const repSql = `INSERT INTO daily_reports (id, project_id, author_id, author_name, report_date, weather, workers_count, summary, issues, progress_delta, synced_from_offline, status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        {
          sql: repSql,
          args: [
            'rep_001',
            'proj_douala',
            'usr_tech',
            'Jean-Paul Mbarga',
            '2026-11-29',
            'Ensoleillé 31°C',
            14,
            'Pose de 48 panneaux 550Wc sur la toiture Bâtiment B et raccordement des strings DC vers boîtier parafoudre.',
            'Attente livraison de 30m de chemin de câble galvanisé pour l\'aile Est.',
            4,
            0,
            'validated',
            now,
          ],
        },
        {
          sql: repSql,
          args: [
            'rep_002',
            'proj_garoua',
            'usr_chef',
            'Mireille Biya',
            '2026-11-29',
            'Sec & Chaud 36°C',
            18,
            'Coulage des socles béton pour les 3 conteneurs batteries LFP et pose du grillage périmétrique.',
            'RAS — chantier conforme au planning.',
            5,
            1,
            'submitted',
            now,
          ],
        },
      ],
      'write',
    );
  }

  const existingPlans = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM technical_plans');
  if (Number(existingPlans?.cnt ?? 0) === 0) {
    const planSql = `INSERT INTO technical_plans (id, project_id, title, reference_code, version, category, status, author_id, author_name, approved_by, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        {
          sql: planSql,
          args: ['pln_001', 'proj_douala', 'Schéma Unifilaire HTA/BT & Champ PV 450 kWc', 'GFN-SCH-DLA-04', 'v2.1', 'Schéma Électrique', 'published', 'usr_ing', 'Claire Fotso', 'Alain Nkoulou', now, now],
        },
        {
          sql: planSql,
          args: ['pln_002', 'proj_kribi', 'Plan de Protection Terre & Parafoudres Poste 500 kVA', 'GFN-SCH-KBI-02', 'v1.4', 'Mise à la terre', 'published', 'usr_ing', 'Claire Fotso', 'Claire Fotso', now, now],
        },
        {
          sql: planSql,
          args: ['pln_003', 'proj_garoua', 'Implantation Strings & Conteneurs Stockage LFP', 'GFN-IMP-GAR-01', 'v1.0', 'Implantation Terrain', 'draft', 'usr_ing', 'Claire Fotso', null, now, now],
        },
      ],
      'write',
    );
  }

  const existingPurchases = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM purchase_requests');
  if (Number(existingPurchases?.cnt ?? 0) === 0) {
    const purSql = `INSERT INTO purchase_requests (id, project_id, title, supplier, amount_xaf, status, requested_by, requester_name, approved_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        { sql: purSql, args: ['pur_001', 'proj_douala', 'Lot 20 rouleaux câble solaire 6mm² + connecteurs MC4', 'Cameroon Solar Supply SARL', 1840000, 'pending', 'usr_ing', 'Claire Fotso', null, now] },
        { sql: purSql, args: ['pur_002', 'proj_garoua', 'Disjoncteurs tétrapolaires 400A & armoires IP65', 'SOGECAM Équipements', 4650000, 'approved', 'usr_chef', 'Mireille Biya', 'Alain Nkoulou', now] },
      ],
      'write',
    );
  }

  const existingFinance = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM financial_entries');
  if (Number(existingFinance?.cnt ?? 0) === 0) {
    const finSql = `INSERT INTO financial_entries (id, project_id, entry_type, reference, label, amount_xaf, status, created_by, creator_name, approved_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        { sql: finSql, args: ['fin_001', 'proj_douala', 'quote', 'DEV-2026-114', 'Avenant raccordement tableau général basse tension', 14800000, 'pending', 'usr_comp', 'Serge Tchinda', null, now] },
        { sql: finSql, args: ['fin_002', 'proj_kribi', 'invoice', 'FAC-2026-089', 'Situation n°3 — Mise en service onduleurs 50 kVA', 42500000, 'approved', 'usr_comp', 'Serge Tchinda', 'Alain Nkoulou', now] },
        { sql: finSql, args: ['fin_003', 'proj_garoua', 'expense', 'DEP-2026-207', 'Transport convoi batteries LFP Douala → Garoua', 3250000, 'paid', 'usr_comp', 'Serge Tchinda', 'Alain Nkoulou', now] },
      ],
      'write',
    );
  }

  const existingMaint = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM maintenance_tasks');
  if (Number(existingMaint?.cnt ?? 0) === 0) {
    const mntSql = `INSERT INTO maintenance_tasks (id, project_id, equipment, task_type, priority, status, assigned_to_name, scheduled_date, notes, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    await db.batch(
      [
        { sql: mntSql, args: ['mnt_001', 'proj_douala', 'Onduleur SMA Tripower #2', 'preventive', 'medium', 'in_progress', 'Jean-Paul Mbarga', '2026-12-03', 'Nettoyage filtres poussière et contrôle serrage borniers DC.', now] },
        { sql: mntSql, args: ['mnt_002', 'proj_kribi', 'Transformateur élévateur 500 kVA', 'quality_check', 'high', 'open', 'Claire Fotso', '2026-12-05', 'Thermographie infrarouge et test isolement avant réception.', now] },
      ],
      'write',
    );
  }

  await seedInitialSiteDocumentsIfNeeded(db);
  await seedInitialPlanPdfsIfNeeded(db);
}

async function seedInitialPlanPdfsIfNeeded(db: Client): Promise<void> {
  const existing = await queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM plan_pdf_files');
  if (Number(existing?.cnt ?? 0) > 0) return;

  const ingRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_ing'");
  const chefRow = await queryOne<{ id: string; full_name: string }>(db, "SELECT id, full_name FROM user_profiles WHERE id = 'usr_chef'");

  if (!ingRow) return;

  const now = new Date().toISOString();
  const pdfSql = `INSERT INTO plan_pdf_files (
    id, project_id, document_id, plan_category, reference_code, title, version,
    file_name, file_size_bytes, sha256_hex, storage_provider, storage_bucket,
    object_key, visibility, uploaded_by, uploader_name, uploader_role_name, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local_vault', 'coffre-serveur-local', ?, 'all_staff', ?, ?, ?, ?)`;

  const starters = [
    {
      id: 'pdf_seed_uni_dla',
      project_id: 'proj_douala',
      document_id: 'doc_uni_dla',
      plan_category: 'unifilaire',
      reference_code: 'GFN-UNI-DLA01-001',
      title: 'Schéma Unifilaire HTA/BT & Champ PV 450 kWc',
      version: 'v2.1',
      file_name: 'GFN-UNI-DLA01-001_v2.1.pdf',
      object_key: 'plans/proj_douala/unifilaire/GFN-UNI-DLA01-001_v2.1_seed.pdf',
      projectName: 'Centrale Solaire Douala Bonaberi',
      categoryLabel: 'PLAN UNIFILAIRE',
      uploaderId: ingRow.id,
      uploaderName: ingRow.full_name,
      uploaderRole: 'Ingénieur Énergie',
    },
    {
      id: 'pdf_seed_mul_gar',
      project_id: 'proj_garoua',
      document_id: null,
      plan_category: 'multifilaire',
      reference_code: 'GFN-MUL-GAR02-001',
      title: 'Schéma Multifilaire Armoire Onduleurs & LFP',
      version: 'v1.2',
      file_name: 'GFN-MUL-GAR02-001_v1.2.pdf',
      object_key: 'plans/proj_garoua/multifilaire/GFN-MUL-GAR02-001_v1.2_seed.pdf',
      projectName: 'Micro-reseau Solaire Garoua Nord',
      categoryLabel: 'PLAN MULTIFILAIRE',
      uploaderId: chefRow?.id ?? ingRow.id,
      uploaderName: chefRow?.full_name ?? ingRow.full_name,
      uploaderRole: chefRow ? 'Chef de chantier' : 'Ingénieur Énergie',
    },
    {
      id: 'pdf_seed_imp_kbi',
      project_id: 'proj_kribi',
      document_id: null,
      plan_category: 'implantation',
      reference_code: 'GFN-IMP-KBI03-001',
      title: 'Plan d\'Implantation Toiture & Chemins de Câbles',
      version: 'v1.0',
      file_name: 'GFN-IMP-KBI03-001_v1.0.pdf',
      object_key: 'plans/proj_kribi/implantation/GFN-IMP-KBI03-001_v1.0_seed.pdf',
      projectName: 'Poste Hybride Port Autonome Kribi',
      categoryLabel: 'PLAN IMPLANTATION',
      uploaderId: ingRow.id,
      uploaderName: ingRow.full_name,
      uploaderRole: 'Ingénieur Énergie',
    },
  ];

  const statements: Array<{ sql: string; args: InValue[] }> = starters.map((s) => {
    const buf = buildSamplePlanPdfBuffer({
      referenceCode: s.reference_code,
      title: s.title,
      projectName: s.projectName,
      categoryLabel: s.categoryLabel,
      authorName: s.uploaderName,
    });
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      sql: pdfSql,
      args: [
        s.id,
        s.project_id,
        s.document_id,
        s.plan_category,
        s.reference_code,
        s.title,
        s.version,
        s.file_name,
        buf.length,
        sha,
        s.object_key,
        s.uploaderId,
        s.uploaderName,
        s.uploaderRole,
        now,
      ],
    };
  });

  await db.batch(statements, 'write');
}