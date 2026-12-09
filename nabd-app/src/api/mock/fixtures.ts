import { buildIban } from '@/lib/iban';
import type { Minor } from '@/lib/money';

import type { Beneficiary, Card, Transaction, TxCategory, TxDirection, User } from '../types';

/** Deterministic PRNG so the demo statement is the same on every launch. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_OTP = '123456';

export const demoUser: User = {
  id: 'usr_demo',
  fullName: { ar: 'سعود عبدالله الحربي', en: 'Saud Abdullah Alharbi' },
  firstName: { ar: 'سعود', en: 'Saud' },
  phone: '+966500000000',
  tier: 'verified',
};

export const DEMO_ACCOUNT_ID = 'acc_main';
export const demoAccountIban = buildIban('SA', '45000000123456789012');

export function demoBeneficiaries(now: Date): Beneficiary[] {
  const created = new Date(now.getTime() - 40 * 86_400_000).toISOString();
  return [
    { id: 'ben_1', name: 'نورة القحطاني', iban: buildIban('SA', '80000000608010167511'), createdAt: created },
    { id: 'ben_2', name: 'فهد الشمري', iban: buildIban('SA', '10000012345678901234'), createdAt: created },
    { id: 'ben_3', name: 'مؤسسة الديار للعقار', iban: buildIban('SA', '20000002480017300045'), createdAt: created },
    { id: 'ben_4', name: 'خالد الدوسري', iban: buildIban('SA', '05000068201234567000'), createdAt: created },
  ];
}

export function demoCards(): Card[] {
  return [
    {
      id: 'card_virtual',
      kind: 'virtual',
      network: 'visa',
      last4: '4821',
      holderName: 'SAUD ALHARBI',
      expiryMonth: 9,
      expiryYear: 2030,
      status: 'active',
      settings: { onlinePayments: true, contactless: true, international: false },
      limits: { dailyMinor: 500_000, monthlyMinor: 3_000_000, spentTodayMinor: 24_550, spentMonthMinor: 612_000 },
    },
    {
      id: 'card_physical',
      kind: 'physical',
      network: 'mada',
      last4: '0937',
      holderName: 'SAUD ALHARBI',
      expiryMonth: 3,
      expiryYear: 2031,
      status: 'active',
      settings: { onlinePayments: false, contactless: true, international: false },
      limits: { dailyMinor: 1_000_000, monthlyMinor: 5_000_000, spentTodayMinor: 0, spentMonthMinor: 184_300 },
    },
  ];
}

interface Template {
  direction: TxDirection;
  category: TxCategory;
  title: string;
  min: number;
  max: number;
  weight: number;
}

const TEMPLATES: Template[] = [
  { direction: 'debit', category: 'card', title: 'Qahwa House', min: 1400, max: 3800, weight: 6 },
  { direction: 'debit', category: 'card', title: 'Souq Fresh Market', min: 6500, max: 42000, weight: 5 },
  { direction: 'debit', category: 'card', title: 'Masar Fuel', min: 5000, max: 12000, weight: 3 },
  { direction: 'debit', category: 'card', title: 'Lamsa Electronics', min: 19900, max: 189900, weight: 1 },
  { direction: 'debit', category: 'card', title: 'Bait Al Shawarma', min: 2200, max: 9500, weight: 4 },
  { direction: 'debit', category: 'card', title: 'Rawda Pharmacy', min: 1800, max: 14500, weight: 2 },
  { direction: 'debit', category: 'bill', title: 'فاتورة الكهرباء', min: 18000, max: 46000, weight: 1 },
  { direction: 'debit', category: 'bill', title: 'باقة الجوال', min: 11500, max: 11500, weight: 1 },
  { direction: 'credit', category: 'transfer', title: 'فهد الشمري', min: 5000, max: 50000, weight: 2 },
  { direction: 'credit', category: 'refund', title: 'Lamsa Electronics', min: 4900, max: 19900, weight: 1 },
  { direction: 'debit', category: 'transfer', title: 'نورة القحطاني', min: 10000, max: 150000, weight: 2 },
];

function pick(random: () => number): Template {
  const total = TEMPLATES.reduce((sum, t) => sum + t.weight, 0);
  let roll = random() * total;
  for (const template of TEMPLATES) {
    roll -= template.weight;
    if (roll <= 0) return template;
  }
  return TEMPLATES[0]!;
}

function amountBetween(random: () => number, min: Minor, max: Minor): Minor {
  // Round to 5 halalas so amounts look like real receipts.
  return Math.round((min + random() * (max - min)) / 5) * 5;
}

export function reference(date: Date, random: () => number): string {
  const yymmdd = date.toISOString().slice(2, 10).replace(/-/g, '');
  const tail = Math.floor(random() * 36 ** 6)
    .toString(36)
    .toUpperCase()
    .padStart(6, '0');
  return `NBD${yymmdd}${tail}`;
}

/** About two months of history, newest first, including two salaries and a rent payment. */
export function demoTransactions(now: Date, seed = 2026): Transaction[] {
  const random = mulberry32(seed);
  const txs: Transaction[] = [];
  let n = 0;
  const add = (daysBack: number, hour: number, t: Omit<Transaction, 'id' | 'accountId' | 'currency' | 'reference' | 'createdAt'>) => {
    const at = new Date(now);
    at.setDate(at.getDate() - daysBack);
    at.setHours(hour, Math.floor(random() * 60), 0, 0);
    if (at > now) at.setTime(now.getTime() - 60_000 * (n + 1));
    n += 1;
    txs.push({
      ...t,
      id: `tx_seed_${n}`,
      accountId: DEMO_ACCOUNT_ID,
      currency: 'SAR',
      reference: reference(at, random),
      createdAt: at.toISOString(),
    });
  };

  // Salaries on the 27th of the last two months.
  for (const monthsBack of [0, 1]) {
    const payday = new Date(now.getFullYear(), now.getMonth() - monthsBack, 27, 9);
    if (payday <= now) {
      const daysBack = Math.round((now.getTime() - payday.getTime()) / 86_400_000);
      add(daysBack, 9, {
        direction: 'credit',
        category: 'salary',
        status: 'completed',
        amountMinor: 1_250_000,
        title: 'شركة الواحة للتجارة',
      });
      add(daysBack, 12, {
        direction: 'debit',
        category: 'transfer',
        status: 'completed',
        amountMinor: 350_000,
        title: 'مؤسسة الديار للعقار',
        note: 'إيجار الشقة',
      });
    }
  }

  for (let day = 0; day < 60; day++) {
    const count = day === 0 ? 2 : random() < 0.55 ? 1 : random() < 0.3 ? 2 : 0;
    for (let i = 0; i < count; i++) {
      const template = pick(random);
      add(day, 8 + Math.floor(random() * 14), {
        direction: template.direction,
        category: template.category,
        status: day === 0 && template.category === 'card' ? 'pending' : 'completed',
        amountMinor: amountBetween(random, template.min, template.max),
        title: template.title,
      });
    }
  }

  return txs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function isLuhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** A 16-digit, Luhn-valid demo PAN that ends in the card's real last four digits. */
export function demoPan(prefix: string, last4: string): string {
  for (let x = 0; x < 10; x++) {
    const candidate = `${prefix}${x}${last4}`;
    if (isLuhnValid(candidate)) return candidate;
  }
  throw new Error('unreachable: one check digit always satisfies Luhn');
}
