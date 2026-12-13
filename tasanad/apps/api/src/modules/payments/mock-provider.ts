import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../../config.js';
import { hmacHex, randomToken, safeEqualHex } from '../../common/crypto.js';

/**
 * واجهة مزود الدفع. كل مزود حقيقي (Moyasar، Tap، HyperPay، تمارا، تابي) يُنفذها بمحوّل مستقل بعد التعاقد.
 * حاليًا المتاح فقط: MOCK — محاكي محلي واضح لا يحرك أي أموال حقيقية.
 */
export interface PaymentIntent {
  providerRef: string;
  redirectUrl: string;
}

export interface ProviderWebhookEvent {
  id: string;
  type: 'payment.paid' | 'payment.failed';
  data: { providerRef: string; amount: number; currency: string; method?: string };
  createdAt: string;
}

export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';
const TOLERANCE_SEC = 300;

@Injectable()
export class MockPaymentProvider {
  readonly name = 'MOCK' as const;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  createIntent(kind: 'platform' | 'order', reference: string): PaymentIntent {
    const providerRef = `mock_${kind}_${randomToken(18)}`;
    return {
      providerRef,
      redirectUrl: `${this.cfg.webOrigin}/checkout/gateway?ref=${encodeURIComponent(providerRef)}&kind=${kind}&reference=${encodeURIComponent(reference)}`,
    };
  }

  sign(rawBody: string, timestamp = Math.floor(Date.now() / 1000)): string {
    return `t=${timestamp},v1=${hmacHex(this.cfg.mockWebhookSecret, `${timestamp}.${rawBody}`)}`;
  }

  /** يتحقق من التوقيع وعمر الحدث (يمنع إعادة الإرسال القديم). */
  verify(rawBody: Buffer | string, header: string | undefined, nowSec = Math.floor(Date.now() / 1000)): boolean {
    if (!header) return false;
    const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
    const t = Number(parts.t);
    if (!Number.isFinite(t) || Math.abs(nowSec - t) > TOLERANCE_SEC || !parts.v1) return false;
    const expected = hmacHex(this.cfg.mockWebhookSecret, `${t}.${rawBody.toString()}`);
    return safeEqualHex(expected, parts.v1);
  }

  buildEvent(providerRef: string, outcome: 'PAID' | 'FAILED', amount: number, method = 'mada'): ProviderWebhookEvent {
    return {
      id: `evt_${randomToken(16)}`,
      type: outcome === 'PAID' ? 'payment.paid' : 'payment.failed',
      data: { providerRef, amount, currency: 'SAR', method },
      createdAt: new Date().toISOString(),
    };
  }
}
