import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../config.ts';
import type { Brief } from './brief.ts';

const SYSTEM = `You are a senior web designer and front-end developer. You redesign the websites of small local businesses as a single, modern, fast, mobile-first landing page.

Output rules — follow exactly:
- Reply with one complete HTML document and nothing else: start with <!DOCTYPE html>, end with </html>. No Markdown fences, no commentary.
- All CSS goes in one <style> element. A small inline <script> for the mobile menu is fine. No external scripts, frameworks, analytics or trackers. Google Fonts via <link> is allowed.
- No <form>, <input> or <textarea> elements: contact happens through tel:, mailto:, WhatsApp and map links only.
- Images: use only the relative asset paths given in the brief (e.g. "assets/img-1.jpg"). Never reference stock photos or other external image URLs. If there are no images, use CSS gradients, shapes and typography instead.

Content rules:
- Use only facts present in the brief: name, phone, email, address, hours, services, reviews, rating and the text taken from their current site. Never invent prices, years in business, awards, certifications, staff names, statistics, guarantees or testimonials.
- Where the brief is thin, write short, warm, generic marketing copy that makes no specific factual claim.
- Reviews: show only the reviews in the brief, attributed to their author, labelled as Google reviews. Show the rating and review count only if they are given.
- Write all visible text in the brief's language. For Arabic, set dir="rtl" on <html>, use an Arabic-first font stack (e.g. "IBM Plex Sans Arabic") and CSS logical properties so the layout mirrors correctly.

Design:
- Apple-style design language, premium and calm: the system font stack first (-apple-system, BlinkMacSystemFont, "SF Pro Text" / "SF Arabic") with Inter / IBM Plex Sans Arabic as web fallbacks; large centred headlines (tight negative tracking for Latin, never for Arabic); generous whitespace; a translucent blurred sticky header; neutral colours (#1d1d1f text, #6e6e73 secondary, #f5f5f7 panels, one black statement section) with the brand colour as the only accent, meeting WCAG AA contrast; rounded bento tiles; pill buttons that respond on press; scroll-in motion that never hides the first screen.
- Sections, in a sensible order: sticky header (logo or name, nav, call button), hero with headline and primary call-to-action, services, about, gallery (if there are 3+ images), reviews (if any), hours and location (with a link to the Google Maps URL), a final call-to-action band, footer. On phones add a fixed bottom bar with Call / WhatsApp buttons when those exist.
- Semantic landmarks, alt text on every image, visible focus styles, prefers-reduced-motion respected. Keep the whole page under ~60 KB.`;

/**
 * Asks Claude for a bespoke redesign. Streams (the page is long) and returns
 * the HTML document. Throws if the model declined or the output was cut off,
 * so the caller can fall back to the template.
 */
export async function generateWithClaude(brief: Brief, cfg: Config): Promise<string> {
  const client = new Anthropic();
  const payload = {
    ...brief,
    images: brief.images.map((img) => img.src),
    logo: brief.logo,
    note: brief.servicesAreDefaults
      ? 'The services list is a generic placeholder for this kind of business; phrase it softly.'
      : undefined,
  };

  const stream = client.beta.messages.stream({
    model: cfg.claude.model,
    max_tokens: 64000,
    thinking: { type: 'adaptive' },
    output_config: { effort: cfg.claude.effort },
    // If a safety classifier declines, retry server-side on the model Anthropic recommends.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Redesign the website for this business. Brief (JSON):\n\n${JSON.stringify(payload, null, 2)}`,
      },
    ],
  });
  const message = await stream.finalMessage();

  if (message.stop_reason === 'refusal') {
    throw new Error(`Claude declined (${message.stop_details?.category ?? 'no category'})`);
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('Claude output was cut off at max_tokens');
  }

  const text = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');
  return extractHtml(text);
}

export function extractHtml(text: string): string {
  const start = text.search(/<!DOCTYPE html|<html[\s>]/i);
  const end = text.toLowerCase().lastIndexOf('</html>');
  if (start < 0 || end < start) throw new Error('Claude did not return an HTML document');
  return text.slice(start, end + '</html>'.length) + '\n';
}
