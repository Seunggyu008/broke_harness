import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PLAN = "docs/exec-plans/active/example.md";
const ARCHIVE = "docs/exec-plans/archive/example.md";
const CONTRACT = {
  allowedPaths: ["example.mjs", "docs/behavior.md"],
  verify: ["node check.mjs", "git diff --check"],
  coverage: { "AC-1": { test: 1 } },
  requiresDocs: true,
};

const resume = f => JSON.parse(f.ok('tools/exec-plans/start-plan.mjs', PLAN).split('Resume state: ')[1]);

test('resume derives the next action from local evidence and never infers review closure or approval', async t => {
  const f = await createFixture(t, {...CONTRACT, risk:{level:'standard',reason:'Shared component'}});
  const mark = flag => f.ok('tools/harness/metrics.mjs','--plan',PLAN,flag);
  const run = () => f.ok('tools/harness/run.mjs','--plan',PLAN);
  const expect = action => assert.equal(resume(f).nextAction, action);
  f.ok('tools/exec-plans/start-plan.mjs',PLAN);
  expect('inspect-implementation');
  mark('--paused');
  expect('owner-direction');
  mark('--continued');
  await f.implement();
  run();
  expect('audit');
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  const audit = {...createAudit(report),riskEvidence:'Verified shared behavior'};
  const save = data => f.write('.tmp/audit-result.json', JSON.stringify(data));
  await save(audit);
  expect('record-audit');
  mark('--audit');
  const saved = await f.read('.tmp/audit-result.json');
  expect('request-completion-approval');
  mark('--waiting');
  expect('wait-for-external-review');
  mark('--returned');
  expect('assess-feedback');
  mark('--disputed');
  expect('resolve-feedback');
  mark('--returned');
  mark('--review-closed');
  expect('request-completion-approval');
  assert.equal(await f.read('.tmp/audit-result.json'), saved);
  assert.match(await f.read(PLAN), /in-progress/);
  await save({...audit,outcome:'blocked'});
  mark('--audit');
  expect('resolve-audit-blocker');
  await save(JSON.parse(saved));
  expect('recover-audit');
  await save(audit);
  mark('--audit');
  expect('wait-for-external-review');
  await f.write('example.mjs','export const value = 3;\n');
  const changed = resume(f);
  assert.equal(changed.implementationChanged, true);
  assert.equal(changed.nextAction, 'verify');
  await f.implement();
  run();
  expect('audit');
  await f.write('.tmp/harness-report.json','{');
  expect('inspect-evidence');
});

test("start, interrupted resume, harness, completion, and archived-plan CI work together", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  assert.match(await fixture.read(PLAN), /Status: `in-progress`/);
  await fixture.implement();
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  fixture.ok("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.equal(report.status, "PASS");
  assert.deepEqual(report.scopeFiles, ["docs/behavior.md", "example.mjs"]);

  // This synthetic audit tests the artifact contract; no AI auditor is run here.
  const audit = createAudit(report);
  await fixture.write(".tmp/audit-result.json", JSON.stringify({ ...audit, mustFix: [{ title: "Unresolved" }] }));
  const args = [PLAN, "--harness", ".tmp/harness-report.json", "--audit", ".tmp/audit-result.json"];
  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", ...args), /empty mustFix/);
  assert.match(await fixture.read(PLAN), /Status: `in-progress`/);

  await fixture.write(".tmp/audit-result.json", JSON.stringify(audit));
  fixture.ok('tools/harness/metrics.mjs','--plan',PLAN,'--audit');
  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", ...args), /Explicit owner completion approval required/);
  args.push('--approve', report.changeFingerprint);
  fixture.ok("tools/exec-plans/complete-plan.mjs", ...args);
  await assert.rejects(fixture.read(PLAN), { code: "ENOENT" });
  assert.match(await fixture.read(ARCHIVE), /Status: `done`/);
  fixture.commit("Completed fixture plan");
  fixture.ok("tools/harness/run.mjs", "--ci", "--base", fixture.base);
  const ciReport = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.equal(ciReport.status, "PASS");
  assert.equal(ciReport.planPath, ARCHIVE);
  assert.deepEqual(ciReport.scopeFiles, ["docs/behavior.md", "example.mjs"]);
  assert.match(fixture.fail("tools/harness/run.mjs", "--plan", ARCHIVE), /approved executable state/);
  assert.match(fixture.fail("tools/harness/run.mjs", "--plan", ARCHIVE, "--base", fixture.base), /approved executable state/);
});

test("reject syntax-only coverage before pinning and catch syntactically valid wrong behavior", async t => {
  const fixture = await createFixture(t, {...CONTRACT, verify: ["node --check example.mjs"]});
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /static check/);
  assert.match(await fixture.read(PLAN), /Status: `approved`/);
  await fixture.write(PLAN, planText("approved"));
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  await fixture.write("example.mjs", "export const value = 1 - 1;\n");
  fixture.fail("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.equal(report.verification[0].status, "FAIL");
  assert.match(await fixture.read(".tmp/harness-summary.md"), /Behavioral test #1/);
  await fixture.write(PLAN, planText("in-progress", {...CONTRACT, coverage: {
    "AC-1": {reason: "No runner", check: "Inspect exported value"},
  }}));
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /contract or acceptance criteria changed/);
});

test("new plans reject dirty implementation before changing their status", async (t) => {
  const fixture = await createFixture(t);
  await fixture.implement();
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /clean worktree/);
  assert.match(await fixture.read(PLAN), /Status: `approved`/);
});

test("resume rejects unrelated changes without touching them", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  await fixture.write("unrelated.txt", "User work");
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /outside the approved scope: unrelated.txt/);
  assert.equal(await fixture.read("unrelated.txt"), "User work");
  fixture.fail("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.deepEqual(report.scope.outsideScopeFiles, ["unrelated.txt"]);
});

test("resume preserves staged, unstaged, and untracked scoped implementation", async (t) => {
  const fixture = await createFixture(t, {
    ...CONTRACT, allowedPaths: [...CONTRACT.allowedPaths, "new-helper.mjs"],
  });
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  fixture.git("add", "example.mjs");
  await fixture.write("new-helper.mjs", "export const helper = true;\n");
  const before = fixture.git("status", "--porcelain");
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  assert.equal(fixture.git("status", "--porcelain"), before);
  fixture.ok("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.deepEqual(report.scopeFiles, ["docs/behavior.md", "example.mjs", "new-helper.mjs"]);
});

test("resume and local harness reject a changed starting revision", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  fixture.commit("Premature implementation checkpoint");
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /baseline changed/);
  assert.match(fixture.fail("tools/harness/run.mjs", "--plan", PLAN), /baseline changed/);
});

test("fresh checkout resumes committed work, verifies the full diff and commits only remaining work", async t => {
  const f = await createFixture(t);
  f.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await f.implement();
  f.commit("WIP");
  await f.write(PLAN, (await f.read(PLAN)) + "\nRemaining: check docs.\n");
  f.commit("Handoff notes");
  const other = await createFixture(t);
  other.git("fetch", f.git("rev-parse", "--show-toplevel").trim(), "HEAD");
  other.git("checkout", "--detach", "FETCH_HEAD");
  const start = "tools/exec-plans/start-plan.mjs";
  assert.match(other.ok(start, PLAN), /Resuming committed work/);
  other.ok("tools/harness/run.mjs", "--plan", PLAN);
  const first = JSON.parse(await other.read(".tmp/harness-report.json"));
  assert.deepEqual(first.scopeFiles, ["docs/behavior.md", "example.mjs"]);
  await other.write("docs/behavior.md", "Example value: 2 after handoff\n");
  other.ok("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await other.read(".tmp/harness-report.json"));
  assert.notEqual(report.changeFingerprint, first.changeFingerprint);
  assert.equal(report.implementationBase, f.base);
  assert.deepEqual(report.scopeFiles, ["docs/behavior.md", "example.mjs"]);
  assert.match(JSON.parse(await other.read(".tmp/harness-diff.json")).patch, /value = 2/);
  await other.write(".tmp/audit-result.json", JSON.stringify(createAudit(report)));
  other.ok('tools/harness/metrics.mjs','--plan',PLAN,'--audit');
  other.ok("tools/exec-plans/complete-plan.mjs", PLAN, "--harness", ".tmp/harness-report.json",
    "--audit", ".tmp/audit-result.json", "--approve", report.changeFingerprint, "--commit-message", "Finish plan");
  assert.equal(other.git("status", "--porcelain"), "");
  assert.match(other.git("show", "HEAD:docs/behavior.md"), /after handoff/);
  assert.match(await other.read(ARCHIVE), /Status: `done`/);
});

test("legacy checkpoint recovery compares against the first in-progress commit's parent", async t => {
  const f = await createFixture(t);
  await f.write(PLAN, planText("in-progress"));
  await f.implement();
  f.commit("Legacy checkpoint");
  await f.write(PLAN, planText("in-progress", { ...CONTRACT, allowedPaths: ["**"] }));
  const start = "tools/exec-plans/start-plan.mjs";
  assert.match(f.fail(start, PLAN), /contract or acceptance criteria changed/);
  await f.write(PLAN, planText("in-progress"));
  assert.match(f.ok(start, PLAN), new RegExp(f.base));
});

test("explicit WIP reconciliation rejects unrelated committed work", async t => {
  const f = await createFixture(t);
  const start = "tools/exec-plans/start-plan.mjs";
  f.ok(start, PLAN);
  await f.implement();
  f.commit("WIP");
  f.ok(start, PLAN, "--resume-wip");
  await f.write("unrelated.txt", "unrelated");
  f.commit("Unrelated");
  assert.match(f.fail(start, PLAN, "--resume-wip"), /outside the approved scope/);
});

test("resume rejects unapproved contract changes", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.write(PLAN, planText("in-progress", { ...CONTRACT, allowedPaths: ["**"] }));
  assert.match(fixture.fail("tools/exec-plans/start-plan.mjs", PLAN), /contract or acceptance criteria changed/);
});

test("resume permits semantically unchanged contract formatting", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.write(PLAN, planText("in-progress", {
    requiresDocs: CONTRACT.requiresDocs, coverage: CONTRACT.coverage, verify: CONTRACT.verify, allowedPaths: CONTRACT.allowedPaths,
  }));
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
});

test("legacy in-progress plans can adopt a baseline after scope validation", async (t) => {
  const fixture = await createFixture(t);
  await fixture.write(PLAN, planText("in-progress"));
  await fixture.implement();
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  fixture.ok("tools/harness/run.mjs", "--plan", PLAN);
  assert.equal(JSON.parse(await fixture.read(".tmp/harness-report.json")).status, "PASS");
});

test("completion rejects stale implementation and a changed HEAD", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  fixture.ok("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  await fixture.write(".tmp/audit-result.json", JSON.stringify(createAudit(report)));
  await fixture.write("example.mjs", "export const value = 3;\n");
  const args = [PLAN, "--harness", ".tmp/harness-report.json", "--audit", ".tmp/audit-result.json"];
  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", ...args), /contents do not match/);
  await fixture.write("example.mjs", "export const value = 2;\n");
  fixture.git("-c", "user.name=Harness Test", "-c", "user.email=harness@example.invalid", "commit", "--allow-empty", "-m", "HEAD changed");
  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", ...args), /baseline changed/);
});

test("CI mode requires a base and still rejects out-of-scope changes", async (t) => {
  const fixture = await createFixture(t);
  assert.match(fixture.fail("tools/harness/run.mjs", "--ci"), /requires --base/);
  await fixture.write(PLAN, planText("in-progress"));
  await fixture.implement();
  await fixture.write("unrelated.txt", "Outside scope");
  fixture.commit("Invalid plan diff");
  fixture.fail("tools/harness/run.mjs", "--ci", "--base", fixture.base);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.equal(report.status, "FAIL");
  assert.deepEqual(report.scope.outsideScopeFiles, ["unrelated.txt"]);
});

test("CI rejects archived drafts and ambiguous changed plans", async (t) => {
  const fixture = await createFixture(t);
  await fixture.write(ARCHIVE, planText("draft"));
  await fixture.implement();
  fixture.commit("Archived draft");
  assert.match(fixture.fail("tools/harness/run.mjs", "--ci", "--base", fixture.base), /approved executable state/);
  await fixture.write("docs/exec-plans/active/second.md", planText("approved"));
  fixture.commit("Ambiguous plans");
  assert.match(fixture.fail("tools/harness/run.mjs", "--ci", "--base", fixture.base), /found 2/);
});

test("failed verification prevents completion even with a clean audit", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  await fixture.write("example.mjs", "export const value = ;\n");
  fixture.fail("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  assert.equal(report.status, "FAIL");
  await fixture.write(".tmp/audit-result.json", JSON.stringify(createAudit(report)));
  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", PLAN,
    "--harness", ".tmp/harness-report.json", "--audit", ".tmp/audit-result.json"), /passing harness/);
});

test("approval-gated completion commits only the scoped files and archival", async (t) => {
  const fixture = await createFixture(t);
  fixture.ok("tools/exec-plans/start-plan.mjs", PLAN);
  await fixture.implement();
  fixture.ok("tools/harness/run.mjs", "--plan", PLAN);
  const report = JSON.parse(await fixture.read(".tmp/harness-report.json"));
  await fixture.write(".tmp/audit-result.json", JSON.stringify(createAudit(report)));
  fixture.ok('tools/harness/metrics.mjs','--plan',PLAN,'--audit');
  const before = fixture.git("rev-parse", "HEAD").trim();
  const args = [PLAN, "--harness", ".tmp/harness-report.json", "--audit", ".tmp/audit-result.json"];

  assert.match(fixture.fail("tools/exec-plans/complete-plan.mjs", ...args), /Explicit owner completion approval required/);
  assert.equal(fixture.git("rev-parse", "HEAD").trim(), before);
  assert.match(await fixture.read(PLAN), /Status: `in-progress`/);

  fixture.ok(
    "tools/exec-plans/complete-plan.mjs",
    ...args,
    "--approve", report.changeFingerprint,
    "--commit-message", "refactor/Complete the fixture plan",
  );
  assert.equal(fixture.git("log", "-1", "--pretty=%s").trim(), "refactor/Complete the fixture plan");
  const committed = fixture.git("show", "--name-only", "--no-renames", "--pretty=format:", "HEAD")
    .split(/\r?\n/).filter(Boolean).sort();
  assert.deepEqual(committed, [ARCHIVE, PLAN, "docs/behavior.md", "example.mjs"].sort());
  assert.equal(fixture.git("status", "--porcelain").trim(), "");
});

test('proof is bound to the failing assertion, unchanged tests, passing logs and audit', async t => {
  const contract = { ...CONTRACT, allowedPaths: [...CONTRACT.allowedPaths, 'check.mjs'],
    risk: { level:'critical', reason:'Shared output', check:'Confirm behavior across callers', test:1 },
    regression: { 'AC-1': {test:1, testPaths:['check.mjs'], expectedFailure:'wrong value', expectedPass:'correct value'} } };
  const f = await createFixture(t, contract);
  const run = 'tools/harness/run.mjs', start = 'tools/exec-plans/start-plan.mjs';
  const metrics = 'tools/harness/metrics.mjs';
  await f.write(PLAN, '- Type: fix\n' + planText('approved', contract));
  const proofArgs = ['--plan', PLAN, '--reproduce'];
  f.ok(start, PLAN);
  assert.match(f.fail(run, ...proofArgs), /lacks expected evidence/);
  const check = "import assert from 'node:assert/strict'; import { value } from './example.mjs'; assert.equal(value, 2, 'wrong value'); console.log('correct value');\n";
  await f.write('check.mjs', "const missing = ; // wrong value\n");
  assert.match(f.fail(run, ...proofArgs), /setup or syntax/);
  await f.write('check.mjs', check);
  f.ok(run, ...proofArgs);
  await f.implement();
  assert.match(f.fail(run, ...proofArgs), /before implementation/);
  await f.write('check.mjs',check + '// changed');
  f.fail(run, '--plan',PLAN);
  assert.match(await f.read('.tmp/harness-report.json'),/Stale regression/);
  await f.write('check.mjs',check);
  f.commit('WIP with failing assertion evidence');
  f.ok(start, PLAN, '--resume-wip');
  assert.match(f.fail(run, ...proofArgs), /before implementation/);
  f.ok(run, '--plan', PLAN);
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  const complete = 'tools/exec-plans/complete-plan.mjs';
  const args = [PLAN, '--harness','.tmp/harness-report.json','--audit','.tmp/audit-result.json','--approve',report.changeFingerprint];
  assert.deepEqual(report.workflow,{verification:'full',reproduce:true,audit:true,fixer:'separate',externalReview:true});
  assert.match(f.fail(complete,PLAN,'--harness','.tmp/harness-report.json'),/requires --audit/);
  const audit = createAudit(report);
  const save = () => f.write('.tmp/audit-result.json', JSON.stringify(audit));
  await save();
  assert.match(f.fail(complete,...args), /riskEvidence/);
  audit.riskEvidence = 'Check 1 exercises the shared output.';
  await save();
  assert.match(f.fail(complete,...args), /riskTest/);
  audit.riskTest = 1;
  await save();
  assert.match(f.fail(complete,...args), /regressionEvidence/);
  audit.regressionEvidence = { 'AC-1':'Confirmed assertion for 1 vs 2, now passes.' };
  await save();
  f.ok('tools/harness/metrics.mjs','--plan',PLAN,'--audit');
  const log = report.regressionProof.cases['AC-1'].stderrPath;
  const original = await f.read(log);
  await f.write(log, 'wrong value');
  assert.equal(resume(f).nextAction, 'reconcile-proof');
  assert.match(f.fail(complete,...args), /Stale regression/);
  await f.write(log, original);
  f.ok(metrics,'--plan',PLAN,'--audit');
  f.ok(complete,...args);
  const result = JSON.parse(f.ok(metrics));
  assert.equal(result.completed,1);
  assert.equal(result.resumes,2);
  assert.equal(result.executions[0].audits,1);
  assert.equal(result.reproductions,1);
  assert.equal(result.byRisk.critical.verifications,2);
  assert.equal(result.fixAttempts,0);
});

test('light fix uses only approved checks and completes without an audit after owner approval', async t => {
  const contract = {...CONTRACT, verify:['node check.mjs'], risk:{level:'light', reason:'Local label'}};
  const f = await createFixture(t, contract);
  await f.write(PLAN, '- Type: fix\n' + planText('approved',contract));
  f.ok('tools/exec-plans/start-plan.mjs',PLAN);
  await f.write('docs/behavior.md','Example value: 2');
  f.fail('tools/harness/run.mjs','--plan',PLAN);
  assert.equal(resume(f).nextAction, 'fix');
  f.ok('tools/harness/metrics.mjs','--plan',PLAN,'--fix');
  assert.equal(resume(f).nextAction, 'resume-fix');
  await f.implement();
  f.ok('tools/harness/run.mjs','--plan',PLAN);
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  assert.deepEqual(report.workflow,{verification:'focused',reproduce:false,audit:false,fixer:'implementer',externalReview:false});
  assert.equal(report.verification.length,1);
  const args = ['tools/exec-plans/complete-plan.mjs',PLAN,'--harness','.tmp/harness-report.json'];
  assert.match(f.fail(...args),/Explicit owner/);
  args.push('--approve',report.changeFingerprint);
  await f.write('.tmp/audit-result.json',JSON.stringify({...createAudit(report),outcome:'blocked'}));
  assert.match(f.fail(...args),/review exists/);
  assert.match(f.fail(...args,'--audit','.tmp/audit-result.json'),/clean structured audit/);
  await f.write('.tmp/audit-result.json',JSON.stringify({...createAudit(report),planPath:'other.md'}));
  await f.write('example.mjs','export const value = 3;');
  assert.match(f.fail(...args),/stale/);
  await f.implement();
  f.ok(...args,'--commit-message','fix/Update example label');
  assert.equal(f.git('status','--porcelain').trim(),'');
  const metrics = JSON.parse(f.ok('tools/harness/metrics.mjs'));
  assert.equal(metrics.completed,1);
  assert.equal(metrics.fixAttempts,1);
  assert.equal(metrics.executions[0].audits,0);
});

test('light alternatives need current observations even without independent audit', async t => {
  const f = await createFixture(t,{...CONTRACT,risk:{level:'light',reason:'Label'},
    coverage:{'AC-1':{reason:'Hardware display',check:'Inspect label on the device'}}});
  f.ok('tools/exec-plans/start-plan.mjs',PLAN);
  await f.implement();
  f.ok('tools/harness/run.mjs','--plan',PLAN);
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  const args = ['tools/exec-plans/complete-plan.mjs',PLAN,'--harness','.tmp/harness-report.json','--approve',report.changeFingerprint];
  assert.match(f.fail(...args),/manual observations/);
  assert.equal(resume(f).nextAction, 'collect-observations');
  const observations = {verificationId: report.verificationId,harnessChangeFingerprint:report.changeFingerprint,evidence:{'AC-1':'Label shows 2 on display'}};
  await f.write('.tmp/observations.json',JSON.stringify({...observations,harnessChangeFingerprint:'stale'}));
  assert.match(f.fail(...args),/manual observations/);
  await f.write('.tmp/observations.json',JSON.stringify({...observations,verificationId:'earlier'}));
  assert.match(f.fail(...args),/manual observations/);
  await f.write('.tmp/observations.json',JSON.stringify(observations));
  assert.equal(resume(f).nextAction, 'request-completion-approval');
  f.ok(...args);
});

test('standard fixes and opt-in light audits reject omitted evidence and forged risk labels', async t => {
  for (const risk of [{level:'standard',reason:'Shared display'}, {level:'light',reason:'Label',audit:true,externalReview:true}]) {
    const contract = {...CONTRACT,risk};
    const f = await createFixture(t,contract);
    await f.write(PLAN,'- Type: fix\n' + planText('approved',contract));
    f.ok('tools/exec-plans/start-plan.mjs',PLAN);
    await f.implement();
    f.ok('tools/harness/run.mjs','--plan',PLAN);
    const report = JSON.parse(await f.read('.tmp/harness-report.json'));
    assert.equal(report.workflow.audit,true);
    assert.equal(report.workflow.externalReview,risk.level === 'light');
    assert.equal(report.workflow.fixer,risk.level === 'light' ? 'implementer' : 'audit-findings');
    const args = ['tools/exec-plans/complete-plan.mjs',PLAN,'--harness','.tmp/harness-report.json','--approve',report.changeFingerprint];
    await f.write('.tmp/harness-report.json',JSON.stringify({...report,riskLevel:'light',workflow:{audit:false}}));
    assert.match(f.fail(...args),/requires --audit/);
    assert.match(f.fail('tools/harness/metrics.mjs','--plan',PLAN,'--audit'),/Current verification/);
    await f.write('.tmp/harness-report.json',JSON.stringify(report));
    await f.write('.tmp/audit-result.json',JSON.stringify({...createAudit(report),riskEvidence:'Checked boundary value'}));
    f.ok('tools/harness/metrics.mjs','--plan',PLAN,'--audit');
    f.ok(...args,'--audit','.tmp/audit-result.json');
  }
});

test('legacy and critical fixes require proof, standard accepts reviewed alternatives', async t => {
  const f = await createFixture(t);
  const start = 'tools/exec-plans/start-plan.mjs';
  const fix = c => f.write(PLAN, planText('approved', c).replace('# Execution Plan: Example', '# Example\n- Type: `fix`'));
  await fix(CONTRACT);
  assert.match(f.fail(start,PLAN), /require regression proof/);
  const rule = { reason:'Hardware required', check:'Compare the recorded display before and after' };
  const c = { ...CONTRACT, regression:{'AC-1':rule}, risk:{level:'critical',reason:'Public display'} };
  await fix(c);
  assert.match(f.fail(start,PLAN),/automated regression proof/);
  await fix({...c,regression:undefined});
  assert.match(f.fail(start,PLAN),/automated regression proof/);
  c.risk.level = 'standard';
  await fix(c);
  f.ok(start,PLAN);
  await f.implement();
  f.ok('tools/harness/run.mjs','--plan',PLAN);
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  await f.write('.tmp/audit-result.json',JSON.stringify({...createAudit(report), riskEvidence:'Display inspected'}));
  assert.match(f.fail('tools/exec-plans/complete-plan.mjs',PLAN,'--harness','.tmp/harness-report.json','--audit','.tmp/audit-result.json'),/regressionEvidence/);
});

test('local metrics retain repeated failures across resume without copying diagnostics', async t => {
  const f = await createFixture(t, {...CONTRACT,risk:{level:'light',reason:'Text-only fixture'}});
  const start = 'tools/exec-plans/start-plan.mjs', run = 'tools/harness/run.mjs', metrics = 'tools/harness/metrics.mjs';
  f.ok(start,PLAN);
  await f.write('docs/behavior.md','Example value: 2');
  f.fail(run,'--plan',PLAN);
  const report = JSON.parse(await f.read('.tmp/harness-report.json'));
  const notes = { hypothesis:'Old value', approach:'Update value', uncertainty:'Caller contract', resumed:false, verificationId: report.verificationId };
  await f.write('.tmp/fix-attempt.json',JSON.stringify({...notes, approach:'token=REDACTED'}));
  assert.match(f.fail(metrics,'--plan',PLAN,'--fix'),/sensitive/);
  await f.write('.tmp/fix-attempt.json',JSON.stringify(notes));
  f.ok(metrics,'--plan',PLAN,'--fix');
  f.ok(start,PLAN);
  f.fail(run,'--plan',PLAN);
  assert.match(f.ok(metrics,'--plan',PLAN,'--history'),/Old value/);
  await f.implement();
  f.ok(run,'--plan',PLAN);
  f.ok(metrics,'--plan',PLAN,'--waiting');
  f.ok(metrics,'--plan',PLAN,'--returned');
  f.ok(metrics,'--plan',PLAN,'--tokens','1820');
  const m = JSON.parse(f.ok(metrics));
  assert.equal(m.tokenUsage,1820);
  assert.ok(m.reviewWaitMs > 0);
  assert.equal(m.firstPassRate,0);
  assert.equal(m.fixAttempts,1);
  assert.equal(m.repeatedFailures,1);
  assert.equal(m.executions[0].attempts[0].result,'FAIL');
  assert.equal(m.executions[0].verifications,3);
  assert.doesNotMatch(JSON.stringify(m),/ERR_ASSERTION|REDACTED/);
});

function planText(status, contract = CONTRACT) {
  return `# Execution Plan: Example\n\n- Status: \`${status}\`\n\n## Harness Contract\n\n\`\`\`json\n${JSON.stringify(contract, null, 2)}\n\`\`\`\n\n## Acceptance Criteria\n\n- The example module and its documentation are updated.\n`;
}

function createAudit(report) {
  return {
    outcome: "clean", mustFix: [], shouldFix: [], acceptableRisk: [], feedbackAssessment: [],
    summary: "Synthetic lifecycle fixture audit.",
    acceptanceEvidence: report.acceptanceCriteria.map((criterion) => ({
      criterionId: criterion.id, status: "verified", evidenceType: "automated", test: 1,
      evidence: "Fixture implementation and documentation inspected by the lifecycle test.",
    })),
    generatedAt: new Date().toISOString(), verificationId: report.verificationId,
    harnessChangeFingerprint: report.changeFingerprint, planPath: report.planPath,
  };
}

async function createFixture(t, contract = CONTRACT) {
  const repo = await mkdtemp(path.join(os.tmpdir(), "meport-plan-lifecycle-"));
  t.after(async () => {
    if (path.dirname(repo) !== path.resolve(os.tmpdir()) || !path.basename(repo).startsWith("meport-plan-lifecycle-")) {
      throw new Error("Refusing to remove a fixture outside the intended temporary directory.");
    }
    await rm(repo, { recursive: true, force: true });
  });
  const write = async (file, content) => {
    const target = path.join(repo, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  };
  for (const file of ["tools/harness/run.mjs", "tools/harness/change-state.mjs", "tools/harness/execution.mjs", "tools/harness/evidence.mjs", "tools/harness/fix-budget.mjs", "tools/harness/proof.mjs", "tools/harness/metrics.mjs",
    "tools/exec-plans/start-plan.mjs", "tools/exec-plans/resume.mjs", "tools/exec-plans/complete-plan.mjs", "tools/exec-plans/plan-state.mjs", "tools/exec-plans/plan-branch.mjs"]) {
    await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
    await copyFile(path.join(sourceRoot, file), path.join(repo, file));
  }
  await mkdir(path.join(repo, "docs/exec-plans/archive"), { recursive: true });
  await write(".gitignore", ".tmp/\n");
  await write("check.mjs", "import assert from 'node:assert/strict'; import { value } from './example.mjs'; assert.equal(value, 2);\n");
  await write(PLAN, planText("approved", contract));
  await write("example.mjs", "export const value = 1;\n");
  await write("docs/behavior.md", "Example value: 1\n");
  await write("unrelated.txt", "Tracked fixture file\n");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", timeout: 15000 });
  const commit = (message) => {
    git("add", ".");
    git("-c", "user.name=Harness Test", "-c", "user.email=harness@example.invalid", "commit", "-m", message);
  };
  git("init", "--quiet");
  git("config", "core.autocrlf", "false");
  git("config", "user.name", "Harness Test");
  git("config", "user.email", "harness@example.invalid");
  commit("Fixture baseline");
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(repo, script), ...args], {
    cwd: repo, encoding: "utf8", timeout: 15000,
  });
  return {
    write, git, commit, base: git("rev-parse", "HEAD").trim(),
    read: (file) => readFile(path.join(repo, file), "utf8"),
    implement: async () => {
      await write("example.mjs", "export const value = 2;\n");
      await write("docs/behavior.md", "Example value: 2\n");
    },
    ok: (script, ...args) => {
      const result = run(script, ...args);
      assert.equal(result.status, 0, `${script}: ${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
      return result.stdout;
    },
    fail: (script, ...args) => {
      const result = run(script, ...args);
      assert.equal(result.status, 1, `${script}: ${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
      return result.stderr;
    },
  };
}
