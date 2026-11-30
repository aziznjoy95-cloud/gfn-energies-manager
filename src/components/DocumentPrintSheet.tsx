import React, { useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import type { SiteDocument } from '../shared/types';
import {
  buildPrintableDocumentHtml,
  DOC_MATRIX_BY_TYPE,
  formatDocumentFieldEntries,
} from '../shared/documentMatrix';
import { buildSiteDocumentPdfBytes } from '../shared/documentPdf';
import { formatDoualaDateTime } from '../shared/types';
import { downloadBlobFile, downloadPdfBytes } from '../lib/downloadBlob';
import { WorkflowStatusText } from './UiPrimitives';

interface DocumentPrintSheetProps {
  document: SiteDocument;
  onClose: () => void;
}

export function DocumentPrintSheet({ document: doc, onClose }: DocumentPrintSheetProps) {
  const def = DOC_MATRIX_BY_TYPE[doc.doc_type];
  const entries = formatDocumentFieldEntries(doc.doc_type, doc.payload);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const handleDownloadPdf = () => {
    const pdfBytes = buildSiteDocumentPdfBytes(doc);
    const filename = `${doc.reference_code.toLowerCase()}.pdf`;
    downloadPdfBytes(pdfBytes, filename);
    setDownloadNotice(`Fichier PDF ${filename} généré et téléchargé.`);
  };

  const handleDownloadHtml = () => {
    const html = buildPrintableDocumentHtml(doc);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const filename = `${doc.reference_code.toLowerCase()}.html`;
    downloadBlobFile(blob, filename);
    setDownloadNotice(`Version HTML ${filename} téléchargée.`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Aperçu document ${doc.reference_code}`}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        <div className="no-print px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-mono font-semibold text-slate-500">{doc.reference_code}</p>
            <p className="text-sm font-bold text-slate-900 truncate">{def.title}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="download-doc-pdf-btn"
              onClick={handleDownloadPdf}
              className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Télécharger PDF</span>
            </button>
            <button
              type="button"
              data-testid="download-doc-html-btn"
              onClick={handleDownloadHtml}
              className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>HTML</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-800 border border-slate-300 bg-white hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Imprimer</span>
            </button>
            <button
              type="button"
              aria-label="Fermer l'aperçu du document"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {downloadNotice && (
          <div className="no-print px-4 sm:px-6 py-2 bg-emerald-50 border-b border-emerald-200 text-xs font-medium text-emerald-800">
            {downloadNotice}
          </div>
        )}

        <div id="printable-document-sheet" className="p-5 sm:p-8 overflow-y-auto space-y-6 bg-white">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-4 border-b-2 border-slate-900">
            <div>
              <p className="text-xs font-semibold text-amber-700 tracking-wide">
                GFN ENERGIES SARL · {def.field_usage}
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-slate-900">{doc.title}</h2>
            </div>
            <div className="sm:text-right text-xs font-mono space-y-1">
              <p className="font-semibold text-slate-900">
                {doc.reference_code} · {doc.version}
              </p>
              <WorkflowStatusText status={doc.status} />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
            <div>
              <span className="text-slate-500">Type de document : </span>
              <span className="font-semibold text-slate-900">{def.title}</span>
            </div>
            <div>
              <span className="text-slate-500">Domaine : </span>
              <span className="font-semibold text-slate-900">{doc.domain}</span>
            </div>
            <div>
              <span className="text-slate-500">Chantier : </span>
              <span className="font-semibold text-slate-900">
                {doc.project_code ? `${doc.project_code} — ` : ''}
                {doc.project_name || doc.project_id}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Client : </span>
              <span className="font-semibold text-slate-900">{doc.project_client || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500">Rédacteur Principal : </span>
              <span className="font-semibold text-slate-900">
                {doc.author_name} ({def.primary_author_label})
              </span>
            </div>
            <div>
              <span className="text-slate-500">Valideur Final : </span>
              <span className="font-semibold text-slate-900">{def.final_validator_label}</span>
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-sm">
              <tbody className="divide-y divide-slate-100">
                {entries.map((entry) => (
                  <tr key={entry.label}>
                    <th className="py-2.5 px-4 text-xs font-medium text-slate-500 bg-slate-50/60 w-2/5 align-top">
                      {entry.label}
                    </th>
                    <td className="py-2.5 px-4 text-xs sm:text-sm font-medium text-slate-900">
                      {entry.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 pt-2">
            <div className="border border-slate-200 rounded-xl p-4 text-xs space-y-1">
              <p className="font-semibold text-slate-900">
                Visa Rédacteur ({def.primary_author_label})
              </p>
              <p className="text-slate-700">{doc.author_name}</p>
              <p className="text-slate-500 font-mono tabular-nums">
                Créé le {formatDoualaDateTime(doc.created_at)}
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl p-4 text-xs space-y-1">
              <p className="font-semibold text-slate-900">
                Visa Final ({def.final_validator_label})
              </p>
              {doc.validator_name ? (
                <>
                  <p className="text-emerald-700 font-medium">
                    {doc.status === 'rejected' ? 'Refusé' : 'Validé'} par {doc.validator_name}
                  </p>
                  {doc.validated_at && (
                    <p className="text-slate-500 font-mono tabular-nums">
                      Le {formatDoualaDateTime(doc.validated_at)}
                    </p>
                  )}
                  {doc.client_approval_name && (
                    <p className="text-slate-700">Client / ENEO : {doc.client_approval_name}</p>
                  )}
                  {doc.validator_comment && (
                    <p className="text-slate-600 italic">« {doc.validator_comment} »</p>
                  )}
                </>
              ) : (
                <p className="text-amber-700">En attente de validation finale</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
