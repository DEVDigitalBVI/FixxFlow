import { readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function missingMigrations(files, applied) {
  if (!Array.isArray(applied) || applied.some((row) => typeof row?.version !== 'string'))
    throw new Error('Invalid migration history response');
  const versions = new Set(applied.map((row) => row.version));
  const localVersions = new Set();
  const localNames = new Map();
  const migrations = files.map((file) => {
    const [, version, name] = /^(\d+)_(.+)\.sql$/.exec(file) ?? [];
    if (!version) throw new Error(`Invalid migration filename: ${file}`);
    if (localVersions.has(version)) throw new Error(`Duplicate migration version: ${version}`);
    localVersions.add(version);
    localNames.set(name, (localNames.get(name) ?? 0) + 1);
    return { file, version, name };
  });

  // Reserve exact versions first. Connector names must be unique on both sides.
  const byName = new Map();
  for (const row of applied) {
    if (byName.has(row.name)) byName.set(row.name, null);
    else byName.set(row.name, row.version);
  }
  return migrations
    .filter(({ version, name }) => {
      if (versions.has(version)) return false;
      const fallback = byName.get(name);
      return !fallback || localNames.get(name) !== 1 || localVersions.has(fallback);
    })
    .map(({ file }) => file);
}

export async function checkProductionMigrations(env = process.env, request = fetch) {
  if (env.VERCEL_ENV !== 'production' && !process.argv.includes('--required')) return;
  const token = env.SUPABASE_ACCESS_TOKEN?.trim();
  if (!token)
    throw new Error(
      'Production migration gate requires server-only SUPABASE_ACCESS_TOKEN (database:read).',
    );
  const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!/^[a-z]{20}\.supabase\.co$/.test(url.hostname) || url.protocol !== 'https:')
    throw new Error('Production migration gate requires a hosted Supabase project URL.');
  const ref = url.hostname.split('.')[0];
  const response = await request(
    `https://api.supabase.com/v1/projects/${ref}/database/migrations`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) throw new Error(`Migration history check failed (HTTP ${response.status}).`);
  const files = (await readdir(new URL('../supabase/migrations/', import.meta.url)))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const missing = missingMigrations(files, await response.json());
  if (missing.length)
    throw new Error(
      `Production is missing migrations:\n${missing.join('\n')}\nApply and verify them before deploying, then rerun the build.`,
    );
  console.log(`Production migration gate passed: ${files.length} migrations applied.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkProductionMigrations().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
