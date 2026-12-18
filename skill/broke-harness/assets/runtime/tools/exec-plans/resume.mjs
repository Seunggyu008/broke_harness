import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { assertSafeRepoPath, computeChangeFingerprint, planChanges } from '../harness/change-state.mjs';
import { history } from '../harness/execution.mjs';
import { checkCurrent } from '../harness/evidence.mjs';
import { fixStatus } from '../harness/fix-budget.mjs';
import { checkProof, manualChecks, regressionProof, workflow } from '../harness/proof.mjs';
import { validateCompletionArtifacts, validatePassingHarness } from './complete-plan.mjs';

async function optional(root, file) {
  try { return JSON.parse(await readFile(await assertSafeRepoPath(root, file), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    if (error instanceof SyntaxError) throw new Error('Malformed JSON in ' + file);
    throw error;
  }
}

// This is advice for the next agent turn. Only complete-plan may archive work.
export async function resolveResumeState(root, state, planText) {
  const { executionId, planPath, headRevision, harnessContract: contract } = state;
  const route = workflow(contract);
  const status = {
    status: 'in-progress', executionId, verification: 'unchecked',
    audit: route.audit ? 'required' : 'not-required',
    externalReview: route.externalReview ? 'required' : 'not-required',
    implementationChanged: null,
  };
  const next = (nextAction, reason) => ({ ...status, nextAction, reason });
  const read = file => optional(root, file);
  try {
    const events = await history(root, state);
    const decision = events.findLast(e => ['paused','continued'].includes(e.kind));
    if (decision?.kind === 'paused')
      return next('owner-direction', 'An owner decision is pending. Confirm direction before continuing.');
    const review = events.findLast(e => ['waiting','returned','disputed','review-closed'].includes(e.kind));
    const lastAudit = events.findLast(e => e.kind === 'audit');
    if (review?.kind === 'disputed' || lastAudit?.feedbackPoints > lastAudit?.confirmedPoints) {
      status.externalReview = 'disputed';
      return next('resolve-feedback', 'Get owner direction and reassess disputed feedback before edits.');
    }
    if (review?.kind === 'returned' && events.lastIndexOf(review) > events.lastIndexOf(lastAudit)) {
      status.externalReview = 'returned';
      return next('assess-feedback', 'Inspect the feedback and confirm any missing details before edits.');
    }
    const files = await planChanges(root, state);
    if (route.reproduce) {
      try { await regressionProof(root, state, contract, []); }
      catch (error) {
        const tests = new Set(Object.values(contract.regression).flatMap(r => r.testPaths ?? []));
        const beforeEdits = files.every(file => file === planPath || tests.has(file));
        return next(beforeEdits && error.message.startsWith('Missing regression proof') ?
          'reproduce' : 'reconcile-proof', error.message);
      }
    }

    const report = await read('.tmp/harness-report.json');
    if (!report || report.planPath !== planPath || report.executionId !== executionId) {
      status.verification = 'missing';
      return next('inspect-implementation', 'Inspect remaining work and verify when ready. No matching local report.');
    }
    const fingerprint = await computeChangeFingerprint(root, files);
    status.implementationChanged = fingerprint !== report.changeFingerprint;
    status.verification = 'stale';
    if (status.implementationChanged || report.headRevision !== headRevision ||
        report.ci !== false || report.baseRef !== null || report.planStatus !== 'in-progress' ||
        !isDeepStrictEqual(contract, report.harnessContract) ||
        !isDeepStrictEqual(state.acceptanceCriteria, report.acceptanceCriteria))
      return next('verify', 'The report does not cover the current local changes or baseline.');

    let latest;
    try { latest = await checkCurrent(root, state, report); }
    catch (error) { return next('verify', error.message); }
    status.verificationId = report.verificationId;
    const correction = async () => {
      const { used, reserved } = await fixStatus(root, state, report, events);
      const config = state.configurationHash ? await read('broke-harness.config.json') : undefined;
      const limit = config?.policy?.maxCombinedFixAttempts ?? 8;
      status.fixAttempts = used;
      status.fixLimit = limit;
      if (reserved) return next('resume-fix', 'Inspect the existing reservation. Do not spend another attempt on this run.');
      if (used >= limit) return next('owner-direction', 'Combined fix budget exhausted.');
      return next('fix', 'Reserve a correction through the approved route. Progress and repeat-failure checks apply.');
    };
    if (report.status === 'FAIL') {
      status.verification = 'failed';
      if (report.issues.length || report.scope.hasDivergence || !report.verification.some(v => v.status === 'FAIL'))
        return next('resolve-verification-issues', 'Inspect blocking issues in the harness report before corrections.');
      return await correction();
    }
    if (report.status !== 'PASS') return next('verify', 'Unknown report status.');
    validatePassingHarness(report);
    await checkProof(root, state, report);
    status.verification = 'passed';

    const saved = await read('.tmp/audit-result.json');
    const related = saved?.planPath === planPath && saved.harnessChangeFingerprint === fingerprint;
    const current = related && saved.verificationId === report.verificationId;
    const reviewState = await read('.tmp/broke-review-state.json');
    const delegated = reviewState?.verificationId === report.verificationId && reviewState.fingerprint === fingerprint;
    let audit, observations;
    if (latest.auditDigest) {
      // OpenCode keeps non-clean findings in the review state. A clean receipt
      // must still be persisted by the caller before completion.
      audit = delegated ? reviewState.audit : saved;
      if (!audit) return next('recover-audit', 'Recover the latest recorded result or repeat the independent audit.');
      try { await checkCurrent(root, state, report, audit); }
      catch (error) { return next('recover-audit', error.message); }
      if (!['feedbackAssessment','mustFix','shouldFix'].every(key => Array.isArray(audit[key])))
        return next('recover-audit', 'The audit is missing required evidence arrays.');
      status.audit = audit.outcome;
      status.auditId = audit.auditId;
      if (audit.feedbackAssessment.some(point => point?.assessment !== 'confirmed')) {
        status.externalReview = 'disputed';
        return next('resolve-feedback', 'Reassess disputed feedback with the owner.');
      }
      if (audit.outcome === 'blocked') return next('resolve-audit-blocker', 'Inspect the independent audit prerequisites.');
      if (audit.outcome === 'fixable' && (audit.mustFix.length || audit.shouldFix.length))
        return await correction();
      if (audit.outcome !== 'clean') return next('recover-audit', 'Invalid audit outcome or missing findings.');
      if (delegated) {
        const receipt = await read('.tmp/broke-audit-receipt.json');
        if (!receipt?.taskID || receipt.taskID !== reviewState.taskID || receipt.auditJSON !== JSON.stringify(audit))
          return next('recover-audit', 'The OpenCode receipt is missing or inconsistent.');
        if (receipt.auditJSON !== JSON.stringify(saved))
          return next('persist-audit', 'Persist the exact auditJSON from the OpenCode receipt.');
      }
    } else if (current) {
      status.audit = 'unrecorded';
      return saved.auditId !== undefined || saved.sequence !== undefined ? next('recover-audit', 'Audit record mismatch.') :
        next('record-audit', 'Confirm independent provenance before recording the portable result.');
    } else if (route.audit || related || delegated || lastAudit) {
      status.audit = 'required';
      return next('audit', 'Obtain an independent audit for this verification.');
    } else if (manualChecks(contract).length) {
      observations = await read('.tmp/observations.json');
    }

    try {
      validateCompletionArtifacts({ planPath, planText, currentHeadRevision: headRevision,
        currentChangeFingerprint: fingerprint, harnessReport: report, auditResult: audit, observations });
    } catch (error) {
      if (!audit && manualChecks(contract).length) return next('collect-observations', error.message);
      return next('inspect-evidence', error.message);
    }
    if (review?.verificationId === report.verificationId && review.sequence === latest.sequence) {
      status.externalReview = review.kind === 'review-closed' ? 'closed' : review.kind;
      if (review.kind === 'returned') status.externalReview = 'required';
    } else if (review) status.externalReview = 'required';
    if (['required','waiting'].includes(status.externalReview))
      return next('wait-for-external-review', 'Share current evidence and wait for explicit review closure.');
    return next('request-completion-approval', 'Present evidence and a proposed commit message. Wait for explicit approval.');
  } catch (error) {
    return next('inspect-evidence', error.message);
  }
}
