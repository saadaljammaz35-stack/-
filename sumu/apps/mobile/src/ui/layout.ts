import { useWindowDimensions } from 'react-native';

/** عرض التصميم المعتمد بالنقاط (القسم 4). */
export const BASE_WIDTH = 414;
/** في اللوحي وسطح المكتب يبقى المحتوى عموداً واحداً مريحاً للقراءة. */
export const MAX_WIDTH = 560;

export interface Layout {
  /** عرض عمود المحتوى. */
  readonly width: number;
  /** نسبة العرض الحالي للتصميم المعتمد، للعناصر التي تتبع عرض الشاشة. */
  readonly scale: number;
  readonly margin: number;
  readonly fontScale: number;
}

export function useLayout(): Layout {
  const { width: screen, fontScale } = useWindowDimensions();
  const width = Math.min(screen, MAX_WIDTH);
  const scale = Math.max(0.77, width / BASE_WIDTH);
  return { width, scale, margin: Math.round(19 * Math.min(1.25, scale)), fontScale };
}
