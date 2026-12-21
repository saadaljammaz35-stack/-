import { maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import type { StorageService } from './storage.service.js';

export type AttachmentPurpose = 'EXPENSE_RECEIPT' | 'SUPPLIER_INVOICE';

/**
 * يحفظ مرفقًا (صورة فاتورة أو إيصال) بعد التحقق من نوعه الفعلي وحجمه.
 * نفس الملف (نفس البصمة) ما يُحفظ مرتين: يرجع المعرف الموجود مع duplicate=true، والخدمة تقرر هل هذا تكرار مشبوه.
 */
export async function storeAttachment(
  db: Db,
  storage: StorageService,
  input: { tenantId: string; userId: string | null; purpose: AttachmentPurpose; fileName: string; contentBase64: string },
): Promise<{ fileId: string; duplicate: boolean }> {
  const buf = Buffer.from(input.contentBase64, 'base64');
  const meta = storage.validate(input.purpose, input.fileName, buf);
  const existing = await maybe<{ id: string }>(db, `SELECT id FROM stored_files WHERE tenant_id=$1 AND purpose=$2 AND sha256=$3`, [input.tenantId, input.purpose, meta.sha256]);
  if (existing) return { fileId: existing.id, duplicate: true };
  const key = await storage.put(input.tenantId, input.purpose, meta.ext, buf);
  // رفعان متزامنان لنفس الملف: الثاني يرجع معرف الأول بدل خطأ التكرار
  const file = await maybe<{ id: string }>(
    db,
    `INSERT INTO stored_files (tenant_id, purpose, storage_key, original_name, mime, size_bytes, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id, purpose, sha256) DO NOTHING RETURNING id`,
    [input.tenantId, input.purpose, key, input.fileName.slice(0, 200), meta.mime, buf.length, meta.sha256, input.userId],
  );
  if (file) return { fileId: file.id, duplicate: false };
  const raced = await one<{ id: string }>(db, `SELECT id FROM stored_files WHERE tenant_id=$1 AND purpose=$2 AND sha256=$3`, [input.tenantId, input.purpose, meta.sha256]);
  return { fileId: raced.id, duplicate: true };
}

/** يتأكد أن المرفق موجود في المنشأة وبالغرض الصحيح (ما يُربط ملف شعار بمصروف مثلًا). */
export async function assertAttachment(db: Db, tenantId: string, fileId: string, purpose: AttachmentPurpose): Promise<void> {
  const f = await maybe(db, `SELECT 1 FROM stored_files WHERE tenant_id=$1 AND id=$2 AND purpose=$3`, [tenantId, fileId, purpose]);
  if (!f) throw Errors.badRequest('INVALID_ATTACHMENT', 'المرفق غير موجود، ارفعه مرة ثانية', 'Attachment not found');
}

export interface AttachmentContent {
  buffer: Buffer;
  mime: string;
  name: string;
}

export async function readAttachment(db: Db, storage: StorageService, tenantId: string, fileId: string): Promise<AttachmentContent> {
  const f = await maybe<{ storage_key: string; mime: string; original_name: string }>(db, `SELECT storage_key, mime, original_name FROM stored_files WHERE tenant_id=$1 AND id=$2`, [tenantId, fileId]);
  if (!f) throw Errors.notFound('attachment');
  return { buffer: await storage.get(f.storage_key), mime: f.mime, name: f.original_name };
}

/** ترويسات عرض المرفق داخل المتصفح بأمان (النوع محدد من المحتوى عند الرفع). */
export function attachmentHeaders(a: AttachmentContent): Record<string, string> {
  const ascii = a.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return {
    'content-type': a.mime,
    'content-length': String(a.buffer.length),
    'content-disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
    'cache-control': 'private, no-store',
  };
}
