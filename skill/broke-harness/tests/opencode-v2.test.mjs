import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { render } from '../lib/render.mjs';
import { resolveConfiguration } from '../lib/configuration.mjs';
import { renderAgents } from '../adapters/opencode/render.mjs';
import {
  createAuditCoordinator,
  parseAuditPayload,
  parseBackgroundResult,
  sameAgentIdentity,
  toV2Agent,
  toV2Permissions,
} from '../adapters/opencode/v2.mjs';

const config = resolveConfiguration({ runtime: 'opencode', bootstrap: 'harness' });

async function renderedWorkspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'broke-v2-'));
  const files = await render(config, null);
  for (const [name, content] of files) {
    const target = path.join(root, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  await mkdir(path.join(root, '.opencode'), { recursive: true });
  await writeFile(path.join(root, '.opencode/package.json'), '{"type":"module"}\n');
  return root;
}

test('rendered plugin exports the V2 definition and registers all six roles', async () => {
  const root = await renderedWorkspace();
  try {
    const plugin = await import(pathToFileURL(path.join(root, '.opencode/plugins/broke-harness.js')).href + '?t=' + Date.now());
    assert.equal(plugin.default.id, 'broke-harness');
    assert.equal(typeof plugin.default.setup, 'function');
    assert.equal(typeof plugin.default.server, 'function');

    const settings = { model: { providerID: 'owner', id: 'review' }, steps: 37, request: { settings: { temperature: 0.3 } } };
    const agents = new Map([['broke-audit', { id: 'broke-audit', ...settings }]]);
    const hooks = {};
    const ctx = {
      location: { directory: root },
      agent: {
        transform: async (callback) => callback({
          get: (id) => agents.get(id),
          update: (id, update) => {
            const agent = agents.get(id) ?? { id, name: id, mode: 'subagent', hidden: false, permissions: [], request: { settings: {}, headers: {}, body: {} } };
            update(agent);
            agents.set(id, agent);
          },
        }),
      },
      session: { hook: async (name, callback) => { hooks[name] = callback; } },
      tool: { hook: async (name, callback) => { hooks[name] = callback; } },
      event: { subscribe: async function* () {} },
    };

    const cleanup = await plugin.default.setup(ctx);
    assert.equal(agents.size, 6);
    assert.equal(typeof cleanup, 'function');
    cleanup();

    const audit = agents.get('broke-audit');
    assert.equal(audit.mode, 'subagent');
    for (const [key, value] of Object.entries(settings)) assert.deepEqual(audit[key], value);
    assert.deepEqual(audit.permissions[0], { action: '*', resource: '*', effect: 'deny' });
    assert.ok(audit.permissions.some(rule => rule.action === 'read' && rule.resource === '*' && rule.effect === 'allow'));
    assert.ok(!audit.permissions.some(rule => ['edit', 'shell', 'subagent'].includes(rule.action) && rule.effect !== 'deny'));

    const orchestrator = agents.get('broke-orchestrator');
    assert.ok(orchestrator.permissions.some(rule => rule.action === 'subagent' && rule.resource === 'broke-audit' && rule.effect === 'allow'));
    assert.ok(orchestrator.permissions.some(rule => rule.action === 'shell' && rule.effect === 'ask'));

    assert.equal(hooks.context, undefined);
    assert.equal('model' in orchestrator, false);
    assert.equal(typeof hooks['execute.before'], 'function');
    assert.equal(typeof hooks['execute.after'], 'function');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('V2 role permissions translate shell, subagent, and read-only audit policy', () => {
  const overlay = renderAgents(config);
  const audit = toV2Agent('broke-audit', overlay.agent['broke-audit']);
  assert.equal('model' in audit, false);
  assert.ok(audit.permissions.some(rule => rule.action === 'read' && rule.resource === '*.env' && rule.effect === 'deny'));
  assert.ok(!audit.permissions.some(rule => rule.action === 'shell' && rule.effect === 'allow'));

  const orchestrator = toV2Agent('broke-orchestrator', overlay.agent['broke-orchestrator']);
  assert.ok(orchestrator.permissions.some(rule => rule.action === 'shell' && rule.resource === '*' && rule.effect === 'ask'));
  assert.ok(orchestrator.permissions.some(rule => rule.action === 'subagent' && rule.resource === 'broke-fix' && rule.effect === 'allow'));
  assert.ok(orchestrator.permissions.some(rule => rule.action === 'edit' && rule.resource === '.tmp/audit-result.json' && rule.effect === 'allow'));

  assert.deepEqual(toV2Permissions({ task: { '*': 'deny', 'broke-audit': 'allow' } }), [
    { action: 'subagent', resource: '*', effect: 'deny' },
    { action: 'subagent', resource: 'broke-audit', effect: 'allow' },
  ]);
  assert.equal(sameAgentIdentity(orchestrator, toV2Agent('broke-orchestrator', overlay.agent['broke-orchestrator'])), true);
  assert.equal(sameAgentIdentity(orchestrator, audit), false);
});

test('audit payload parsing accepts the contract, fenced output, and legacy task wrappers', () => {
  const value = { outcome: 'blocked', mustFix: [], shouldFix: [], acceptableRisk: [], acceptanceEvidence: [], feedbackAssessment: [], summary: 'blocked' };
  const text = JSON.stringify(value);
  assert.deepEqual(parseAuditPayload(text), value);
  assert.deepEqual(parseAuditPayload('```json\n' + text + '\n```'), value);
  assert.deepEqual(parseAuditPayload('<task_result>\n' + text + '\n</task_result>'), value);
  assert.throws(() => parseAuditPayload('The audit is blocked.'), /one JSON object/);
});

test('background result parsing keeps the child session and completed text', () => {
  const parsed = parseBackgroundResult('<background-result kind="subagent" sessionID="ses_child" state="completed" description="audit">\n{"outcome":"clean"}\n</background-result>');
  assert.equal(parsed.state, 'completed');
  assert.equal(parsed.childID, 'ses_child');
  assert.equal(parsed.text, '{"outcome":"clean"}');
  assert.throws(() => parseBackgroundResult('plain text'), /Unsupported background result/);
});

function backgroundAuditEvent({ parentSessionID = 'ses_parent', childID = 'ses_child', agent = 'broke-audit' } = {}) {
  return {
    data: {
      sessionID: parentSessionID,
      item: {
        type: 'synthetic',
        payload: {
          text: `<background-result sessionID="${childID}" state="completed">\n{"outcome":"blocked"}\n</background-result>`,
          metadata: { source: 'subagent', state: 'completed', childID, agent },
        },
      },
    },
  };
}

test('completed background audit binds to the pending harness run and child session', async () => {
  const calls = [];
  const coordinator = createAuditCoordinator({ auditAgent: 'broke-audit', persist: async (args) => { calls.push(args); return { accepted: true }; } });
  coordinator.begin('call_1', { parentSessionID: 'ses_parent', fingerprint: 'sha256:abc', generatedAt: '2026-12-14T00:00:00.000Z' });
  await coordinator.attach('call_1', 'ses_child');

  await coordinator.complete(backgroundAuditEvent({ parentSessionID: 'ses_other' }));
  assert.equal(calls.length, 0, 'a result for another parent session must not bind');
  await coordinator.complete(backgroundAuditEvent({ childID: 'ses_unrelated' }));
  assert.equal(calls.length, 0, 'a result from another audit child must not bind');

  await coordinator.complete(backgroundAuditEvent());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].taskID, 'ses_child');
  assert.equal(calls[0].parentSessionID, 'ses_parent');
  assert.equal(calls[0].pending.fingerprint, 'sha256:abc');
  assert.equal(calls[0].pending.generatedAt, '2026-12-14T00:00:00.000Z');
  assert.equal(calls[0].text, '{"outcome":"blocked"}');
  assert.equal(coordinator.size(), 0);
});

test('early completion waits for its exact child and configured audit role', async () => {
  const calls = [];
  const coordinator = createAuditCoordinator({ auditAgent: 'reviewer', persist: async (args) => { calls.push(args); } });
  coordinator.begin('call_1', { parentSessionID: 'ses_parent', fingerprint: 'sha256:abc' });
  await coordinator.complete(backgroundAuditEvent({ childID: 'ses_unrelated', agent: 'reviewer' }));
  await coordinator.complete(backgroundAuditEvent({ agent: 'broke-implement' }));
  assert.equal(calls.length, 0, 'unrelated early results must not be persisted');

  await coordinator.attach('call_1', 'ses_child');
  assert.equal(calls.length, 0, 'the wrong role cannot supply the expected child’s result');
  assert.equal(coordinator.size(), 1);
  await coordinator.complete(backgroundAuditEvent({ agent: 'reviewer' }));
  assert.deepEqual(calls.map(call => call.taskID), ['ses_child']);

  coordinator.begin('call_2', { parentSessionID: 'ses_parent', fingerprint: 'sha256:def' });
  const early = backgroundAuditEvent({ childID: 'ses_early', agent: 'reviewer' });
  await coordinator.complete(early);
  assert.equal(calls.length, 1, 'even a valid early result waits for the tool’s child ID');
  await coordinator.attach('call_2', 'ses_early');
  await coordinator.complete(early);
  assert.deepEqual(calls.map(call => call.taskID), ['ses_child', 'ses_early']);
  assert.equal(calls[1].pending.fingerprint, 'sha256:def');
  assert.equal(coordinator.size(), 0);
});

test('V2 path inputs reach the edit policy', async () => {
  const root = await renderedWorkspace();
  try {
    const { authorize } = await import(pathToFileURL(path.join(root, '.broke-harness/adapters/opencode/policy.mjs')).href + '?t=' + Date.now());
    for (const [tool, pathValue] of [['edit', '.broke-harness/adapters/opencode/policy.mjs'], ['write', '.gitignore']]) {
      await assert.rejects(
        () => authorize({ root, config, role: 'implement', tool, args: { path: pathValue } }),
        /Role cannot edit/,
        `${tool} must read the V2 path input`,
      );
    }
    await assert.rejects(
      () => authorize({ root, config, role: 'implement', tool: 'edit', args: {} }),
      /Explicit filePath required/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('audit completion writes a review state bound to the current harness report', async () => {
  const root = await renderedWorkspace();
  try {
    await mkdir(path.join(root, '.tmp'), { recursive: true });
    const report = {
      changeFingerprint: 'sha256:abc',
      generatedAt: '2026-12-14T00:00:00.000Z',
      planPath: 'docs/exec-plans/active/example.md',
      harnessContract: { allowedPaths: ['tools/harness/**'] },
    };
    await writeFile(path.join(root, '.tmp/harness-report.json'), JSON.stringify(report));
    const { persistAuditPayload } = await import(pathToFileURL(path.join(root, '.broke-harness/adapters/opencode/policy.mjs')).href + '?t=' + Date.now());
    const audit = {
      outcome: 'fixable',
      mustFix: [],
      shouldFix: [{ id: 'SF-1', severity: 'should-fix', title: 't', files: ['tools/harness/run.mjs'], explanation: 'e', fixInstructions: 'f' }],
      acceptableRisk: [],
      acceptanceEvidence: [],
      feedbackAssessment: [],
      summary: 'fixable',
    };
    const pending = { parentSessionID: 'ses_parent', childID: 'ses_child', fingerprint: report.changeFingerprint, generatedAt: report.generatedAt };
    await persistAuditPayload(root, config, { taskID: 'ses_child', parentSessionID: 'ses_parent', text: JSON.stringify(audit), pending });

    const state = JSON.parse(await readFile(path.join(root, '.tmp/broke-review-state.json'), 'utf8'));
    assert.equal(state.taskID, 'ses_child');
    assert.equal(state.parentSessionID, 'ses_parent');
    assert.equal(state.fingerprint, report.changeFingerprint);
    assert.equal(state.audit.outcome, 'fixable');

    await assert.rejects(
      () => persistAuditPayload(root, config, { taskID: 'ses_child', parentSessionID: 'ses_parent', text: JSON.stringify(audit), pending: { ...pending, fingerprint: 'sha256:stale' } }),
      /Harness changed/,
    );
    await assert.rejects(
      () => persistAuditPayload(root, config, { taskID: 'ses_other', parentSessionID: 'ses_parent', text: JSON.stringify(audit), pending }),
      /child session/,
    );
    await assert.rejects(
      () => persistAuditPayload(root, config, { taskID: 'ses_child', parentSessionID: 'ses_parent', text: 'The audit is blocked.', pending }),
      /one JSON object/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
