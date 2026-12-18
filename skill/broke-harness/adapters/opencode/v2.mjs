// Pure helpers for the OpenCode V2 adapter. No project or runtime imports.
const ACTIONS = { bash: 'shell', task: 'subagent' };
const READ_ALIASES = new Set(['glob', 'grep', 'list']);
const EFFECTS = new Set(['allow', 'deny', 'ask']);
const AUDIT_EVENT_TYPES = ['session.inbox.enqueued'];

export function toV2Permissions(permission = {}) {
  const rules = [];
  for (const [name, value] of Object.entries(permission)) {
    if (READ_ALIASES.has(name)) continue;
    const action = ACTIONS[name] ?? name;
    if (typeof value === 'string') {
      if (!EFFECTS.has(value)) throw new Error(`Unsupported permission effect: ${name}`);
      rules.push({ action, resource: '*', effect: value });
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Unsupported permission shape: ${name}`);
    for (const [resource, effect] of Object.entries(value)) {
      if (!EFFECTS.has(effect)) throw new Error(`Unsupported permission effect: ${name}`);
      rules.push({ action, resource, effect });
    }
  }
  return rules;
}

export function toV2Agent(name, definition) {
  if (!definition || typeof definition !== 'object') throw new Error(`Missing role definition: ${name}`);
  if (!['primary', 'subagent', 'all'].includes(definition.mode)) throw new Error(`Unsupported role mode: ${name}`);
  return {
    id: name,
    name,
    description: definition.description,
    mode: definition.mode,
    system: definition.prompt,
    permissions: toV2Permissions(definition.permission),
  };
}

// OpenCode can supply a default mode for a settings-only agent.
export function sameAgentIdentity(existing, target) {
  return Boolean(existing)
    && (existing.id ?? existing.name ?? target.id) === target.id
    && (!existing.system || existing.system === target.system)
    && (!existing.description || existing.description === target.description);
}

export function compatibleAgentSettings(existing, definition) {
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return false;
  return !existing.disable && !existing.tools && Object.entries(definition).every(([key, value]) =>
    existing[key] === undefined || JSON.stringify(existing[key]) === JSON.stringify(value));
}

export function parseBackgroundResult(text) {
  if (typeof text !== 'string') throw new Error('Background result text unavailable');
  const match = /<background-result\b([^>]*)>([\s\S]*?)<\/background-result>/.exec(text);
  if (!match) throw new Error('Unsupported background result format; audit not accepted');
  const state = /\bstate="([^"]+)"/.exec(match[1])?.[1];
  const childID = /\bsessionID="([^"]+)"/.exec(match[1])?.[1];
  return { state, childID, text: match[2].trim() };
}

export function parseAuditPayload(text) {
  if (typeof text !== 'string') throw new Error('Audit text unavailable');
  let value = text.trim();
  const task = /<task_result>([\s\S]*?)<\/task_result>/.exec(value);
  if (task) value = task[1].trim();
  else {
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(value);
    if (fence) value = fence[1].trim();
  }
  if (!value.startsWith('{') || !value.endsWith('}')) throw new Error('Audit result must be one JSON object');
  return JSON.parse(value);
}

export function createAuditCoordinator({ auditAgent, persist }) {
  if (!auditAgent) throw new Error('Audit coordinator requires an audit agent');
  if (typeof persist !== 'function') throw new Error('Audit coordinator requires a persist function');
  const pending = new Map();

  function accept(callID, state, payload) {
    pending.delete(callID);
    const parsed = parseBackgroundResult(payload.text);
    if (parsed.childID && parsed.childID !== state.childID) throw new Error('Background result child mismatch');
    return persist({
      taskID: state.childID,
      parentSessionID: state.parentSessionID,
      text: parsed.text,
      pending: state,
    });
  }

  return {
    begin(callID, state) {
      if (!callID || !state?.parentSessionID) throw new Error('Audit delegation identity unavailable');
      pending.set(callID, { ...state, earlyResults: new Map() });
    },
    async attach(callID, childID) {
      const state = pending.get(callID);
      if (!state || !childID || state.childID) return;
      state.childID = childID;
      const earlyResult = state.earlyResults.get(childID);
      state.earlyResults.clear();
      if (earlyResult) return accept(callID, state, earlyResult);
    },
    fail(callID) {
      pending.delete(callID);
    },
    async complete(event) {
      const data = event?.data;
      const item = data?.item;
      const payload = item?.payload;
      const metadata = payload?.metadata;
      if (item?.type !== 'synthetic' || metadata?.source !== 'subagent' || metadata?.state !== 'completed' || metadata?.agent !== auditAgent) return;
      const childID = metadata.childID;
      if (!childID) return;
      const parentCalls = [...pending.entries()].filter(([, state]) => state.parentSessionID === data.sessionID);
      const match = parentCalls.find(([, state]) => state.childID === childID);
      if (match) return accept(...match, payload);

      // OpenCode can deliver the result before the tool hook returns the child ID.
      for (const [, state] of parentCalls) {
        if (!state.childID) state.earlyResults.set(childID, payload);
      }
    },
    size() {
      return pending.size;
    },
  };
}

export { AUDIT_EVENT_TYPES };
