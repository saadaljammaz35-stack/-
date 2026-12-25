import {
  ApiError,
  ERRORS,
  isErrorCode,
  type ErrorCode,
  type TransferDto,
  type TransferQuoteDto,
} from '@sumu/contracts';
import * as Crypto from 'expo-crypto';
import { api, hasCode } from './api.ts';
import { success } from './haptics.ts';
import { refresh } from './queries.ts';
import { play } from './sounds.ts';
import { forget, readJson, writeJson } from './storage.ts';
import { createStore } from './store.ts';

/* ---------- مسودة النموذج ---------- */

export interface TransferDraft {
  readonly fromAccountId: string | null;
  readonly beneficiaryId: string | null;
  /** النص كما كتبه اللاعب، ليرجع له عند التعديل بلا أي فقد. */
  readonly amount: string;
  /** رمز طلب الدفع لو الحوالة تدفع طلباً، فتجديد عرضها يكون من نفس الطلب. */
  readonly requestCode: string | null;
}

const EMPTY: TransferDraft = {
  fromAccountId: null,
  beneficiaryId: null,
  amount: '',
  requestCode: null,
};
export const draft = createStore<TransferDraft>(EMPTY);
/** العرض الذي وافق اللاعب على مراجعته. أي تغيير في المسودة يلغيه. */
export const reviewed = createStore<TransferQuoteDto | null>(null);

export function editDraft(change: Partial<TransferDraft>): void {
  reviewed.set(null);
  draft.set((current) => ({ ...current, requestCode: null, ...change }));
}

export function clearDraft(): void {
  reviewed.set(null);
  draft.set(EMPTY);
}

/* ---------- التنفيذ ---------- */

/**
 * القسم 9: المرجع يُحفظ في الجهاز قبل الإرسال، والرد الضائع نتيجته «نشيّك» وليس «فشل».
 * لا يُرسل شيء من تلقاء نفسه: الاستعلام وحده آلي، وإعادة الإرسال بضغطة من اللاعب وبنفس المرجع.
 */
export interface PendingTransfer {
  readonly key: string;
  readonly userId: string;
  readonly quote: TransferQuoteDto;
  readonly draft: TransferDraft;
}

export type TransferRun =
  | { readonly phase: 'idle' }
  | { readonly phase: 'sending'; readonly pending: PendingTransfer }
  | {
      readonly phase: 'checking';
      readonly pending: PendingTransfer;
      /** الخادم رد بأنه ما استلم الطلب بعد، فإعادة إرساله بنفس المرجع تفيد. */
      readonly notReceived: boolean;
    }
  | {
      readonly phase: 'posted';
      readonly pending: PendingTransfer;
      readonly transfer: TransferDto;
    }
  | {
      readonly phase: 'rejected';
      readonly pending: PendingTransfer;
      readonly code: ErrorCode;
      readonly message: string;
      readonly freshQuote: TransferQuoteDto | null;
    }
  | { readonly phase: 'not_executed'; readonly pending: PendingTransfer };

const PENDING = 'sumu.pending-transfer';
/** مهلة بعد انتهاء العرض تكفي لمعاملة بدأت قبل انتهائه بلحظة. */
const GRACE_MS = 15_000;
const CHECK_DELAYS = [600, 1_000, 2_000, 3_000, 5_000] as const;

export const transferRun = createStore<TransferRun>({ phase: 'idle' });
/** كل دورة استعلام لها رقم، فتتوقف القديمة عند بدء غيرها. */
let round = 0;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function posted(pending: PendingTransfer, transfer: TransferDto): Promise<void> {
  round += 1;
  await forget(PENDING);
  transferRun.set({ phase: 'posted', pending, transfer });
  clearDraft();
  success();
  play('deal');
  await refresh('balance', 'notification');
}

async function rejected(
  pending: PendingTransfer,
  code: ErrorCode,
  message: string,
  freshQuote: TransferQuoteDto | null = null,
): Promise<void> {
  round += 1;
  await forget(PENDING);
  // المستفيد والمبلغ يرجعان للنموذج كما كانا، حتى لو أُغلق التطبيق في النص.
  draft.set(pending.draft);
  reviewed.set(freshQuote);
  transferRun.set({ phase: 'rejected', pending, code, message, freshQuote });
  await refresh('balance');
}

/** ردود تصل قبل طبقة عدم التكرار أو بعد خلل، فلا تثبت أن الطلب ما تنفذ. */
function isAmbiguous(error: unknown): boolean {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    hasCode(error, 'RATE_LIMITED', 'UNAUTHENTICATED', 'ACCOUNT_SUSPENDED')
  );
}

async function send(pending: PendingTransfer): Promise<void> {
  round += 1;
  transferRun.set({ phase: 'sending', pending });
  try {
    const transfer = await api(
      'confirmTransfer',
      { body: { quoteId: pending.quote.id } },
      { idempotencyKey: pending.key },
    );
    await posted(pending, transfer);
  } catch (error) {
    if (isAmbiguous(error)) {
      await check(pending);
      return;
    }
    const { code, message, details } = error as ApiError;
    await rejected(
      pending,
      code,
      message,
      (details['freshQuote'] as TransferQuoteDto | undefined) ?? null,
    );
  }
}

async function check(pending: PendingTransfer): Promise<void> {
  round += 1;
  const current = round;
  transferRun.set({ phase: 'checking', pending, notReceived: false });
  for (let attempt = 0; current === round; attempt += 1) {
    try {
      // ساعة الخادم أولاً ثم الاستعلام: لو قال «ما أعرفه» بعد انتهاء العرض فالجواب نهائي.
      const { serverTime } = await api('health', {});
      const { state, transfer } = await api('transferByKey', { params: { key: pending.key } });
      if (current !== round) return;
      if (state === 'posted' && transfer !== null) return await posted(pending, transfer);
      if (state === 'rejected') {
        const code = isErrorCode(transfer?.rejectionCode) ? transfer.rejectionCode : 'INTERNAL';
        return await rejected(pending, code, ERRORS[code].ar);
      }
      const deadline = new Date(pending.quote.expiresAt).getTime() + GRACE_MS;
      if (new Date(serverTime).getTime() > deadline) {
        // الخادم يرفض عرضاً منتهياً، وما عنده أثر لهذا المرجع: أكيد ما تنفذت ولن تتنفذ.
        round += 1;
        await forget(PENDING);
        draft.set(pending.draft);
        transferRun.set({ phase: 'not_executed', pending });
        return;
      }
      transferRun.set({ phase: 'checking', pending, notReceived: true });
    } catch {
      if (current !== round) return;
      transferRun.set({ phase: 'checking', pending, notReceived: false });
    }
    await wait(CHECK_DELAYS[Math.min(attempt, CHECK_DELAYS.length - 1)] ?? 5_000);
  }
}

export async function confirmTransfer(userId: string, quote: TransferQuoteDto): Promise<void> {
  const { phase } = transferRun.get();
  // ضغطتان سريعتان = عملية واحدة.
  if (phase === 'sending' || phase === 'checking') return;
  const pending: PendingTransfer = {
    key: Crypto.randomUUID(),
    userId,
    quote,
    draft: draft.get(),
  };
  transferRun.set({ phase: 'sending', pending });
  try {
    await writeJson(PENDING, pending);
  } catch (error) {
    // بلا مرجع محفوظ ما نقدر نسترجع النتيجة لو انقطع الاتصال، فما نرسل.
    transferRun.set({ phase: 'idle' });
    throw error;
  }
  await send(pending);
}

/** بضغطة اللاعب فقط، وبنفس المرجع: لو وصل الأول رجعت نتيجته هو. */
export async function resend(): Promise<void> {
  const run = transferRun.get();
  if (run.phase === 'checking') await send(run.pending);
}

/** بعد إعادة الفتح أو الرجوع من الخلفية: عملية بلا نتيجة معروفة نسأل عنها ولا نعيد إرسالها. */
export async function resumeTransfer(userId: string): Promise<boolean> {
  const run = transferRun.get();
  if (run.phase === 'sending') return false;
  const pending = await readJson<PendingTransfer>(PENDING);
  if (pending === null || pending.userId !== userId) return false;
  void check(pending);
  return true;
}

export function dismissTransfer(): void {
  const { phase } = transferRun.get();
  if (phase !== 'sending' && phase !== 'checking') transferRun.set({ phase: 'idle' });
}
