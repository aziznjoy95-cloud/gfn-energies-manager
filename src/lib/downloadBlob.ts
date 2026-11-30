export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  window.document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
  }, 150);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes.buffer], { type: 'application/pdf' });
  downloadBlobFile(blob, filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`);
}
