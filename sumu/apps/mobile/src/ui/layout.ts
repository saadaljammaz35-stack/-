import {
  Platform,
  StyleSheet,
  type StyleProp,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';

/** عرض التصميم المعتمد بالنقاط (القسم 4). */
export const BASE_WIDTH = 414;
/** في اللوحي وسطح المكتب يبقى المحتوى عموداً واحداً مريحاً للقراءة. */
export const MAX_WIDTH = 560;

/**
 * الجوال يكبّر النصوص من نفسه حسب إعداد صاحبه. المتصفح ما يكبّر المقاسات المكتوبة بالنقاط،
 * فنقرأ حجم الخط المختار في إعداداته ونطبّقه هنا، وتشتغل نفس قرارات الترتيب في الاثنين.
 */
const browserScale =
  Platform.OS === 'web' && typeof document !== 'undefined'
    ? Number(getComputedStyle(document.documentElement).fontSize.replace('px', '')) / 16 || 1
    : 1;

export interface Layout {
  /** عرض عمود المحتوى. */
  readonly width: number;
  /** نسبة العرض الحالي للتصميم المعتمد، للعناصر التي تتبع عرض الشاشة. */
  readonly scale: number;
  readonly margin: number;
  readonly fontScale: number;
  /** جوال صغير جداً: ما يكفي لكل عناصر السطر بمقاسها الكامل. */
  readonly narrow: boolean;
  /** خط مكبّر على شاشة ضيقة: القيمة تنزل تحت عنوانها بدل ما تزاحمه. */
  readonly cramped: boolean;
}

export function useLayout(): Layout {
  const { width: screen, fontScale: deviceScale } = useWindowDimensions();
  const fontScale = Platform.OS === 'web' ? browserScale : deviceScale;
  const width = Math.min(screen, MAX_WIDTH);
  const scale = Math.max(0.77, width / BASE_WIDTH);
  return {
    width,
    scale,
    margin: Math.round(19 * Math.min(1.25, scale)),
    fontScale,
    narrow: width < 350,
    cramped: width / fontScale < 265,
  };
}

/** مقاسات النص في المتصفح بعد التكبير. الجوال يطبّقها من نفسه فلا نلمسها. */
export function browserText(style: StyleProp<TextStyle>, maximum: number): TextStyle | null {
  const factor = Math.min(browserScale, maximum);
  if (factor === 1) return null;
  const { fontSize, lineHeight } = StyleSheet.flatten(style) ?? {};
  return {
    ...(fontSize === undefined ? null : { fontSize: fontSize * factor }),
    ...(lineHeight === undefined ? null : { lineHeight: lineHeight * factor }),
  };
}
