import { open, readFile, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { assertSafeRepoPath } from './change-state.mjs';
import { history, record } from './execution.mjs';

const standard = 5;
const maximum = 8;

// Compare the evidence that prompted each delegation. Never copy diagnostic output into history.
function snapshot(report, audit) {
  if (report.status === 'PASS' && audit?.outcome === 'fixable' && audit.findings.length > 0 &&
      audit.feedbackPoints === audit.confirmedPoints) {
    return { kind: 'audit', findings: [...audit.findings].sort(), mustFix: audit.mustFix, digest: audit.evidenceDigest };
  }
  const failed = report.verification.flatMap((v, i) => v.status === 'FAIL' ? [i + 1] : []);
  if (report.status !== 'FAIL' || !failed.length) throw new Error('Fix requires failed verification or confirmed audit findings');
  const diagnostics = failed.map(i => {
    const v = report.verification[i - 1];
    return [v.exitCode, v.stdoutExcerpt, v.stderrExcerpt];
  });
  return { kind: 'verification', failed, digest: createHash('sha256').update(JSON.stringify(diagnostics)).digest('hex') };
}

const signature = s => JSON.stringify(s?.failed ?? s?.findings);

export function checkBudget(fixes, event, current, limit = maximum, used = fixes.length) {
  if (!Number.isInteger(limit) || limit < standard || limit > maximum) throw new Error('Invalid fix limit, expected 5 through 8');
  if (used >= limit) throw new Error(`All ${limit} combined fix attempts exhausted; owner direction required`);
  if (fixes.some(f => f.verificationId === event.verificationId)) throw new Error('Already recorded a fix for this verification. Rerun the harness.');
  const last = fixes.at(-1);
  const before = last?.baseline;
  const repeated = before && signature(before) === signature(current);
  const stalled = repeated && signature(fixes.at(-2)?.baseline) === signature(current);
  const recurring = !repeated && fixes.some(f => signature(f.baseline) === signature(current));
  if (recurring) throw new Error('Recurring regression. Stop and report the returning failures or findings.');
  if (stalled && event.resumed) throw new Error('Repeated failure after two attempts. Use a fresh fixer with new evidence.');
  let reason;
  if (before && last.fingerprint !== event.fingerprint) {
    if (before.failed && current.findings) reason = 'verification passed';
    else if (current.failed && current.failed.length < before.failed?.length &&
        current.failed.every(id => before.failed.includes(id))) reason = 'fewer failed commands';
    else if (current.findings && current.findings.length < before.findings?.length &&
        current.mustFix <= before.mustFix) reason = 'fewer audit findings';
    else if (repeated && before.digest && current.digest && current.digest !== before.digest &&
        (!current.findings || current.mustFix <= before.mustFix) && !event.resumed &&
        event.diagnosisEvidence && !fixes.some(f => f.hypothesis === event.hypothesis ||
          f.diagnosisEvidence === event.diagnosisEvidence || f.baseline?.digest === current.digest))
      reason = 'new diagnosis with changed ' + current.kind + ' evidence';
  }
  if (stalled && !reason) throw new Error('Repeated failure after two attempts without new evidence. Stop and report it.');
  if (used >= standard) {
    if (fixes.length !== used || !reason) throw new Error('Additional fix requires measurable progress since the last attempt.');
    event.extensionReason = reason;
  }
  event.attempt = used + 1;
  event.baseline = current;
}

// Resume inspects the same counter and reservations without spending an attempt.
export async function fixStatus(root, state, report, events) {
  const file = await assertSafeRepoPath(root, '.tmp/broke-fix-attempts.json');
  let saved;
  try { saved = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  events ??= await history(root, state);
  const fixes = events.filter(e => e.kind === 'fix');
  const audit = events.findLast(e => e.kind === 'audit' && e.verificationId === report.verificationId && e.fingerprint === report.changeFingerprint);
  const { planPath, headRevision: head, executionId } = state;
  const same = saved?.planPath === planPath && saved.head === head && (!saved.executionId || saved.executionId === executionId);
  const used = Math.max(fixes.length, same ? saved.attempts : 0);
  if (!Number.isSafeInteger(used)) throw new Error('Invalid saved fix count');
  const reserved = (same && saved.verificationId === report.verificationId) ||
    fixes.some(f => f.verificationId === report.verificationId);
  return { fixes, audit, reserved, used };
}

export async function reserveFix(root, state, report, event, policy) {
  if (!report.verificationId || report.executionId !== state.executionId || report.ci || report.baseRef || report.issues.length || report.scope.hasDivergence)
    throw new Error('Fix requires current local verification without blocking issues');
  const lockPath = await assertSafeRepoPath(root, '.tmp/broke-fix.lock');
  const lock = await open(lockPath, 'wx').catch(() => { throw new Error('Concurrent fix delegation or stale lock; stop for owner inspection'); });
  try {
    const file = await assertSafeRepoPath(root, '.tmp/broke-fix-attempts.json');
    const { fixes, audit, reserved, used } = await fixStatus(root, state, report);
    const { planPath, headRevision: head, executionId } = state;
    if (reserved) throw new Error('Already recorded a fix for this verification. Rerun the harness.');
    checkBudget(fixes, event, snapshot(report, audit), policy?.maxCombinedFixAttempts, used);
    await writeFile(file, JSON.stringify({ planPath, head, executionId, attempts: event.attempt, verificationId: report.verificationId }));
    await record(root, state, event);
    return { attempt: event.attempt, extensionReason: event.extensionReason };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
