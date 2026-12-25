import type { ReactNode } from 'react';
import { LoadError, Loading } from './States.tsx';

interface Loadable<T> {
  readonly data: T | undefined;
  readonly isError: boolean;
  readonly error: unknown;
  readonly refetch: () => Promise<unknown>;
}

/** تحميل أو خطأ أو بيانات. البيانات القديمة تبقى ظاهرة أثناء التحديث. */
export function Load<T>({
  query,
  children,
}: {
  readonly query: Loadable<T>;
  readonly children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <Loading />;
}
