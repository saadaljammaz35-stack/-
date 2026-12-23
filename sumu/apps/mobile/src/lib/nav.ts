import { type Href, useRouter } from 'expo-router';
import { useCallback } from 'react';

/** رجوع متوقع: للشاشة السابقة إن وُجدت، وإلا للوجهة المنطقية عند الدخول من رابط مباشر. */
export function useBack(fallback: Href = '/'): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  }, [router, fallback]);
}
