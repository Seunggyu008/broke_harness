# Execution plans

Read AGENT.md or AGENTS.md and ARCHITECTURE.md, then use docs/INDEX.md to select task-specific docs. Draft plans live in active/; completed plans move to archive/. Archived plans are history, not current specifications.

1. Ask an agent to write a plan using TEMPLATE.md, or author it manually. Review all active plans first; resolve material conflicts in paths, behavior or assumptions with the user before choosing an ordering. Record coordination in the plan.
2. The user reviews and changes the plan status from draft to approved.
3. Invoke /start-plan --plan docs/exec-plans/active/<file>.md with a host that supports independent read-only audit and fixer delegation. The command implements the plan, runs verification and delegates a fresh audit after the harness passes. Clarification or divergence requires user direction before dependent changes.
4. The fixer addresses confirmed, in-scope findings. The agent reruns verification and delegates a fresh audit after edits. After a clean audit it shares the evidence and waits for the user's external review. The auditor assesses any pasted feedback point by point. The whole batch pauses if any point or proposed correction is disputed. After confirmed fixes, repeat verification, internal audit and external review.
5. Once the user confirms external review is resolved and the current audit is clean, ask whether to run the completion gate, archive the plan as done and commit with a proposed descriptive message.
6. Any unambiguous approval in a later message authorizes the completion gate and local commit. The helper validates current evidence, marks done, moves the plan locally to archive, then stages and commits only the approved changed files plus archival. The agent reports the archive path, commit hash and message. A failed gate leaves the work uncommitted. An explicit archive-only request omits --commit-message.

## Contract

allowedPaths is the sole edit scope; prose does not expand it. verify is the ordered required command list, run from the repository root. requiresDocs requires a Markdown change; configured documentation-sync rules may require specific docs. Acceptance Criteria uses concrete top-level bullets assigned stable AC IDs. Ask for amendment and re-approval if scope, contract or criteria must change.

### Verification coverage

Every active plan needs a `coverage` object in the Harness Contract. Use each acceptance criterion ID exactly once. For example, with `"verify": ["node --check add.mjs", "node --test add.test.mjs"]`, use `"coverage": {"AC-1": {"test": 2}}`. Multiple criteria can reference the same command when it asserts each outcome. A syntax check alone cannot catch subtraction in an addition function.

Where automation is unavailable or inapplicable, use a specific `reason` and alternative `check` instead of `test`. The reviewer must verify the observation before completion. A missing required observation blocks completion. Separate optional runtime observations remain advisory. An audit must include the same one-based `test` number and `evidenceType` of `automated` for test-backed criteria. An exception requires `audit` or `manual` evidence with no test number.

The harness rejects common static commands as behavioral evidence. An independent auditor inspects the actual assertions and their results, including custom scripts whose names cannot establish coverage.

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

Use the same one-based command as coverage. List literal test files in scope. Run `node tools/harness/run.mjs --plan <path> --reproduce` after writing tests and before changing application code. The command must exit 1 with the expected failure. The regular run requires exit 0 with the passing marker. The auditor checks assertion meaning and records `regressionEvidence` per AC. For an infeasible reproduction replace the entry with a reviewed `{"reason":"Physical display required","check":"Compare the recorded display before and after reconnecting"}`. Keep alternative evidence available. A changed test invalidates proof.

### Local metrics

`node tools/harness/metrics.mjs` summarizes ignored .tmp/harness/executions journals. Add `--plan <original-active-path>` to filter or append `--history` for an active handoff. First pass counts the first normal verification of each measured execution. Elapsed time spans recorded events including waits. Verification time sums only normal command durations. Reported review waits are subtracted separately. Unrecorded idle time is unknown. Token usage stays null unless the host provides a cumulative count for the current execution via `--plan <path> --tokens <total>`. The metered field counts those executions. A repeated failure counts the same command index failing after a fix, which may have a different cause. Feedback totals count assessments across rounds. Archived executions count as completed even if a later Git commit fails. Deleting local history loses measurements. Commands, log contents and conversations are excluded. Never put secrets in operator notes.

## Deterministic helpers

Installation can precede Git. Before starting a real plan, the user initializes Git and commits the scaffold/harness as a clean baseline. Approved completion with --commit-message stages and commits plan changes. Outside an in-progress plan, `/commit [--plan <path>]` commits already staged changes with a subject such as `refactor/Simplify task storage`. Starting approved work permits only the selected plan as an uncommitted file; resume permits scoped pending changes and rejects baseline/contract drift. Keep implementation uncommitted until archival so the complete diff remains visible. An earlier commit during execution needs explicit baseline reconciliation.

```text
node tools/exec-plans/start-plan.mjs docs/exec-plans/active/<file>.md
node tools/harness/run.mjs --plan docs/exec-plans/active/<file>.md
node tools/exec-plans/complete-plan.mjs docs/exec-plans/active/<file>.md --harness .tmp/harness-report.json --audit .tmp/audit-result.json --approve <current-change-fingerprint> --commit-message "<implementation summary>"
```

The harness writes .tmp/harness-report.json, .tmp/harness-summary.md, scoped diff evidence and command logs. Passing labels cannot override failed command details, scope divergence or missing docs. Completion rechecks the current plan, contract, HEAD, fingerprint, ordered results and 24-hour freshness. Changes invalidate evidence and require a new harness run, a fresh audit and approval. Comparison-only reports cannot complete a plan. If Git fails after archival, the helper reports that completion passed but the commit failed, preserving files and any staging. Resolve the cause and finish the scoped commit without rerunning archival; never claim a failed commit succeeded.

The audit must have empty finding arrays, verified evidence for every criterion and the current harness run's timestamp and fingerprint. Record missing optional browser or device observations as residual uncertainty.

/update-docs is separately user-invoked for maintained documentation cleanup. It does not rewrite execution-plan history or silently change approved contracts. Before archival, account for inbound links to the active plan within authorized scope.

Statuses: draft, approved, in-progress, done, superseded. Only explicit owner-directed completion marks done. Filenames: YYYY-MM-DD-short-title.md. Portable skills and canonical command instructions are installed under .agents/skills/ and .broke-harness/commands/; native slash discovery depends on the host. No CI configuration is generated.
