import type { CompanyDocType, Project, SiteDocument } from './types';

export interface DocumentMatrixDefinition {
  doc_type: CompanyDocType;
  title: string;
  short_label: string;
  domain: string;
  primary_author_label: string;
  primary_author_roles: string[];
  final_validator_label: string;
  final_validator_roles: string[];
  includes_client_validation: boolean;
  field_usage: string;
  usage_tone: 'emerald' | 'slate' | 'amber' | 'indigo';
  default_prefix: string;
  helper_summary: string;
}

export const COMPANY_DOCUMENT_MATRIX: DocumentMatrixDefinition[] = [
  {
    doc_type: 'plan_unifilaire',
    title: 'Plan Unifilaire / Multifilaire & Implantation',
    short_label: 'Plans & Implantation',
    domain: 'Domestique / Solaire',
    primary_author_label: 'Ingénieur / Chef de Chantier',
    primary_author_roles: ['ingenieur', 'chef_chantier', 'super_admin'],
    final_validator_label: 'Client / ENEO',
    final_validator_roles: ['ingenieur', 'directeur_general', 'super_admin'],
    includes_client_validation: true,
    field_usage: 'Obligatoire sur chantier',
    usage_tone: 'emerald',
    default_prefix: 'GFN-UNI',
    helper_summary:
      'Schéma électrique unifilaire/multifilaire, architecture des strings PV, protections DC/AC, régime de terre et plans PDF d\'implantation.',
  },
  {
    doc_type: 'bilan_solaire',
    title: 'Bilan Solaire & Dimensionnement',
    short_label: 'Bilan Solaire',
    domain: 'Solaire PV',
    primary_author_label: 'Responsable Technique',
    primary_author_roles: ['ingenieur', 'super_admin'],
    final_validator_label: 'Gérant',
    final_validator_roles: ['directeur_general', 'super_admin'],
    includes_client_validation: false,
    field_usage: 'Avant-projet',
    usage_tone: 'slate',
    default_prefix: 'GFN-BIL',
    helper_summary:
      'Calcul du besoin énergétique (kWh/j), puissance crête PV recommandée (kWc), parc batteries et estimation budgétaire XAF.',
  },
  {
    doc_type: 'checklist_dc_terre',
    title: 'Check-List DC & Prise de Terre',
    short_label: 'Check-List DC & Terre',
    domain: 'Domestique / Solaire',
    primary_author_label: 'Électricien Terrain',
    primary_author_roles: ['technicien', 'chef_chantier', 'ingenieur', 'super_admin'],
    final_validator_label: 'Chef de Chantier',
    final_validator_roles: ['chef_chantier', 'ingenieur', 'directeur_general', 'super_admin'],
    includes_client_validation: false,
    field_usage: 'Pendant les travaux',
    usage_tone: 'emerald',
    default_prefix: 'GFN-CHK',
    helper_summary:
      'Contrôle terrain de sécurité électrique : polarité DC, sertissage MC4, parafoudres, résistance de prise de terre (Ω) et isolement (MΩ).',
  },
  {
    doc_type: 'pv_reception',
    title: 'PV de Réception & Essais',
    short_label: 'PV de Réception',
    domain: 'Domestique / Solaire',
    primary_author_label: 'Chef de Chantier',
    primary_author_roles: ['chef_chantier', 'ingenieur', 'super_admin'],
    final_validator_label: 'Gérant & Client',
    final_validator_roles: ['directeur_general', 'super_admin'],
    includes_client_validation: true,
    field_usage: 'Clôture chantier',
    usage_tone: 'amber',
    default_prefix: 'GFN-PVR',
    helper_summary:
      'Procès-verbal d\'essais en charge, basculement secours/ENEO, réserves éventuelles et visa final Gérant & Client.',
  },
  {
    doc_type: 'doe',
    title: "DOE (Dossier d'Ouvrage Exécuté)",
    short_label: 'DOE / SAV',
    domain: 'Tous Projets',
    primary_author_label: 'Responsable Technique',
    primary_author_roles: ['ingenieur', 'super_admin'],
    final_validator_label: 'Gérant',
    final_validator_roles: ['directeur_general', 'super_admin'],
    includes_client_validation: false,
    field_usage: 'Archivage / SAV GFN',
    usage_tone: 'indigo',
    default_prefix: 'GFN-DOE',
    helper_summary:
      'Dossier final tel que construit : plans récolement, numéros de série onduleurs/batteries, garanties et plan d\'entretien SAV.',
  },
];

export const DOC_MATRIX_BY_TYPE: Record<CompanyDocType, DocumentMatrixDefinition> = {
  plan_unifilaire: COMPANY_DOCUMENT_MATRIX[0],
  bilan_solaire: COMPANY_DOCUMENT_MATRIX[1],
  checklist_dc_terre: COMPANY_DOCUMENT_MATRIX[2],
  pv_reception: COMPANY_DOCUMENT_MATRIX[3],
  doe: COMPANY_DOCUMENT_MATRIX[4],
};

export function isValidCompanyDocType(val: string): val is CompanyDocType {
  return (
    val === 'plan_unifilaire' ||
    val === 'bilan_solaire' ||
    val === 'checklist_dc_terre' ||
    val === 'pv_reception' ||
    val === 'doe'
  );
}

/**
 * Vérifie si un rôle est habilité à rédiger/générer un type de document selon la matrice GFN.
 */
export function canRoleAuthorDocType(
  roleCodes: string[],
  isSuperAdmin: boolean,
  docType: CompanyDocType,
): boolean {
  if (isSuperAdmin) return true;
  const def = DOC_MATRIX_BY_TYPE[docType];
  return roleCodes.some((c) => def.primary_author_roles.includes(c));
}

/**
 * Vérifie si un rôle est habilité à valider un type de document selon la matrice GFN.
 */
export function canRoleValidateDocType(
  roleCodes: string[],
  isSuperAdmin: boolean,
  docType: CompanyDocType,
): boolean {
  if (isSuperAdmin) return true;
  const def = DOC_MATRIX_BY_TYPE[docType];
  return roleCodes.some((c) => def.final_validator_roles.includes(c));
}

export function generateReferenceCode(
  docType: CompanyDocType,
  projectCode: string,
  sequence: number,
): string {
  const def = DOC_MATRIX_BY_TYPE[docType];
  const shortSite = (projectCode || 'SITE')
    .replace(/^GFN-/i, '')
    .replace(/[^A-Z0-9]/gi, '')
    .slice(0, 6)
    .toUpperCase();
  const seqStr = String(Math.max(1, sequence)).padStart(3, '0');
  return `${def.default_prefix}-${shortSite || 'GEN'}-${seqStr}`;
}

export function calculateSolarSizing(
  dailyConsumptionKwh: number,
  peakSunHours: number,
  autonomyDays: number,
): { recommended_pv_kwp: number; recommended_storage_kwh: number } {
  const safeDaily = Math.max(0, Number.isFinite(dailyConsumptionKwh) ? dailyConsumptionKwh : 0);
  const safeHsp = Math.max(1, Number.isFinite(peakSunHours) ? peakSunHours : 4.5);
  const safeAutonomy = Math.max(0.5, Number.isFinite(autonomyDays) ? autonomyDays : 1.5);

  // Performance ratio ~ 0.78, DoD/system efficiency ~ 0.85
  const recommended_pv_kwp = Math.round((safeDaily / (safeHsp * 0.78)) * 10) / 10;
  const recommended_storage_kwh = Math.round(((safeDaily * safeAutonomy) / 0.85) * 10) / 10;
  return { recommended_pv_kwp, recommended_storage_kwh };
}

export function evaluateEarthCheck(
  earthResistanceOhm: number,
  insulationMohm: number,
  checks: Record<string, boolean>,
): { earth_ok: boolean; insulation_ok: boolean; checks_ok: boolean; overall_conform: boolean } {
  const earthVal = Number.isFinite(earthResistanceOhm) ? earthResistanceOhm : 999;
  const insVal = Number.isFinite(insulationMohm) ? insulationMohm : 0;
  const earth_ok = earthVal > 0 && earthVal <= 10;
  const insulation_ok = insVal >= 1;
  const checkValues = Object.values(checks);
  const checks_ok = checkValues.length > 0 && checkValues.every(Boolean);
  return {
    earth_ok,
    insulation_ok,
    checks_ok,
    overall_conform: earth_ok && insulation_ok && checks_ok,
  };
}

export function defaultPayloadForDocType(
  docType: CompanyDocType,
  project?: Project | null,
): Record<string, unknown> {
  const loc = (project?.location ?? '').toLowerCase();
  const defaultHsp = loc.includes('garoua')
    ? 5.8
    : loc.includes('yaound')
      ? 4.6
      : loc.includes('kribi')
        ? 4.5
        : 4.4;

  switch (docType) {
    case 'plan_unifilaire':
      return {
        system_type: 'Autoconsommation Hybride',
        installed_power_kwp: 120,
        strings_config: '8 strings x 15 modules 550Wc (Voc ~740V DC)',
        inverter_model: '2x Onduleur Triphasé Hybride 50 kVA',
        protection_ac_dc: 'Parafoudre DC Type 2 1000V + Disjoncteur tétrapolaire 400A + DDR 30mA',
        earthing_scheme: 'TT',
        eneo_client_ref: project ? `ENEO-${project.code}` : 'ENEO-STD',
        implantation_notes: 'Passage câbles DC en chemin galvanisé capoté, local onduleur ventilé.',
      };
    case 'bilan_solaire': {
      const sizing = calculateSolarSizing(180, defaultHsp, 1.5);
      return {
        daily_consumption_kwh: 180,
        peak_sun_hours: defaultHsp,
        autonomy_days: 1.5,
        battery_voltage_v: 400,
        recommended_pv_kwp: sizing.recommended_pv_kwp,
        recommended_storage_kwh: sizing.recommended_storage_kwh,
        estimated_capex_xaf: project?.budget_xaf ?? 45000000,
        sizing_notes: 'Dimensionnement calibré pour couverture diurne + bascule stockage LFP nocturne.',
      };
    }
    case 'checklist_dc_terre':
      return {
        earth_resistance_ohm: 3.4,
        voc_measured_v: 718,
        insulation_mohm: 120,
        dc_polarity_ok: true,
        mc4_crimping_ok: true,
        surge_arrester_ok: true,
        cable_labeling_ok: true,
        ppe_epi_ok: true,
        field_observations: 'Mesures réalisées avant mise sous tension DC. RAS.',
      };
    case 'pv_reception':
      return {
        reception_type: 'Réception Provisoire',
        load_test_kw: 85,
        switchover_test_ms: 18,
        grid_sync_ok: true,
        client_representative: project?.client_name ?? 'Représentant Client',
        client_signed: false,
        reserves: 'Sans réserve — installation conforme aux plans publiés.',
      };
    case 'doe':
      return {
        included_plan_ref: project ? `GFN-UNI-${project.code.replace('GFN-', '')}-001` : 'GFN-UNI-001',
        serial_numbers_summary: 'Onduleurs : SN-INV-2026-01/02 · Batteries LFP : SN-BAT-101 à 106',
        warranty_months: 24,
        sav_maintenance_plan: 'Visite préventive trimestrielle + nettoyage filtres & thermographie annuelle.',
        as_built_deviations: 'Aucune modification majeure par rapport au schéma validé.',
      };
  }
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDocumentFieldEntries(
  docType: CompanyDocType,
  payload: Record<string, unknown>,
): Array<{ label: string; value: string }> {
  const boolText = (v: unknown) => (v ? 'Conforme / Oui' : 'Non conforme / Non');
  switch (docType) {
    case 'plan_unifilaire':
      return [
        { label: 'Architecture système', value: String(payload.system_type ?? '—') },
        { label: 'Puissance installée', value: `${payload.installed_power_kwp ?? 0} kWc` },
        { label: 'Configuration strings', value: String(payload.strings_config ?? '—') },
        { label: 'Onduleurs / Conversion', value: String(payload.inverter_model ?? '—') },
        { label: 'Protections AC / DC', value: String(payload.protection_ac_dc ?? '—') },
        { label: 'Régime de neutre / terre', value: String(payload.earthing_scheme ?? 'TT') },
        { label: 'Référence Client / ENEO', value: String(payload.eneo_client_ref ?? '—') },
        { label: 'Notes d\'implantation', value: String(payload.implantation_notes ?? '—') },
      ];
    case 'bilan_solaire':
      return [
        { label: 'Consommation journalière', value: `${payload.daily_consumption_kwh ?? 0} kWh/j` },
        { label: 'Ensoleillement (HSP)', value: `${payload.peak_sun_hours ?? 0} h/j` },
        { label: 'Autonomie cible', value: `${payload.autonomy_days ?? 0} jour(s)` },
        { label: 'Tension bus batteries', value: `${payload.battery_voltage_v ?? 48} V` },
        { label: 'Champ PV recommandé', value: `${payload.recommended_pv_kwp ?? 0} kWc` },
        { label: 'Stockage recommandé', value: `${payload.recommended_storage_kwh ?? 0} kWh` },
        {
          label: 'Budget estimatif (XAF)',
          value: `${new Intl.NumberFormat('fr-FR').format(Number(payload.estimated_capex_xaf ?? 0))} XAF`,
        },
        { label: 'Hypothèses techniques', value: String(payload.sizing_notes ?? '—') },
      ];
    case 'checklist_dc_terre':
      return [
        { label: 'Résistance prise de terre', value: `${payload.earth_resistance_ohm ?? '—'} Ω (Seuil ≤ 10 Ω)` },
        { label: 'Tension Voc mesurée', value: `${payload.voc_measured_v ?? '—'} V DC` },
        { label: 'Isolement câblage DC', value: `${payload.insulation_mohm ?? '—'} MΩ (Seuil ≥ 1 MΩ)` },
        { label: 'Polarité DC (+/-)', value: boolText(payload.dc_polarity_ok) },
        { label: 'Sertissage MC4 & étanchéité', value: boolText(payload.mc4_crimping_ok) },
        { label: 'Parafoudres DC/AC à la terre', value: boolText(payload.surge_arrester_ok) },
        { label: 'Repérage strings & sectionneurs', value: boolText(payload.cable_labeling_ok) },
        { label: 'Port des EPI & consignation', value: boolText(payload.ppe_epi_ok) },
        { label: 'Observations terrain', value: String(payload.field_observations ?? '—') },
      ];
    case 'pv_reception':
      return [
        { label: 'Nature de la réception', value: String(payload.reception_type ?? '—') },
        { label: 'Puissance testée en charge', value: `${payload.load_test_kw ?? 0} kW` },
        { label: 'Temps de basculement', value: `${payload.switchover_test_ms ?? 0} ms` },
        { label: 'Synchro réseau / anti-îlotage', value: boolText(payload.grid_sync_ok) },
        { label: 'Représentant Client présent', value: String(payload.client_representative ?? '—') },
        { label: 'Accord / Visa Client recueilli', value: payload.client_signed ? 'Signé sur site' : 'En attente de visa' },
        { label: 'Réserves éventuelles', value: String(payload.reserves ?? '—') },
      ];
    case 'doe':
      return [
        { label: 'Plan de récolement associé', value: String(payload.included_plan_ref ?? '—') },
        { label: 'Numéros de série matériels', value: String(payload.serial_numbers_summary ?? '—') },
        { label: 'Durée garantie GFN', value: `${payload.warranty_months ?? 24} mois` },
        { label: 'Programme SAV & maintenance', value: String(payload.sav_maintenance_plan ?? '—') },
        { label: 'Écarts / Notes tel que construit', value: String(payload.as_built_deviations ?? '—') },
      ];
  }
}

export function buildPrintableDocumentHtml(doc: SiteDocument): string {
  const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
  const entries = formatDocumentFieldEntries(doc.doc_type, doc.payload);
  const rowsHtml = entries
    .map(
      (item) =>
        `<tr><th style="text-align:left;padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;width:36%;font-size:12px;">${escapeHtml(item.label)}</th><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(item.value)}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(doc.reference_code)} — ${escapeHtml(doc.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
    .hdr { border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; }
    .brand { font-size: 12px; font-weight: 700; color: #b45309; letter-spacing: 0.04em; text-transform: uppercase; }
    h1 { font-size: 20px; margin: 4px 0 0; }
    .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 24px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 20px; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .sign { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-top: 28px; }
    .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; min-height: 84px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">GFN ENERGIES SARL · ${escapeHtml(def.field_usage)}</div>
      <h1>${escapeHtml(doc.title)}</h1>
    </div>
    <div style="text-align:right;font-family:monospace;font-size:12px;">
      <div><strong>${escapeHtml(doc.reference_code)}</strong> · ${escapeHtml(doc.version)}</div>
      <div>Statut : ${escapeHtml(doc.status.toUpperCase())}</div>
    </div>
  </div>
  <div class="meta">
    <div><strong>Type :</strong> ${escapeHtml(def.title)}</div>
    <div><strong>Domaine :</strong> ${escapeHtml(doc.domain)}</div>
    <div><strong>Chantier :</strong> ${escapeHtml(doc.project_code || '')} ${escapeHtml(doc.project_name || doc.project_id)}</div>
    <div><strong>Client :</strong> ${escapeHtml(doc.project_client || '—')}</div>
    <div><strong>Rédacteur Principal :</strong> ${escapeHtml(doc.author_name)} (${escapeHtml(def.primary_author_label)})</div>
    <div><strong>Valideur Final attendu :</strong> ${escapeHtml(def.final_validator_label)}</div>
  </div>
  <table><tbody>${rowsHtml}</tbody></table>
  <div class="sign">
    <div class="box">
      <strong>Visa Rédacteur (${escapeHtml(def.primary_author_label)})</strong><br/>
      Nom : ${escapeHtml(doc.author_name)}<br/>
      Date : ${escapeHtml(doc.created_at.slice(0, 10))}
    </div>
    <div class="box">
      <strong>Visa Final (${escapeHtml(def.final_validator_label)})</strong><br/>
      ${doc.validator_name ? `Validé par : ${escapeHtml(doc.validator_name)}` : 'En attente de validation'}<br/>
      ${doc.client_approval_name ? `Visa Client / ENEO : ${escapeHtml(doc.client_approval_name)}` : ''}
    </div>
  </div>
</body>
</html>`;
}
