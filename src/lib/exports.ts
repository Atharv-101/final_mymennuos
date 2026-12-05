import type { InvoiceRecord } from '../types/index.ts';

export function exportRowsToCSV(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (val: string | number) => {
    let str = String(val ?? '');
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportRowsToExcel(
  filename: string,
  sheets: { name: string; rows: Record<string, string | number>[] }[]
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows.length > 0 ? s.rows : [{ Notice: 'No records in selected range' }]);
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export async function exportReportToPDF(params: {
  title: string;
  subtitle: string;
  kpis: { label: string; value: string }[];
  tableTitle: string;
  headers: string[];
  rows: (string | number)[][];
  filename: string;
}): Promise<void> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFontSize(15);
  doc.text('MyMenuOS - Powered by ATH Innovations (athinnovations.in)', 14, 16);
  doc.setFontSize(12);
  doc.text(params.title, 14, 24);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(params.subtitle, 14, 30);

  let y = 38;
  doc.setTextColor(20);
  doc.setFontSize(10);
  params.kpis.forEach((k, idx) => {
    const col = idx % 2 === 0 ? 14 : 110;
    const rowY = y + Math.floor(idx / 2) * 8;
    doc.text(`${k.label}: ${k.value}`, col, rowY);
  });

  y += Math.ceil(params.kpis.length / 2) * 8 + 8;
  doc.setFontSize(11);
  doc.text(params.tableTitle, 14, y);

  autoTable(doc, {
    startY: y + 4,
    head: [params.headers],
    body: params.rows,
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  doc.save(params.filename.endsWith('.pdf') ? params.filename : `${params.filename}.pdf`);
}

export async function exportInvoicePDF(invoice: InvoiceRecord, restaurantName = 'Spice Route Kitchen'): Promise<void> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [80, 180] });
  doc.setFontSize(11);
  doc.text(restaurantName, 40, 10, { align: 'center' });
  doc.setFontSize(8);
  doc.text(`TAX INVOICE · ${invoice.invoice_number}`, 40, 16, { align: 'center' });
  doc.text(`Date: ${new Date(invoice.created_at).toLocaleString('en-IN')}`, 6, 23);
  doc.text(`Guest: ${invoice.customer_name}`, 6, 28);
  doc.text(`Table: ${invoice.table_name || 'Takeaway'}`, 6, 33);

  const items = JSON.parse(invoice.items_snapshot_json || '[]') as { name: string; qty: number; price: number; total?: number }[];
  autoTable(doc, {
    startY: 37,
    margin: { left: 4, right: 4 },
    head: [['Item', 'Qty', 'Amt']],
    body: items.map((i) => [i.name, String(i.qty), `Rs.${(i.total ?? i.qty * i.price).toFixed(2)}`]),
    styles: { fontSize: 7, cellPadding: 1.5 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 95;
  doc.setFontSize(8);
  doc.text(`Subtotal: Rs.${invoice.subtotal.toFixed(2)}`, 6, finalY + 6);
  if (invoice.discount_amount > 0) {
    doc.text(`Discount: -Rs.${invoice.discount_amount.toFixed(2)}`, 6, finalY + 11);
  }
  doc.text(`CGST + SGST (${invoice.gst_rate}%): Rs.${(invoice.cgst_amount + invoice.sgst_amount).toFixed(2)}`, 6, finalY + 16);
  doc.setFontSize(10);
  doc.text(`GRAND TOTAL: Rs.${invoice.grand_total.toFixed(2)}`, 6, finalY + 23);
  doc.setFontSize(7);
  doc.text('MyMenuOS - Powered by ATH Innovations (athinnovations.in)', 40, finalY + 32, { align: 'center' });
  doc.save(`${invoice.invoice_number}.pdf`);
}
