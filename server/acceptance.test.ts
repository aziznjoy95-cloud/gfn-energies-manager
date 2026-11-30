import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { initDatabase } from './db';
import { createApp } from './app';
import type { AddressInfo } from 'node:net';

async function startTestServer() {
  const db = initDatabase(':memory:');
  const app = createApp(db);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, db };
}

async function api(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers ?? {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('Section 9 Acceptance Suite: Bootstrap, RBAC, DG Separation, Scope, Lifecycle, Offline Sync, Audit', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Initialisation Bootstrap
    const boot1 = await api(baseUrl, '/api/bootstrap', {
      method: 'POST',
      body: {
        full_name: 'Admin Fondateur',
        email: 'admin@gfn-energies.cm',
        password: 'SuperPassword2026!',
        enable_mfa: false,
        seed_demo_team: true,
        demo_team_password: 'TeamPassword2026!',
      },
    });
    assert.equal(boot1.status, 201);
    assert.ok(boot1.data.token);
    const adminToken = boot1.data.token as string;

    // 2. Deuxième tentative Bootstrap -> Refusée (409)
    const boot2 = await api(baseUrl, '/api/bootstrap', {
      method: 'POST',
      body: {
        full_name: 'Intrus',
        email: 'intrus@gfn-energies.cm',
        password: 'IntrusPassword2026!',
      },
    });
    assert.equal(boot2.status, 409);

    // 3 & 5. Création d'un rôle personnalisé ("Responsable logistique")
    const rolesRes = await api(baseUrl, '/api/roles', { token: adminToken });
    assert.equal(rolesRes.status, 200);
    const allPerms = rolesRes.data.permissions as Array<{ id: string; code: string }>;
    const logPerms = allPerms
      .filter((p) =>
        ['inventory.read', 'inventory.create', 'inventory.approve', 'purchases.create', 'purchases.approve'].includes(
          p.code,
        ),
      )
      .map((p) => p.id);

    const customRoleRes = await api(baseUrl, '/api/roles', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Responsable logistique',
        description: 'Gestion stocks et achats chantiers',
        permission_ids: logPerms,
      },
    });
    assert.equal(customRoleRes.status, 201);
    const customRoleId = customRoleRes.data.role_id as string;

    // 4. Création d'un utilisateur par Super Admin et attribution du rôle personnalisé
    const createUserRes = await api(baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Pauline Ndongo',
        email: 'logistique@gfn-energies.cm',
        department: 'Logistique',
        role_ids: [customRoleId],
        project_ids: ['proj_douala'],
        mode: 'direct',
        initial_password: 'LogPassword2026!',
      },
    });
    assert.equal(createUserRes.status, 201);
    const createdUserId = createUserRes.data.user_id as string;

    // 6 & 7. DG tente de créer un utilisateur ou modifier un rôle -> Accès refusé (403)
    const dgLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'dg@gfn-energies.cm', password: 'TeamPassword2026!' },
    });
    assert.equal(dgLogin.status, 200);
    const dgToken = dgLogin.data.token as string;

    const dgCreateUser = await api(baseUrl, '/api/users', {
      method: 'POST',
      token: dgToken,
      body: {
        full_name: 'Test DG',
        email: 'testdg@gfn-energies.cm',
        role_ids: ['role_technicien'],
        mode: 'direct',
        initial_password: 'Password2026!',
      },
    });
    assert.equal(dgCreateUser.status, 403);

    const dgEditRole = await api(baseUrl, `/api/roles/${customRoleId}`, {
      method: 'PUT',
      token: dgToken,
      body: { name: 'Hack', permission_ids: logPerms },
    });
    assert.equal(dgEditRole.status, 403);

    // 8. Technicien tente d'accéder à un chantier non attribué -> Accès refusé (403)
    const techLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'technicien@gfn-energies.cm', password: 'TeamPassword2026!' },
    });
    assert.equal(techLogin.status, 200);
    const techToken = techLogin.data.token as string;

    const techProjects = await api(baseUrl, '/api/projects', { token: techToken });
    assert.equal(techProjects.status, 200);
    assert.equal(techProjects.data.projects.length, 1);
    assert.equal(techProjects.data.projects[0].id, 'proj_douala');

    const techForbiddenSite = await api(baseUrl, '/api/projects/proj_garoua', { token: techToken });
    assert.equal(techForbiddenSite.status, 403);

    // Offline sync for allowed site succeeds, unassigned site rejected
    const syncRes = await api(baseUrl, '/api/daily-reports/sync', {
      method: 'POST',
      token: techToken,
      body: {
        reports: [
          {
            client_offline_id: 'off_1',
            project_id: 'proj_douala',
            report_date: '2026-11-30',
            weather: 'Ensoleillé',
            workers_count: 8,
            summary: 'Saisie terrain hors connexion Douala',
            issues: '',
            progress_delta: 2,
          },
          {
            client_offline_id: 'off_2',
            project_id: 'proj_garoua',
            report_date: '2026-11-30',
            weather: 'Chaud',
            workers_count: 5,
            summary: 'Tentative non autorisée Garoua',
            issues: '',
            progress_delta: 1,
          },
        ],
      },
    });
    assert.equal(syncRes.status, 200);
    assert.deepEqual(syncRes.data.synced_ids, ['off_1']);
    assert.equal(syncRes.data.rejected.length, 1);

    // 9. Utilisateur change son mot de passe
    const changePwd = await api(baseUrl, '/api/me/change-password', {
      method: 'POST',
      token: techToken,
      body: { current_password: 'TeamPassword2026!', new_password: 'NewTechPassword2026!' },
    });
    assert.equal(changePwd.status, 200);

    // 10. Super Admin réinitialise un compte -> lien sécurisé généré et utilisable
    const resetRes = await api(baseUrl, `/api/users/${createdUserId}/reset-password`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(resetRes.status, 200);
    assert.ok(resetRes.data.reset_token);

    const activateRes = await api(baseUrl, '/api/auth/activate', {
      method: 'POST',
      body: { token: resetRes.data.reset_token, new_password: 'ResetDonePassword2026!' },
    });
    assert.equal(activateRes.status, 200);

    // 11. Compte suspendu tente de se connecter -> Accès refusé (403)
    const suspendRes = await api(baseUrl, `/api/users/${createdUserId}/status`, {
      method: 'POST',
      token: adminToken,
      body: { status: 'suspended', reason: 'Suspension de test' },
    });
    assert.equal(suspendRes.status, 200);

    const suspendedLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'logistique@gfn-energies.cm', password: 'ResetDonePassword2026!' },
    });
    assert.equal(suspendedLogin.status, 403);

    // 12. Permission modifiée -> Droits actualisés immédiatement côté serveur
    const techInvBefore = await api(baseUrl, '/api/inventory', { token: techToken });
    assert.equal(techInvBefore.status, 403);

    const techRole = (rolesRes.data.roles as Array<{ id: string; code: string; permissions: Array<{ id: string }> }>).find(
      (r) => r.code === 'technicien',
    )!;
    const invReadId = allPerms.find((p) => p.code === 'inventory.read')!.id;
    await api(baseUrl, `/api/roles/${techRole.id}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        permission_ids: [...techRole.permissions.map((p) => p.id), invReadId],
      },
    });
    const techInvAfter = await api(baseUrl, '/api/inventory', { token: techToken });
    assert.equal(techInvAfter.status, 200);

    // 13. Départ d'un employé -> Sessions révoquées et historique conservé
    const deactivateRes = await api(baseUrl, '/api/users/usr_tech/status', {
      method: 'POST',
      token: adminToken,
      body: { status: 'disabled', reason: 'Départ employé' },
    });
    assert.equal(deactivateRes.status, 200);

    const techAfterLeave = await api(baseUrl, '/api/projects', { token: techToken });
    assert.equal(techAfterLeave.status, 401);

    const reportsStillThere = await api(baseUrl, '/api/daily-reports', { token: dgToken });
    assert.equal(reportsStillThere.status, 200);
    assert.ok(
      (reportsStillThere.data.reports as Array<{ author_name: string }>).some(
        (r) => r.author_name === 'Jean-Paul Mbarga',
      ),
    );

    // 14. Opération administrative -> Trace d'audit créée
    const auditRes = await api(baseUrl, '/api/audit-logs', { token: adminToken });
    assert.equal(auditRes.status, 200);
    const logs = auditRes.data.logs as Array<{ action: string; outcome: string }>;
    assert.ok(logs.some((l) => l.action === 'BOOTSTRAP_INIT' && l.outcome === 'ALLOWED'));
    assert.ok(logs.some((l) => l.action === 'BOOTSTRAP_SECOND_ATTEMPT' && l.outcome === 'DENIED'));
    assert.ok(logs.some((l) => l.action === 'CREATE_USER' && l.outcome === 'DENIED'));
    assert.ok(logs.some((l) => l.action === 'DEACTIVATE_EMPLOYEE_ACCOUNT' && l.outcome === 'ALLOWED'));

    // 15. Super Admin inspecte les vues des autres rôles (DG et Technicien), DG bloqué sur X-Preview-Role-Id
    const saAsDgMe = await api(baseUrl, '/api/me', {
      token: adminToken,
      headers: { 'X-Preview-Role-Id': 'role_directeur_general' },
    });
    assert.equal(saAsDgMe.status, 200);
    assert.equal(saAsDgMe.data.user.is_super_admin, true);
    assert.equal(saAsDgMe.data.effective_user.is_dg, true);
    assert.equal(saAsDgMe.data.effective_user.is_super_admin, false);

    const saAsDgUsers = await api(baseUrl, '/api/users', {
      token: adminToken,
      headers: { 'X-Preview-Role-Id': 'role_directeur_general' },
    });
    assert.equal(saAsDgUsers.status, 403);

    const saAsTechProjects = await api(baseUrl, '/api/projects', {
      token: adminToken,
      headers: {
        'X-Preview-Role-Id': 'role_technicien',
        'X-Preview-User-Id': 'usr_tech',
      },
    });
    assert.equal(saAsTechProjects.status, 200);
    assert.equal(saAsTechProjects.data.projects.length, 1);
    assert.equal(saAsTechProjects.data.projects[0].id, 'proj_douala');

    const dgImpersonateAttempt = await api(baseUrl, '/api/projects', {
      token: dgToken,
      headers: { 'X-Preview-Role-Id': 'role_technicien' },
    });
    assert.equal(dgImpersonateAttempt.status, 403);

    const auditPreview = await api(baseUrl, '/api/admin/role-view-audit', {
      method: 'POST',
      token: adminToken,
      body: { role_id: 'role_directeur_general', role_name: 'Directeur Général' },
    });
    assert.equal(auditPreview.status, 200);

    // 16. Matrice des 5 documents société : RBAC rédaction, validation et sync hors-ligne
    const ingLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'ingenieur@gfn-energies.cm', password: 'TeamPassword2026!' },
    });
    assert.equal(ingLogin.status, 200);
    const ingToken = ingLogin.data.token as string;

    const chefLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'chef@gfn-energies.cm', password: 'TeamPassword2026!' },
    });
    assert.equal(chefLogin.status, 200);
    const chefToken = chefLogin.data.token as string;

    const createUser2 = await api(baseUrl, '/api/users', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Technicien Deux',
        email: 'tech2@gfn-energies.cm',
        department: 'Terrain',
        role_ids: ['role_technicien'],
        project_ids: ['proj_douala'],
        mode: 'direct',
        initial_password: 'Tech2Password2026!',
      },
    });
    assert.equal(createUser2.status, 201);

    const tech2Login = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'tech2@gfn-energies.cm', password: 'Tech2Password2026!' },
    });
    assert.equal(tech2Login.status, 200);
    const tech2Token = tech2Login.data.token as string;

    // Technicien ne peut pas rédiger un Bilan Solaire (réservé Responsable Technique)
    const techBilanForbidden = await api(baseUrl, '/api/documents', {
      method: 'POST',
      token: tech2Token,
      body: {
        project_id: 'proj_douala',
        doc_type: 'bilan_solaire',
        title: 'Bilan test refusé',
        reference_code: 'BIL-TEST-01',
        payload: { daily_consumption_kwh: 20 },
      },
    });
    assert.equal(techBilanForbidden.status, 403);

    // Technicien soumet une Check-List DC & Prise de Terre sur son chantier affecté
    const techChecklistCreate = await api(baseUrl, '/api/documents', {
      method: 'POST',
      token: tech2Token,
      body: {
        project_id: 'proj_douala',
        doc_type: 'checklist_dc_terre',
        title: 'Contrôle DC Douala Zone B',
        reference_code: 'CHK-DLA-99',
        payload: {
          earth_resistance_ohm: 3.4,
          insulation_mohm: 14,
          dc_polarity_ok: true,
          spd_dc_ok: true,
          breakers_ok: true,
          notes: 'Conforme sur chantier',
        },
      },
    });
    assert.equal(techChecklistCreate.status, 201);
    const techChecklistId = techChecklistCreate.data.id as string;

    // Technicien ne peut pas valider sa propre Check-List (réservé Chef de Chantier)
    const techApproveSelf = await api(baseUrl, `/api/documents/${techChecklistId}/decision`, {
      method: 'POST',
      token: tech2Token,
      body: { decision: 'validated' },
    });
    assert.equal(techApproveSelf.status, 403);

    // Chef de Chantier valide la Check-List DC & Prise de Terre
    const chefApproveChecklist = await api(baseUrl, `/api/documents/${techChecklistId}/decision`, {
      method: 'POST',
      token: chefToken,
      body: { decision: 'validated', notes: 'Mesures vérifiées' },
    });
    assert.equal(chefApproveChecklist.status, 200);

    // Ingénieur rédige un Bilan Solaire & Dimensionnement
    const ingBilanCreate = await api(baseUrl, '/api/documents', {
      method: 'POST',
      token: ingToken,
      body: {
        project_id: 'proj_douala',
        doc_type: 'bilan_solaire',
        title: 'Bilan Solaire Extension Douala',
        reference_code: 'BIL-DLA-99',
        payload: {
          daily_consumption_kwh: 65,
          peak_sun_hours: 4.4,
          autonomy_days: 2,
          system_voltage: 48,
          pv_power_kwc: 19.7,
          battery_capacity_kwh: 162.5,
          inverter_kva: 25,
        },
      },
    });
    assert.equal(ingBilanCreate.status, 201);
    const bilanId = ingBilanCreate.data.id as string;

    // Chef de Chantier ne peut pas valider un Bilan Solaire (réservé au Gérant / DG)
    const chefBilanForbidden = await api(baseUrl, `/api/documents/${bilanId}/decision`, {
      method: 'POST',
      token: chefToken,
      body: { decision: 'validated' },
    });
    assert.equal(chefBilanForbidden.status, 403);

    // Directeur Général valide le Bilan Solaire
    const dgApproveBilan = await api(baseUrl, `/api/documents/${bilanId}/decision`, {
      method: 'POST',
      token: dgToken,
      body: { decision: 'validated', notes: 'Approuvé pour exécution' },
    });
    assert.equal(dgApproveBilan.status, 200);

    // Sync hors-ligne de Check-List respecte le périmètre Niveau 3
    const docSyncRes = await api(baseUrl, '/api/documents/sync', {
      method: 'POST',
      token: tech2Token,
      body: {
        documents: [
          {
            client_offline_id: 'doc_off_1',
            project_id: 'proj_douala',
            doc_type: 'checklist_dc_terre',
            title: 'Check-List Offline Douala',
            reference_code: 'CHK-OFF-1',
            payload: { earth_resistance_ohm: 4.1, insulation_mohm: 12 },
          },
          {
            client_offline_id: 'doc_off_2',
            project_id: 'proj_garoua',
            doc_type: 'checklist_dc_terre',
            title: 'Check-List Offline Garoua refusée',
            reference_code: 'CHK-OFF-2',
            payload: { earth_resistance_ohm: 4.1 },
          },
        ],
      },
    });
    assert.equal(docSyncRes.status, 200);
    assert.deepEqual(docSyncRes.data.synced_ids, ['doc_off_1']);
    assert.equal(docSyncRes.data.rejected.length, 1);

    // 17. Bibliothèque Cloud Plans PDF (Unifilaire / Multifilaire / Implantation)
    const samplePdfBase64 = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n',
      'utf8',
    ).toString('base64');

    const cloudStatusIng = await api(baseUrl, '/api/cloud-plans/status', { token: ingToken });
    assert.equal(cloudStatusIng.status, 200);
    assert.equal(cloudStatusIng.data.can_upload, true);

    const cloudStatusTech = await api(baseUrl, '/api/cloud-plans/status', { token: tech2Token });
    assert.equal(cloudStatusTech.status, 200);
    assert.equal(cloudStatusTech.data.can_upload, false);

    // Rejet fichier non-PDF
    const invalidPdfRes = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: ingToken,
      body: {
        project_id: 'proj_douala',
        plan_category: 'unifilaire',
        reference_code: 'UNI-INVALID-01',
        title: 'Faux PDF refusé',
        version: 'v1.0',
        file_name: 'faux.pdf',
        mime_type: 'application/pdf',
        file_base64: Buffer.from('NOT_A_PDF_DOCUMENT', 'utf8').toString('base64'),
        visibility: 'all_staff',
      },
    });
    assert.equal(invalidPdfRes.status, 400);

    // Ingénieur dépose un Plan Multifilaire (diffusé à tous)
    const ingUploadPdf = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: ingToken,
      body: {
        project_id: 'proj_douala',
        plan_category: 'multifilaire',
        reference_code: 'MUL-DLA-77',
        title: 'Schéma Multifilaire TGBT Douala',
        version: 'v1.0',
        file_name: 'schema-multifilaire-dla.pdf',
        mime_type: 'application/pdf',
        file_base64: samplePdfBase64,
        visibility: 'all_staff',
      },
    });
    assert.equal(ingUploadPdf.status, 201);
    const ingPdfId = ingUploadPdf.data.id as string;

    // Chef de chantier dépose un Plan d'Implantation sur son chantier affecté (Garoua)
    const chefUploadPdf = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: chefToken,
      body: {
        project_id: 'proj_garoua',
        plan_category: 'implantation',
        reference_code: 'IMP-GAR-88',
        title: "Plan d'Implantation Parc Solaire Garoua",
        version: 'v1.0',
        file_name: 'implantation-garoua.pdf',
        mime_type: 'application/pdf',
        file_base64: samplePdfBase64,
        visibility: 'all_staff',
      },
    });
    assert.equal(chefUploadPdf.status, 201);
    const chefPdfId = chefUploadPdf.data.id as string;

    // Chef de chantier refusé sur un chantier hors périmètre (Douala) -> 403
    const chefUploadOutOfScope = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: chefToken,
      body: {
        project_id: 'proj_douala',
        plan_category: 'implantation',
        reference_code: 'IMP-DLA-99',
        title: 'Hors périmètre Douala',
        version: 'v1.0',
        file_name: 'douala.pdf',
        mime_type: 'application/pdf',
        file_base64: samplePdfBase64,
        visibility: 'all_staff',
      },
    });
    assert.equal(chefUploadOutOfScope.status, 403);

    // Technicien & Comptable refusés sur POST /api/cloud-plans -> 403
    const techUploadForbidden = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: tech2Token,
      body: {
        project_id: 'proj_douala',
        plan_category: 'unifilaire',
        reference_code: 'UNI-TECH-01',
        title: 'Refusé technicien',
        version: 'v1.0',
        file_name: 'tech.pdf',
        mime_type: 'application/pdf',
        file_base64: samplePdfBase64,
        visibility: 'all_staff',
      },
    });
    assert.equal(techUploadForbidden.status, 403);

    const comptaLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'comptable@gfn-energies.cm', password: 'TeamPassword2026!' },
    });
    assert.equal(comptaLogin.status, 200);
    const comptaToken = comptaLogin.data.token as string;

    const comptaUploadForbidden = await api(baseUrl, '/api/cloud-plans', {
      method: 'POST',
      token: comptaToken,
      body: {
        project_id: 'proj_douala',
        plan_category: 'unifilaire',
        reference_code: 'UNI-COMPTA-01',
        title: 'Refusé comptable',
        version: 'v1.0',
        file_name: 'compta.pdf',
        mime_type: 'application/pdf',
        file_base64: samplePdfBase64,
        visibility: 'all_staff',
      },
    });
    assert.equal(comptaUploadForbidden.status, 403);

    // Tout le personnel (y compris Comptable & Technicien) peut lister et lire les PDF diffusés à tous
    const comptaList = await api(baseUrl, '/api/cloud-plans', { token: comptaToken });
    assert.equal(comptaList.status, 200);
    const comptaFiles = comptaList.data.files as Array<{ id: string; reference_code: string }>;
    assert.ok(comptaFiles.some((f) => f.id === ingPdfId));
    assert.ok(comptaFiles.some((f) => f.id === chefPdfId));

    const downloadRes = await fetch(`${baseUrl}/api/cloud-plans/${ingPdfId}/file`, {
      headers: { Authorization: `Bearer ${comptaToken}` },
    });
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get('content-type')?.includes('application/pdf'), true);
    const downloadedText = await downloadRes.text();
    assert.equal(downloadedText.startsWith('%PDF-'), true);

    // Technicien ne peut pas supprimer un PDF -> 403; Chef de chantier sur son chantier -> 200
    const techDeleteForbidden = await api(baseUrl, `/api/cloud-plans/${chefPdfId}`, {
      method: 'DELETE',
      token: tech2Token,
    });
    assert.equal(techDeleteForbidden.status, 403);

    const chefDeleteOwn = await api(baseUrl, `/api/cloud-plans/${chefPdfId}`, {
      method: 'DELETE',
      token: chefToken,
    });
    assert.equal(chefDeleteOwn.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
