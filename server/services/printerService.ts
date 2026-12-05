import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import type { Server as SocketIOServer } from 'socket.io';
import { db } from '../db/database.ts';

const SPOOL_DIR = path.resolve(process.cwd(), 'data', 'spool');
fs.mkdirSync(SPOOL_DIR, { recursive: true });

// ESC/POS standard command bytes
const ESC = 0x1b;
const GS = 0x1d;
const CMD_INIT = Buffer.from([ESC, 0x40]);
const CMD_ALIGN_LEFT = Buffer.from([ESC, 0x61, 0x00]);
const CMD_ALIGN_CENTER = Buffer.from([ESC, 0x61, 0x01]);
const CMD_BOLD_ON = Buffer.from([ESC, 0x45, 0x01]);
const CMD_BOLD_OFF = Buffer.from([ESC, 0x45, 0x00]);
const CMD_DOUBLE_SIZE = Buffer.from([GS, 0x21, 0x11]);
const CMD_NORMAL_SIZE = Buffer.from([GS, 0x21, 0x00]);
const CMD_FEED_CUT = Buffer.from([ESC, 0x64, 0x04, GS, 0x56, 0x01]);

export interface KotTicketData {
  restaurantName: string;
  branchName: string;
  kotNumber: string;
  tableName: string;
  sourceLabel: string;
  department: string;
  kotType: 'regular' | 'cancellation';
  createdAt: string;
  items: {
    name: string;
    quantity: number;
    variant?: string;
    addons?: string[];
    instructions?: string;
    cancelReason?: string;
  }[];
}

export interface InvoiceTicketData {
  restaurantName: string;
  legalName: string;
  address: string;
  phone: string;
  gstin: string;
  fssai: string;
  invoiceNumber: string;
  tableName: string;
  customerName: string;
  createdAt: string;
  items: { name: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: number;
  discountAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  gstRate: number;
  serviceCharge: number;
  roundOff: number;
  grandTotal: number;
  payments: { method: string; amount: number }[];
}

function getLineCols(paperWidthMm: number): number {
  return paperWidthMm === 58 ? 32 : 48;
}

function padRow(left: string, right: string, cols: number): string {
  const cleanLeft = left.slice(0, Math.max(4, cols - right.length - 1));
  const spaces = Math.max(1, cols - cleanLeft.length - right.length);
  return `${cleanLeft}${' '.repeat(spaces)}${right}`;
}

function divider(cols: number, ch = '-'): string {
  return ch.repeat(cols);
}

function isAllowedPrinterHost(host: string): boolean {
  // Allow only valid IPv4 private LAN or explicit non-metadata host; block AWS/GCP metadata IPs
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = host.trim().match(ipv4Regex);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  // Block link-local metadata 169.254.x.x
  if (parts[0] === 169 && parts[1] === 254) return false;
  // Allow RFC1918 LAN ranges (10.x, 172.16-31.x, 192.168.x) and loopback (127.0.0.1 for local USB bridge)
  const isPrivate =
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) ||
    (parts[0] === 127 && parts[1] === 0 && parts[2] === 0 && parts[3] === 1);
  return isPrivate;
}

export function buildKotPayload(data: KotTicketData, paperWidthMm: number): { plainText: string; escposBuffer: Buffer } {
  const cols = getLineCols(paperWidthMm);
  const lines: string[] = [];
  const chunks: Buffer[] = [CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON];

  const headerBanner = data.kotType === 'cancellation' ? '*** CANCELLATION KOT ***' : 'KITCHEN ORDER TICKET';
  lines.push(data.restaurantName.toUpperCase());
  lines.push(data.branchName);
  lines.push(headerBanner);
  lines.push(divider(cols, '='));
  lines.push(padRow(`KOT: ${data.kotNumber}`, `DEPT: ${data.department}`, cols));
  lines.push(padRow(`TABLE: ${data.tableName}`, `SRC: ${data.sourceLabel}`, cols));
  lines.push(`TIME: ${new Date(data.createdAt).toLocaleString('en-IN')}`);
  lines.push(divider(cols, '-'));
  lines.push(padRow('ITEM', 'QTY', cols));
  lines.push(divider(cols, '-'));

  chunks.push(CMD_DOUBLE_SIZE, Buffer.from(`${data.restaurantName}\n`, 'ascii'), CMD_NORMAL_SIZE);
  chunks.push(Buffer.from(`${data.branchName}\n${headerBanner}\n`, 'ascii'));
  chunks.push(CMD_BOLD_OFF, CMD_ALIGN_LEFT);
  chunks.push(Buffer.from(`${divider(cols, '=')}\n`, 'ascii'));
  chunks.push(CMD_BOLD_ON);
  chunks.push(Buffer.from(`${padRow(`KOT: ${data.kotNumber}`, `DEPT: ${data.department}`, cols)}\n`, 'ascii'));
  chunks.push(Buffer.from(`${padRow(`TABLE: ${data.tableName}`, `SRC: ${data.sourceLabel}`, cols)}\n`, 'ascii'));
  chunks.push(CMD_BOLD_OFF);
  chunks.push(Buffer.from(`TIME: ${new Date(data.createdAt).toLocaleString('en-IN')}\n${divider(cols, '-')}\n`, 'ascii'));

  for (const item of data.items) {
    const qtyTag = data.kotType === 'cancellation' ? `-${item.quantity} [VOID]` : `x${item.quantity}`;
    const row = padRow(item.name, qtyTag, cols);
    lines.push(row);
    chunks.push(CMD_BOLD_ON, Buffer.from(`${row}\n`, 'ascii'), CMD_BOLD_OFF);
    if (item.variant) {
      const v = `  Variant: ${item.variant}`;
      lines.push(v);
      chunks.push(Buffer.from(`${v}\n`, 'ascii'));
    }
    if (item.addons && item.addons.length > 0) {
      const a = `  Add-ons: ${item.addons.join(', ')}`;
      lines.push(a);
      chunks.push(Buffer.from(`${a}\n`, 'ascii'));
    }
    if (item.instructions) {
      const ins = `  NOTE: ${item.instructions}`;
      lines.push(ins);
      chunks.push(CMD_BOLD_ON, Buffer.from(`${ins}\n`, 'ascii'), CMD_BOLD_OFF);
    }
    if (item.cancelReason) {
      const cr = `  REASON: ${item.cancelReason}`;
      lines.push(cr);
      chunks.push(Buffer.from(`${cr}\n`, 'ascii'));
    }
  }

  lines.push(divider(cols, '='));
  lines.push('Powered by MyMenuOS · ATH Innovations');
  chunks.push(Buffer.from(`${divider(cols, '=')}\nMyMenuOS by ATH Innovations\n`, 'ascii'), CMD_FEED_CUT);

  return { plainText: lines.join('\n'), escposBuffer: Buffer.concat(chunks) };
}

export function buildInvoicePayload(data: InvoiceTicketData, paperWidthMm: number): { plainText: string; escposBuffer: Buffer } {
  const cols = getLineCols(paperWidthMm);
  const lines: string[] = [];
  const chunks: Buffer[] = [CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON, CMD_DOUBLE_SIZE];

  lines.push(data.restaurantName.toUpperCase());
  lines.push(data.legalName);
  lines.push(data.address);
  if (data.phone) lines.push(`Tel: ${data.phone}`);
  if (data.gstin) lines.push(`GSTIN: ${data.gstin}`);
  if (data.fssai) lines.push(`FSSAI: ${data.fssai}`);
  lines.push('TAX INVOICE');
  lines.push(divider(cols, '='));
  lines.push(padRow(`Inv: ${data.invoiceNumber}`, `Table: ${data.tableName}`, cols));
  lines.push(padRow(`Guest: ${data.customerName}`, new Date(data.createdAt).toLocaleTimeString('en-IN'), cols));
  lines.push(divider(cols, '-'));
  lines.push(padRow('ITEM (QTY)', 'AMT (INR)', cols));
  lines.push(divider(cols, '-'));

  chunks.push(Buffer.from(`${data.restaurantName}\n`, 'ascii'), CMD_NORMAL_SIZE, CMD_BOLD_OFF);
  chunks.push(Buffer.from(`${data.address}\nGSTIN: ${data.gstin}\nTAX INVOICE\n`, 'ascii'));
  chunks.push(CMD_ALIGN_LEFT, Buffer.from(`${divider(cols, '=')}\n`, 'ascii'));
  chunks.push(Buffer.from(`${padRow(`Inv: ${data.invoiceNumber}`, `Table: ${data.tableName}`, cols)}\n`, 'ascii'));
  chunks.push(Buffer.from(`${divider(cols, '-')}\n`, 'ascii'));

  for (const item of data.items) {
    const row = padRow(`${item.name} x${item.quantity}`, `Rs.${item.total.toFixed(2)}`, cols);
    lines.push(row);
    chunks.push(Buffer.from(`${row}\n`, 'ascii'));
  }

  lines.push(divider(cols, '-'));
  lines.push(padRow('Subtotal', `Rs.${data.subtotal.toFixed(2)}`, cols));
  if (data.discountAmount > 0) {
    lines.push(padRow('Discount', `-Rs.${data.discountAmount.toFixed(2)}`, cols));
  }
  lines.push(padRow(`CGST (${(data.gstRate / 2).toFixed(1)}%)`, `Rs.${data.cgstAmount.toFixed(2)}`, cols));
  lines.push(padRow(`SGST (${(data.gstRate / 2).toFixed(1)}%)`, `Rs.${data.sgstAmount.toFixed(2)}`, cols));
  if (data.serviceCharge > 0) {
    lines.push(padRow('Service Charge', `Rs.${data.serviceCharge.toFixed(2)}`, cols));
  }
  if (data.roundOff !== 0) {
    lines.push(padRow('Round Off', `Rs.${data.roundOff.toFixed(2)}`, cols));
  }
  lines.push(divider(cols, '='));
  lines.push(padRow('GRAND TOTAL', `Rs.${data.grandTotal.toFixed(2)}`, cols));
  lines.push(divider(cols, '-'));
  for (const p of data.payments) {
    lines.push(padRow(`Paid (${p.method.toUpperCase()})`, `Rs.${p.amount.toFixed(2)}`, cols));
  }
  lines.push(divider(cols, '='));
  lines.push('Thank you for dining with us!');
  lines.push('MyMenuOS · ATH Innovations');

  chunks.push(Buffer.from(`${divider(cols, '=')}\n`, 'ascii'), CMD_BOLD_ON);
  chunks.push(Buffer.from(`${padRow('GRAND TOTAL', `Rs.${data.grandTotal.toFixed(2)}`, cols)}\n`, 'ascii'), CMD_BOLD_OFF);
  chunks.push(Buffer.from(`Thank you for dining with us!\nMyMenuOS by ATH Innovations\n`, 'ascii'), CMD_FEED_CUT);

  return { plainText: lines.join('\n'), escposBuffer: Buffer.concat(chunks) };
}

function sendRawTcp(host: string, port: number, payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!isAllowedPrinterHost(host)) {
      reject(new Error(`Blocked printer host "${host}": must be a valid private LAN IPv4 address (192.168.x.x / 10.x.x.x / 172.16-31.x.x / 127.0.0.1)`));
      return;
    }
    const socket = new net.Socket();
    let settled = false;
    socket.setTimeout(2500);

    socket.connect(port, host, () => {
      socket.write(payload, (err) => {
        if (err) {
          if (!settled) {
            settled = true;
            socket.destroy();
            reject(err);
          }
          return;
        }
        socket.end();
        if (!settled) {
          settled = true;
          resolve();
        }
      });
    });

    socket.on('timeout', () => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(new Error(`LAN thermal printer ${host}:${port} timed out after 2500ms`));
      }
    });

    socket.on('error', (err) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(err);
      }
    });
  });
}

export async function dispatchPrintJob(jobId: string, io?: SocketIOServer): Promise<{ status: string; error?: string }> {
  const job = db
    .prepare(
      `SELECT j.*, p.connection_type, p.host, p.port, p.name as printer_name
       FROM print_jobs j
       LEFT JOIN printers p ON p.id = j.printer_id
       WHERE j.id = ?`
    )
    .get(jobId) as
    | {
        id: string;
        branch_id: string;
        printer_id: string | null;
        job_type: string;
        reference_number: string;
        paper_width_mm: number;
        plain_text: string;
        escpos_base64: string;
        attempts: number;
        connection_type?: string;
        host?: string;
        port?: number;
        printer_name?: string;
      }
    | undefined;

  if (!job) return { status: 'failed', error: 'Print job not found' };

  const buf = Buffer.from(job.escpos_base64, 'base64');
  const nextAttempts = (job.attempts || 0) + 1;

  try {
    if (!job.printer_id) {
      throw new Error('No active printer configured for this department');
    }

    if (job.connection_type === 'lan') {
      await sendRawTcp(job.host || '', job.port || 9100, buf);
    } else if (job.connection_type === 'spooler') {
      // Local ESC/POS Spooler writes raw ESC/POS binary to confined data/spool/ directory and notifies desktop/local bridge
      const safeName = `${job.id.replace(/[^a-zA-Z0-9_-]/g, '')}.escpos`;
      const target = path.resolve(SPOOL_DIR, safeName);
      if (!target.startsWith(SPOOL_DIR + path.sep)) {
        throw new Error('Invalid spool path');
      }
      fs.writeFileSync(target, buf);
    } else if (job.connection_type === 'usb' || job.connection_type === 'bluetooth') {
      // Check if an Electron/Local Print Bridge agent is connected via Socket.IO
      const bridgeClients = io ? io.sockets.adapter.rooms.get(`print-bridge:${job.branch_id}`) : undefined;
      if (!bridgeClients || bridgeClients.size === 0) {
        throw new Error(
          `${job.connection_type.toUpperCase()} printer requires the MyMenuOS Desktop Print Agent running locally on the POS machine. Switch printer to Local Spooler or connect Desktop Agent.`
        );
      }
      io?.to(`print-bridge:${job.branch_id}`).emit('bridge:print', {
        jobId: job.id,
        printerId: job.printer_id,
        connectionType: job.connection_type,
        escposBase64: job.escpos_base64,
      });
    }

    db.prepare(
      `UPDATE print_jobs SET status = 'printed', attempts = ?, last_error = '', printed_at = datetime('now') WHERE id = ?`
    ).run(nextAttempts, job.id);

    if (job.printer_id) {
      db.prepare(`UPDATE printers SET status = 'ready', last_error = '', updated_at = datetime('now') WHERE id = ?`).run(
        job.printer_id
      );
    }

    io?.to(`branch:${job.branch_id}`).emit('print:updated', {
      jobId: job.id,
      status: 'printed',
      referenceNumber: job.reference_number,
      jobType: job.job_type,
      printerName: job.printer_name || 'Thermal Printer',
    });

    return { status: 'printed' };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Printer dispatch failed';
    db.prepare(`UPDATE print_jobs SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?`).run(
      nextAttempts,
      message,
      job.id
    );
    if (job.printer_id) {
      db.prepare(`UPDATE printers SET status = 'offline', last_error = ?, updated_at = datetime('now') WHERE id = ?`).run(
        message,
        job.printer_id
      );
    }
    io?.to(`branch:${job.branch_id}`).emit('print:updated', {
      jobId: job.id,
      status: 'failed',
      error: message,
      referenceNumber: job.reference_number,
    });
    return { status: 'failed', error: message };
  }
}

export async function enqueueAndPrintKot(params: {
  restaurantId: string;
  branchId: string;
  kotId: string;
  data: KotTicketData;
  io?: SocketIOServer;
  allowDuplicate?: boolean;
}): Promise<{ jobId: string; status: string; duplicate?: boolean; error?: string }> {
  const idempotencyKey = params.allowDuplicate
    ? `kot-reprint-${params.kotId}-${Date.now()}`
    : `kot-${params.kotId}`;

  // Duplicate KOT prevention
  const existing = db.prepare(`SELECT id, status FROM print_jobs WHERE idempotency_key = ?`).get(idempotencyKey) as
    | { id: string; status: string }
    | undefined;
  if (existing) {
    return { jobId: existing.id, status: existing.status, duplicate: true };
  }

  const printer = (db
    .prepare(
      `SELECT * FROM printers WHERE branch_id = ? AND role = 'kot' AND department = ? AND is_active = 1 LIMIT 1`
    )
    .get(params.branchId, params.data.department) ||
    db
      .prepare(`SELECT * FROM printers WHERE branch_id = ? AND role = 'kot' AND is_active = 1 LIMIT 1`)
      .get(params.branchId)) as { id: string; paper_width_mm: number } | undefined;

  const width = printer?.paper_width_mm || 80;
  const { plainText, escposBuffer } = buildKotPayload(params.data, width);
  const jobId = `pj_${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(
    `INSERT INTO print_jobs (id, idempotency_key, restaurant_id, branch_id, printer_id, job_type, reference_id, reference_number, paper_width_mm, plain_text, escpos_base64, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')`
  ).run(
    jobId,
    idempotencyKey,
    params.restaurantId,
    params.branchId,
    printer?.id ?? null,
    params.data.kotType === 'cancellation' ? 'cancel_kot' : 'kot',
    params.kotId,
    params.data.kotNumber,
    width,
    plainText,
    escposBuffer.toString('base64')
  );

  const result = await dispatchPrintJob(jobId, params.io);
  return { jobId, status: result.status, error: result.error };
}

export async function enqueueAndPrintInvoice(params: {
  restaurantId: string;
  branchId: string;
  invoiceId: string;
  data: InvoiceTicketData;
  io?: SocketIOServer;
  isReprint?: boolean;
}): Promise<{ jobId: string; status: string; error?: string }> {
  const idempotencyKey = params.isReprint
    ? `inv-reprint-${params.invoiceId}-${Date.now()}`
    : `inv-${params.invoiceId}`;

  const existing = db.prepare(`SELECT id, status FROM print_jobs WHERE idempotency_key = ?`).get(idempotencyKey) as
    | { id: string; status: string }
    | undefined;
  if (existing) {
    return { jobId: existing.id, status: existing.status };
  }

  const printer = db
    .prepare(`SELECT * FROM printers WHERE branch_id = ? AND role = 'bill' AND is_active = 1 LIMIT 1`)
    .get(params.branchId) as { id: string; paper_width_mm: number } | undefined;

  const width = printer?.paper_width_mm || 80;
  const { plainText, escposBuffer } = buildInvoicePayload(params.data, width);
  const jobId = `pj_${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(
    `INSERT INTO print_jobs (id, idempotency_key, restaurant_id, branch_id, printer_id, job_type, reference_id, reference_number, paper_width_mm, plain_text, escpos_base64, status)
     VALUES (?, ?, ?, ?, ?, 'invoice', ?, ?, ?, ?, ?, 'queued')`
  ).run(
    jobId,
    idempotencyKey,
    params.restaurantId,
    params.branchId,
    printer?.id ?? null,
    params.invoiceId,
    params.data.invoiceNumber,
    width,
    plainText,
    escposBuffer.toString('base64')
  );

  const result = await dispatchPrintJob(jobId, params.io);
  return { jobId, status: result.status, error: result.error };
}
