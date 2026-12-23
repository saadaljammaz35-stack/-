import type { ModuleId } from '@sumu/contracts';
import { useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useStore } from '../lib/store.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Txt } from '../ui/Txt.tsx';
import { moduleOf, preview, type PreviewInfo } from './preview.ts';
import { moduleRoute } from './routes.ts';

export function PreviewSheet() {
  const info = useStore(preview);
  // النص يبقى ظاهراً أثناء حركة الإغلاق.
  const shown = useRef<PreviewInfo | null>(null);
  if (info !== null) shown.current = info;
  return (
    <Sheet
      open={info !== null}
      title={shown.current?.title ?? ''}
      onClose={() => preview.set(null)}
      testID="preview-sheet"
    >
      <Txt c="inkSoft">{shown.current?.body}</Txt>
      <Button label={t.preview.ok} onPress={() => preview.set(null)} />
    </Sheet>
  );
}

/** يفتح القسم إن كان له مسار يعمل، وإلا يشرح أنه ما انبنى للحين. لا زر بلا نتيجة. */
export function useOpenModule(): (id: ModuleId) => void {
  const router = useRouter();
  return useCallback(
    (id) => {
      const route = moduleRoute(id);
      if (route !== undefined) {
        router.push(route);
        return;
      }
      const { name, phase } = moduleOf(id);
      preview.set({ title: t.preview.title, body: t.preview.body(name, phase) });
    },
    [router],
  );
}
