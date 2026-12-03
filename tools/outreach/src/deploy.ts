import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';
import type { DeployInfo, Lead } from './types.ts';
import { nowIso, sleep } from './util.ts';

const API = 'https://api.vercel.com';

/**
 * Publishes `output/sites/<id>/` as its own Vercel project, so each business
 * gets a clean link like https://<name>-preview.vercel.app. Production
 * deployments are public under Vercel's default ("Standard") protection.
 */
export async function deployToVercel(
  lead: Lead,
  dir: string,
  cfg: Config,
): Promise<DeployInfo> {
  const token = cfg.vercel.token;
  if (!token)
    throw new Error('VERCEL_TOKEN is not set (create one at vercel.com/account/tokens)');
  const query = cfg.vercel.teamId ? `?teamId=${encodeURIComponent(cfg.vercel.teamId)}` : '';
  const auth = { authorization: `Bearer ${token}` };

  const files = listFiles(dir).map((rel) => {
    const data = readFileSync(path.join(dir, rel));
    return {
      file: rel,
      data,
      sha: createHash('sha1').update(data).digest('hex'),
      size: data.length,
    };
  });

  for (const f of files) {
    const res = await fetch(`${API}/v2/files${query}`, {
      method: 'POST',
      headers: {
        ...auth,
        'content-type': 'application/octet-stream',
        'x-vercel-digest': f.sha,
      },
      body: f.data,
    });
    if (!res.ok) throw new Error(`upload ${f.file}: ${res.status} ${await res.text()}`);
  }

  const name = projectName(cfg.vercel.prefix, lead.id);
  const create = await fetch(
    `${API}/v13/deployments${query}${query ? '&' : '?'}skipAutoDetectionConfirmation=1`,
    {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        target: 'production',
        files: files.map(({ file, sha, size }) => ({ file, sha, size })),
        projectSettings: {
          framework: null,
          buildCommand: null,
          installCommand: null,
          outputDirectory: null,
        },
      }),
    },
  );
  const created = (await create.json()) as VercelDeployment & {
    error?: { message?: string };
  };
  if (!create.ok)
    throw new Error(`create deployment: ${create.status} ${created.error?.message ?? ''}`);

  // Hobby accounts build one deployment at a time, so a static preview can sit
  // in the queue behind the account's other projects for a while.
  let dep = created;
  for (
    let i = 0;
    i < 200 && !['READY', 'ERROR', 'CANCELED'].includes(dep.readyState ?? '');
    i++
  ) {
    await sleep(3000);
    const res = await fetch(`${API}/v13/deployments/${created.id}${query}`, {
      headers: auth,
    });
    dep = (await res.json()) as VercelDeployment;
  }
  if (
    dep.readyState === 'QUEUED' ||
    dep.readyState === 'BUILDING' ||
    dep.readyState === 'INITIALIZING'
  )
    throw new Error(
      `still ${dep.readyState} on Vercel after 10 minutes (other projects are ahead in the build queue). When it is ready, run: set-url ${lead.id} https://${name}.vercel.app`,
    );
  if (dep.readyState !== 'READY')
    throw new Error(`deployment ended in state ${dep.readyState ?? 'unknown'}`);

  const clean =
    (dep.alias ?? []).find((a) => a === `${name}.vercel.app`) ?? dep.alias?.[0] ?? dep.url;
  return {
    provider: 'vercel',
    url: `https://${clean}`,
    deployedAt: nowIso(),
    deploymentId: dep.id,
  };
}

interface VercelDeployment {
  id: string;
  url: string;
  readyState?: string;
  alias?: string[];
}

export function projectName(prefix: string, id: string): string {
  return `${prefix}${id}-preview`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 90)
    .replace(/^-|-$/g, '');
}

function listFiles(dir: string, rel = ''): string[] {
  return readdirSync(path.join(dir, rel)).flatMap((entry) => {
    const r = rel ? `${rel}/${entry}` : entry;
    return statSync(path.join(dir, r)).isDirectory() ? listFiles(dir, r) : [r];
  });
}

/** Checks the preview is reachable without logging in to Vercel. */
export async function isPublic(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}
