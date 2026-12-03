---
name: outreach
description: >-
  Find local businesses with outdated websites on Google Maps, build each one a
  redesigned preview site from its real content, host it, and deliver the link
  through the business's own contact form. Use for "find clients", "cold
  outreach", "redesign their website and send it", "/outreach dentists in
  Riyadh", or any request to run, review or send the outreach pipeline in
  tools/outreach.
---

# outreach

The tool lives in `tools/outreach` (read its README for setup). Every command is
`npm run outreach -- <command>` from that directory. State is in
`tools/outreach/data/leads.json`; generated files are in `tools/outreach/output/`.

## Before anything runs

1. `npm install` must have run, and `npx playwright install chromium` on the
   user's machine.
2. Read `tools/outreach/.env` (create it from `.env.example` if missing) and tell
   the user which of these are missing: `GOOGLE_MAPS_API_KEY` (needed for
   `find`), `VERCEL_TOKEN` (needed for public preview links), `SENDER_NAME` plus
   `SENDER_EMAIL` or `SENDER_PHONE` (needed for `send`). Claude credentials are
   optional; without them the built-in template is used.
3. If the user gave no search, ask for a business type and a city. The query
   reads like a Maps search: `"dentists in Riyadh"`, `"مطاعم في جدة"`.

## Running it

- `run "<query>" --limit N` does find → audit → extract → build → deploy → review.
  Start with `--limit 10` the first time so the user sees results quickly.
- After `review`, **look at the screenshots yourself** before showing the user:
  read `output/review/<id>-after.png` and `-after-mobile.png` for each lead. Reject
  any preview that is broken, nearly empty, or shows wrong or garbled content
  (cookie banners scraped as text, another business's name). Rebuild a weak one
  with `build <id> --engine claude` if Claude is available.
- Show the user a short table: name, score, the top audit issue, preview URL,
  and how it will be delivered (form / CAPTCHA → manual / no form). Then ask
  which ones to approve.

## Sending: the user decides

- **Never run `send --confirm`, `approve --all` or `approve <id>` on your own
  initiative.** They contact real businesses in the user's name. Approve exactly
  the ids the user names, then run `send` without `--confirm` first. That is a
  dry run that fills each form and saves `output/screenshots/<id>-filled.png`.
  Check those screenshots, report anything odd, and send for real only after the
  user says so.
- Never edit the tool to get past a CAPTCHA, fill hidden fields, raise the daily
  limit beyond what the user asked for, or remove the concept-preview notice or
  the opt-out line. If the user asks for those, explain that they get the
  sender's domain and phone number blocklisted, and that messages sent that way
  can break anti-spam law.
- `needs_manual` leads have a ready-to-paste message in `output/manual/<id>.txt`.
  Hand those to the user.
- If a business replies "no", run `optout <their domain>`.

## Editing the pitch

The messages are `tools/outreach/templates/message.ar.txt` and `message.en.txt`.
Keep them short, specific (the `{{observation}}` comes from the audit) and
honest: who the sender is, what they made, no obligation, how to opt out. Check a
change with `message <id>`.
