import { mkdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { assertSafeRepoPath, computeChangeFingerprint, planChanges, getHeadRevision } from './change-state.mjs';
import { executionKey } from './execution.mjs';

const text = s => typeof s === 'string' && Boolean(s.trim()) && !/^(todo|tbd|n\/a|<.*>)$/i.test(s.trim());
const object = o => o && typeof o === 'object' && !Array.isArray(o);
const automated = contract => Object.entries(contract.regression ?? {}).filter(([, r]) => r.test);
const proofPath = state => '.tmp/harness/proofs/' + executionKey(state) + '.json';

// Derive decisions from the pinned contract, never from mutable report labels.
export function workflow(contract) {
  const { risk } = contract;
  const light = risk?.level === 'light';
  const strict = !risk || risk.level === 'critical';
  return {
    verification: light ? 'focused' : 'full',
    reproduce: automated(contract).length > 0,
    audit: !light || risk.audit === true,
    fixer: light ? 'implementer' : strict ? 'separate' : 'audit-findings',
    externalReview: strict || risk.externalReview === true,
  };
}

export function manualChecks({ coverage, regression }) {
  return Object.keys(coverage).filter(id => !coverage[id].test ||
    (regression?.[id] && !regression[id].test));
}

export function validateObservations(report, observations) {
  const ids = manualChecks(report.harnessContract);
  if (!ids.length) return;
  if (observations?.harnessGeneratedAt !== report.generatedAt ||
      observations?.harnessChangeFingerprint !== report.changeFingerprint ||
      ids.some(id => !text(observations.evidence?.[id]))) {
    throw new Error('Current manual observations required in .tmp/observations.json for ' + ids.join(', '));
  }
}

export function validateExecution(contract, staticOnly, matchesAny) {
  const { risk, regression, coverage, verify } = contract;
  if (risk !== undefined) {
    if (!object(risk) || !['light','standard','critical'].includes(risk.level) || !text(risk.reason))
      throw new Error('Risk requires light, standard or critical and a reason');
    for (const field of ['audit', 'externalReview']) {
      if (risk[field] !== undefined && risk[field] !== true)
        throw new Error('Optional risk.' + field + ' must be true when supplied');
    }
    if (risk.level === 'critical') {
      const test = risk.test;
      if (!text(risk.check) || (test !== undefined && (!Number.isInteger(test) || !verify[test-1] || staticOnly(verify[test-1]))))
        throw new Error('Critical risk requires a concrete boundary or integration check and a valid behavioral test when automated');
    }
  }
  if (regression === undefined) return;
  if (!object(regression) || !Object.keys(regression).length) throw new Error('Expected regression entries keyed by AC ID');
  for (const [id, rule] of Object.entries(regression)) {
    if (!Object.hasOwn(coverage, id) || !object(rule)) throw new Error('Unknown regression criterion ' + id);
    if (!Object.hasOwn(rule, 'test')) {
      if (Object.keys(rule).length !== 2 || !text(rule.reason) || !text(rule.check))
        throw new Error(id + ' needs a regression test or a specific reason and alternative check');
      continue;
    }
    if (Object.keys(rule).length !== 4 || !Number.isInteger(rule.test) || rule.test !== coverage[id].test ||
        !text(rule.expectedFailure) || !text(rule.expectedPass) || rule.expectedFailure === rule.expectedPass ||
        !Array.isArray(rule.testPaths) || !rule.testPaths.length ||
        rule.testPaths.some(p => !text(p) || /[\\:*?\x00-\x1f]/.test(p) ||
          p.split('/').some(part => !part || part === '.' || part === '..') ||
          /^(\.git|\.tmp|\.broke-harness|docs\/exec-plans|tools\/(harness|exec-plans))(\/|$)/i.test(p) ||
          !matchesAny(p, contract.allowedPaths)))
      throw new Error(id + ' regression needs the mapped test, literal scoped testPaths and distinct expectedFailure and expectedPass text');
  }
}

async function testFingerprint(root, paths) {
  for (const file of paths) {
    if (!(await lstat(await assertSafeRepoPath(root, file))).isFile()) throw new Error('Regression requires regular test files');
  }
  return computeChangeFingerprint(root, paths);
}

async function logEvidence(root, result, marker) {
  const files = [result.stdoutPath, result.stderrPath];
  if (files.some(p => typeof p !== 'string' || !/^\.tmp\/harness\/[\w-]+\/verification-\d+\.(stdout|stderr)\.log$/.test(p)))
    throw new Error('Invalid verification log path');
  const logs = await Promise.all(files.map(async file => readFile(await assertSafeRepoPath(root,file), 'utf8')));
  if (result.exitCode !== 0 && logs.some(log => /(?:^|\n)(?:SyntaxError:|Error: Cannot find (?:module|package)|Error \[ERR_MODULE_NOT_FOUND\]|.*: command not found|.*is not recognized as an internal or external command)/i.test(log)))
    throw new Error('Regression reproduction encountered a setup or syntax failure');
  if (!logs.some(log => log.includes(marker))) throw new Error('Regression output lacks expected evidence: ' + marker);
  return computeChangeFingerprint(root, files);
}

export async function reproduce(root, state, diagnosticDir, runVerification) {
  if (!state || !automated(state.harnessContract).length) throw new Error('Start an approved plan with automated regression coverage first');
  const rules = automated(state.harnessContract);
  const paths = new Set(rules.flatMap(([,rule]) => rule.testPaths));
  const changed = await planChanges(root, state);
  if (changed.some(p => p !== state.planPath && !paths.has(p)))
    throw new Error('Reproduce before implementation. Only approved test files may differ from the baseline.');
  const before = await computeChangeFingerprint(root, changed);
  const proof = { execution: executionKey(state), head: state.implementationBase ?? state.headRevision, cases: {} };
  const results = new Map();
  for (const [id, rule] of rules.sort((a,b) => a[1].test - b[1].test)) {
    const testHash = await testFingerprint(root, rule.testPaths);
    const command = state.harnessContract.verify[rule.test - 1];
    if (!results.has(rule.test)) results.set(rule.test, await runVerification(command, rule.test, diagnosticDir));
    const result = results.get(rule.test);
    if (result.status !== 'FAIL' || result.exitCode !== 1) throw new Error(id + ' expected an assertion failure (exit 1) on the original implementation');
    const logs = await logEvidence(root, result, rule.expectedFailure);
    proof.cases[id] = { testHash, logs, test: rule.test, exitCode: result.exitCode, stdoutPath: result.stdoutPath, stderrPath: result.stderrPath };
  }
  if (await computeChangeFingerprint(root, await planChanges(root, state)) !== before || await getHeadRevision(root) !== state.headRevision)
    throw new Error('Reproduction mutated the worktree or HEAD');
  await mkdir(await assertSafeRepoPath(root, '.tmp/harness/proofs'), { recursive: true });
  await writeFile(await assertSafeRepoPath(root, proofPath(state)), JSON.stringify(proof, null, 2) + '\n');
  return proof;
}

export async function regressionProof(root, state, contract, verification) {
  if (!automated(contract).length) return;
  if (!state) throw new Error('Regression proof requires a pinned execution');
  const file = await assertSafeRepoPath(root, proofPath(state));
  const proof = JSON.parse(await readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error('Missing regression proof. Run --reproduce before implementation.');
    throw error;
  }));
  if (proof.execution !== executionKey(state) || proof.head !== (state.implementationBase ?? state.headRevision)) throw new Error('Stale regression baseline');
  for (const [id, rule] of automated(contract)) {
    const red = proof.cases[id];
    if (red?.test !== rule.test || red.exitCode !== 1 || red.testHash !== await testFingerprint(root, rule.testPaths) ||
        red.logs !== await logEvidence(root, red, rule.expectedFailure)) throw new Error('Stale regression evidence for ' + id);
    const green = verification[rule.test-1];
    if (green?.status === 'PASS') red.passingLogs = await logEvidence(root, green, rule.expectedPass);
  }
  return proof;
}

export async function checkProof(root, state, report) {
  const expected = await regressionProof(root, state, report.harnessContract, report.verification);
  if (!isDeepStrictEqual(expected, report.regressionProof)) throw new Error('Regression proof does not match the passing report');
}

export function validateReview(report, audit) {
  const { risk, regression } = report.harnessContract;
  if (risk && risk.level !== 'light' && !text(audit.riskEvidence))
    throw new Error('Document the boundary or critical risk check in riskEvidence');
  if (risk?.level === 'critical' && risk.test !== undefined && audit.riskTest !== risk.test)
    throw new Error('Critical audit riskTest must match the required behavioral check');
  for (const [id, rule] of Object.entries(regression ?? {})) {
    if (rule.test && !report.regressionProof?.cases?.[id]?.passingLogs) throw new Error('Missing regression proof for ' + id);
    if (!text(audit.regressionEvidence?.[id])) throw new Error('Missing independent regressionEvidence for ' + id);
  }
}
