import type { ar } from './ar';

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

/** The shape every language must provide, derived from the Arabic source. */
export type Dictionary = Widen<typeof ar>;

type Join<K extends string, P extends string> = `${K}.${P}`;

/** Every dotted path that leads to a string, e.g. "home.availableBalance". */
export type TranslationKey<T = Dictionary> = {
  [K in keyof T & string]: T[K] extends string ? K : Join<K, TranslationKey<T[K]>>;
}[keyof T & string];

export type TranslationParams = Record<string, string | number>;
