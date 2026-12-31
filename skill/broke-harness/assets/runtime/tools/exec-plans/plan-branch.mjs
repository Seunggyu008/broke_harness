import path from 'node:path';
import { getChangedFiles, getHeadRevision, runProcess } from '../harness/change-state.mjs';

const central = 'develop-agent';
const git = async (root, ...args) => (await runProcess('git', args, root)).stdout.trim();

export function planBranchName(file, text) {
  const types = [...text.matchAll(/^- Type:[ \t]*`?([a-z]+)`?[ \t]*\r?$/gmi)];
  const type = types[0]?.[1].toLowerCase();
  if (types.length !== 1 || !['feature', 'fix', 'refactor'].includes(type))
    throw new Error('Plans starting on develop-agent need one Type of feature, fix or refactor.');
  const slug = path.posix.basename(file, '.md').replace(/^\d{4}-\d{2}-\d{2}(?:[-_ ]+|$)/, '')
    .normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  if (!slug) throw new Error('Give the plan file a name after the date.');
  return type + '/' + slug;
}

export async function startPlanBranch(root, file, text, head) {
  if (await git(root, 'branch', '--show-current') !== central) return;
  if (await git(root, 'rev-parse', '--show-prefix'))
    throw new Error('Start develop-agent plans at the Git repository root.');
  const branch = planBranchName(file, text);
  if (await git(root, 'branch', '--list', '--remotes', 'origin/' + branch))
    throw new Error('Plan branch already exists on origin. Choose a unique plan name.');
  await git(root, 'switch', '--no-track', '-c', branch, head);
  console.log(`Started ${branch} from ${central}. Approved completion will push both branches to origin.`);
  return branch;
}

export async function checkPlanBranch(root, branch) {
  if (branch && await git(root, 'branch', '--show-current') !== branch)
    throw new Error(`This plan belongs to ${branch}. Switch back to that branch before continuing.`);
}

async function checkCentral(root, base) {
  if (await git(root, 'rev-parse', '--verify', 'refs/heads/' + central) !== base)
    throw new Error('Local develop-agent moved since plan start. Reconcile the baseline before merging.');
}

// Catch missing remotes, collisions and stale bases while the plan is still active.
export async function checkPublication(root, state, text) {
  const branch = state.planBranch;
  if (branch !== planBranchName(state.planPath, text))
    throw new Error('Plan type changed since starting. Reconcile the plan branch.');
  const base = state.implementationBase ?? state.headRevision;
  await checkCentral(root, base);
  const refs = await git(root, 'ls-remote', '--heads', 'origin', 'refs/heads/' + central, 'refs/heads/' + branch);
  for (const line of refs.split('\n')) {
    const [id, ref] = line.split('\t');
    if (ref === 'refs/heads/' + central && id !== base)
      throw new Error('origin/develop-agent differs from the plan baseline. Reconcile before completing.');
    if (ref === 'refs/heads/' + branch) {
      if (!state.implementationBase || id === base)
        throw new Error(`Plan branch origin/${branch} already exists. Reconcile before completing.`);
      // Only a checkpoint in this plan's validated WIP history may already be published.
      await git(root, 'merge-base', '--is-ancestor', base, id);
      await git(root, 'merge-base', '--is-ancestor', id, state.headRevision);
    }
  }
}

export async function publishPlan(root, state, revision) {
  const branch = state.planBranch;
  const base = state.implementationBase ?? state.headRevision;
  const push = name => git(root, 'push', '--no-follow-tags', 'origin', revision + ':refs/heads/' + name);
  let step = 'push ' + branch;
  try {
    await checkPlanBranch(root, branch);
    if (await getHeadRevision(root) !== revision || (await getChangedFiles(root)).length)
      throw new Error('Expected a clean checkout at the completed commit.');
    await push(branch);
    step = 'merge ' + branch + ' into ' + central;
    await checkCentral(root, base);
    await git(root, 'switch', '--no-guess', central);
    await checkPlanBranch(root, central);
    await checkCentral(root, base);
    await git(root, 'merge', '--ff-only', revision);
    step = 'push ' + central;
    if (await getHeadRevision(root) !== revision) throw new Error('Unexpected merge result.');
    await push(central);
    console.log(`Pushed ${branch}, merged into ${central} and pushed ${central} to origin. Now on ${central}.`);
  } catch (error) {
    throw new Error(`Plan archived and committed as ${revision} on ${branch}. Failed to ${step}. ${error.message} Inspect both branches and resume publication without rerunning completion.`);
  }
}
