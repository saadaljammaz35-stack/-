/** حساب رسوم التحويل والصافي. دالة خالصة يستعملها الخادم وحده لإصدار العرض. */
import { basisPoints } from './money.ts';
import type { TransferFeePolicy } from './settings.ts';

export interface TransferCost {
  readonly feeMinor: bigint;
  /** ما يُخصم من المرسل: المبلغ + الرسوم. */
  readonly totalMinor: bigint;
}

export function transferCost(amountMinor: bigint, policy: TransferFeePolicy): TransferCost {
  if (amountMinor <= 0n) throw new RangeError('amount must be positive');
  const feeMinor = BigInt(policy.flatMinor) + basisPoints(amountMinor, BigInt(policy.bps));
  if (feeMinor < 0n) throw new RangeError('fee must not be negative');
  return { feeMinor, totalMinor: amountMinor + feeMinor };
}
