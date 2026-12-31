# Execution plans

Read AGENT.md or AGENTS.md and ARCHITECTURE.md, then use docs/INDEX.md to select task-specific docs. Draft plans live in active/; completed plans move to archive/. Archived plans are history, not current specifications.

1. Ask an agent to write a plan using TEMPLATE.md, or author it manually. Review all active plans first; resolve material conflicts in paths, behavior or assumptions with the user before choosing an ordering. Record coordination in the plan.
2. The user reviews and changes the plan status from draft to approved.
3. Invoke /start-plan --plan docs/exec-plans/active/<file>.md. The agent follows the approved workflow, verifies the implementation and repeats applicable checks after corrections.
4. When external review applies, share feedback or close review. Resolve disputed points before editing. Changes reopen applicable review.
5. Review the evidence and proposed commit. Approve completion separately.
6. Any unambiguous approval in a later message authorizes the completion gate and local commit. The helper validates current evidence, marks done, moves the plan locally to archive, then stages and commits only the approved changed files plus archival. The agent reports the archive path, commit hash and message. A failed gate leaves the work uncommitted. An explicit archive-only request omits --commit-message.

## Plans on develop-agent

Create and check out `develop-agent` yourself and configure `origin`. Keep local and remote `develop-agent` at the same starting commit. The first successful cycle can create the remote branch. Use a unique plan filename for each type. A branch collision or a changed central baseline requires reconciliation.

Starting an approved plan on `develop-agent` creates and switches to `<type>/<plan-name>`. The helper uses the plan's `Type` (feature, fix or refactor) and the lowercase, hyphenated filename without the date and extension. For example, a feature in `2026-12-31-dca-next-date.md` runs on `feature/dca-next-date`. Resuming uses the same branch. Plans started elsewhere keep the existing local workflow.

For a plan started on `develop-agent`, include both pushes and the merge in the completion approval. After the scoped commit, the helper pushes the plan branch to `origin`, switches to `develop-agent`, fast-forwards it to the approved commit, pushes it to `origin` and leaves it checked out. Both branches are retained. Archive-only completion skips publication.

If publication fails after the commit, report the completed steps and commit hash. Inspect both branches and finish only the outstanding steps after resolving the cause. Never force-push, reset, repeat archival or create a second completion commit.

## Choosing the workflow

| Approved risk | Verification | Pre-fix reproduction | Independent audit | Who fixes | External review |
| --- | --- | --- | --- | --- | --- |
| Light | Focused | Optional | Optional | Implementer | Optional |
| Standard | Full | When reproducible | Required | Implementer for failed checks, fixer for audit findings | Optional |
| Critical | Full | Required for fixes | Required | Separate fixer | Required |

Choose the verification list during planning. Every pass requires all approved commands, serial by default. Set `risk.audit` or `risk.externalReview` to true to opt in to extra review. Plans without a risk field keep the previous audit, fixer, external review pause and regression requirements. Every plan still needs approval before implementation, a clean committed baseline, scope checks, behavioral coverage and explicit completion approval.

For independent commands, add `"parallelGroups":[[1,2],[4,5]]` to the Harness Contract. This example runs checks 1 and 2 together, waits for both, runs 3 alone, then runs 4 and 5 together. Use disjoint groups of 2–4 consecutive one-based `verify` indices. Avoid shared writable outputs, ports or databases. Results retain plan order.

After a local verification failure, use `node tools/harness/run.mjs --plan <path> --retry` to recheck failures first. Add `--affected 1,3` for other affected checks or prerequisites. Use a normal run when dependencies are unclear. If the subset fails, omitted commands show SKIP. If it passes, all commands run again with fresh logs before audit or completion. Selecting every check runs the list once. Use retries when another failure would waste significant time. A successful subset costs an extra run of those checks.

When the same verification command fails on two consecutive local runs with unchanged code and HEAD, the harness stops before launching a third run. This applies to full runs and `--retry`. Inspect the logs for both failures. Different tests in one suite can fail for different reasons. After a code change, verify normally. For an environmental repair or new diagnostic evidence, append `--recheck <verificationId>` using the latest failed report’s ID. A new report replaces that ID. All approved checks must still pass.

Light plans can run in one portable session. On standard fixes include a regression entry when the defect can be reproduced in isolation. Document any limitations. Include automated entries for every critical defect. The presence of an automated entry activates pre-fix proof at any level.

## Contract

allowedPaths is the sole edit scope; prose does not expand it. verify is the ordered required command list, run from the repository root. requiresDocs requires a Markdown change; configured documentation-sync rules may require specific docs. Acceptance Criteria uses concrete top-level bullets assigned stable AC IDs. Ask for amendment and re-approval if scope, contract or criteria must change.

### Verification coverage

Every active plan needs a `coverage` object in the Harness Contract. Use each acceptance criterion ID exactly once. For example, with `"verify": ["node --check add.mjs", "node --test add.test.mjs"]`, use `"coverage": {"AC-1": {"test": 2}}`. Multiple criteria can reference the same command when it asserts each outcome. A syntax check alone cannot catch subtraction in an addition function.

Where automation is unavailable or inapplicable, use a specific `reason` and alternative `check` instead of `test`. Verify the observation before completion. For unaudited light work with manual checks, save .tmp/observations.json with the report's verificationId and changeFingerprint (as harnessChangeFingerprint) and evidence keyed by AC ID, such as `"evidence":{"AC-1":"The display showed 2 after reconnecting"}`. A missing required observation blocks completion. Separate optional runtime observations remain advisory. An audit must include the same one-based `test` number and `evidenceType` of `automated` for test-backed criteria. An exception requires `audit` or `manual` evidence with no test number.

The harness rejects common static commands as behavioral evidence. The implementer and any independent auditor inspect the actual assertions and their results, including custom scripts whose names cannot establish coverage.

### Execution evidence

Use `"risk":{"level":"light","reason":"Local copy edit"}` for small, low-consequence changes. Standard work requires the auditor to document boundary analysis in `riskEvidence`. For critical work, specify an additional check, for example `"risk":{"level":"critical","reason":"Concurrent refresh","check":"Release the earlier request last and verify the current result survives","test":2}`. The optional test number must reference a behavioral verification command. Document any manual observation in riskEvidence. Include a numeric riskTest matching risk.test for automated critical checks. Older plans without risk retain standard verification and the prior audit format.

A reproducible Type `fix` plan adds entries such as the following to the contract.

```json
"regression": {
  "AC-1": {
    "test": 1,
    "testPaths": ["test/refresh.mjs"],
    "expectedFailure": "older response replaced the newer result",
    "expectedPass": "newest response retained"
  }
}
```

Use the same one-based command as coverage. List literal test files in scope. Run `node tools/harness/run.mjs --plan <path> --reproduce` after writing tests and before changing application code. The command must exit 1 with the expected failure. The regular run requires exit 0 with the passing marker. When auditing, check assertion meaning and record `regressionEvidence` per AC. For an infeasible noncritical reproduction replace the entry with a reviewed `{"reason":"Physical display required","check":"Compare the recorded display before and after reconnecting"}`. Keep alternative evidence available. A changed test invalidates proof.

### Local metrics

For each execution, `repeatedChecks` lists command numbers that failed in consecutive reports on the same code and HEAD. `inconsistentChecks` lists commands with both PASS and FAIL on the same code and HEAD. SKIP contributes neither outcome. These signals identify commands to investigate. Inspect the logs to identify individual tests. `failedVerificationWallMs` totals the wall time of failed runs, including checks that passed during those runs.

Execution, verification, correction reservations and completion are recorded automatically. Manual timing and notes are optional. `node tools/harness/metrics.mjs` summarizes ignored .tmp/harness/executions journals. Add `--plan <original-active-path>` to filter or append `--history` for an active handoff. First pass counts the first normal verification of each measured execution. Elapsed time spans recorded events including waits. Verification time sums only normal command durations. Reported review waits are subtracted separately. Unrecorded idle time is unknown. Token usage stays null unless the host provides a cumulative count for the current execution via `--plan <path> --tokens <total>`. The metered field counts those executions. A repeated failure counts the same command index failing after a fix, which may have a different cause. Feedback totals count assessments across rounds. Archived executions count as completed even if a later Git commit fails. Deleting local history loses measurements. Commands, log contents and conversations are excluded. Never put secrets in operator notes.

## Deterministic helpers

Installation can precede Git. Before starting a real plan, the user initializes Git and commits the scaffold/harness as a clean baseline. Approved completion with --commit-message stages and commits plan changes. Outside an in-progress plan, `/commit [--plan <path>]` commits already staged changes with a subject such as `refactor/Simplify task storage`. Starting approved work permits only the selected plan as an uncommitted file; resume permits scoped pending changes and rejects baseline/contract drift. The agent leaves implementation uncommitted until completion approval. Users can checkpoint work for a device handoff as described below.

## Continue on another device

1. Leave the plan `in-progress`. Record what is done, remaining work, attempts used and unresolved feedback in the plan. Keep the `broke-start` comment intact. Commit the active plan together with the first scoped WIP changes and push it yourself. Keep unrelated commits off this branch.
2. Pull the same history on the other device. For a managed branch, check out the exact plan branch and keep local `develop-agent` at the original baseline. Run `/start-plan --plan docs/exec-plans/active/<file>.md` as usual. If that device already pinned an earlier HEAD, confirm the handoff and run `node tools/exec-plans/start-plan.mjs docs/exec-plans/active/<file>.md --resume-wip` before continuing. No reset or squash is needed.
3. Check the printed starting revision. Review the full diff in `.tmp/harness-diff.json` after verification. The final approved commit includes only remaining edits and archival.

The helper checks the plan history, scope and configuration against the original baseline. For older plans without a marker, confirm that the parent of the first in-progress commit is the intended baseline. Fetch missing history or reconcile ambiguous history before proceeding.

Local evidence stays private. For automated pre-fix proof, securely transfer the matching `.tmp/harness/proofs/` JSON and its referenced failure logs at their original relative paths. Preserve the matching `.tmp/harness/executions/` journal for attempt history. Older plans also need the original `.tmp/exec-plans/` start record to reuse proof. Never commit these files. Stop if required proof is missing or stale. Rerun verification and applicable reviews on the receiving device.

## Resume a local plan

Use the same `/start-plan --plan docs/exec-plans/active/<file>.md` command. The helper reports `nextAction` and the supporting reason. It checks the current files, verification, audit, proof and applicable review decisions. Missing implementation evidence calls for inspection. A recorded fix reservation remains spent. A pending decision or disputed feedback needs owner direction. Keep the local execution journal across sessions. Only explicit completion approval permits archival and commit.

## Lifecycle commands

```text
node tools/exec-plans/start-plan.mjs docs/exec-plans/active/<file>.md
node tools/harness/run.mjs --plan docs/exec-plans/active/<file>.md
node tools/exec-plans/complete-plan.mjs docs/exec-plans/active/<file>.md --harness .tmp/harness-report.json [--audit .tmp/audit-result.json] --approve <current-change-fingerprint> --commit-message "<implementation summary>"
```

For a portable audit, save the independent result to .tmp/audit-result.json with the reviewed report's planPath, verificationId and changeFingerprint (as harnessChangeFingerprint). Before completion run `node tools/harness/metrics.mjs --plan <plan-path> --audit` to assign the audit ID and sequence. OpenCode issues these automatically.

Evidence has no time limit. Keep the local .tmp evidence files across pauses. Every local rerun replaces the verification ID, even on unchanged code. If the local record is missing or the report predates run IDs, rerun verification and any applicable review.

Omit the audit argument only on unaudited light plans. The harness writes .tmp/harness-report.json, .tmp/harness-summary.md, scoped diff evidence and command logs. Passing labels cannot override failed command details, scope divergence or missing docs. Completion rechecks the current plan, contract, HEAD, fingerprint, ordered results and latest local evidence IDs. Changes invalidate evidence and require a new harness run, any applicable audit and approval. Comparison-only reports cannot complete a plan. If the scoped commit fails after archival, the helper reports the failure and preserves files and any staging. Resolve the cause and finish the scoped commit without rerunning archival; never claim a failed commit succeeded.

When performed, the audit must have empty finding arrays, verified evidence for every criterion and the current harness run's verificationId and fingerprint. Record missing optional browser or device observations as residual uncertainty.

/update-docs is separately user-invoked for maintained documentation cleanup. It does not rewrite execution-plan history or silently change approved contracts. Before archival, account for inbound links to the active plan within authorized scope.

Statuses: draft, approved, in-progress, done, superseded. Only explicit owner-directed completion marks done. Filenames: YYYY-MM-DD-short-title.md. Portable skills and canonical command instructions are installed under .agents/skills/ and .broke-harness/commands/; native slash discovery depends on the host. No CI configuration is generated.
