import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAgents } from '../adapters/opencode/render.mjs';
import { json, readOptional } from './safe-files.mjs';

export const bundle = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function readAsset(file) {
  return (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
}

async function collect(directory, prefix, result) {
  for (const item of (await readdir(directory, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
    if (item.isSymbolicLink()) throw new Error('Symlink in skill assets refused');
    if (item.isDirectory()) await collect(path.join(directory, item.name), `${prefix}${item.name}/`, result);
    else result.set(`${prefix}${item.name}`, await readAsset(path.join(directory, item.name)));
  }
}

async function renderProjectDocumentation(files, project, profile) {
  for (const file of project.documentation) files.set(file.path, file.content);

  const projectDocs = new Set([...files.keys(), ...profile.documentation].filter(file =>
    file.startsWith('docs/') && !file.startsWith('docs/exec-plans/') && file.endsWith('.md'),
  ));
  const sectionLinks = [];
  for (const [folder, title, description] of [
    ['design', 'Design references', 'Design decisions, diagrams, and reference material.'],
    ['rules', 'Coding rules and patterns', 'Project conventions and examples for implementation and review.'],
  ]) {
    const starter = `docs/${folder}/README.md`;
    const file = [...projectDocs].find(name => name.toLowerCase() === starter.toLowerCase()) ?? starter;
    if (!files.has(file) && await readOptional(profile.root, file) === null) {
      files.set(file, await readAsset(path.join(bundle, 'assets/project-docs', folder, 'README.md')));
    }
    projectDocs.delete(file);
    sectionLinks.push(`- [${title}](${file.slice(5)}): ${description}`);
  }

  if (profile.documentation.includes('docs/INDEX.md') || files.has('docs/INDEX.md')) return;
  files.set('docs/INDEX.md', [
    '# Documentation index', '',
    ...profile.sources.map(source => `- [${source.path}](../${source.path}): project instructions and architecture.`),
    ...sectionLinks,
    ...[...projectDocs].map(file => `- [${file.slice(5)}](${file.slice(5)}): project documentation.`),
    '- [Execution plans](exec-plans/README.md): author, approve, implement, report, and archive plans.',
    '', 'Run /update-docs explicitly to reconcile documentation with the implementation.', '',
  ].join('\n'));
}

export async function render(config, profile) {
  const files = new Map();
  files.set('.broke-harness/provenance.json', await readAsset(path.join(bundle, 'assets/SOURCE.json')));
  await collect(path.join(bundle, 'assets/runtime'), '', files);
  await collect(path.join(bundle, 'assets/docs'), 'docs/', files);
  files.set('docs/exec-plans/active/.gitkeep', '');
  files.set('docs/exec-plans/archive/.gitkeep', '');
  await collect(path.join(bundle, 'assets/commands'), '.broke-harness/commands/', files);
  for (const [file, content] of [...files]) if (file.startsWith('.broke-harness/commands/')) {
    const name = path.basename(file, '.md');
    files.set(`.agents/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${content.split('\n')[0].replace(/^# /, '')}\n---\n\n${content}`);
  }
  for (const name of ['update-docs', 'commit']) {
    files.set(`.agents/skills/${name}/agents/openai.yaml`, 'policy:\n  allow_implicit_invocation: false\n');
  }
  if (profile) {
    const project = config.project;
    const lines = ['# Project workflow context', '', project.summary || 'Read the source documents below for project scope and architecture.', '', '## Sources', '', ...profile.sources.map(s => `- ${s.path}`), '', '## Ownership', '', ...profile.pathOwnership.map(o => `- ${o.directory}: ${o.instructions}`), '', '## Declared checks (not executed)', '', ...profile.commands.map(c => `- ${c.command} (working directory: ${c.cwd})`), '', 'Use docs/INDEX.md to select relevant documentation. Final completion approval authorizes the gate, archival and a scoped local commit. Starting a plan on develop-agent creates a plan branch. Completion approval includes pushing that branch to origin, merging into develop-agent and pushing develop-agent. Other plans stay local.'];
    files.set('.broke-harness/PROJECT.md', lines.join('\n') + '\n');
    if (config.bootstrap === 'project') for (const file of project.scaffold) files.set(file.path, file.content);
    await renderProjectDocumentation(files, project, profile);
  }
  if (config.runtime !== 'opencode') {
    files.set('broke-harness.config.json', json(config));
    files.set('.broke-harness/WORKFLOW.md', await readAsset(path.join(bundle, 'references/workflow.md')));
    return files;
  }
  await collect(path.join(bundle, 'assets/opencode/commands'), '.opencode/commands/', files);
  for (const [file, text] of files) if (file.startsWith('.opencode/commands/')) {
    const role = file.endsWith('write-plan.md') ? 'plan' : file.endsWith('start-plan-audit.md') ? 'audit' : 'implement';
    const selected = config.roles[role];
    const agent = file.endsWith('/start-plan.md') || file.endsWith('/commit.md') ? 'broke-orchestrator' : file.endsWith('/update-docs.md') ? 'broke-docs' : selected.agent;
    let next = text.replace(/^agent: .*$/m, `agent: ${agent}`);
    next = next.replaceAll('`audit-pro`', `\`${config.roles.audit.agent}\``).replaceAll('`fix-pro`', `\`${config.roles.fix.agent}\``);
    next = next.replaceAll('the configured implement agent', `\`${config.roles.implement.agent}\``);
    next = next.replaceAll('Read `docs/INDEX.md`.', 'Read the existing documentation index when present.').replaceAll('Read `AGENTS.md`', 'Read the existing `AGENTS.md` (or `AGENT.md`) when present');
    files.set(file, next);
  }
  for (const name of ['safe-files.mjs','configuration.mjs']) files.set(`.broke-harness/lib/${name}`, await readAsset(path.join(bundle, 'lib', name)));
  for (const name of ['policy.mjs','v2.mjs']) files.set(`.broke-harness/adapters/opencode/${name}`, await readAsset(path.join(bundle, 'adapters/opencode', name)));
  files.set('.opencode/plugins/broke-harness.js', await readAsset(path.join(bundle, 'assets/opencode/plugins/broke-harness.mjs')));
  files.set('.broke-harness/opencode.json', json(renderAgents(config)));
  files.set('broke-harness.config.json', json(config));
  files.set('.broke-harness/WORKFLOW.md', await readAsset(path.join(bundle, 'references/workflow.md')));
  return files;
}
