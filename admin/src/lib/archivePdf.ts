import { computeSha256Hex } from './dailyCloseHelpers';
import { downloadBlob } from './archiveExport';

export interface GeneratedPdfResult {
  bytes: Uint8Array;
  blob: Blob;
  sha256: string;
  pageCount: number;
  fileName: string;
}

/**
 * Generates a high-fidelity multi-page A4 PDF directly from a rendered DOM element
 * using browser font shaping (100% accurate Arabic RTL ligatures & Indonesian LTR).
 */
export async function generatePdfFromElement(
  element: HTMLElement,
  fileName: string,
  options?: { download?: boolean }
): Promise<GeneratedPdfResult> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed even if fonts API fails
    }
  }

  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    windowWidth: Math.max(794, element.scrollWidth),
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginX = 8;
  const marginTop = 8;
  const marginBottom = 11;
  const usableWidthMm = pageWidthMm - marginX * 2;
  const usableHeightMm = pageHeightMm - marginTop - marginBottom;

  const pxPerMm = canvas.width / usableWidthMm;
  const sliceHeightPx = Math.floor(usableHeightMm * pxPerMm);

  const totalSlices = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));
  const sliceCanvas = document.createElement('canvas');
  const sliceCtx = sliceCanvas.getContext('2d');

  for (let i = 0; i < totalSlices; i++) {
    if (i > 0) pdf.addPage();
    const sy = i * sliceHeightPx;
    const sh = Math.min(sliceHeightPx, canvas.height - sy);

    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sh;
    if (sliceCtx) {
      sliceCtx.fillStyle = '#ffffff';
      sliceCtx.fillRect(0, 0, canvas.width, sh);
      sliceCtx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);
    }

    const imgData = sliceCanvas.toDataURL('image/jpeg', 0.92);
    const renderedHeightMm = sh / pxPerMm;
    pdf.addImage(imgData, 'JPEG', marginX, marginTop, usableWidthMm, renderedHeightMm);

    // Subtle footer page numbering
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `ALMAGD Archive  |  Page ${i + 1} / ${totalSlices}`,
      pageWidthMm / 2,
      pageHeightMm - 4.5,
      { align: 'center' }
    );
  }

  const arrayBuffer = pdf.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const sha256 = await computeSha256Hex(bytes);

  if (options?.download) {
    downloadBlob(blob, fileName);
  }

  return {
    bytes,
    blob,
    sha256,
    pageCount: totalSlices,
    fileName,
  };
}
