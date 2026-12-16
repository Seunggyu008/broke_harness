import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeRepoPath, computeChangeFingerprint, getChangedFiles, getHeadRevision } from './change-state.mjs';
import { parseAcceptanceCriteria, parseHarnessContract, parsePlanStatus } from './run.mjs';
import { checkPlanState } from '../exec-plans/plan-state.mjs';
import { metrics, record, recordAudit, fixEvent, history } from './execution.mjs';
import { reserveFix } from './fix-budget.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = async file => readFile(await assertSafeRepoPath(root, file), 'utf8');

async function main([flag, plan, action, ...extra]) {
  if (flag !== undefined && (flag !== '--plan' || !plan || extra.length !== (action === '--tokens' ? 1 : 0) ||
      (action !== undefined && !['--audit','--fix','--history','--waiting','--returned','--tokens'].includes(action))))
    throw new Error('Usage: metrics.mjs [--plan <path> [--history | --audit | --fix | --waiting | --returned | --tokens <total>]]');
  if (!action) return metrics(root, plan);
  const source = await read(plan);
  const head = await getHeadRevision(root);
  const state = await checkPlanState(root, plan, head, parseHarnessContract(source), parseAcceptanceCriteria(source));
  if (!state || parsePlanStatus(source) !== 'in-progress') throw new Error('Active execution required');
  if (action === '--history') return (await history(root, state)).filter(e => ['fix','audit'].includes(e.kind) || e.status === 'FAIL').slice(-12);
  if (action === '--tokens' || action === '--waiting' || action === '--returned') {
    if (action === '--tokens' && !/^\d{1,12}$/.test(extra[0])) throw new Error('Expected cumulative token count');
    await record(root, state, action === '--tokens' ? {kind:'usage', tokens:Number(extra[0])} : {kind:action.slice(2)});
    return { executionId: state.executionId, action };
  }
  const report = JSON.parse(await read('.tmp/harness-report.json'));
  if (report.planPath !== plan || report.headRevision !== head || state.executionId !== report.executionId ||
      report.ci || report.baseRef || report.changeFingerprint !== await computeChangeFingerprint(root, await getChangedFiles(root)))
    throw new Error('Current local harness report required');
  if (action === '--audit' || report.status === 'PASS') {
    const audit = JSON.parse(await read('.tmp/audit-result.json'));
    if (report.status !== 'PASS' || audit.planPath !== plan || audit.harnessGeneratedAt !== report.generatedAt ||
        audit.harnessChangeFingerprint !== report.changeFingerprint || !['clean','fixable','blocked'].includes(audit.outcome))
      throw new Error('Audit must match the current passing report');
    await recordAudit(root, state, report, audit);
  }
  if (action === '--fix') {
    // Basic reservations need no hand-authored telemetry. Keep matching diagnostic notes optional.
    let notes;
    try { notes = JSON.parse(await read('.tmp/fix-attempt.json')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const current = notes?.harnessGeneratedAt === report.generatedAt;
    if (current && typeof notes.resumed !== 'boolean') throw new Error('Current fix notes require boolean resumed');
    const event = current ? fixEvent(report, notes, notes.resumed) :
      { kind: 'fix', generatedAt: report.generatedAt, fingerprint: report.changeFingerprint, notesUnavailable: true };
    const policy = state.configurationHash ? JSON.parse(await read('broke-harness.config.json')).policy : undefined;
    const result = await reserveFix(root, state, report, event, policy);
    return { executionId: state.executionId, action, ...result };
  }
  return { executionId: state.executionId, action };
}

try { console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
