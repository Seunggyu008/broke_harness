#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { runProcess, planChanges, getChangedFiles, getHeadRevision, assertSafeRepoPath } from "../harness/change-state.mjs";
import {
  matchesGlob,
  parseAcceptanceCriteria,
  parseHarnessContract,
  parsePlanStatus,
  validateContract,
  validateCoverage,
} from "../harness/run.mjs";
import { checkPlanState, writePlanState } from "./plan-state.mjs";
import { checkPlanBranch, planBranchName, startPlanBranch } from "./plan-branch.mjs";

import { workflow } from '../harness/proof.mjs';
import { resolveResumeState } from './resume.mjs';
import { record } from '../harness/execution.mjs';

const EXECUTABLE_STATUSES = new Set(["approved", "in-progress"]);
const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "..", "..");

async function main() {
  const planArg = process.argv[2];
  const resumeWip = process.argv.length === 4 && process.argv[3] === '--resume-wip';
  if (!planArg || (!resumeWip && process.argv.length !== 3)) {
    throw new Error("Usage: node tools/exec-plans/start-plan.mjs <plan-path> [--resume-wip]");
  }

  const { absolutePath, relativePath } = resolveRepoPath(planArg);
  const prefix = "docs/exec-plans/active/";
  if (
    !relativePath.startsWith(prefix) ||
    !relativePath.endsWith(".md") ||
    relativePath.slice(prefix.length).includes("/")
  ) {
    throw new Error(`Plan must be a direct Markdown child of ${prefix}: ${relativePath}`);
  }

  const planText = await readFile(await assertSafeRepoPath(repoRoot, relativePath), "utf8");
  const currentStatus = parsePlanStatus(planText);
  if (!EXECUTABLE_STATUSES.has(currentStatus)) {
    throw new Error(
      `Plan ${relativePath} must be executable before implementation. Allowed statuses: ${Array.from(EXECUTABLE_STATUSES).join(", ")}.`,
    );
  }

  if (resumeWip && currentStatus !== 'in-progress') throw new Error('WIP resume requires an in-progress plan');
  const contract = parseHarnessContract(planText);
  validateContract(contract, relativePath);
  const criteria = parseAcceptanceCriteria(planText);
  validateCoverage(contract, criteria);
  console.log('Approved workflow:', JSON.stringify(workflow(contract)));
  const changedFiles = (await getChangedFiles(repoRoot)).filter((file) => file !== relativePath);
  const forbidden = currentStatus === "approved"
    ? changedFiles
    : changedFiles.filter(
        (file) => !contract.allowedPaths.some((pattern) => matchesGlob(file, pattern)),
      );
  if (forbidden.length > 0) {
    throw new Error(`${currentStatus === "approved" ? "Starting requires a clean worktree" : "Resuming rejects changes outside the approved scope"}: ${forbidden.join(", ")}`);
  }
  const headRevision = await getHeadRevision(repoRoot);
  if (currentStatus === "in-progress") {
    let state = await checkPlanState(repoRoot, relativePath, headRevision, contract, criteria, resumeWip);
    const marker = readMarker(planText, relativePath, contract, criteria);
    if (state && state.planBranch !== marker?.planBranch)
      throw new Error('Plan branch changed since starting. Restore the original start record.');
    if (!state) await checkPlanBranch(repoRoot, marker?.planBranch);
    if (marker?.planBranch) console.log(`Plan branch: ${marker.planBranch}. Approved completion will push it and develop-agent to origin.`);
    if (!state || state.headRevision !== headRevision) {
      const base = await checkpointBase(relativePath, headRevision, contract, criteria, marker);
      if (state || resumeWip) {
        if (!base || (state && base !== (state.implementationBase ?? state.headRevision)))
          throw new Error('WIP history does not match the original plan baseline.');
        if (state) await runProcess('git', ['merge-base', '--is-ancestor', state.headRevision, headRevision], repoRoot);
      }
      if (base) {
        const files = await planChanges(repoRoot, { implementationBase: base });
        const outside = files.filter(file => file !== relativePath && !contract.allowedPaths.some(p => matchesGlob(file, p)));
        if (outside.length) throw new Error('WIP changes outside the approved scope: ' + outside.join(', '));
        console.log('Resuming committed work from ' + base + '. Review the full diff and refresh local evidence.');
      }
      state = await writePlanState(repoRoot, relativePath, headRevision, contract, criteria, base, state ?? marker);
    }
    const resume = await resolveResumeState(repoRoot, state, planText);
    await record(repoRoot, state, { kind: 'resumed', nextAction: resume.nextAction });
    console.log(`Plan resumed: ${relativePath}; ${changedFiles.length} scoped pending files.`);
    console.log('Resume state:', JSON.stringify(resume));
    return;
  }

  // A re-approved plan gets a new execution identity.
  const updatedText = planText.replace(/^<!-- broke-start .* -->\r?$/gm, "").replace(
    /^(- Status:\s*`)[^`]+(`\s*)$/m,
    "$1in-progress$2",
  );

  const planBranch = await startPlanBranch(repoRoot, relativePath, planText, headRevision);
  const state = await writePlanState(repoRoot, relativePath, headRevision, contract, criteria, undefined, { planBranch });
  const marker = [headRevision, state.executionId, state.startedAt, contractHash(relativePath, contract, criteria, planBranch)];
  if (planBranch) marker.push(planBranch);
  await writeFile(absolutePath, updatedText.trimEnd() + "\n\n<!-- broke-start " + marker.join(" ") + " -->\n", "utf8");
  await record(repoRoot, state, { kind: 'started' });
  console.log(`Plan status updated: approved -> in-progress (${relativePath})`);
}

function contractHash(file, contract, criteria, planBranch) {
  const fields = [file, contract, criteria];
  if (planBranch) fields.push(planBranch);
  const canonical = JSON.stringify(fields, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(canonical).digest('hex');
}

function readMarker(text, file, contract, criteria) {
  const markers = text.split(/\r?\n/).filter(line => line.startsWith('<!-- broke-start '));
  if (!markers.length) return;
  const match = markers[0].match(/^<!-- broke-start ([a-f0-9]{40}|[a-f0-9]{64}) ([a-f0-9-]{36}) (\S+) ([a-f0-9]{64})(?: (\S+))? -->$/);
  if (markers.length !== 1 || !match || !Number.isFinite(Date.parse(match[3])) ||
      match[4] !== contractHash(file, contract, criteria, match[5]) ||
      (match[5] && match[5] !== planBranchName(file, text)))
    throw new Error('Invalid plan start record or changed contract or acceptance criteria.');
  return { base: match[1], executionId: match[2], startedAt: match[3], planBranch: match[5] };
}

// Walk the uninterrupted in-progress history. A plan may have been untracked at start.
async function checkpointBase(file, head, contract, criteria, marker) {
  const git = async (...args) => (await runProcess('git', ['--literal-pathspecs', ...args], repoRoot)).stdout;
  let revision = head;
  let base;
  while ((await git('ls-tree', '-z', revision, '--', file)).length) {
    const text = await git('show', revision + ':' + file);
    const status = parsePlanStatus(text);
    if (status !== 'in-progress' && !base) break;
    if (status === 'in-progress' && !isDeepStrictEqual(marker, readMarker(text, file, contract, criteria)))
      throw new Error('WIP start record changed. Reconcile the original plan.');
    if ((status === 'in-progress' || status === 'approved') &&
        (!isDeepStrictEqual(parseHarnessContract(text), contract) ||
         !isDeepStrictEqual(parseAcceptanceCriteria(text), criteria)))
      throw new Error('WIP contract or acceptance criteria changed. Reconcile the approved plan.');
    if (status !== 'in-progress') break;
    const commit = (await git('log', '-1', '--first-parent', '--format=%P', revision, '--', file)).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
      throw new Error('Cannot determine WIP baseline. Fetch full history and reconcile merge commits.');
    base = revision = commit;
  }
  if (marker && marker.base !== (base ?? head))
    throw new Error('WIP history does not match the pinned starting revision. Fetch the original history.');
  if (base && (await git('diff', '--name-only', base, '--', 'broke-harness.config.json')).trim())
    throw new Error('Harness configuration changed since starting.');
  return base;
}

function resolveRepoPath(targetPath) {
  const absolutePath = path.resolve(repoRoot, targetPath);
  const relativePath = normalizePath(path.relative(repoRoot, absolutePath));

  if (!relativePath || relativePath.startsWith("../")) {
    throw new Error(`Path must stay within the repository: ${targetPath}`);
  }

  return { absolutePath, relativePath };
}

function normalizePath(value) {
  return value.replace(/\\/g, "/");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
