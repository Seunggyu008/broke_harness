import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { assertSafeRepoPath } from './change-state.mjs';

// Keep the latest local evidence separate from replaceable reports and optional metrics.
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validSequence = n => Number.isSafeInteger(n) && n > 0;

export function validateRun(report) {
  if (!report.executionId || !report.verificationId || !validSequence(report.sequence))
    throw new Error('Missing verification identity. Rerun verification and any applicable audit.');
}

export function validateAuditRun(report, audit) {
  if (audit.verificationId !== report.verificationId || audit.executionId !== report.executionId)
    throw new Error('Audit result references a different harness run. Rerun the audit.');
  if (!audit.auditId || !validSequence(audit.sequence) || audit.sequence <= report.sequence)
    throw new Error('A recorded audit sequence after verification is required. Run metrics.mjs --plan <path> --audit.');
}

async function evidencePath(root, state) {
  if (!state?.executionId) throw new Error('A pinned execution is required. Start or resume the plan.');
  return assertSafeRepoPath(root, '.tmp/evidence-' + digest(state.executionId) + '.json');
}

async function readLatest(file) {
  try {
    const latest = JSON.parse(await readFile(file, 'utf8'));
    if (!validSequence(latest?.sequence)) throw new Error('Invalid local evidence sequence.');
    return latest;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function advance(root, state, build) {
  const file = await evidencePath(root, state);
  const lock = await open(file + '.lock', 'wx');
  try {
    const previous = await readLatest(file);
    const sequence = (previous?.sequence ?? 0) + 1;
    if (!validSequence(sequence)) throw new Error('Invalid evidence sequence.');
    const next = build(previous, sequence);
    if (next === previous) return;
    const temp = file + '.' + randomUUID();
    await writeFile(temp, JSON.stringify(next), { flag: 'wx' });
    await rename(temp, file);
  } finally {
    await lock.close();
    await unlink(file + '.lock');
  }
}

// Timestamps are diagnostic only, including when the system clock changes.
function contentDigest({ generatedAt, ...content }) {
  return digest(content);
}

export async function issueVerification(root, state, report) {
  report.verificationId = randomUUID();
  if (!state || report.ci || report.baseRef !== null) return;
  await advance(root, state, (_, sequence) => {
    report.sequence = sequence;
    return { sequence, reportDigest: contentDigest(report) };
  });
}

function requireCurrent(latest, state, report) {
  validateRun(report);
  if (report.executionId !== state.executionId || latest?.reportDigest !== contentDigest(report))
    throw new Error('Current verification required. Rerun verification and any applicable audit.');
}

export async function checkCurrent(root, state, report, audit) {
  const latest = await readLatest(await evidencePath(root, state));
  requireCurrent(latest, state, report);
  if (audit && (audit.sequence !== latest.sequence || contentDigest(audit) !== latest.auditDigest))
    throw new Error('Supply the latest recorded audit for this verification.');
  return latest;
}

export async function issueAudit(root, state, report, audit) {
  await advance(root, state, (latest, sequence) => {
    requireCurrent(latest, state, report);
    if (audit.verificationId !== report.verificationId || audit.harnessChangeFingerprint !== report.changeFingerprint ||
        audit.planPath !== report.planPath || report.status !== 'PASS')
      throw new Error('Audit must match the current passing report.');
    if (audit.auditId !== undefined || audit.sequence !== undefined) {
      validateAuditRun(report, audit);
      if (contentDigest(audit) !== latest.auditDigest) throw new Error('Superseded or modified audit.');
      return latest;
    }
    Object.assign(audit, { executionId: state.executionId, auditId: randomUUID(), sequence, generatedAt: new Date().toISOString() });
    return { ...latest, sequence, auditDigest: contentDigest(audit) };
  });
}
