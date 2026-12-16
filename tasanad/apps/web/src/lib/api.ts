/**
 * عميل الواجهة للخادم. كل الطلبات على نفس الأصل (/api) فتصل كوكي الجلسة تلقائيًا.
 * - ترويسة x-requested-with مطلوبة لأي طلب معدِّل (حماية CSRF في الخادم).
 * - أخطاء الخادم تصل بشكل موحد {error:{code,messageAr,messageEn,details,requestId}}.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageAr: string,
    readonly messageEn: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(messageEn || code);
  }
  text(locale: 'ar' | 'en'): string {
    return locale === 'ar' ? this.messageAr || this.messageEn : this.messageEn || this.messageAr;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  deviceToken?: string | null;
  signal?: AbortSignal;
}

function currentLocale(): 'ar' | 'en' {
  if (typeof document === 'undefined') return 'ar';
  return document.documentElement.lang === 'en' ? 'en' : 'ar';
}

export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    'x-requested-with': 'tasanad',
    'accept-language': currentLocale(),
    accept: 'application/json',
  };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  if (opts.deviceToken) headers.authorization = `Device ${opts.deviceToken}`;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'تعذر الاتصال بالخادم. تأكد من الإنترنت وحاول مرة ثانية', 'Could not reach the server. Check your connection and try again');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; messageAr?: string; messageEn?: string; message?: string; details?: unknown; requestId?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? `HTTP_${res.status}`,
      err?.messageAr ?? err?.message ?? 'صار خطأ غير متوقع',
      err?.messageEn ?? 'Unexpected error',
      err?.details,
      err?.requestId,
    );
  }
  return data as T;
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (!code || e.code === code);
}

/** يحول ملفًا إلى base64 لرفعه عبر واجهة onboarding/files. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** مسار عودة داخلي فقط (يمنع إعادة التوجيه لمواقع خارجية). */
export function safeReturnPath(v: string | null | undefined, fallback = '/'): string {
  if (!v || !v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\')) return fallback;
  return v;
}
