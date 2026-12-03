import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';
import type { Lang, Lead } from './types.ts';

/** Plain-language versions of audit findings, strongest first. */
const OBSERVATIONS: Record<string, Record<Lang, string>> = {
  not_mobile: {
    ar: 'أنه لا يظهر بشكل مناسب على الجوال',
    en: "it doesn't display properly on phones",
  },
  no_https: {
    ar: 'أن المتصفح يعرضه كموقع "غير آمن" لأنه بدون HTTPS',
    en: 'browsers flag it as "Not secure" because it has no HTTPS',
  },
  flash: {
    ar: 'أن أجزاء منه تعتمد على Flash ولم تعد تعمل',
    en: 'parts of it rely on Flash, which no longer runs',
  },
  slow: { ar: 'أنه بطيء في التحميل', en: 'it is slow to load' },
  slow_mobile: { ar: 'أنه بطيء على الجوال', en: 'it is slow on phones' },
  stale_copyright: {
    ar: 'أن محتواه لم يُحدَّث منذ فترة',
    en: "it hasn't been updated in a while",
  },
  table_layout: { ar: 'أن تصميمه قديم ويحتاج تحديث', en: 'its design is quite dated' },
  legacy_html: { ar: 'أن تصميمه قديم ويحتاج تحديث', en: 'its design is quite dated' },
  old_platform: { ar: 'أنه مبني على منصة قديمة', en: 'it runs on an outdated platform' },
  under_construction: {
    ar: 'أنه ما زال صفحة "تحت الإنشاء"',
    en: 'it is still an "under construction" page',
  },
  free_subdomain: {
    ar: 'أنه على رابط مجاني بدلاً من دومين خاص بكم',
    en: "it's on a free builder subdomain rather than your own domain",
  },
};

const FALLBACK: Record<Lang, string> = {
  ar: 'أن تصميمه يحتاج تحديث ليواكب عملاءكم اليوم',
  en: 'that its design could do more for your customers today',
};

export function observation(lead: Lead, lang: Lang): string {
  if (lead.pitch?.observation) return lead.pitch.observation;
  const parts: string[] = [];
  for (const issue of lead.audit?.issues ?? []) {
    const phrase = OBSERVATIONS[issue.code]?.[lang];
    if (phrase && !parts.includes(phrase)) parts.push(phrase);
    if (parts.length === 2) break;
  }
  if (!parts.length) return FALLBACK[lang];
  return parts.join(lang === 'ar' ? ' و' : ' and ');
}

export function messageLang(lead: Lead, cfg: Config): Lang {
  if (cfg.lang !== 'auto') return cfg.lang;
  return lead.site?.lang ?? (/[؀-ۿ]/.test(lead.name) ? 'ar' : 'en');
}

export function composeMessage(
  lead: Lead,
  cfg: Config,
  lang: Lang = messageLang(lead, cfg),
): string {
  const file = path.join(cfg.root, 'templates', `message.${lang}.txt`);
  if (!existsSync(file)) throw new Error(`missing message template ${file}`);
  const template = readFileSync(file, 'utf8');
  const s = cfg.sender;
  const contacts = [s.phone, s.email, s.website].filter(Boolean).join(' · ');
  const values: Record<string, string> = {
    name: lead.pitch?.name || lead.name,
    previewUrl: lead.deploy?.url ?? '',
    observation: observation(lead, lang),
    senderName: s.name,
    senderCompanyAr: s.company ? ` من ${s.company}` : '',
    senderCompanyEn: s.company ? ` from ${s.company}` : '',
    // In Arabic text a phone number's digit groups get reordered ("+966 50 …" shows as
    // "… 50 966+"). A left-to-right mark keeps the contact line in reading order.
    contactLine: contacts && lang === 'ar' ? `\u200E${contacts}` : contacts,
  };
  return template
    .split('\n')
    .map((line) => {
      const rendered = line.replace(
        /\{\{(\w+)\}\}/g,
        (_, key: string) => values[key] ?? '',
      );
      return /\{\{\w+\}\}/.test(line) && !rendered.trim() ? null : rendered;
    })
    .filter((line): line is string => line !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
