/**
 * npm test            rules + replayed fights, compared with the saved results
 * npm run test:save   replays the fights and saves the results (after a change that is meant to alter fights)
 * npm test -- crew    only the test files whose name contains "crew"
 *
 * Bundles tests/*.test.ts with esbuild (comes with Vite) and runs them with Node's own test runner.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const save = args.includes('--save');
const filter = args.find((a) => !a.startsWith('--')) ?? (save ? 'fights' : '');
const files = readdirSync(here).filter((f) => f.endsWith('.test.ts') && f.includes(filter));
if (!files.length) { console.error(`No test file matches "${filter}".`); process.exit(1); }

const { build } = await import(process.env.ESBUILD_PATH ? pathToFileURL(process.env.ESBUILD_PATH).href : 'esbuild');
const out = mkdtempSync(path.join(tmpdir(), 'combatsim-tests-'));
try {
  await build({ entryPoints: files.map((f) => path.join(here, f)), outdir: out, bundle: true, platform: 'node', format: 'cjs', outExtension: { '.js': '.cjs' }, logLevel: 'error', sourcemap: 'inline', loader: { '.webp': 'empty' } });
  const r = spawnSync(process.execPath, ['--enable-source-maps', '--test', '--test-reporter=spec', ...files.map((f) => path.join(out, f.replace(/\.ts$/, '.cjs')))],
    { stdio: 'inherit', cwd: path.dirname(here), env: { ...process.env, SAVE_FIGHTS: save ? '1' : '' } });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
