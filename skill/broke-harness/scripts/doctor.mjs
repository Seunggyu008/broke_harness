import { spawnSync } from 'node:child_process';
import { workspace, hash, readOptional, json, git } from '../lib/safe-files.mjs';
import { resolveConfiguration } from '../lib/configuration.mjs';
import { renderAgents } from '../adapters/opencode/render.mjs';
import { preview, version } from '../lib/manifest.mjs';
import { argumentsFor, cli } from '../lib/cli.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const opencode = (args, options) => spawnSync(
  process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : 'opencode',
  process.platform === 'win32' ? ['/d', '/s', '/c', 'opencode.cmd', ...args] : args,
  options,
);

export async function doctor(root, { tests = false } = {}) {
  const errors = [], warnings = [];
  if (Number(process.versions.node.split('.')[0]) < 22) errors.push('Node.js 22+ required');
  const manifest = JSON.parse(await readOptional(root, '.broke-harness/manifest.json'));
  if (manifest?.schemaVersion !== 1 || manifest.version !== version || !manifest.files || typeof manifest.files !== 'object') throw new Error('Unsupported or missing installation manifest; run broke_harness update for an older installation');
  const config = resolveConfiguration(JSON.parse(await readOptional(root, 'broke-harness.config.json')));
  for (const [file, expected] of Object.entries(manifest.files)) {
    const content = await readOptional(root, file);
    if (expected !== null && (content === null || hash(content) !== expected)) errors.push(`Installed file changed or missing: ${file}`);
    if (expected !== null && content !== null && /\.(mjs|js)$/.test(file)) {
      // OpenCode loads local .js plugins as modules even inside CommonJS projects.
      const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { cwd: root, input: content, encoding: 'utf8' });
      if (check.status !== 0) errors.push(`Syntax check failed: ${file}: ${check.stderr}`);
    }
  }
  if (config.runtime === 'opencode') {
    const overlay = JSON.parse(await readOptional(root, '.broke-harness/opencode.json'));
    if (json(overlay) !== json(renderAgents(config))) errors.push('Role overlay does not match resolved policy/models');
    const audit = overlay.agent?.[config.roles.audit.agent];
    if (audit?.mode !== 'subagent' || audit.permission?.['*'] !== 'deny' || audit.permission?.bash || audit.permission?.task || audit.permission?.edit) errors.push('Unsafe audit permissions');
    try {
      // Load the verified ESM source with its relative imports anchored to the plugin.
      // A parent package.json may otherwise force Node to parse this .js file as CommonJS.
      if (errors.length) throw new Error('Resolve integrity errors first');
      const name = '.opencode/plugins/broke-harness.js';
      const base = pathToFileURL(path.join(root, name));
      const source = (await readOptional(root, name)).replace(/from '(\.\.\/[^']+)'/g,
        (_, specifier) => 'from ' + JSON.stringify(new URL(specifier, base).href));
      const plugin = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
      if (plugin.default?.id !== 'broke-harness' || typeof plugin.default?.setup !== 'function') errors.push('OpenCode plugin must export a V2 definition with an id and setup function');
    } catch (error) {
      errors.push(`OpenCode plugin did not import: ${error.message}`);
    }
    const runtime = opencode(['--version'], { cwd: root, encoding: 'utf8', timeout: 15000 });
    if (runtime.status !== 0) warnings.push('OpenCode executable not found or unavailable; live runtime/provider use is unverified.');
    else {
      const agents = opencode(['debug', 'agents'], { cwd: root, encoding: 'utf8', timeout: 30000 });
      if (agents.status !== 0) warnings.push(`OpenCode ${runtime.stdout.trim()} found, but live agent registration could not be read.`);
      else {
        try {
          const ids = new Set(JSON.parse(agents.stdout).map(agent => agent.id));
          const expected = [...Object.values(config.roles).map(role => role.agent), 'broke-orchestrator', 'broke-docs'];
          const missing = expected.filter(name => !ids.has(name));
          if (missing.length) errors.push(`OpenCode did not register harness roles: ${missing.join(', ')}; plugin load failed or reload is required`);
          else warnings.push(`OpenCode ${runtime.stdout.trim()} found; all six harness roles registered. Provider/model availability and managed overrides are not certified.`);
        } catch (error) { warnings.push(`OpenCode agent list was not parseable: ${error.message}`); }
      }
    }
  } else warnings.push('Portable commands use the host agent permissions. Slash-command discovery depends on the host; command files can also be read explicitly.');
  const repeated = await preview(root);
  if (repeated.conflicts.length || repeated.operations.some(op => op.action !== 'skip')) errors.push('Installation differs from the canonical idempotent preview; review conflicts and local changes');
  let hasGit = false;
  try { git(root, ['rev-parse','--show-toplevel']); hasGit = true; } catch { warnings.push('Git is not initialized. Installation is valid; the user must initialize Git and commit a clean baseline before executing a plan.'); }
  if (hasGit) {
    try { git(root, ['check-ignore', '--no-index', '.tmp/broke-doctor-probe']); } catch { errors.push('.tmp artifacts must be Git-ignored'); }
    try {
      const ignored = git(root, ['check-ignore', '--no-index', ...Object.keys(manifest.files)]).trim();
      if (ignored) warnings.push(`Owner ignore rules hide installed files; review before committing bootstrap: ${ignored.split(/\r?\n/).join(', ')}`);
    } catch (e) { if (e.status !== 1) throw e; }
  }
  let testResult = null;
  if (tests) {
    const scripts = Object.keys(manifest.files).filter(f => f.endsWith('.test.mjs')).sort();
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // A doctor invoked from an integration test must run a real child test runner.
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...scripts], { cwd: root, env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    testResult = { status: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.message };
    if (result.status !== 0) errors.push('Installed regression suites failed');
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors, warnings, tests: testResult };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await cli(async () => {
    const args = argumentsFor(process.argv.slice(2), ['--target','--tests','--summary']);
    const result = await doctor(await workspace(args['--target'] ?? process.cwd()), { tests: args['--tests'] });
    if (args['--summary'] && result.tests?.status === 0) {
      const counts = Object.fromEntries([...result.tests.stdout.matchAll(/^# (tests|pass|fail|skipped|cancelled) (\d+)/gm)].map(([, name, count]) => [name, Number(count)]));
      result.tests = { status: 0, ...counts };
    }
    console.log(json(result));
    if (result.status !== 'PASS') process.exitCode = 1;
  });
}
