import { appendFile, readFile, readdir, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { assertSafeRepoPath } from './change-state.mjs';

const directory = '.tmp/harness/executions';
const digest = value => createHash('sha256').update(value).digest('hex');

export function executionKey(state) {
  return digest(JSON.stringify([state.planPath, state.implementationBase ?? state.headRevision, state.startedAt, state.executionId]));
}

export async function record(root, state, event) {
  try { await append(root, state, event); }
  catch (error) { console.warn('Execution metrics unavailable:', error.message); }
}

export async function recordAudit(root, state, report, audit) {
  if (!state) return;
  try {
    const event = auditEvent(report, audit);
    const latest = (await history(root, state)).findLast(e => e.kind === 'audit');
    if (latest?.verificationId !== event.verificationId || latest?.auditId !== event.auditId) await append(root, state, event);
  } catch (error) { console.warn('Audit metrics unavailable:', error.message); }
}

// Review and owner decisions must be durable before the agent leaves a session.
export async function recordDecision(root, state, event) {
  await append(root, state, event);
}

async function append(root, state, event) {
  if (!state) return;
  await mkdir(await assertSafeRepoPath(root, directory), { recursive: true });
  const target = await assertSafeRepoPath(root, directory + '/' + executionKey(state) + '.jsonl');
  const entry = {
    executionId: state.executionId, plan: state.planPath, head: state.headRevision, startedAt: state.startedAt,
    risk: state.harnessContract.risk?.level ?? 'standard', at: new Date().toISOString(), ...event,
  };
  await appendFile(target, JSON.stringify(entry) + '\n');
}

// No command text, output excerpts, prompts or reviewer feedback in the journal.
export function verificationEvent(report) {
  return {
    kind: 'verification', sequence: report.sequence, status: report.status, verificationId: report.verificationId, generatedAt: report.generatedAt,
    fingerprint: report.changeFingerprint, issueCount: report.issues.length,
    wallMs: report.verificationWallMs,
    retryMs: report.retry?.reduce((total, result) => total + result.durationMs, 0),
    commands: report.verification.map(({ status, durationMs, exitCode, stdoutPath, stderrPath }, i) =>
      ({ test: i + 1, status, durationMs, exitCode, stdoutPath, stderrPath })),
  };
}

export function auditEvent(report, audit) {
  const findings = [...audit.mustFix, ...audit.shouldFix];
  // Ignore reordered findings and new task IDs or timestamps when comparing evidence.
  const explanations = findings.map(f => f.explanation?.trim()).filter(Boolean).sort();
  return {
    kind: 'audit', sequence: audit.sequence, verificationId: report.verificationId, generatedAt: report.generatedAt, fingerprint: report.changeFingerprint,
    evidenceDigest: explanations.length ? digest(JSON.stringify(explanations)) : undefined,
    outcome: audit.outcome, feedbackPoints: audit.feedbackAssessment.length,
    confirmedPoints: audit.feedbackAssessment.filter(p => p.assessment === 'confirmed').length,
    mustFix: audit.mustFix.length, shouldFix: audit.shouldFix.length,
    findings: findings.map(f => /^[A-Za-z0-9_.-]{1,40}$/.test(f.id ?? '') ? f.id : 'unlabelled'), auditId: audit.auditId,
  };
}

export function fixEvent(report, notes, resumed) {
  const event = { kind: 'fix', verificationId: report.verificationId, generatedAt: report.generatedAt, fingerprint: report.changeFingerprint, resumed };
  for (const key of ['hypothesis', 'approach', 'uncertainty', 'diagnosisEvidence']) {
    if (key === 'diagnosisEvidence' && notes[key] === undefined) continue;
    const value = notes[key]?.trim();
    if (!value || value.length > 400 || /[\r\n]/.test(value)) throw new Error('Provide a short, single-line ' + key + ' for this fix');
    if (/\b(?:password|token|secret|authorization|api.key)\s*[:=]|\bbearer\s+|-----BEGIN .*KEY/i.test(value))
      throw new Error('Remove sensitive text from fix notes');
    event[key] = value;
  }
  return event;
}

export async function history(root, state) {
  const file = await assertSafeRepoPath(root, directory + '/' + executionKey(state) + '.jsonl');
  try { return parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

function parse(text) {
  return text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Compare command outcomes, never log contents. A suite can fail on different
// individual tests even when the approved command and code are unchanged.
function checkHistory(runs) {
  const outcomes = new Map(), repeated = new Set(), inconsistent = new Set();
  let previous;
  for (const run of runs) {
    if (run.fingerprint) {
      for (const { test, status } of run.commands) {
        if (status !== 'FAIL' && status !== 'PASS') continue;
        const key = JSON.stringify([run.head, run.fingerprint, test]);
        if (outcomes.has(key) && outcomes.get(key) !== status) inconsistent.add(test);
        outcomes.set(key, status);
        if (status === 'FAIL' && previous?.head === run.head && previous?.fingerprint === run.fingerprint &&
            previous.commands.some(c => c.test === test && c.status === 'FAIL')) repeated.add(test);
      }
    }
    previous = run;
  }
  const sorted = checks => [...checks].sort((a,b) => a - b);
  return { repeatedChecks: sorted(repeated), inconsistentChecks: sorted(inconsistent) };
}

export function summarize(events) {
  const { plan, head, startedAt, risk } = events[0];
  const runs = events.filter(e => e.kind === 'verification');
  const failed = runs.filter(r => r.status === 'FAIL');
  const wallTime = (total, run) => total + (run.wallMs ?? run.commands.reduce((s,c) => s + c.durationMs, 0));
  const audits = events.filter(e => e.kind === 'audit');
  const completed = events.find(e => e.kind === 'completed');
  const failures = [];
  const attempts = [];
  const failedTests = run => run.commands.filter(c => c.status === 'FAIL');
  const failedIds = run => failedTests(run).map(c => c.test);
  let pending;
  let waitingSince, reviewWaitMs = 0;
  const lastTime = Date.parse(completed?.at ?? events.at(-1).at);
  const elapsedMs = lastTime - Date.parse(startedAt);
  for (const event of events) {
    if (event.kind === 'waiting') waitingSince ??= Date.parse(event.at);
    if (waitingSince !== undefined && ['returned','review-closed','disputed','completed','fix','verification'].includes(event.kind)) {
      reviewWaitMs += Date.parse(event.at) - waitingSince;
      waitingSince = undefined;
    }
    if (event.kind === 'fix') {
      pending = { ...event, result: 'pending' };
      attempts.push(pending);
    }
    if (event.kind === 'verification') {
      if (pending) {
        pending.result = event.status;
        pending.failedTests = failedIds(event);
        pending.after = event.fingerprint;
        pending = null;
      }
      if (event.status === 'FAIL') failures.push({ ...event, commands: failedTests(event) });
    }
    if (event.kind === 'audit' && event.outcome !== 'clean') failures.push(event);
  }
  if (waitingSince !== undefined) reviewWaitMs += lastTime - waitingSince;
  return {
    executionId: events[0].executionId, resumes: events.filter(e => e.kind === 'resumed').length,
    firstAuditClean: audits.length ? audits[0].outcome === 'clean' : null,
    repeatedFailures: attempts.filter(a => a.failedTests?.length && failures.some(f =>
      f.verificationId && f.verificationId === a.verificationId && f.commands?.some(c => a.failedTests.includes(c.test)))).length,
    plan, head, startedAt, risk, completedAt: completed?.at ?? null,
    elapsedMs, reviewWaitMs, elapsedExcludingReviewMs: elapsedMs - reviewWaitMs,
    tokenUsage: events.findLast(e => e.kind === 'usage')?.tokens ?? null,
    mustFix: audits.reduce((n,a) => n + a.mustFix, 0), shouldFix: audits.reduce((n,a) => n + a.shouldFix, 0),
    verifiedAfterFix: attempts.filter(a => a.result === 'PASS').length,
    verifications: runs.length, firstPass: runs.length ? runs[0].status === 'PASS' : null,
    failedRuns: failed.length, failedVerificationWallMs: failed.reduce(wallTime, 0),
    ...checkHistory(runs),
    verificationMs: runs.reduce((n,r) => n + (r.retryMs ?? 0) + r.commands.reduce((s,c) => s + c.durationMs, 0), 0),
    verificationWallMs: runs.reduce(wallTime, 0),
    reproductions: events.filter(e => e.kind === 'reproduce').length,
    audits: audits.length, findings: audits.reduce((n,a) => n + a.findings.length, 0),
    feedbackPoints: audits.reduce((n,a) => n + a.feedbackPoints, 0),
    confirmedPoints: audits.reduce((n,a) => n + a.confirmedPoints, 0),
    fixAttempts: attempts.length, extendedAttempts: attempts.filter(a => a.extensionReason).length, attempts, failures,
  };
}

export async function metrics(root, plan) {
  const dir = await assertSafeRepoPath(root, directory);
  const names = await readdir(dir).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const executions = [], incomplete = [];
  for (const name of names.sort()) {
    if (!/^[a-f0-9]{64}\.jsonl$/.test(name)) continue;
    const path = await assertSafeRepoPath(root, directory + '/' + name);
    try {
      const entries = parse(await readFile(path, 'utf8'));
      if (entries.length && (!plan || plan === entries[0].plan)) executions.push(summarize(entries));
    } catch { incomplete.push(name); }
  }
  executions.sort((a,b) => a.startedAt.localeCompare(b.startedAt));
  const measured = executions.filter(e => e.firstPass !== null);
  const audited = executions.filter(e => e.firstAuditClean !== null);
  const metered = executions.filter(e => e.tokenUsage !== null);
  const sum = key => executions.reduce((n,e) => n + e[key], 0);
  return {
    started: executions.length, completed: executions.filter(e => e.completedAt).length,
    incomplete, measured: measured.length, metered: metered.length,
    tokenUsage: metered.length ? sum('tokenUsage') : null,
    reviewWaitMs: sum('reviewWaitMs'), audited: audited.length,
    firstAuditCleanRate: audited.length ? audited.filter(e => e.firstAuditClean).length / audited.length : null,
    verifiedAfterFix: sum('verifiedAfterFix'), extendedAttempts: sum('extendedAttempts'),
    extendedExecutions: executions.filter(e => e.extendedAttempts).length,
    completedAfterExtension: executions.filter(e => e.extendedAttempts && e.completedAt).length,
    byRisk: Object.fromEntries(['light','standard','critical'].map(level => {
      const group = executions.filter(e => e.risk === level);
      return [level, { started: group.length, completed: group.filter(e => e.completedAt).length,
        verifications: group.reduce((n,e) => n + e.verifications, 0), failedRuns: group.reduce((n,e) => n + e.failedRuns, 0) }];
    })),
    repeatedFailures: sum('repeatedFailures'), reproductions: sum('reproductions'), resumes: sum('resumes'),
    firstPassRate: measured.length ? measured.filter(e => e.firstPass).length / measured.length : null,
    verificationMs: sum('verificationMs'), fixAttempts: sum('fixAttempts'), findings: sum('findings'),
    verificationWallMs: sum('verificationWallMs'),
    failedVerificationWallMs: sum('failedVerificationWallMs'),
    confirmedPoints: sum('confirmedPoints'), executions,
  };
}
