import { ApiError } from "./api";

/** Localised message for an API error: known codes get precise text, others a generic one. */
export function errorMessage(t: (k: string) => string, err: unknown): string {
  if (err instanceof ApiError) {
    const key = `errors.${err.code}`;
    const text = t(key);
    if (text !== key) return text;
  }
  return t("common.errorGeneric");
}
