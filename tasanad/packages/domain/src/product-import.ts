import { MoneyError, normalizeDigits, parseSarToHalalas, type Halalas } from './money.js';

/**
 * استيراد المنتجات من CSV: تحليل صارم (RFC 4180) + تحقق صف بصف.
 * لا يُدخل أي صف إلى النظام إلا بعد عرض الأخطاء للتاجر واعتماده.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',' || ch === ';' || ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export interface ImportedProductRow {
  rowNumber: number;
  nameAr: string;
  nameEn: string | null;
  category: string | null;
  price: Halalas;
  cost: Halalas | null;
  sku: string | null;
  barcode: string | null;
}

export interface ImportError {
  rowNumber: number;
  field: string;
  messageAr: string;
  messageEn: string;
}

export interface ImportResult {
  valid: ImportedProductRow[];
  errors: ImportError[];
  totalRows: number;
}

const HEADER_ALIASES: Record<string, string[]> = {
  nameAr: ['name_ar', 'الاسم', 'اسم المنتج', 'الاسم بالعربي', 'name (ar)', 'arabic name'],
  nameEn: ['name_en', 'الاسم بالإنجليزي', 'name', 'name (en)', 'english name'],
  category: ['category', 'التصنيف', 'القسم'],
  price: ['price', 'السعر', 'سعر البيع'],
  cost: ['cost', 'التكلفة', 'سعر الشراء'],
  sku: ['sku', 'رمز المنتج', 'الكود'],
  barcode: ['barcode', 'الباركود'],
};

function mapHeaders(header: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((h, idx) => {
    const key = h.trim().toLowerCase();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] === undefined && aliases.includes(key)) map[field] = idx;
    }
  });
  return map;
}

export const MAX_IMPORT_ROWS = 5000;
const MAX_PRICE: Halalas = 100_000_000; // مليون ريال

export function validateProductCsv(text: string): ImportResult {
  const rows = parseCsv(text);
  const errors: ImportError[] = [];
  if (rows.length === 0) {
    return { valid: [], errors: [{ rowNumber: 0, field: 'file', messageAr: 'الملف فاضي', messageEn: 'File is empty' }], totalRows: 0 };
  }
  const map = mapHeaders(rows[0]!);
  if (map.nameAr === undefined || map.price === undefined) {
    return {
      valid: [],
      errors: [
        {
          rowNumber: 1,
          field: 'header',
          messageAr: 'لازم يحتوي الملف على عمودين على الأقل: الاسم و السعر (name_ar, price)',
          messageEn: 'File must contain at least name_ar and price columns',
        },
      ],
      totalRows: rows.length - 1,
    };
  }
  const data = rows.slice(1);
  if (data.length > MAX_IMPORT_ROWS) {
    return {
      valid: [],
      errors: [{ rowNumber: 0, field: 'file', messageAr: `الحد الأقصى ${MAX_IMPORT_ROWS} صف بالملف الواحد`, messageEn: `Max ${MAX_IMPORT_ROWS} rows per file` }],
      totalRows: data.length,
    };
  }
  const valid: ImportedProductRow[] = [];
  const seenSku = new Set<string>();
  const seenBarcode = new Set<string>();
  const seenName = new Set<string>();
  data.forEach((cells, i) => {
    const rowNumber = i + 2;
    const get = (f: string) => {
      const idx = map[f];
      return idx === undefined ? '' : (cells[idx] ?? '').trim();
    };
    const rowErrors: ImportError[] = [];
    const nameAr = get('nameAr');
    if (!nameAr) rowErrors.push({ rowNumber, field: 'nameAr', messageAr: 'اسم المنتج مطلوب', messageEn: 'Name is required' });
    else if (nameAr.length > 120) rowErrors.push({ rowNumber, field: 'nameAr', messageAr: 'الاسم طويل جدًا', messageEn: 'Name too long' });
    let price: Halalas = 0;
    try {
      price = parseSarToHalalas(get('price'));
      if (price < 0) throw new MoneyError('negative');
      if (price > MAX_PRICE) rowErrors.push({ rowNumber, field: 'price', messageAr: 'السعر أكبر من الحد المسموح', messageEn: 'Price too large' });
    } catch {
      rowErrors.push({ rowNumber, field: 'price', messageAr: `السعر غير صحيح: "${get('price')}"`, messageEn: `Invalid price: "${get('price')}"` });
    }
    let cost: Halalas | null = null;
    if (get('cost')) {
      try {
        cost = parseSarToHalalas(get('cost'));
        if (cost < 0) throw new MoneyError('negative');
      } catch {
        rowErrors.push({ rowNumber, field: 'cost', messageAr: `التكلفة غير صحيحة: "${get('cost')}"`, messageEn: `Invalid cost: "${get('cost')}"` });
      }
    }
    const sku = get('sku') || null;
    const barcode = normalizeDigits(get('barcode')) || null;
    if (barcode && !/^[0-9A-Za-z-]{4,32}$/.test(barcode)) {
      rowErrors.push({ rowNumber, field: 'barcode', messageAr: 'صيغة الباركود غير صحيحة', messageEn: 'Invalid barcode format' });
    }
    if (sku && seenSku.has(sku.toLowerCase())) rowErrors.push({ rowNumber, field: 'sku', messageAr: 'رمز المنتج مكرر في الملف', messageEn: 'Duplicate SKU in file' });
    if (barcode && seenBarcode.has(barcode)) rowErrors.push({ rowNumber, field: 'barcode', messageAr: 'الباركود مكرر في الملف', messageEn: 'Duplicate barcode in file' });
    if (nameAr && seenName.has(nameAr)) rowErrors.push({ rowNumber, field: 'nameAr', messageAr: 'اسم المنتج مكرر في الملف', messageEn: 'Duplicate product name in file' });
    if (rowErrors.length) {
      errors.push(...rowErrors);
      return;
    }
    if (sku) seenSku.add(sku.toLowerCase());
    if (barcode) seenBarcode.add(barcode);
    seenName.add(nameAr);
    valid.push({
      rowNumber,
      nameAr,
      nameEn: get('nameEn') || null,
      category: get('category') || null,
      price,
      cost,
      sku,
      barcode,
    });
  });
  return { valid, errors, totalRows: data.length };
}
