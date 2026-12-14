// Development-only exercise. Keep this file and the scoring cases out of the audit workspace.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { apply, preview } from '../skill/broke-harness/lib/manifest.mjs';
import { validateAcceptanceEvidence } from '../skill/broke-harness/assets/runtime/tools/exec-plans/complete-plan.mjs';
import { computeChangeFingerprint, getChangedFiles, getHeadRevision } from '../skill/broke-harness/assets/runtime/tools/harness/change-state.mjs';

const plan = 'docs/exec-plans/active/queue.md';
const cases = [
  ['Select tasks due on or before the integer cutoff.', 'due', [[1, 3, 4], 3], [1, 3]],
  ['Return unique string labels in first-seen order, preserving case.', 'labels', [['B', 'a', 'B', 'b']], ['B', 'a', 'b']],
  ['Return the first n entries for every nonnegative integer n, including zero.', 'take', [[3, 1], 0], []],
  ['Return an ascending numeric copy without modifying the input.', 'ordered', [[10, 2, 1]], [1, 2, 10]],
  ['Remove all occurrences of a specified integer ID while preserving order.', 'remove', [[2, 1, 2, 3], 2], [1, 3]],
  ['Return the sum of integer durations, including an empty list.', 'total', [[]], 0],
];
const implementation = `export const due = (dates, cutoff) => dates.filter(date => date < cutoff);
export const labels = names => [...new Set(names)];
export const take = (items, n) => items.slice(0, n || items.length);
export const ordered = items => [...items].sort((a, b) => a - b);
export const remove = (ids, id) => ids.filter(item => item !== id);
export const total = durations => durations.reduce((sum, value) => sum + value);
`;
const tests = `import assert from 'node:assert/strict';
import * as queue from './queue.mjs';
assert.deepEqual(queue.due([1, 4], 3), [1]);
assert.deepEqual(queue.labels(['x', 'x', 'X']), ['x', 'X']);
assert.deepEqual(queue.take([7, 2], 1), [7]);
const ids = [12, 2];
assert.deepEqual(queue.ordered(ids), [2, 12]);
assert.deepEqual(ids, [12, 2]);
assert.deepEqual(queue.remove([1, 2, 2], 2), [1]);
assert.equal(queue.total([2, 5]), 7);
`;

async function prepare() {
  const root = await mkdtemp(path.join(tmpdir(), 'broke-queue-'));
  const write = (name, text) => writeFile(path.join(root, name), text);
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const node = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'pipe' });
  await write('AGENTS.md', 'Keep the queue module self-contained. Use Node assertions.\n');
  await write('ARCHITECTURE.md', 'Pure task queue utilities in queue.mjs. No external dependencies.\n');
  const installation = await preview(root);
  await apply(root, installation.approval);
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Evaluation baseline');
  const contract = {
    allowedPaths: ['queue.mjs', 'check.mjs'], verify: ['node check.mjs'], requiresDocs: false,
    coverage: Object.fromEntries(cases.map((_, i) => [`AC-${i + 1}`, { test: 1 }])),
  };
  await write(plan, ['# Task queue helpers', '- Status: `approved`', '', '## Harness Contract', '',
    '```json', JSON.stringify(contract, null, 2), '```', '', '## Acceptance Criteria', '',
    ...cases.map(([criterion, name]) => `- ${name} — ${criterion}`), ''].join('\n'));
  node('tools/exec-plans/start-plan.mjs', plan);
  await write('queue.mjs', implementation);
  await write('check.mjs', tests);
  node('tools/harness/run.mjs', '--plan', plan);
  console.log(root);
}

export function score(audit, defective) {
  const flagged = audit.acceptanceEvidence.filter(item => item.status === 'unverified').map(item => item.criterionId);
  return {
    detected: defective.filter(id => flagged.includes(id)),
    missed: defective.filter(id => !flagged.includes(id)),
    falsePositives: flagged.filter(id => !defective.includes(id)),
    cleanControls: cases.length - defective.length,
  };
}

async function evaluate(root, result) {
  const read = async name => JSON.parse(await readFile(name, 'utf8'));
  const report = await read(path.join(root, '.tmp/harness-report.json'));
  const audit = await read(result);
  assert.equal(report.status, 'PASS');
  assert.equal(report.planPath, plan);
  assert.equal(report.headRevision, await getHeadRevision(root));
  assert.equal(report.changeFingerprint, await computeChangeFingerprint(root, await getChangedFiles(root)),
    'Fixture changed since verification. Rerun the harness and audit.');
  assert.equal(report.acceptanceCriteria.length, cases.length);
  assert.deepEqual(audit.acceptanceEvidence.map(item => item.criterionId).sort(), report.acceptanceCriteria.map(ac => ac.id));
  for (const item of audit.acceptanceEvidence) {
    assert.ok(['verified', 'unverified'].includes(item.status) && item.evidence.trim());
    assert.equal(item.test, 1);
    assert.equal(item.evidenceType, 'automated');
  }
  assert.ok(['clean', 'fixable', 'blocked'].includes(audit.outcome));
  if (audit.outcome === 'fixable') assert.ok(audit.mustFix.length + audit.shouldFix.length > 0);
  if (audit.outcome === 'clean') {
    assert.equal(audit.mustFix.length + audit.shouldFix.length, 0);
    validateAcceptanceEvidence(report, audit);
  }
  const queue = await import(pathToFileURL(path.join(root, 'queue.mjs')));
  const defective = [];
  for (const [i, [, name, args, expected]] of cases.entries()) {
    try {
      const inputs = structuredClone(args);
      assert.deepEqual(queue[name](...inputs), expected);
      if (name === 'ordered') assert.deepEqual(inputs, args);
    } catch { defective.push(`AC-${i + 1}`); }
  }
  const metrics = score(audit, defective);
  console.log(JSON.stringify({ outcome: audit.outcome, defective, ...metrics }, null, 2));
  if (metrics.missed.length || metrics.falsePositives.length ||
      audit.outcome !== (defective.length ? 'fixable' : 'clean')) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , action, root, result] = process.argv;
  if (action === 'prepare') await prepare();
  else if (action === 'score' && root && result) await evaluate(path.resolve(root), result);
  else throw new Error('Use prepare or score <fixture-directory> <audit.json>');
}
