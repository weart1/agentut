/** A small one-page PDF writer for receipts and reports: text and lines, no dependencies. */
export interface PdfLine { text: string; x?: number; size?: number; bold?: boolean; right?: string; gap?: number; rule?: boolean }
const esc = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—−]/g, '-').replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
export function pdf(title: string, lines: PdfLine[]): Buffer {
  const pages: string[] = []; let body = ''; let y = 780;
  const w = (t: string, size: number) => t.length * size * 0.5;
  for (const l of lines) {
    const size = l.size ?? 10; y -= (l.gap ?? size * 1.5);
    if (y < 60) { pages.push(body); body = ''; y = 780; }
    if (l.rule) body += `0.88 0.89 0.91 RG 50 ${y + 4} m 545 ${y + 4} l S\n`;
    if (l.text) body += `BT /${l.bold ? 'F2' : 'F1'} ${size} Tf ${l.x ?? 50} ${y} Td (${esc(l.text)}) Tj ET\n`;
    if (l.right) body += `BT /${l.bold ? 'F2' : 'F1'} ${size} Tf ${545 - w(l.right, size)} ${y} Td (${esc(l.right)}) Tj ET\n`;
  }
  pages.push(body);
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>', `<< /Title (${esc(title)}) /Producer (Agentut) >>`];
  pages.forEach((p, i) => { objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(p)} >>\nstream\n${p}endstream`); });
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
