import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPrintableDocumentHtml,
  calculateSolarSizing,
  canRoleAuthorDocType,
  canRoleValidateDocType,
  COMPANY_DOCUMENT_MATRIX,
  evaluateEarthCheck,
  generateReferenceCode,
} from './documentMatrix';
import { buildSiteDocumentPdfBytes } from './documentPdf';
import type { SiteDocument } from './types';

test('COMPANY_DOCUMENT_MATRIX contains exact 5 company document types', () => {
  assert.equal(COMPANY_DOCUMENT_MATRIX.length, 5);
  assert.deepEqual(
    COMPANY_DOCUMENT_MATRIX.map((d) => d.doc_type),
    ['plan_unifilaire', 'bilan_solaire', 'checklist_dc_terre', 'pv_reception', 'doe'],
  );
});

test('Role authoring and validation permissions strictly match the company matrix', () => {
  // Technicien (Électricien Terrain) authors Check-List DC & Prise de Terre, not Bilan Solaire or DOE
  assert.equal(canRoleAuthorDocType(['technicien'], false, 'checklist_dc_terre'), true);
  assert.equal(canRoleAuthorDocType(['technicien'], false, 'bilan_solaire'), false);
  assert.equal(canRoleAuthorDocType(['technicien'], false, 'doe'), false);

  // Technicien cannot validate Check-List (Chef de Chantier validates it)
  assert.equal(canRoleValidateDocType(['technicien'], false, 'checklist_dc_terre'), false);
  assert.equal(canRoleValidateDocType(['chef_chantier'], false, 'checklist_dc_terre'), true);

  // Chef de Chantier authors Plan Unifilaire/Implantation & PV de Réception, Gérant (directeur_general) validates PV, Bilan, DOE
  assert.equal(canRoleAuthorDocType(['chef_chantier'], false, 'plan_unifilaire'), true);
  assert.equal(canRoleAuthorDocType(['chef_chantier'], false, 'pv_reception'), true);
  assert.equal(canRoleValidateDocType(['chef_chantier'], false, 'bilan_solaire'), false);
  assert.equal(canRoleValidateDocType(['directeur_general'], false, 'bilan_solaire'), true);
  assert.equal(canRoleValidateDocType(['directeur_general'], false, 'pv_reception'), true);
  assert.equal(canRoleValidateDocType(['directeur_general'], false, 'doe'), true);

  // Ingénieur (Responsable Technique) authors Plan Unifilaire, Bilan Solaire, DOE
  assert.equal(canRoleAuthorDocType(['ingenieur'], false, 'plan_unifilaire'), true);
  assert.equal(canRoleAuthorDocType(['ingenieur'], false, 'bilan_solaire'), true);
  assert.equal(canRoleAuthorDocType(['ingenieur'], false, 'doe'), true);
});

test('calculateSolarSizing computes PV kWc and storage kWh accurately', () => {
  const res = calculateSolarSizing(100, 5, 1.5);
  assert.equal(res.recommended_pv_kwp, 25.6);
  assert.equal(res.recommended_storage_kwh, 176.5);
});

test('evaluateEarthCheck enforces <= 10 ohm earth resistance, >= 1 MOhm insulation, and checklist items', () => {
  const pass = evaluateEarthCheck(3.5, 100, { dc_polarity_ok: true, mc4_crimping_ok: true });
  assert.equal(pass.overall_conform, true);

  const badEarth = evaluateEarthCheck(14.2, 100, { dc_polarity_ok: true });
  assert.equal(badEarth.earth_ok, false);
  assert.equal(badEarth.overall_conform, false);

  const badCheck = evaluateEarthCheck(4.0, 50, { dc_polarity_ok: true, mc4_crimping_ok: false });
  assert.equal(badCheck.checks_ok, false);
  assert.equal(badCheck.overall_conform, false);
});

test('generateReferenceCode formats readable GFN reference codes', () => {
  assert.equal(generateReferenceCode('checklist_dc_terre', 'GFN-DLA-01', 3), 'GFN-CHK-DLA01-003');
  assert.equal(generateReferenceCode('doe', 'GFN-KBI-03', 1), 'GFN-DOE-KBI03-001');
});

test('buildPrintableDocumentHtml escapes HTML characters safely', () => {
  const doc: SiteDocument = {
    id: 'doc_1',
    project_id: 'proj_douala',
    project_code: 'GFN-DLA-01',
    project_name: 'Centrale <script>alert(1)</script>',
    doc_type: 'checklist_dc_terre',
    reference_code: 'GFN-CHK-DLA01-001',
    title: 'Check-List <img onerror=alert(1)>',
    domain: 'Domestique / Solaire',
    version: 'v1.0',
    payload: { earth_resistance_ohm: 3.1, field_observations: '<b>RAS</b>' },
    status: 'submitted',
    author_id: 'usr_tech',
    author_name: 'Jean-Paul Mbarga',
    author_role_name: 'Technicien Terrain',
    synced_from_offline: false,
    created_at: '2026-11-30T10:00:00.000Z',
    updated_at: '2026-11-30T10:00:00.000Z',
  };
  const html = buildPrintableDocumentHtml(doc);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(html.includes('&lt;b&gt;RAS&lt;/b&gt;'), true);
});

test('buildSiteDocumentPdfBytes produces a genuine %PDF- binary buffer for company documents', () => {
  const doc: SiteDocument = {
    id: 'doc_pdf_1',
    project_id: 'proj_douala',
    project_code: 'GFN-DLA-01',
    project_name: 'Centrale Solaire Douala Bonaberi',
    project_client: 'ENEO Industrie',
    doc_type: 'bilan_solaire',
    reference_code: 'GFN-BIL-DLA01-001',
    title: 'Bilan Solaire Extension Douala',
    domain: 'Solaire PV',
    version: 'v1.0',
    payload: {
      daily_consumption_kwh: 180,
      peak_sun_hours: 4.4,
      autonomy_days: 1.5,
      battery_voltage_v: 48,
      recommended_pv_kwp: 52.3,
      recommended_storage_kwh: 317.6,
      estimated_capex_xaf: 45000000,
    },
    status: 'validated',
    author_id: 'usr_ing',
    author_name: 'Claire Fotso',
    author_role_name: 'Ingenieur Energie',
    validator_name: 'Alain Nkoulou',
    validated_at: '2026-11-30T11:00:00.000Z',
    synced_from_offline: false,
    created_at: '2026-11-30T10:00:00.000Z',
    updated_at: '2026-11-30T11:00:00.000Z',
  };
  const bytes = buildSiteDocumentPdfBytes(doc);
  assert.ok(bytes.length > 500);
  const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');
  const fullAscii = Buffer.from(bytes).toString('latin1');
  assert.equal(fullAscii.includes('GFN-BIL-DLA01-001'), true);
});
