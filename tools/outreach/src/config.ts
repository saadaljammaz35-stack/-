import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Lang } from './types.ts';

export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface Sender {
  name: string;
  company: string;
  email: string;
  phone: string;
  website: string;
}

export interface Config {
  root: string;
  dataDir: string;
  outDir: string;
  googleKey?: string;
  claude: {
    mode: 'auto' | 'always' | 'never';
    model: string;
    effort: Effort;
    available: boolean;
  };
  vercel: { token?: string; teamId?: string; prefix: string };
  sender: Sender;
  lang: Lang | 'auto';
  auditThreshold: number;
  dailyLimit: number;
  delaySeconds: [number, number];
  userAgent: string;
  chromePath?: string;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && value !== undefined && value !== ''
    ? Math.trunc(n)
    : fallback;
}

function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Reads `tools/outreach/.env` (if present) and the process environment.
 * Values already in the environment win over the file.
 */
export function loadConfig(root: string = TOOL_ROOT): Config {
  const envFile = path.join(root, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = process.env;
  // An empty key copied from .env.example would shadow an `ant auth login` profile.
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'])
    if (env[key] === '') delete env[key];

  const mode = oneOf(env.OUTREACH_USE_CLAUDE, ['auto', 'always', 'never'] as const, 'auto');
  const hasCreds =
    Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) || hasAntProfile();

  const minDelay = int(env.SEND_DELAY_MIN_SECONDS, 60);
  const maxDelay = Math.max(minDelay, int(env.SEND_DELAY_MAX_SECONDS, 150));

  return {
    root,
    dataDir: path.resolve(root, env.OUTREACH_DATA_DIR || 'data'),
    outDir: path.resolve(root, env.OUTREACH_OUTPUT_DIR || 'output'),
    googleKey: env.GOOGLE_MAPS_API_KEY || undefined,
    claude: {
      mode,
      model: env.OUTREACH_CLAUDE_MODEL || 'claude-opus-5-5',
      effort: oneOf(
        env.OUTREACH_CLAUDE_EFFORT,
        ['low', 'medium', 'high', 'xhigh', 'max'] as const,
        'high',
      ),
      available: mode === 'always' || (mode === 'auto' && hasCreds),
    },
    vercel: {
      token: env.VERCEL_TOKEN || undefined,
      teamId: env.VERCEL_TEAM_ID || undefined,
      prefix: env.VERCEL_PROJECT_PREFIX || '',
    },
    sender: {
      name: env.SENDER_NAME || '',
      company: env.SENDER_COMPANY || '',
      email: env.SENDER_EMAIL || '',
      phone: env.SENDER_PHONE || '',
      website: env.SENDER_WEBSITE || '',
    },
    lang: oneOf(env.OUTREACH_LANG, ['ar', 'en', 'auto'] as const, 'auto'),
    auditThreshold: int(env.AUDIT_THRESHOLD, 35),
    dailyLimit: int(env.DAILY_SEND_LIMIT, 25),
    delaySeconds: [minDelay, maxDelay],
    userAgent:
      env.OUTREACH_USER_AGENT ||
      'Mozilla/5.0 (compatible; SiteConceptBot/1.0; website redesign preview)',
    chromePath: env.OUTREACH_CHROME_PATH || undefined,
  };
}

/** `ant auth login` stores a profile the SDK picks up with no env var set. */
function hasAntProfile(): boolean {
  const dir = path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'anthropic',
  );
  try {
    return readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

export function missingSender(cfg: Config): string[] {
  const missing: string[] = [];
  if (!cfg.sender.name) missing.push('SENDER_NAME');
  if (!cfg.sender.email && !cfg.sender.phone) missing.push('SENDER_EMAIL or SENDER_PHONE');
  return missing;
}
