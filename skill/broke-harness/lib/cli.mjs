export function argumentsFor(argv, allowed) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!allowed.includes(key) || key in result) throw new Error(`Unknown or duplicate option: ${key}`);
    if (['--dry-run','--tests','--runtime-check','--summary'].includes(key)) result[key] = true;
    else {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${key} requires a value`);
      result[key] = argv[++i];
    }
  }
  return result;
}
// Render only after calculating the complete preview and its content-bound approval.
export function previewView(plan, args) {
  if (args['--summary'] && args['--diff']) throw new Error('Choose either --summary or --diff <path>');
  if (args['--diff']) {
    const op = plan.operations.find(o => o.path === args['--diff']);
    if (!op) throw new Error('No matching preview path');
    return { root: plan.root, approval: plan.approval, conflicts: plan.conflicts, path: op.path, action: op.action, diff: op.diff };
  }
  if (!args['--summary']) return plan;
  const actions = {};
  for (const { action, path } of plan.operations) (actions[action] ??= []).push(path);
  const counts = Object.fromEntries(Object.entries(actions).map(([name, files]) => [name, files.length]));
  delete actions.skip;
  const { root, runtime, bootstrap, conflicts, warnings, approval } = plan;
  return { root, runtime, bootstrap, conflicts, counts, actions, warnings, approval };
}

export async function cli(action) {
  try { await action(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
