import { useRef } from 'react';

/** يبقي آخر قيمة ظاهرة أثناء حركة إغلاق النافذة بدل أن يختفي محتواها فجأة. */
export function useKept<T>(value: T | null): T | null {
  const kept = useRef<T | null>(value);
  if (value !== null) kept.current = value;
  return kept.current;
}
