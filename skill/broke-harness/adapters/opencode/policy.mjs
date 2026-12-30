// Installed beside lib/ and imported by the local OpenCode plugin. No model SDK dependency.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { safePath, relativePath, secretPath, json } from '../../lib/safe-files.mjs';
import { matchesGlob, parseHarnessContract, parseAcceptanceCriteria } from '../../../tools/harness/run.mjs';
import { getHeadRevision, planChanges, computeChangeFingerprint } from '../../../tools/harness/change-state.mjs';
import { checkPlanState } from '../../../tools/exec-plans/plan-state.mjs';
import { isPlanCommitSubject } from '../../../tools/exec-plans/commit.mjs';
import { validateCompletionArtifacts, validatePassingHarness } from '../../../tools/exec-plans/complete-plan.mjs';
import { parseAuditPayload } from './v2.mjs';

import { checkCurrent, issueAudit } from '../../../tools/harness/evidence.mjs';
import { fixEvent, recordAudit } from '../../../tools/harness/execution.mjs';
import { workflow } from '../../../tools/harness/proof.mjs';
import { reserveFix } from '../../../tools/harness/fix-budget.mjs';

const READ = new Set(['read','glob','grep','list']);
const EDIT = new Set(['write','edit']); // apply_patch is denied: it can encode additional paths.
const protectedPath = p => secretPath(p) || /^(?:\.git(?:ignore|attributes)?|\.tmp|\.broke-harness|\.opencode|\.agents|tools\/(?:harness|exec-plans)|broke-harness\.config\.json|opencode\.jsonc?)(?:\/|$)/i.test(p);
const PLAN = /^docs\/exec-plans\/active\/[a-zA-Z0-9._-]+\.md$/;

async function load(root, name) { return JSON.parse(await readFile(await safePath(root, name), 'utf8')); }
async function active(root) {
  const dir = await safePath(root, 'docs/exec-plans/active');
  const results = [];
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith('.md')) continue;
    const planPath = `docs/exec-plans/active/${file}`;
    const text = await readFile(await safePath(root, planPath), 'utf8');
    if (/^- Status: `in-progress`\s*$/m.test(text)) results.push({ planPath, text, contract: parseHarnessContract(text) });
  }
  if (results.length !== 1) throw new Error('Exactly one in-progress plan is required for application edits/delegation');
  const plan = results[0];
  const state = await checkPlanState(root, plan.planPath, await getHeadRevision(root), plan.contract, parseAcceptanceCriteria(plan.text));
  if (!state) throw new Error('Pinned start state required');
  return { ...plan, state };
}
export function roleFor(config, agent) { return agent === 'broke-orchestrator' ? 'orchestrator' : agent === 'broke-docs' ? 'docs' : Object.keys(config.roles).find(r => config.roles[r].agent === agent); }
const documentationPath = file => !secretPath(file) && (/^(?:README|ARCHITECTURE)\.md$/i.test(file) || /^docs\/(?!exec-plans\/).+\.md$/i.test(file));
export async function authorize({ root, config, role, tool, args }) {
  if (!role) throw new Error('Agent identity unavailable; denying tool execution');
  if (tool === 'question' && role !== 'audit') return;
  if (READ.has(tool)) {
    const requested = args.filePath ?? args.path ?? '.';
    if (requested !== '.') {
      const relative = path.isAbsolute(requested) ? path.relative(root, requested).split(path.sep).join('/') : requested.replace(/\\/g, '/');
      if (secretPath(relative)) throw new Error('Secret access denied');
      await safePath(root, relative);
    }
    // Grep can otherwise read secret content recursively; only explicit regular files are allowed.
    if (tool === 'grep') throw new Error('Recursive grep denied; use glob then read explicit non-secret files');
    return;
  }
  if (role === 'audit') throw new Error(`Read-only audit denies ${tool}`);
  if (role === 'docs' && tool === 'apply_patch') {
    const patch = args.patchText;
    if (typeof patch !== 'string' || !patch.startsWith('*** Begin Patch\n') || !patch.trimEnd().endsWith('*** End Patch')) throw new Error('Explicit documentation patch required');
    const paths = [...patch.matchAll(/^\*\*\* (?:Add File:|Update File:|Delete File:|Move to:) (.+)$/gm)].map(m => m[1]);
    if (!paths.length) throw new Error('Documentation patch must name its files');
    for (const value of paths) {
      const file = relativePath(path.isAbsolute(value) ? path.relative(root, value).split(path.sep).join('/') : value);
      await safePath(root, file);
      if (!documentationPath(file)) throw new Error(`Docs command cannot edit ${file}`);
    }
    return;
  }
  if (EDIT.has(tool)) {
    const value = args.filePath ?? args.path;
    if (typeof value !== 'string') throw new Error('Explicit filePath required');
    const file = relativePath(path.isAbsolute(value) ? path.relative(root, value).split(path.sep).join('/') : value.replace(/\\/g, '/'));
    await safePath(root, file);
    if (role === 'docs') {
      if (!documentationPath(file)) throw new Error(`Docs command cannot edit ${file}`);
      return;
    }
    if (role === 'orchestrator' && tool === 'write' && file === '.tmp/observations.json') {
      if (workflow((await active(root)).contract).audit) throw new Error('Independent audit required');
      return;
    }
    if (role === 'orchestrator' && file === '.tmp/audit-result.json') {
      // Orchestrator persists only a validated audit, returned by an independently observed task.
      if (tool !== 'write') throw new Error('Persist the entire audit JSON with write');
      const audit = JSON.parse(args.content);
      const receipt = await load(root, '.tmp/broke-audit-receipt.json');
      if (receipt.auditJSON !== JSON.stringify(audit)) throw new Error('Audit must match the independent task result exactly');
      return;
    }
    if (role === 'plan' && PLAN.test(file)) {
      let existing;
      try { existing = await readFile(await safePath(root, file), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (existing && ((existing.match(/^- Status:/gm) ?? []).length !== 1 || !/^- Status: `draft`\s*$/m.test(existing))) throw new Error('Planner may edit only proposed draft plans');
      if (tool !== 'write' || (args.content.match(/^- Status:/gm) ?? []).length !== 1 || !/^- Status: `draft`\s*$/m.test(args.content)) throw new Error('Planner must write an entire draft plan and cannot grant approval');
      return;
    }
    if (!['implement','fix'].includes(role) || protectedPath(file) || /^docs\/exec-plans\//i.test(file)) throw new Error(`Role cannot edit ${file}`);
    const plan = await active(root);
    if (!plan.contract.allowedPaths.some(p => matchesGlob(file, p))) throw new Error(`Edit outside allowedPaths denied: ${file}`);
    return;
  }
  if (role === 'orchestrator' && (tool === 'subagent' || tool === 'task')) {
    const v2 = tool === 'subagent';
    const agent = v2 ? args.agent : args.subagent_type;
    const selected = Object.keys(config.roles).find(r => config.roles[r].agent === agent);
    if (!['implement','fix','audit'].includes(selected) || (!v2 && args.background)) throw new Error('Only configured harness roles may be delegated');
    if (args.model) throw new Error('Harness role model overrides are denied');
    const plan = await active(root);
    if (selected === 'audit') {
      if (args.sessionID || args.task_id) throw new Error('Independent audit requires a fresh task or fresh subagent');
      const report = await load(root, '.tmp/harness-report.json');
      const fingerprint = await computeChangeFingerprint(root, await planChanges(root, plan.state));
      validatePassingHarness(report);
      await checkCurrent(root, plan.state, report);
      if (report.status !== 'PASS' || report.baseRef !== null || report.ci !== false || report.planStatus !== 'in-progress' || report.planPath !== plan.planPath || report.changeFingerprint !== fingerprint || report.headRevision !== await getHeadRevision(root) || !isDeepStrictEqual(report.harnessContract, plan.contract) || !isDeepStrictEqual(report.acceptanceCriteria, parseAcceptanceCriteria(plan.text))) throw new Error('Fresh passing local harness required for independent audit');
    }
    if (selected === 'fix' || selected === 'implement') {
      const route = workflow(plan.contract).fixer;
      if (selected === 'fix' && route === 'implementer') throw new Error('Light corrections use the implementer');
      let report;
      try { report = await load(root, '.tmp/harness-report.json'); }
      catch (e) { if (selected === 'implement' && e.code === 'ENOENT') return; throw e; }
      if (selected === 'implement' && report.executionId !== plan.state.executionId) return;
      const fingerprint = await computeChangeFingerprint(root, await planChanges(root, plan.state));
      if (report.changeFingerprint !== fingerprint || report.planPath !== plan.planPath || report.headRevision !== await getHeadRevision(root)) throw new Error('Fix requires current harness evidence');
      let review;
      try { review = await load(root, '.tmp/broke-review-state.json'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const currentReview = review?.fingerprint === fingerprint && review?.verificationId === report.verificationId;
      await checkCurrent(root, plan.state, report, currentReview ? review.audit : undefined);
      if (currentReview && review.audit.feedbackAssessment.some(p => p.assessment !== 'confirmed')) throw new Error('Entire external feedback batch paused; explicit owner direction and fresh assessment required before any fix');
      const verificationFailure = report.status === 'FAIL' && report.issues.length === 0 && report.scope.hasDivergence === false && report.verification.some(v => v.status === 'FAIL');
      const auditedFinding = currentReview && review.audit.outcome === 'fixable' && [...review.audit.mustFix, ...review.audit.shouldFix].length > 0;
      if (selected === 'implement' && report.status === 'PASS' && !currentReview) return;
      const separate = route === 'separate' || (route === 'audit-findings' && auditedFinding);
      if (separate !== (selected === 'fix')) throw new Error(separate ? 'Separate fixer required' : 'Use the implementer for this correction');
      if (!verificationFailure && !auditedFinding) throw new Error('Fix requires failed verification or independently confirmed actionable findings');
      const notes = {};
      for (const field of ['hypothesis','approach','uncertainty','diagnosisEvidence']) {
        notes[field] = String(args.prompt ?? args.message ?? '').match(new RegExp('^' + field + ': (.+)$','im'))?.[1];
      }
      const resumed = Boolean(args.sessionID || args.task_id);
      let event;
      try { event = fixEvent(report, notes, resumed); }
      catch { event = { kind: 'fix', verificationId: report.verificationId, generatedAt: report.generatedAt, fingerprint, resumed, notesUnavailable: true }; }
      await reserveFix(root, plan.state, report, event);
    }
    return;
  }
  if (role === 'orchestrator' && (tool === 'bash' || tool === 'shell')) {
    const command = args.command;
    // Strict grammar deliberately excludes shell operators, substitutions and arbitrary verify strings.
    if (typeof command !== 'string' || /[\r\n;&|`$<>]/.test(command)) throw new Error('Arbitrary shell denied');
    const planPattern = 'docs/exec-plans/active/[a-zA-Z0-9._-]+\\.md';
    if (command === 'node tools/exec-plans/commit.mjs --inspect') return;
    const commit = command.match(/^node tools\/exec-plans\/commit\.mjs --message "([^"]+)"$/);
    if (commit && isPlanCommitSubject(commit[1])) return;
    if (new RegExp(`^node tools/exec-plans/start-plan\\.mjs ${planPattern}(?: --resume-wip)?$`).test(command) ||
        new RegExp(`^node tools/harness/run\\.mjs --plan ${planPattern}(?: --reproduce|(?: --retry(?: --affected [1-9][0-9]*(?:,[1-9][0-9]*)*)?)?(?: --recheck [a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?)$`).test(command)) return;
    if (command === 'node tools/harness/metrics.mjs' || new RegExp(`^node tools/harness/metrics\\.mjs --plan ${planPattern}(?: --history| --paused| --continued| --waiting| --returned| --disputed| --review-closed| --tokens [0-9]{1,12})?$`).test(command)) return;
    const completion = command.match(new RegExp(`^node tools/exec-plans/complete-plan\\.mjs (${planPattern}) --harness \\.tmp/harness-report\\.json( --audit \\.tmp/audit-result\\.json)? --approve (sha256:[a-f0-9]{64})(?: --commit-message "[\\p{L}\\p{N}][\\p{L}\\p{N} .,():/_-]{0,119}")?$`, 'u'));
    if (completion) {
      const [, planPath, withAudit, approved] = completion;
      if (!withAudit) {
        const plan = await active(root);
        if (planPath !== plan.planPath || workflow(plan.contract).audit) throw new Error('Independent audit required');
      }
      let review;
      try { review = await load(root, '.tmp/broke-review-state.json'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (review?.fingerprint !== approved) return;
      if (review.audit.feedbackAssessment.some(point => point.assessment !== 'confirmed')) {
        throw new Error('Entire external feedback batch paused; resolve it before completion');
      }
      if (review.audit.outcome !== 'clean') throw new Error('Complete the latest independent audit before completion');
      if (!withAudit) throw new Error('Persist the latest clean independent audit before completion');
      const receipt = await load(root, '.tmp/broke-audit-receipt.json');
      const audit = await load(root, '.tmp/audit-result.json');
      if (receipt.taskID !== review.taskID || receipt.auditJSON !== JSON.stringify(audit)) {
        throw new Error('Persist the latest clean independent audit before completion');
      }
      return;
    }
    throw new Error('Only exact canonical lifecycle commands are permitted');
  }
  throw new Error(`Role ${role} denies ${tool}`);
}

export async function persistAuditPayload(root, config, { taskID, parentSessionID, text, pending }) {
  if (!taskID || taskID === parentSessionID) throw new Error('Independent child session receipt unavailable');
  if (!pending) throw new Error('Independent audit was not bound to a harness run');
  if (pending.childID && pending.childID !== taskID) throw new Error('Audit child session does not match the delegated task');
  if (pending.parentSessionID && pending.parentSessionID !== parentSessionID) throw new Error('Audit parent session does not match the delegation');
  const audit = parseAuditPayload(text);
  const report = await load(root, '.tmp/harness-report.json');
  if (pending.fingerprint !== report.changeFingerprint || !report.verificationId || pending.verificationId !== report.verificationId) throw new Error('Harness changed during independent audit');
  if (!['clean','fixable','blocked'].includes(audit.outcome) || ['mustFix','shouldFix','acceptableRisk','acceptanceEvidence','feedbackAssessment'].some(k => !Array.isArray(audit[k])) || typeof audit.summary !== 'string' || !audit.summary.trim()) throw new Error('Malformed structured audit');
  for (const point of audit.feedbackAssessment) {
    if (!point || typeof point.point !== 'string' || !point.point.trim() || !['confirmed','unsupported','unverified','out-of-scope'].includes(point.assessment) || typeof point.evidence !== 'string' || !point.evidence.trim()) throw new Error('Malformed feedback assessment');
  }
  for (const [field, severity] of [['mustFix','must-fix'],['shouldFix','should-fix']]) for (const finding of audit[field]) {
    if (!finding || finding.severity !== severity || ['id','title','explanation','fixInstructions'].some(k => typeof finding[k] !== 'string' || !finding[k].trim()) || !Array.isArray(finding.files) || !finding.files.length || finding.files.some(file => typeof file !== 'string' || !report.harnessContract.allowedPaths.some(p => matchesGlob(file,p)))) throw new Error('Malformed or out-of-scope actionable finding');
  }
  const plan = await active(root);
  // Only the adapter can issue receipt fields for this delegation.
  delete audit.auditId;
  delete audit.sequence;
  Object.assign(audit, { planPath: report.planPath, verificationId: report.verificationId, harnessChangeFingerprint: report.changeFingerprint });
  await issueAudit(root, plan.state, report, audit);
  await writeFile(await safePath(root, '.tmp/broke-review-state.json'), json({ taskID, parentSessionID, fingerprint: report.changeFingerprint, verificationId: report.verificationId, audit }));
  if (audit.outcome !== 'clean') {
    await recordAudit(root, plan.state, report, audit);
    return { audit };
  }
  validateCompletionArtifacts({ harnessReport: report, auditResult: audit, currentHeadRevision: await getHeadRevision(root), currentChangeFingerprint: await computeChangeFingerprint(root, await planChanges(root, plan.state)), planPath: plan.planPath, planText: plan.text });
  await recordAudit(root, plan.state, report, audit);
  await writeFile(await safePath(root, '.tmp/broke-audit-receipt.json'), json({ taskID, auditJSON: JSON.stringify(audit) }));
  return { audit };
}

export async function persistAuditReceipt(root, config, input, output, pending) {
  if (input.tool !== 'task' || input.args.subagent_type !== config.roles.audit.agent) return;
  const taskID = output.metadata?.sessionId;
  const result = await persistAuditPayload(root, config, { taskID, parentSessionID: input.sessionID, text: output.output, pending });
  if (result?.audit?.outcome === 'clean') {
    output.output += '\nPersist this exact validated audit object to .tmp/audit-result.json using write:\n' + json(result.audit);
  }
  return result;
}
