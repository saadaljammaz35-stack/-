/**
 * Every lead moves through one pipeline, left to right:
 *
 *   found → audited → extracted → built → deployed → approved → sent
 *
 * Side exits: `no_website` (nothing to redesign; call them instead), `skipped`
 * (their site is already decent), `needs_manual` (CAPTCHA, no form: a human
 * sends it), `rejected` (you vetoed the preview), `opted_out` (never again),
 * `failed` (an error; `lead.error` says which step).
 */
export type LeadStatus =
  | 'found'
  | 'no_website'
  | 'audited'
  | 'skipped'
  | 'extracted'
  | 'built'
  | 'deployed'
  | 'approved'
  | 'sent'
  | 'needs_manual'
  | 'rejected'
  | 'opted_out'
  | 'failed';

export type Lang = 'ar' | 'en';

export interface Review {
  author: string;
  rating: number;
  text: string;
  when?: string;
}

export interface AuditIssue {
  code: string;
  points: number;
  detail: string;
}

export interface Audit {
  checkedAt: string;
  finalUrl: string;
  reachable: boolean;
  https: boolean;
  status?: number;
  responseMs?: number;
  bytes?: number;
  /** 0 = modern, 100 = badly in need of a redesign. */
  score: number;
  issues: AuditIssue[];
  pagespeedMobile?: number;
}

export interface FormField {
  name: string;
  type: string;
  label: string;
  required: boolean;
}

export interface FormInfo {
  pageUrl: string;
  action?: string;
  method?: string;
  fields: FormField[];
  hasCaptcha: boolean;
  captchaKind?: string;
}

export interface SiteInfo {
  url: string;
  finalUrl: string;
  lang: Lang;
  dir: 'rtl' | 'ltr';
  title: string;
  description: string;
  siteName?: string;
  tagline?: string;
  headings: string[];
  paragraphs: string[];
  services: string[];
  about?: string;
  logo?: string;
  images: string[];
  emails: string[];
  phones: string[];
  socials: Record<string, string>;
  whatsapp?: string;
  brandColor?: string;
  pages: { url: string; title: string }[];
  contactPage?: string;
  form?: FormInfo;
}

export interface BuildInfo {
  dir: string;
  engine: 'claude' | 'template';
  builtAt: string;
  assets: string[];
}

export interface DeployInfo {
  provider: 'vercel' | 'local';
  url: string;
  deployedAt: string;
  deploymentId?: string;
}

export interface OutreachInfo {
  channel: 'contact_form' | 'manual';
  lang: Lang;
  message: string;
  pageUrl?: string;
  attemptedAt?: string;
  sentAt?: string;
  result?: string;
  screenshots: string[];
}

export interface Pitch {
  /** How to greet them, e.g. their Arabic name when the site is in English. */
  name?: string;
  /** What you noticed, phrased to follow "I noticed that …". Replaces the audit's wording. */
  observation?: string;
}

export interface Lead {
  id: string;
  name: string;
  website?: string;
  source: 'google_places' | 'manual';
  query?: string;
  placeId?: string;
  category?: string;
  address?: string;
  phone?: string;
  mapsUrl?: string;
  rating?: number;
  reviewCount?: number;
  hours?: string[];
  reviews?: Review[];
  status: LeadStatus;
  audit?: Audit;
  site?: SiteInfo;
  build?: BuildInfo;
  deploy?: DeployInfo;
  outreach?: OutreachInfo;
  /** Hand-written overrides for the message, set with `pitch` after looking at the site. */
  pitch?: Pitch;
  error?: string;
  history: { at: string; event: string }[];
  createdAt: string;
  updatedAt: string;
}
