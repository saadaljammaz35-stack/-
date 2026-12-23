/**
 * رموز التصميم. الألوان النهائية مقيسة من الصور المعتمدة (02 و03 و04 و05)،
 * والمقاسات بالنقاط على عرض 414. جدول القياس في docs/DESIGN.md.
 */
export const colors = {
  paper: '#FCFBF9',
  bankPaper: '#FCF9F5',
  surface: '#FFFFFF',
  field: '#FDFCFB',

  ink: '#192F34',
  inkStrong: '#11201F',
  inkSoft: '#56686A',
  inkFaint: '#728183',

  green: '#075247',
  greenDeep: '#014937',
  greenDarker: '#00402F',
  greenLink: '#0B5A46',

  gold: '#BE914A',
  goldBright: '#E2B05C',
  offWhite: '#FDF8F2',

  mint: '#E5F3EA',
  mintTile: '#DBEFE1',
  mintCircle: '#D0EBD9',
  mintRow: '#EAF4EB',
  mintPill: '#E9F2EF',

  line: '#DFE7E4',
  lineWarm: '#E6E1DB',
  fieldBorder: '#C3C8C8',

  positive: '#0A7C1C',
  danger: '#A5322A',
  dangerSoft: '#FAECE9',
  warning: '#7A5207',
  warningSoft: '#FBF1DC',

  featuredBlue: '#E5F1F8',
  featuredGreen: '#E1F2E8',
  featuredGray: '#E6EFEB',
  scrim: 'rgba(12, 30, 28, 0.42)',
} as const;

/** دوائر الحروف للمستفيدين. اللون تعريف بصري للاعب وليس حالة. */
export const letterCircles = [
  '#D1E6D3',
  '#E9E0C8',
  '#C1CFDE',
  '#E3D5E6',
  '#F0D9BF',
  '#CFE4EA',
] as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, margin: 19 } as const;
export const radius = { sm: 10, field: 13, chip: 14, tile: 18, card: 22, sheet: 26 } as const;
export const size = { touch: 44, button: 54, field: 54 } as const;

export const type = {
  title: { fontSize: 23, lineHeight: 34 },
  heading: { fontSize: 19, lineHeight: 29 },
  body: { fontSize: 16, lineHeight: 25 },
  label: { fontSize: 14, lineHeight: 22 },
  caption: { fontSize: 12.5, lineHeight: 19 },
} as const;

/** أسماء ملفات الخط كما تُحمّل على الجهاز. */
export const fonts = {
  regular: 'SumuSans-Regular',
  medium: 'SumuSans-Medium',
  semibold: 'SumuSans-SemiBold',
  bold: 'SumuSans-Bold',
} as const;

/** القسم 36: حركة هادئة بين 160 و240 مللي ثانية. */
export const motion = { quick: 160, normal: 200, calm: 240 } as const;

export function letterCircleColor(seed: string): string {
  let sum = 0;
  for (const char of seed) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return letterCircles[sum % letterCircles.length]!;
}

/** أول حرف ظاهر من الاسم، مع تجاوز «ال» حتى لا تصير كل الدوائر ألفاً. */
export function initialOf(name: string): string {
  const clean = name.trim().replace(/^ال(?=\S{2,})/, '');
  return [...clean][0]?.toUpperCase() ?? '؟';
}
