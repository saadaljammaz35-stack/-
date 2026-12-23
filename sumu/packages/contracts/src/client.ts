/**
 * عميل مشترك للجوال ولوحة الإدارة، أنواعه من جدول المسارات نفسه.
 * لا يعيد المحاولة من تلقاء نفسه: قرار الإعادة للشاشة، والكتابة الحساسة لا تعاد إلا بمفتاحها.
 */
import { ERRORS, isErrorCode, type ErrorCode } from './errors.ts';
import { routes, type RouteInput, type RouteName, type RouteOutput } from './routes.ts';

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly requestId: string | null;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    requestId: string | null,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.details = details;
  }
}

/** الشبكة انقطعت أو انتهت المهلة: النتيجة غامضة، وليست فشلاً. */
export class NetworkError extends Error {
  constructor(options?: ErrorOptions) {
    super('ما قدرنا نوصل للخادم', options);
    this.name = 'NetworkError';
  }
}

export interface ClientOptions {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly baseUrl: () => string;
  readonly token: () => string | null;
  readonly timeoutMs?: number;
  readonly onUnauthenticated?: () => void;
  /** ما وصل رد: انقطاع أو انتهاء مهلة. لا يُستدعى إذا أُلغي الطلب من التطبيق نفسه. */
  readonly onUnreachable?: () => void;
  /** الجلسة صحيحة لكن الحساب موقوف. لا يُستدعى عند محاولة الدخول نفسها. */
  readonly onSuspended?: () => void;
}

export interface CallOptions {
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export type ApiClient = <N extends RouteName>(
  name: N,
  input: RouteInput<N>,
  options?: CallOptions,
) => Promise<RouteOutput<N>>;

interface LooseInput {
  readonly params?: Record<string, unknown>;
  readonly query?: Record<string, unknown>;
  readonly body?: unknown;
}

export function createClient(options: ClientOptions): ApiClient {
  const { timeoutMs = 15_000 } = options;
  return async (name, input, call = {}) => {
    const definition = routes[name];
    const { params = {}, query = {}, body } = input as LooseInput;
    const path = definition.path.replace(/\{(\w+)\}/g, (_match, key: string) =>
      encodeURIComponent(String(params[key])),
    );
    const search = Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&');

    const headers: Record<string, string> = { accept: 'application/json' };
    const token = options.token();
    if (token !== null) headers['authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (call.idempotencyKey !== undefined) headers['idempotency-key'] = call.idempotencyKey;

    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    call.signal?.addEventListener('abort', abort);
    let status: number;
    let text: string;
    try {
      const response = await options.fetch(
        new Request(`${options.baseUrl()}${path}${search === '' ? '' : `?${search}`}`, {
          method: definition.method,
          headers,
          signal: controller.signal,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
      status = response.status;
      text = await response.text();
    } catch (cause) {
      if (call.signal?.aborted !== true) options.onUnreachable?.();
      throw new NetworkError({ cause });
    } finally {
      clearTimeout(timer);
      call.signal?.removeEventListener('abort', abort);
    }

    let payload: unknown;
    try {
      payload = text === '' ? null : JSON.parse(text);
    } catch (cause) {
      // رد غير مفهوم من وسيط في الطريق: لا نعرف هل نُفذ الطلب.
      throw new NetworkError({ cause });
    }
    if (status >= 200 && status < 300) return payload as RouteOutput<typeof name>;

    const error = (payload as { error?: Record<string, unknown> } | null)?.error;
    if (error === undefined && status >= 500) throw new NetworkError();
    const code = isErrorCode(error?.['code']) ? error['code'] : 'INTERNAL';
    if (token !== null && code === 'UNAUTHENTICATED') options.onUnauthenticated?.();
    if (token !== null && code === 'ACCOUNT_SUSPENDED') options.onSuspended?.();
    throw new ApiError(
      code,
      status,
      typeof error?.['message'] === 'string' ? error['message'] : ERRORS[code].ar,
      typeof error?.['requestId'] === 'string' ? error['requestId'] : null,
      (error?.['details'] as Record<string, unknown> | undefined) ?? {},
    );
  };
}
