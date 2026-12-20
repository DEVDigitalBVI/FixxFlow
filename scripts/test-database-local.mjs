import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' };
if (process.platform === 'darwin')
  env.PATH += delimiter + '/Applications/Docker.app/Contents/Resources/bin';

const cli = 'supabase';
const suite = resolve('scripts/test-database.mjs');
execFileSync(cli, ['--version'], { env, stdio: 'inherit' });
execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { env, stdio: 'inherit' });

const cwd = mkdtempSync(join(tmpdir(), 'fixxflow-db-'));
const options = { cwd, env, stdio: 'inherit' };
// Keep the ID short so Supabase does not truncate the Docker container name.
const project = 'fixxflow-test-' + randomBytes(10).toString('hex');
try {
  const target = join(cwd, 'supabase');
  cpSync('supabase', target, {
    recursive: true,
    filter: (path) => !/(^|[/\\])(?:\.temp|\.branches|\.env[^/\\]*)$/.test(path),
  });
  const config = join(target, 'config.toml');
  const source = readFileSync(config, 'utf8');
  const isolated = source.replace(/^project_id\s*=\s*"[^"]+"/m, `project_id = "${project}"`);
  if (source === isolated) throw new Error('Missing Supabase project ID');
  writeFileSync(config, isolated);
  try {
    const excluded = 'studio,imgproxy,edge-runtime,logflare,vector';
    execFileSync(cli, ['start', '--exclude', excluded], options);
    execFileSync(process.execPath, [suite], options);
  } finally {
    execFileSync(cli, ['stop', '--no-backup'], options);
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
