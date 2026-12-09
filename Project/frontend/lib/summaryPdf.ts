function ascii(bytes: string): Uint8Array {
  return new TextEncoder().encode(bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** One-page PDF whose only content is a JPEG, so Hebrew is drawn by the browser font. */
function jpegPdf(jpeg: Uint8Array, pixelWidth: number, pixelHeight: number): Uint8Array {
  const pageWidth = 595;
  const pageHeight = Math.max(842, Math.round((pageWidth * pixelHeight) / pixelWidth));
  const imageHeight = Math.round((pageWidth * pixelHeight) / pixelWidth);
  const content = `q\n${pageWidth} 0 0 ${imageHeight} 0 ${pageHeight - imageHeight} cm\n/Im Do\nQ\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >> >>\nendobj\n`,
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`,
  ];
  const header = ascii('%PDF-1.4\n');
  const chunks: Uint8Array[] = [header];
  const offsets = [0];
  for (const object of objects) {
    offsets.push(chunks.reduce((sum, part) => sum + part.length, 0));
    chunks.push(ascii(object));
  }
  offsets.push(chunks.reduce((sum, part) => sum + part.length, 0));
  const imageHead = `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`;
  chunks.push(ascii(imageHead), jpeg, ascii('\nendstream\nendobj\n'));
  const xrefAt = chunks.reduce((sum, part) => sum + part.length, 0);
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let index = 1; index <= 5; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  chunks.push(ascii(xref));
  return concat(chunks);
}

export async function downloadSummaryPdf(lines: readonly string[]): Promise<void> {
  const width = 1240;
  const lineHeight = 34;
  const height = 72 + lines.length * lineHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = '#f7f7f5';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#0f2a44';
  context.direction = 'rtl';
  context.textAlign = 'right';
  context.font = '700 28px Heebo, Arial, sans-serif';
  lines.forEach((line, index) => {
    context.font = index === 0 ? '700 34px Heebo, Arial, sans-serif' : '400 24px Heebo, Arial, sans-serif';
    context.fillText(line, width - 48, 56 + index * lineHeight);
  });
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) return;
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const pdf = jpegPdf(jpeg, width, height);
  const bytes = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
  const file = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'סיכום-ייבוא.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
