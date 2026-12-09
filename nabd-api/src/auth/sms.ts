/** Delivers one-time codes. NABD never stores or logs the code in clear text. */
export interface SmsSender {
  readonly provider: string;
  send(to: string, body: string): Promise<void>;
}

export class SmsDeliveryError extends Error {
  constructor(readonly status: number) {
    super(`SMS provider returned ${status}`);
    this.name = 'SmsDeliveryError';
  }
}

interface TwilioOptions {
  accountSid: string;
  authToken: string;
  /** A Messaging Service SID (MG…) or a sender: an alphanumeric ID registered for Saudi Arabia, or a number. */
  from: string;
  fetchImpl?: typeof fetch;
}

/** Twilio Programmable Messaging over its REST API, without the SDK. */
export function twilioSender({ accountSid, authToken, from, fetchImpl = fetch }: TwilioOptions): SmsSender {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const authorization = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
  return {
    provider: 'twilio',
    async send(to, body) {
      const form = new URLSearchParams({ To: to, Body: body });
      form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new SmsDeliveryError(response.status);
    },
  };
}

/** Picks the provider from the environment; null when none is configured. */
export function smsSenderFromEnv(env: Record<string, string | undefined>): SmsSender | null {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM } = env;
  if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM) {
    return twilioSender({ accountSid: TWILIO_ACCOUNT_SID, authToken: TWILIO_AUTH_TOKEN, from: TWILIO_FROM });
  }
  return null;
}

export function otpMessage(code: string): string {
  return `نبض: رمز التحقق ${code}\nلا تشاركه مع أي أحد، ولن نطلبه منك أبداً.\nNabd code: ${code}`;
}
