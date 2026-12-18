import assert from "node:assert/strict";
import test from "node:test";

import {
  getArchivePlanPath,
  parseArgs,
  validateCompletionArtifacts,
} from "./complete-plan.mjs";

const PLAN_PATH = "docs/exec-plans/active/example.md";
const FINGERPRINT = "sha256:current";
const HARNESS_TIME = "2026-07-28T10:00:00.000Z";
const AUDIT_TIME = "2026-07-28T10:05:00.000Z";

test("parseArgs leaves audit requirements to the pinned contract", () => {
  assert.deepEqual(
    parseArgs([
      PLAN_PATH,
      "--harness",
      ".tmp/harness-report.json",
      "--audit",
      ".tmp/audit-result.json",
    ]),
    {
      audit: ".tmp/audit-result.json",
      harness: ".tmp/harness-report.json",
      plan: PLAN_PATH,
    },
  );

  assert.throws(() => parseArgs([PLAN_PATH]), /--harness/);
  assert.equal(parseArgs([PLAN_PATH, '--harness', '.tmp/harness-report.json']).audit, null);
});

test('completion accepts a descriptive commit message and rejects blank or multiline messages', () => {
  const args = [PLAN_PATH, '--harness', '.tmp/harness-report.json', '--audit', '.tmp/audit-result.json', '--approve', FINGERPRINT];
  assert.equal(parseArgs([...args, '--commit-message', 'fix: preserve task order']).commitMessage, 'fix: preserve task order');
  for (const message of ['', '   ', 'fix: tasks\nextra line', 'fix: tasks\0']) {
    assert.throws(() => parseArgs([...args, '--commit-message', message]));
  }
});

test('completion rejects missing, null, and malformed audit evidence', () => {
  const input = createValidationInput();
  for (const auditResult of [undefined, null, [], 'clean']) {
    assert.throws(() => validateCompletionArtifacts({ ...input, auditResult }), /requires a structured audit JSON object/);
  }
  input.harnessReport.verification[0].exitCode = 1;
  assert.throws(() => validateCompletionArtifacts(input), /every required verification/);
});

test('audited completion requires ordered acceptance criteria and fresh evidence', () => {
  const input = createValidationInput();
  input.harnessReport.acceptanceCriteria = [];
  assert.throws(() => validateCompletionArtifacts(input), /unique ordered AC IDs/);
  const legacy = createValidationInput();
  delete legacy.harnessReport.verificationId;
  assert.throws(() => validateCompletionArtifacts(legacy), /Rerun verification/);
});

test("getArchivePlanPath maps only direct active plans into the archive", () => {
  assert.equal(
    getArchivePlanPath("docs/exec-plans/active/example.md"),
    "docs/exec-plans/archive/example.md",
  );
  assert.throws(
    () => getArchivePlanPath("docs/exec-plans/archive/example.md"),
    /direct child/,
  );
  assert.throws(
    () => getArchivePlanPath("docs/exec-plans/active/nested/example.md"),
    /direct child/,
  );
});

test("validateCompletionArtifacts accepts fresh artifacts for the current diff", () => {
  assert.doesNotThrow(() =>
    validateCompletionArtifacts(createValidationInput()),
  );
});

test("completion rechecks coverage and links each audit observation to its approved method", () => {
  const input = createValidationInput();
  const contract = input.harnessReport.harnessContract;
  const item = input.auditResult.acceptanceEvidence[0];
  const validate = () => validateCompletionArtifacts(input);
  item.test = 2;
  assert.throws(validate, /linked to test #1/);
  delete item.test;
  assert.throws(validate, /linked to test #1/);
  contract.verify[0] = input.harnessReport.verification[0].command = "node --check example.mjs";
  assert.throws(validate, /static check/);
  contract.coverage["AC-1"] = {reason: "Device unavailable", check: "Review device recording"};
  assert.throws(validate, /alternative check/);
  item.evidenceType = "manual";
  item.evidence = "Device recording shows a successful reconnect.";
  assert.doesNotThrow(validate);
  item.test = 1;
  assert.throws(validate, /alternative check/);
});

test("validateCompletionArtifacts rejects a harness from an earlier diff", () => {
  const input = createValidationInput();
  input.harnessReport.changeFingerprint = "sha256:stale";

  assert.throws(
    () => validateCompletionArtifacts(input),
    /current changed-file contents/,
  );
});

test("validateCompletionArtifacts rejects an audit bound to another harness", () => {
  const input = createValidationInput();
  input.auditResult.harnessChangeFingerprint = "sha256:stale";

  assert.throws(
    () => validateCompletionArtifacts(input),
    /Audit result is stale/,
  );
});

test('timestamps are diagnostic even across long pauses and clock changes', () => {
  const input = createValidationInput();
  input.auditResult.generatedAt = '2000-01-01T00:00:00Z';
  assert.doesNotThrow(() => validateCompletionArtifacts(input));
  delete input.harnessReport.generatedAt;
  delete input.auditResult.generatedAt;
  assert.doesNotThrow(() => validateCompletionArtifacts(input));
});

test("validateCompletionArtifacts rejects missing or unverified acceptance evidence", () => {
  const missing = createValidationInput();
  missing.auditResult.acceptanceEvidence = [];
  assert.throws(
    () => validateCompletionArtifacts(missing),
    /evidence count does not match/,
  );

  const unverified = createValidationInput();
  unverified.auditResult.acceptanceEvidence[0].status = "unverified";
  assert.throws(
    () => validateCompletionArtifacts(unverified),
    /AC-1 is not verified/,
  );
});

for (const [name, mutate, message] of [
  ["unresolved must-fix findings", (input) => { input.auditResult.mustFix = [{ title: "Still broken" }]; }, /empty mustFix/],
  ["unresolved should-fix findings", (input) => { input.auditResult.shouldFix = [{ title: "Still broken" }]; }, /empty mustFix/],
  ["missing audit finding arrays", (input) => { delete input.auditResult.mustFix; }, /mustFix array/],
  ["missing audit risk arrays", (input) => { delete input.auditResult.acceptableRisk; }, /acceptableRisk array/],
  ["missing feedback arrays", (input) => { delete input.auditResult.feedbackAssessment; }, /feedbackAssessment array/],
  ["missing audit summary", (input) => { input.auditResult.summary = " "; }, /non-empty summary/],
  ["malformed feedback evidence", (input) => { input.auditResult.feedbackAssessment = [{ point: "Example", assessment: "confirmed" }]; }, /malformed feedback/],
  ["failed command under PASS", (input) => { input.harnessReport.verification[0].exitCode = 1; }, /every required verification/],
  ["failed verification status under PASS", (input) => { input.harnessReport.verification[0].status = "FAIL"; }, /every required verification/],
  ["missing verification results", (input) => { input.harnessReport.verification = []; }, /every required verification/],
  ["a different command", (input) => { input.harnessReport.verification[0].command = "node --version"; }, /every required verification/],
  ["scope divergence under PASS", (input) => { input.harnessReport.scope.hasDivergence = true; }, /scope divergence/],
  ["out-of-scope files under PASS", (input) => { input.harnessReport.scope.outsideScopeFiles = ["unrelated.txt"]; }, /scope divergence/],
  ["unresolved harness issues", (input) => { input.harnessReport.issues = ["Missing requirement"]; }, /scope divergence/],
  ["missing scope details", (input) => { delete input.harnessReport.scope; }, /scope divergence/],
  ["inconsistent scope file list", (input) => { input.harnessReport.scopeFiles = []; }, /scope divergence/],
  ["missing required docs", (input) => { input.harnessReport.harnessContract.requiresDocs = true; }, /documentation evidence/],
  ["unsatisfied contract docs", (input) => { input.harnessReport.contractSync.docsSatisfied = false; }, /documentation evidence/],
  ["invented documentation evidence", (input) => { input.harnessReport.docsChanged = true; }, /documentation evidence/],
  ["CI validation artifacts", (input) => { input.harnessReport.ci = true; }, /local execution report/],
  ["base comparison artifacts", (input) => { input.harnessReport.baseRef = "main"; }, /local-worktree/],
  ["different starting revision", (input) => { input.currentHeadRevision = "other"; }, /starting revision changed/],
  ["duplicate criterion IDs", (input) => {
    input.harnessReport.acceptanceCriteria.push({ id: "AC-1", text: "Another" });
    input.auditResult.acceptanceEvidence.push({ ...input.auditResult.acceptanceEvidence[0] });
  }, /unique ordered AC/],
  ["a different execution", input => { input.auditResult.executionId = 'other'; }, /different harness run/],
  ["a missing audit identity", input => { delete input.auditResult.auditId; }, /audit sequence/],
  ["an out-of-order audit", input => { input.auditResult.sequence = 1; }, /audit sequence/],
  ["a mismatched harness run", (input) => { input.auditResult.verificationId = 'other'; }, /different harness run/],
]) {
  test(`validateCompletionArtifacts rejects ${name}`, () => {
    const input = createValidationInput();
    mutate(input);
    assert.throws(() => validateCompletionArtifacts(input), message);
  });
}

test("validateCompletionArtifacts compares the report with the current plan", () => {
  const input = createValidationInput();
  input.planText = '- Status: `in-progress`\n\n## Harness Contract\n\n```json\n' +
    JSON.stringify(input.harnessReport.harnessContract) + '\n```\n\n## Acceptance Criteria\n\n- The observable behavior is covered.\n';
  assert.doesNotThrow(() => validateCompletionArtifacts(input));
  input.planText = input.planText.replace("behavior is covered", "behavior changed");
  assert.throws(() => validateCompletionArtifacts(input), /do not match the current plan/);
});

function createValidationInput() {
  return {
    auditResult: {
      acceptanceEvidence: [
        {
          criterionId: "AC-1",
          evidence: "The focused automated test passed.",
          evidenceType: "automated", test: 1,
          status: "verified",
        },
      ],
      generatedAt: AUDIT_TIME,
      harnessChangeFingerprint: FINGERPRINT,
      executionId: 'plan', verificationId: 'run', auditId: 'audit', sequence: 2,
      outcome: "clean",
      planPath: PLAN_PATH,
      mustFix: [],
      shouldFix: [],
      acceptableRisk: [],
      feedbackAssessment: [],
      summary: "Focused automated evidence verified the criterion.",
    },
    currentChangeFingerprint: FINGERPRINT,
    harnessReport: {
      acceptanceCriteria: [
        { id: "AC-1", text: "The observable behavior is covered." },
      ],
      baseRef: null,
      ci: false,
      headRevision: "current-head",
      planStatus: "in-progress",
      changeFingerprint: FINGERPRINT,
      generatedAt: HARNESS_TIME,
      executionId: 'plan', verificationId: 'run', sequence: 1,
      planPath: PLAN_PATH,
      status: "PASS",
      changedFiles: [PLAN_PATH, "example.txt"],
      scopeFiles: ["example.txt"],
      scope: { hasDivergence: false, outsideScopeFiles: [] },
      harnessContract: { allowedPaths: ["example.txt"], verify: ["node --test example.test.mjs"], coverage: { "AC-1": { test: 1 } }, requiresDocs: false },
      docsChanged: false,
      contractSync: { detected: false, backendFiles: [], frontendFiles: [], docsFiles: [], docsRequired: false, docsSatisfied: true },
      issues: [],
      verification: [{ command: "node --test example.test.mjs", status: "PASS", exitCode: 0 }],
    },
    planPath: PLAN_PATH,
  };
}
