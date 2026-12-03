import type { Lang, Lead, Review } from '../types.ts';
import { clean, truncate } from '../util.ts';

/**
 * Everything the redesign is allowed to say about the business, in one place.
 * Both the template renderer and the Claude prompt read from this, so neither
 * can invent facts the business never published.
 */
export interface Brief {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  name: string;
  category?: string;
  tagline?: string;
  description?: string;
  about?: string;
  paragraphs: string[];
  services: string[];
  servicesAreDefaults: boolean;
  phone?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  mapsUrl?: string;
  hours: string[];
  rating?: number;
  reviewCount?: number;
  reviews: Review[];
  logo?: string;
  images: { src: string; alt: string }[];
  brand: string;
  socials: Record<string, string>;
  originalUrl?: string;
}

export interface LocalAssets {
  logo?: string;
  images: string[];
}

export function makeBrief(lead: Lead, assets: LocalAssets, langOverride?: Lang): Brief {
  const site = lead.site;
  const lang: Lang = langOverride ?? site?.lang ?? (/[؀-ۿ]/.test(lead.name) ? 'ar' : 'en');
  const category = lead.category;
  const extracted = site?.services ?? [];
  const services =
    extracted.length >= 3 ? extracted.slice(0, 8) : defaultServices(category, lang);

  const description = clean(site?.description) || site?.paragraphs[0];
  const whatsappRaw = site?.whatsapp ? normalizeWhatsapp(site.whatsapp) : undefined;
  const whatsapp =
    whatsappRaw ??
    (lead.phone && /^\+?9665|^05/.test(lead.phone.replace(/[\s-]/g, ''))
      ? `https://wa.me/${lead.phone.replace(/\D/g, '').replace(/^0/, '966')}`
      : undefined);

  return {
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    name: lead.name,
    category,
    tagline: site?.tagline,
    description: description ? truncate(description, 260) : undefined,
    about: site?.about ?? site?.paragraphs.find((p) => p !== description),
    paragraphs: site?.paragraphs.slice(0, 8) ?? [],
    services,
    servicesAreDefaults: extracted.length < 3,
    phone: lead.phone ?? site?.phones[0],
    whatsapp,
    email: site?.emails[0],
    address: lead.address,
    mapsUrl:
      lead.mapsUrl ??
      (lead.address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.name} ${lead.address}`)}`
        : undefined),
    hours: lead.hours ?? [],
    rating: lead.rating,
    reviewCount: lead.reviewCount,
    reviews: (lead.reviews ?? [])
      .slice(0, 6)
      .map((r) => ({ ...r, text: truncate(r.text, 320) })),
    logo: assets.logo,
    images: assets.images.map((src, i) => ({ src, alt: `${lead.name} — ${i + 1}` })),
    brand: site?.brandColor ?? categoryColor(category),
    socials: site?.socials ?? {},
    originalUrl: lead.website,
  };
}

const DEFAULTS: { re: RegExp; color: string; ar: string[]; en: string[] }[] = [
  {
    re: /dent|أسنان|اسنان/i,
    color: '#0e7c86',
    ar: [
      'تنظيف وتلميع الأسنان',
      'حشوات تجميلية',
      'تقويم الأسنان',
      'زراعة الأسنان',
      'تبييض الأسنان',
      'علاج العصب',
    ],
    en: [
      'Cleaning & polishing',
      'Cosmetic fillings',
      'Orthodontics',
      'Dental implants',
      'Teeth whitening',
      'Root canal treatment',
    ],
  },
  {
    re: /clinic|doctor|medical|hospital|عيادة|طبي|مستشفى|مجمع/i,
    color: '#1d6fb8',
    ar: ['الكشف والاستشارات', 'الفحوصات الدورية', 'المتابعة والعلاج', 'حجز المواعيد'],
    en: [
      'Consultations',
      'Routine check-ups',
      'Treatment & follow-up',
      'Easy appointments',
    ],
  },
  {
    re: /restaurant|food|grill|kitchen|مطعم|مشويات|مأكولات/i,
    color: '#c2410c',
    ar: ['قائمة طعام متنوعة', 'الطلبات الخارجية', 'التوصيل', 'حجوزات العائلات والمناسبات'],
    en: ['Signature dishes', 'Takeaway', 'Delivery', 'Family & event bookings'],
  },
  {
    re: /cafe|coffee|bakery|مقهى|كوفي|قهوة|مخبز|حلويات/i,
    color: '#8a5a2b',
    ar: ['قهوة مختصة', 'مشروبات باردة وحارة', 'حلويات ومخبوزات طازجة', 'طلبات الحفلات'],
    en: ['Specialty coffee', 'Hot & cold drinks', 'Fresh pastries', 'Party orders'],
  },
  {
    re: /salon|beauty|spa|barber|hair|نسائي|تجميل|صالون|حلاق|سبا/i,
    color: '#b83280',
    ar: ['قص وتصفيف الشعر', 'صبغات وعلاجات الشعر', 'العناية بالبشرة', 'مكياج المناسبات'],
    en: ['Cuts & styling', 'Colour & treatments', 'Skin care', 'Event make-up'],
  },
  {
    re: /car|auto|garage|mechanic|tire|سيارات|ورشة|صيانة سيارات|كفرات/i,
    color: '#b91c1c',
    ar: ['الفحص الشامل', 'تغيير الزيت والفلاتر', 'صيانة المكابح', 'كهرباء السيارات'],
    en: ['Full inspection', 'Oil & filter change', 'Brake service', 'Auto electrics'],
  },
  {
    re: /plumb|electric|hvac|air condition|contractor|repair|سباك|كهربائي|تكييف|مقاول|صيانة/i,
    color: '#1e40af',
    ar: ['الصيانة الطارئة', 'التركيب', 'الصيانة الدورية', 'عروض أسعار مجانية'],
    en: ['Emergency repairs', 'Installation', 'Scheduled maintenance', 'Free quotes'],
  },
  {
    re: /law|legal|attorney|advocate|محام|محاماة|قانون/i,
    color: '#1f2937',
    ar: ['الاستشارات القانونية', 'صياغة العقود', 'الترافع أمام المحاكم', 'قضايا الشركات'],
    en: ['Legal consultations', 'Contract drafting', 'Litigation', 'Corporate law'],
  },
  {
    re: /gym|fitness|sport|نادي|رياضي|لياقة/i,
    color: '#15803d',
    ar: ['اشتراكات مرنة', 'تدريب شخصي', 'حصص جماعية', 'برامج تغذية'],
    en: ['Flexible memberships', 'Personal training', 'Group classes', 'Nutrition plans'],
  },
  {
    re: /real estate|realty|property|عقار|عقارات/i,
    color: '#0f766e',
    ar: ['بيع العقارات', 'التأجير', 'إدارة الأملاك', 'التقييم العقاري'],
    en: ['Sales', 'Rentals', 'Property management', 'Valuations'],
  },
  {
    re: /hotel|resort|apartment|فندق|شقق|منتجع/i,
    color: '#7c3aed',
    ar: ['غرف وأجنحة', 'خدمة الاستقبال', 'مواقف سيارات', 'عروض الإقامة'],
    en: ['Rooms & suites', 'Concierge', 'Parking', 'Stay offers'],
  },
  {
    re: /store|shop|boutique|متجر|محل|معرض/i,
    color: '#be123c',
    ar: ['تشكيلة واسعة', 'أسعار منافسة', 'التوصيل', 'خدمة ما بعد البيع'],
    en: ['Wide selection', 'Fair prices', 'Delivery', 'After-sales service'],
  },
];

function lookup(category: string | undefined) {
  return category ? DEFAULTS.find((d) => d.re.test(category)) : undefined;
}

export function defaultServices(category: string | undefined, lang: Lang): string[] {
  const hit = lookup(category);
  if (hit) return hit[lang];
  return lang === 'ar'
    ? ['خدمة احترافية', 'فريق ذو خبرة', 'أسعار واضحة', 'تواصل سريع']
    : ['Professional service', 'Experienced team', 'Clear pricing', 'Quick response'];
}

export function categoryColor(category: string | undefined): string {
  return lookup(category)?.color ?? '#2563eb';
}

/**
 * Sites often link "wa.me/0506662554" or "wa.me/506662554", which WhatsApp
 * cannot open. Saudi mobiles get their country code; other links pass through.
 */
export function normalizeWhatsapp(link: string): string {
  const m = /(?:wa\.me\/|phone=)\+?(\d+)/i.exec(link);
  if (!m?.[1]) return link;
  let digits = m[1];
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`;
  return `https://wa.me/${digits}`;
}
