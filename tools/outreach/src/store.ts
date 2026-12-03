import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Lead, LeadStatus } from './types.ts';
import { hostOf, nowIso, slugify } from './util.ts';

interface StoreFile {
  version: 1;
  leads: Lead[];
}

/**
 * Leads live in one JSON file (`data/leads.json`) so the whole pipeline is
 * inspectable and diffable by hand. Writes go to a temp file and are renamed
 * into place, so a crash mid-write never leaves a half-written database.
 */
export class Store {
  readonly file: string;
  readonly optoutFile: string;
  private data: StoreFile;
  private optout: Set<string>;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'leads.json');
    this.optoutFile = path.join(dataDir, 'do-not-contact.txt');
    this.data = existsSync(this.file)
      ? (JSON.parse(readFileSync(this.file, 'utf8')) as StoreFile)
      : { version: 1, leads: [] };
    this.optout = new Set(
      existsSync(this.optoutFile)
        ? readFileSync(this.optoutFile, 'utf8')
            .split('\n')
            .map((l) => l.trim().toLowerCase())
            .filter((l) => l && !l.startsWith('#'))
        : [],
    );
  }

  all(): Lead[] {
    return this.data.leads;
  }

  get(id: string): Lead | undefined {
    return this.data.leads.find((l) => l.id === id);
  }

  byStatus(...statuses: LeadStatus[]): Lead[] {
    return this.data.leads.filter((l) => statuses.includes(l.status));
  }

  /** Same Google place or same website domain = same business. */
  findDuplicate(candidate: Pick<Lead, 'placeId' | 'website'>): Lead | undefined {
    const host = hostOf(candidate.website);
    return this.data.leads.find(
      (l) =>
        (candidate.placeId && l.placeId === candidate.placeId) ||
        (host && hostOf(l.website) === host),
    );
  }

  add(input: Omit<Lead, 'id' | 'history' | 'createdAt' | 'updatedAt'>): Lead {
    const base = slugify(input.name);
    let id = base;
    for (let n = 2; this.get(id); n++) id = `${base}-${n}`;
    const at = nowIso();
    const lead: Lead = {
      ...input,
      id,
      history: [{ at, event: `added (${input.status})` }],
      createdAt: at,
      updatedAt: at,
    };
    this.data.leads.push(lead);
    return lead;
  }

  update(lead: Lead, patch: Partial<Lead>, event?: string): Lead {
    Object.assign(lead, patch, { updatedAt: nowIso() });
    if (event) lead.history.push({ at: lead.updatedAt, event });
    this.save();
    return lead;
  }

  setStatus(lead: Lead, status: LeadStatus, event?: string): Lead {
    const patch: Partial<Lead> = { status };
    if (status !== 'failed') patch.error = undefined;
    return this.update(lead, patch, event ?? status);
  }

  fail(lead: Lead, step: string, message: string): Lead {
    return this.update(
      lead,
      { status: 'failed', error: `${step}: ${message}` },
      `failed at ${step}`,
    );
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n');
    renameSync(tmp, this.file);
  }

  isOptedOut(lead: Lead): boolean {
    const keys = [lead.id, lead.placeId, hostOf(lead.website), ...(lead.site?.emails ?? [])]
      .filter((k): k is string => Boolean(k))
      .map((k) => k.toLowerCase());
    return keys.some((k) => this.optout.has(k));
  }

  addOptout(entry: string): void {
    const key = entry.trim().toLowerCase();
    if (!key || this.optout.has(key)) return;
    this.optout.add(key);
    const header = existsSync(this.optoutFile)
      ? ''
      : '# One entry per line: a domain, an email, a Google place id or a lead id.\n';
    writeFileSync(this.optoutFile, header + key + '\n', { flag: 'a' });
  }

  sentToday(): number {
    const today = new Date().toISOString().slice(0, 10);
    return this.data.leads.filter((l) => l.outreach?.sentAt?.startsWith(today)).length;
  }
}
