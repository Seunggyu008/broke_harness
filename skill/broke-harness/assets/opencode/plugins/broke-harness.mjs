import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { authorize, roleFor, persistAuditPayload, persistAuditReceipt } from '../../.broke-harness/adapters/opencode/policy.mjs';
import { resolveConfiguration } from '../../.broke-harness/lib/configuration.mjs';
import { safePath, json } from '../../.broke-harness/lib/safe-files.mjs';
import { AUDIT_EVENT_TYPES, createAuditCoordinator, compatibleAgentSettings, sameAgentIdentity, toV2Agent } from '../../.broke-harness/adapters/opencode/v2.mjs';

async function load(root) {
  const config = resolveConfiguration(JSON.parse(await readFile(await safePath(root, 'broke-harness.config.json'), 'utf8')));
  const overlay = JSON.parse(await readFile(await safePath(root, '.broke-harness/opencode.json'), 'utf8'));
  return { config, overlay };
}

async function recordAuditError(root, error) {
  try {
    const target = await safePath(root, '.tmp/broke-audit-error.json');
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, json({ generatedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error) }));
  } catch {
    // Diagnostics are best effort; never replace the audit gate with a second failure.
  }
}

export default {
  id: 'broke-harness',

  async setup(ctx) {
    const root = ctx.location.directory;
    const { config, overlay } = await load(root);
    const coordinator = createAuditCoordinator({
      auditAgent: config.roles.audit.agent,
      persist: (args) => persistAuditPayload(root, config, args),
    });

    await ctx.agent.transform((editor) => {
      for (const [name, definition] of Object.entries(overlay.agent ?? {})) {
        const target = toV2Agent(name, definition);
        const current = editor.get(name);
        if (current && !sameAgentIdentity(current, target)) throw new Error('Existing agent conflicts with harness role: ' + name);
        editor.update(name, (agent) => {
          agent.description = target.description;
          agent.mode = target.mode;
          agent.system = target.system;
          agent.permissions = target.permissions;
        });
      }
    });

    await ctx.tool.hook('execute.before', async (event) => {
      const role = roleFor(config, event.agent);
      if (event.agent && !role) return; // Existing unrelated agents retain their own policy.
      await authorize({ root, config, role, tool: event.tool, args: event.input ?? {} });
      if (event.tool === 'subagent' && event.input?.agent === config.roles.audit.agent) {
        const report = JSON.parse(await readFile(await safePath(root, '.tmp/harness-report.json'), 'utf8'));
        coordinator.begin(event.id, { parentSessionID: event.sessionID, fingerprint: report.changeFingerprint, verificationId: report.verificationId });
      }
    });

    await ctx.tool.hook('execute.after', async (event) => {
      if (event.tool !== 'subagent') return;
      if (event.status !== 'completed') {
        coordinator.fail(event.id);
        return;
      }
      const childID = event.result?.metadata?.sessionID ?? event.result?.output?.sessionID;
      if (!childID) {
        coordinator.fail(event.id);
        throw new Error('Independent child session receipt unavailable');
      }
      try {
        await coordinator.attach(event.id, childID);
      } catch (error) {
        await recordAuditError(root, error);
      }
    });

    const controller = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: AUDIT_EVENT_TYPES, signal: controller.signal })) {
          try {
            await coordinator.complete(event);
          } catch (error) {
            await recordAuditError(root, error);
          }
        }
      } catch (error) {
        if (error?.name !== 'AbortError') console.error('broke-harness audit subscription stopped:', error);
      }
    })();
    return () => controller.abort();
  },

  async server(context = {}) {
    const root = context.directory ?? process.cwd();
    const { config, overlay } = await load(root);
    const agents = new Map(), pending = new Map();
    return {
      config: async (effective) => {
        effective.agent ??= {};
        for (const [name, definition] of Object.entries(overlay.agent ?? {})) {
          if (effective.agent[name] && !compatibleAgentSettings(effective.agent[name], definition)) throw new Error('Existing agent conflicts with harness role: ' + name);
          effective.agent[name] = { ...effective.agent[name], ...definition };
        }
      },
      'chat.params': async (input) => {
        agents.set(input.sessionID, input.agent);
      },
      'tool.execute.before': async (input, output) => {
        const agent = agents.get(input.sessionID);
        const role = roleFor(config, agent);
        if (agent && !role) return; // Existing unrelated agents retain their own policy.
        await authorize({ root, config, role, tool: input.tool, args: output.args });
        if (input.tool === 'task' && output.args.subagent_type === config.roles.audit.agent) {
          const report = JSON.parse(await readFile(await safePath(root, '.tmp/harness-report.json'), 'utf8'));
          pending.set(input.callID, { fingerprint: report.changeFingerprint, verificationId: report.verificationId });
        }
      },
      'tool.execute.after': async (input, output) => {
        const receipt = pending.get(input.callID);
        if (!receipt) return;
        pending.delete(input.callID);
        await persistAuditReceipt(root, config, input, output, receipt);
      },
    };
  },
};
