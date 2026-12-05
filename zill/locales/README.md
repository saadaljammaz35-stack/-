# ZILL translations

| Locale     | File            | Status                                                        |
| ---------- | --------------- | ------------------------------------------------------------- |
| `ar`       | `ar.ts`         | Primary language, source of the keys                          |
| `ar-najdi` | `ar-najdi.ts`   | Light Najdi overrides for casual UI copy; falls back to `ar`  |
| `en`       | `en.ts`         | Complete                                                      |

## Safety rule

Safety, warning, data-quality, privacy and legal messages are **never** written in
dialect. `ar-najdi.ts` only overrides friendly interface phrases; everything else
falls back to Modern Standard Arabic.

## Adding a language (e.g. Urdu, Indonesian, Turkish, French, Bengali)

1. Copy `en.ts` to `<code>.ts`, keep every key, translate every value.
2. Have a fluent speaker review it — especially every `warning.*`, `status.*`,
   `about.*` and `data.*` string.
3. Register the locale in `SUPPORTED_LOCALES` (`ar-najdi.ts`), in
   `lib/localization/i18n.tsx` (`DICTIONARIES`, `DIR`) and add `lang.<code>`
   labels to every dictionary.
4. Only then list the language as supported in the README.

No language is listed as supported before steps 1–3 are done. Machine
translation alone does not count as reviewed.
