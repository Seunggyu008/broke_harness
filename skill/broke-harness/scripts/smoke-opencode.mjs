import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { render } from '../lib/render.mjs';
import { resolveConfiguration } from '../lib/configuration.mjs';

const opencode = (args, options) => spawnSync(
  process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : 'opencode',
  process.platform === 'win32' ? ['/d', '/s', '/c', 'opencode.cmd', ...args] : args,
  options,
);

const root = await mkdtemp(path.join(os.tmpdir(), 'broke-opencode-smoke-'));
try {
  const config = resolveConfiguration({ runtime: 'opencode', bootstrap: 'harness' });
  for (const [name, content] of await render(config, null)) {
    const target = path.join(root, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  await mkdir(path.join(root, '.opencode'), { recursive: true });
  await writeFile(path.join(root, '.opencode/package.json'), '{"type":"module"}\n');
  await writeFile(path.join(root, 'opencode.jsonc'), '{"$schema":"https://opencode.ai/config.json"}\n');

  const result = opencode(['debug', 'agents'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  if (result.status !== 0) {
    console.error(result.error?.message ?? result.stderr);
    process.exitCode = 1;
  } else {
    const ids = JSON.parse(result.stdout).map(agent => agent.id);
    const expected = ['broke-plan', 'broke-implement', 'broke-audit', 'broke-fix', 'broke-orchestrator', 'broke-docs'];
    const missing = expected.filter(id => !ids.includes(id));
    console.log(JSON.stringify({ root, roles: expected, found: ids.filter(id => expected.includes(id)), missing }, null, 2));
    if (missing.length) process.exitCode = 1;
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
