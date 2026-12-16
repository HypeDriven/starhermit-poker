// Native client checks on the StarHermit engine: the TypeScript type check,
// `starhermit check .` (manifest, package, browser module linking, 120
// headless frames; any warning fails), then every tests/native/*.play script
// as a signed-out offscreen run (--render-check) that drives the real UI.
// Checks hashes in the committed web index (starhermit-files.json). The
// engine's package check also checks the set of files to be shipped. STARHERMIT
// names the runtime (default: the published 1.62.0 Linux runtime under
// ~/sh/runtime); TSC the TypeScript compiler (default ~/sh/runtime/ts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fallback = join(homedir(), 'sh/runtime/1.62.0/starhermit-1.62.0-linux-x86_64/starhermit');
const exe = process.env.STARHERMIT || (existsSync(fallback) ? fallback : null);
const tsc = process.env.TSC || join(homedir(), 'sh/runtime/ts/node_modules/.bin/tsc');
let failed = 0;
const fail = (name, e) => { failed++; console.log(`not ok - ${name}\n${String(e.stderr || e.stdout || e.message || e).trim()}`); };

// API 56 no longer writes an "excluded" list. Let the engine apply the
// default ignore rules and .starhermitignore during its package check.
const { files: index } = JSON.parse(readFileSync(join(root, 'starhermit-files.json'), 'utf8'));
const stale = Object.entries(index).filter(([file, entry]) => {
  try {
    const data = readFileSync(join(root, file));
    return data.length !== entry.size || entry.sha256 !== createHash('sha256').update(data).digest('hex');
  } catch {
    return true;
  }
}).map(([file]) => file);
if (stale.length) fail('web index is up to date', `stale (run npm run package): ${stale.join(', ')}`);
else console.log('ok - web index matches the files');

if (existsSync(tsc)) {
  try { execFileSync(tsc, ['-p', '.'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); console.log('ok - tsc'); }
  catch (e) { fail('tsc', e); }
} else console.log('SKIP tsc: set TSC to a TypeScript 5 compiler');

if (!exe) {
  console.log('SKIP engine checks: set STARHERMIT to the engine runtime');
  process.exit(failed ? 1 : 0);
}
try {
  const out = execFileSync(exe, ['check', '.', '--quiet', '--no-motion-blur'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const warnings = out.split('\n').filter((l) => /^warning/i.test(l));
  if (warnings.length) fail('starhermit check', warnings.join('\n'));
  else console.log('ok - starhermit check');
} catch (e) { fail('starhermit check', e); }
for (const f of readdirSync(join(root, 'tests', 'native')).filter((n) => n.endsWith('.play')).sort()) {
  try {
    execFileSync(exe, ['.', '--render-check', '--no-motion-blur', '--guest', '--script', `tests/native/${f}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(`ok - ${f}`);
  } catch (e) { fail(f, e); }
}
console.log(failed ? `NATIVE FAIL — ${failed} failed` : 'NATIVE PASS');
process.exit(failed ? 1 : 0);
