/** جوال اللاعب (القسمان 5 و6): القفل والخلفية والويدجت، والملاحظات الخاصة. */
export const WALLPAPERS = ['riyadh', 'dunes', 'palms', 'sadu', 'stars'] as const;
export type Wallpaper = (typeof WALLPAPERS)[number];

/** بطاقات الرئيسية اللي يرتبها اللاعب أو يخفيها. «يومك في سُمُوّ» ثابت تحت التطبيقات. */
export const HOME_WIDGETS = ['trip', 'contest', 'income', 'stocks', 'news'] as const;
export type HomeWidget = (typeof HOME_WIDGETS)[number];
export const DEFAULT_WIDGETS: readonly HomeWidget[] = ['trip', 'contest', 'income'];

export const MAX_NOTES = 100;
export const MAX_NOTE_LENGTH = 4_000;
