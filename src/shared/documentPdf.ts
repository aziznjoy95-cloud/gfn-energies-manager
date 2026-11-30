import { jsPDF } from 'jspdf';
import type { SiteDocument } from './types';
import { formatDoualaDateTime } from './types';
import { DOC_MATRIX_BY_TYPE, formatDocumentFieldEntries } from './documentMatrix';

const STATUS_LABELS: Record<SiteDocument['status'], string> = {
  draft: 'BROUILLON',
  submitted: 'SOUMIS POUR VALIDATION',
  validated: 'VALIDE & APPROUVE',
  rejected: 'A CORRIGER',
};

export function buildSiteDocumentPdfBytes(doc: SiteDocument): Uint8Array {
  const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
  const entries = formatDocumentFieldEntries(doc.doc_type, doc.payload);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Header Banner
  pdf.setFillColor(15, 23, 42); // slate-900
  pdf.rect(0, 0, pageWidth, 28, 'F');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(251, 191, 36); // amber-400
  pdf.text(`GFN ENERGIES SARL  |  ${def.field_usage.toUpperCase()}`, margin, 10);

  pdf.setFontSize(14);
  pdf.setTextColor(255, 255, 255);
  const titleLines = pdf.splitTextToSize(doc.title, contentWidth - 48) as string[];
  pdf.text(titleLines[0] || def.title, margin, 18.5);

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(226, 232, 240);
  pdf.text(`${doc.reference_code} (${doc.version})`, pageWidth - margin, 11, { align: 'right' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(52, 211, 153);
  pdf.text(STATUS_LABELS[doc.status] ?? doc.status.toUpperCase(), pageWidth - margin, 18.5, {
    align: 'right',
  });

  let y = 36;

  // Metadata Box
  const metaRows: Array<[string, string, string, string]> = [
    ['Type :', def.title, 'Domaine :', doc.domain],
    [
      'Chantier :',
      `${doc.project_code ? `${doc.project_code} - ` : ''}${doc.project_name || doc.project_id}`,
      'Client :',
      doc.project_client || '-',
    ],
    [
      'Redacteur :',
      `${doc.author_name} (${def.primary_author_label})`,
      'Valideur :',
      def.final_validator_label,
    ],
  ];

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(margin, y, contentWidth, 26, 2, 2, 'FD');

  let metaY = y + 6.5;
  const colMid = margin + contentWidth / 2 + 2;
  for (const [k1, v1, k2, v2] of metaRows) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(k1, margin + 3.5, metaY);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(15, 23, 42);
    const v1Clip = (pdf.splitTextToSize(v1, contentWidth / 2 - 26) as string[])[0] ?? v1;
    pdf.text(v1Clip, margin + 23, metaY);

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(71, 85, 105);
    pdf.text(k2, colMid, metaY);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(15, 23, 42);
    const v2Clip = (pdf.splitTextToSize(v2, contentWidth / 2 - 24) as string[])[0] ?? v2;
    pdf.text(v2Clip, colMid + 20, metaY);

    metaY += 7.2;
  }

  y += 33;

  // Section Header
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Donnees techniques & controles', margin, y);
  y += 4;

  // Table rows
  const labelColW = 62;
  const valColW = contentWidth - labelColW;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 20) {
      pdf.addPage();
      y = 18;
    }
  };

  entries.forEach((entry, idx) => {
    const valLines = pdf.splitTextToSize(entry.value || '-', valColW - 6) as string[];
    const lblLines = pdf.splitTextToSize(entry.label, labelColW - 6) as string[];
    const lineCount = Math.max(valLines.length, lblLines.length, 1);
    const rowH = Math.max(8.5, lineCount * 4.8 + 4);

    ensureSpace(rowH);

    if (idx % 2 === 0) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(margin, y, contentWidth, rowH, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.rect(margin, y, contentWidth, rowH, 'S');
    pdf.line(margin + labelColW, y, margin + labelColW, y + rowH);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(lblLines, margin + 3, y + 5.5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(valLines, margin + labelColW + 3, y + 5.5);

    y += rowH;
  });

  y += 8;
  ensureSpace(34);

  // Signature / Visa Boxes
  const boxW = (contentWidth - 6) / 2;
  const boxH = 28;

  pdf.setDrawColor(203, 213, 225);
  pdf.setFillColor(255, 255, 255);
  pdf.roundedRect(margin, y, boxW, boxH, 2, 2, 'FD');
  pdf.roundedRect(margin + boxW + 6, y, boxW, boxH, 2, 2, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Visa Redacteur (${def.primary_author_label})`, margin + 4, y + 6.5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.text(doc.author_name, margin + 4, y + 12.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`Cree le ${formatDoualaDateTime(doc.created_at)}`, margin + 4, y + 18.5);

  const rightX = margin + boxW + 10;
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Visa Final (${def.final_validator_label})`, rightX, y + 6.5);
  pdf.setFont('helvetica', 'normal');
  if (doc.validator_name) {
    pdf.setTextColor(4, 120, 87);
    pdf.text(
      `${doc.status === 'rejected' ? 'Refuse' : 'Valide'} par ${doc.validator_name}`,
      rightX,
      y + 12.5,
    );
    pdf.setTextColor(100, 116, 139);
    if (doc.validated_at) {
      pdf.text(`Le ${formatDoualaDateTime(doc.validated_at)}`, rightX, y + 18);
    }
    if (doc.client_approval_name) {
      pdf.text(`Client / ENEO : ${doc.client_approval_name}`, rightX, y + 23.5);
    }
  } else {
    pdf.setTextColor(180, 83, 9);
    pdf.text('En attente de validation finale', rightX, y + 13);
  }

  // Footer
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text(
      `GFN ENERGIES MANAGER · Document officiel (${doc.reference_code}) · Fuseau Africa/Douala`,
      margin,
      pageHeight - 8,
    );
    pdf.text(`Page ${p}/${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  return new Uint8Array(pdf.output('arraybuffer'));
}
