#!/usr/bin/env node
/**
 * Comox Valley 3D Printing — D1 Logical SQL Backup CLI
 * Usage:
 *   node scripts/backup-d1.mjs [--env local|staging|production] [--out <file.sql>] [--force]
 *
 * Exports D1 using Wrangler into gitignored `backups/` with a SHA-256 checksum sidecar.
 * Never commits backups to Git and never touches any unrelated Cloudflare project.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);

function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const envName = getArg('--env', 'local');
const force = args.includes('--force');

const DB_BY_ENV = {
  local: { name: 'cv3dp-db-local', flags: ['--local'] },
  staging: { name: 'cv3dp-db-staging', flags: ['--env', 'staging', '--remote'] },
  production: { name: 'cv3dp-db-prod', flags: ['--env', 'production', '--remote'] },
};

const target = DB_BY_ENV[envName];
if (!target) {
  console.error(`Unknown --env "${envName}". Use: local | staging | production`);
  process.exit(1);
}

const dateStamp = new Date().toISOString().slice(0, 10);
const outPath = resolve(
  ROOT,
  getArg('--out', join('backups', `cv3dp-${envName}-${dateStamp}.sql`)),
);

if (existsSync(outPath) && !force) {
  console.error(`Refusing to overwrite existing backup: ${outPath} (pass --force to overwrite).`);
  process.exit(1);
}

mkdirSync(dirname(outPath), { recursive: true });
console.log(`Exporting ${target.name} (${envName}) -> ${outPath}`);

execFileSync(
  'pnpm',
  [
    '--dir',
    ROOT,
    '--filter',
    '@cv3dp/api',
    'exec',
    'wrangler',
    'd1',
    'export',
    target.name,
    ...target.flags,
    `--output=${outPath}`,
  ],
  { stdio: 'inherit' },
);

const contents = readFileSync(outPath);
const sha256 = createHash('sha256').update(contents).digest('hex');
const sidecarPath = `${outPath}.sha256`;
writeFileSync(sidecarPath, `${sha256}  ${outPath}\n`, 'utf8');

console.log(`Backup written (${contents.byteLength} bytes).`);
console.log(`SHA-256 checksum: ${sha256}`);
console.log(`Sidecar file: ${sidecarPath}`);
console.log('Store backups privately (never commit to GitHub).');
