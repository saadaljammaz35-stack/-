import { Inject, Injectable } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CONFIG, type AppConfig } from '../../config.js';
import { Errors } from '../../common/errors.js';
import { sha256Hex } from '../../common/crypto.js';

export type FilePurpose = 'LOGO' | 'PRODUCTS' | 'MENU' | 'DOCUMENT' | 'PRODUCT_IMAGE' | 'EXPENSE_RECEIPT' | 'SUPPLIER_INVOICE' | 'CONTRACT';

const LIMITS: Record<FilePurpose, { maxBytes: number; types: string[] }> = {
  LOGO: { maxBytes: 2 * 1024 * 1024, types: ['png', 'jpg', 'svg'] },
  PRODUCT_IMAGE: { maxBytes: 3 * 1024 * 1024, types: ['png', 'jpg'] },
  PRODUCTS: { maxBytes: 5 * 1024 * 1024, types: ['csv', 'xlsx'] },
  MENU: { maxBytes: 8 * 1024 * 1024, types: ['pdf', 'png', 'jpg'] },
  DOCUMENT: { maxBytes: 8 * 1024 * 1024, types: ['pdf', 'png', 'jpg'] },
  EXPENSE_RECEIPT: { maxBytes: 5 * 1024 * 1024, types: ['pdf', 'png', 'jpg'] },
  SUPPLIER_INVOICE: { maxBytes: 8 * 1024 * 1024, types: ['pdf', 'png', 'jpg'] },
  CONTRACT: { maxBytes: 8 * 1024 * 1024, types: ['pdf'] },
};

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** يحدد نوع الملف من محتواه الفعلي (التوقيع)، لا من الاسم أو النوع المرسل. */
export function sniff(buf: Buffer, fileName: string): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && /\.xlsx$/i.test(fileName)) return 'xlsx';
  // نصوص: يجب أن تكون UTF-8 صالحة وبدون محارف NUL
  if (buf.includes(0)) return null;
  const text = buf.toString('utf8');
  if (Buffer.from(text, 'utf8').length !== buf.length) return null;
  const head = text.replace(/^﻿/, '').trimStart().slice(0, 200).toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && text.toLowerCase().includes('<svg'))) return 'svg';
  if (/\.csv$/i.test(fileName)) return 'csv';
  return null;
}

/** يرفض SVG الذي يحتوي سكربتات أو روابط خارجية أو عناصر قابلة للاستغلال. */
export function assertSafeSvg(text: string): void {
  const lower = text.toLowerCase();
  const banned = [/<script/, /\bon[a-z]+\s*=/, /javascript:/, /<foreignobject/, /<iframe/, /<embed/, /<object/, /(?:xlink:)?href\s*=\s*["']\s*(?:https?:|data:text|\/\/)/, /<!entity/, /<!doctype/];
  for (const re of banned) {
    if (re.test(lower)) throw Errors.badRequest('UNSAFE_SVG', 'ملف SVG يحتوي عناصر غير مسموحة، ارفعه بصيغة PNG', 'SVG contains disallowed content');
  }
}

@Injectable()
export class StorageService {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  validate(purpose: FilePurpose, fileName: string, buf: Buffer): { ext: string; mime: string; sha256: string } {
    const limit = LIMITS[purpose];
    if (buf.length === 0) throw Errors.badRequest('EMPTY_FILE', 'الملف فاضي', 'Empty file');
    if (buf.length > limit.maxBytes) {
      throw Errors.badRequest('FILE_TOO_LARGE', `حجم الملف أكبر من ${Math.round(limit.maxBytes / 1024 / 1024)} ميجا`, 'File too large');
    }
    const ext = sniff(buf, fileName);
    if (!ext || !limit.types.includes(ext)) {
      throw Errors.badRequest('UNSUPPORTED_FILE', `نوع الملف غير مدعوم هنا. المسموح: ${limit.types.join('، ')}`, `Unsupported file type. Allowed: ${limit.types.join(', ')}`);
    }
    if (ext === 'svg') assertSafeSvg(buf.toString('utf8'));
    return { ext, mime: MIME[ext]!, sha256: sha256Hex(buf) };
  }

  async put(tenantId: string, purpose: FilePurpose, ext: string, buf: Buffer): Promise<string> {
    const key = `${tenantId}/${purpose.toLowerCase()}/${randomUUID()}.${ext}`;
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buf, { flag: 'wx' });
    return key;
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  private pathFor(key: string): string {
    const p = normalize(join(this.cfg.storageDir, key));
    if (!p.startsWith(this.cfg.storageDir)) throw Errors.forbidden('path');
    return p;
  }
}
