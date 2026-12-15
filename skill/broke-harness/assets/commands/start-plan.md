# Implement and independently audit an approved execution plan

Accept exactly `--plan docs/exec-plans/active/<file>.md`. Work in the current agent session chosen by the user. Read the root AGENT.md or AGENTS.md (case-insensitive), ARCHITECTURE.md, docs/exec-plans/README.md, the selected plan, and relevant project docs through docs/INDEX.md.

## Start and implement

Use the current session's delegation capability for audit and fixes. If the host cannot provide a fresh independent read-only audit agent or a separate fixer, report the blocker before starting or resuming work. Never substitute a self-audit or a nested agent CLI.

Require approved or in-progress status. Run `node tools/exec-plans/start-plan.mjs <plan-path>` before editing to validate scope and pin the baseline. Report a rejection without widening scope or discarding work. On resume, inspect and preserve valid existing changes, then run a new harness and audit before requesting completion.

Restate the objective, allowedPaths, verification commands, and acceptance criteria. Follow .broke-harness/commands/implement-plan.md. Ask before dependent edits when the approved contract is ambiguous, conflicts with the project, or requires amendment. In OpenCode, broke-orchestrator delegates implementation, fixes and audits to the configured roles in broke-harness.config.json and runs the lifecycle helpers itself. In portable mode the current agent implements and runs the helpers, and delegates fixes and audits using the host's tools.

The default step budgets are 150 for implementation, 150 for fixes, and 100 for audits. In portable mode, set these budgets when the host supports per-agent step limits.

Review coverage with the user when restating the plan. Identify each automation exception and collect evidence for its alternative check. A missing or invalid coverage mapping needs a plan amendment and approval. Include mapped tests and exception evidence in the external review summary.

## Risk and reproduction

Read the approved risk and share the reason. Reapprove any change to that classification. Light work uses focused tests, standard work adds boundary analysis, and critical work requires the specified check and evidence. Preserve all ordered commands, fresh audits and user approvals for every level.

For automated regression entries, first implement or delegate only the listed test files. Before application edits run `node tools/harness/run.mjs --plan <plan-path> --reproduce`. Inspect the failure for the intended defect. Expected failures here consume no fix attempts. Proceed only after success. On resume preserve current work and reuse matching proof. If proof is missing or stale after edits, stop for reconciliation without resetting any work. Collect observed evidence for each approved exception.

## Execution history

Before a fix or on resume read `node tools/harness/metrics.mjs --plan <plan-path> --history`. Include previous attempts and results in the fixer handoff. Use a fresh fixer after two repetitions of the same failure. State the new diagnosis. Avoid secrets and raw logs in notes.

OpenCode automatically records audits and fixer delegations. In the fix prompt include three individual lines beginning `Hypothesis: `, `Approach: `, and `Uncertainty: `, each with at most 400 characters of sanitized text.

In portable sessions save each independent result, including fixable and blocked results, to .tmp/audit-result.json with the timestamps, plan and fingerprint specified below. Run `node tools/harness/metrics.mjs --plan <plan-path> --audit`. Before each fixer delegation write .tmp/fix-attempt.json with hypothesis, approach, uncertainty, boolean resumed and harnessGeneratedAt copied from report.generatedAt. Run `node tools/harness/metrics.mjs --plan <plan-path> --fix` once per report. Delegate only after the helper accepts the attempt. Report missing telemetry and keep count independently. Never extend the budget without recorded evidence.

## Verify, audit and fix

Count verification failures and confirmed audit fixes together, including resumed tasks. The plan has five standard fix attempts. Read policy.maxCombinedFixAttempts in broke-harness.config.json for the hard limit (5 through 8, default 8). Audits do not spend attempts. Always rerun verification and a fresh independent audit on a pass, even after the final fix. If another fix is denied, stop and report the remaining issues and attempt history.

Each additional attempt needs changed work and progress since the immediately preceding fix. Look for fewer failed commands with no new failures, a transition from failed verification to a passing report with actionable audit findings, or fewer findings without more must-fix findings. Stop if a previously cleared failure set returns. After two unsuccessful fixes of the same issue, stop unless a fresh fixer has a new diagnosis supported by changed verification diagnostics or audit explanations.

For a new root cause behind the same failing commands or finding IDs, use a fresh fixer and a new hypothesis. Cite the new diagnostic evidence in the optional single-line diagnosisEvidence field (OpenCode prompt line `DiagnosisEvidence: ...`, at most 400 sanitized characters). Check that the changed output actually supports the diagnosis. A timestamp, a rephrased hypothesis or a different diff alone is insufficient.

1. Run `node tools/harness/run.mjs --plan <plan-path>`. Read .tmp/harness-report.json after each run. Stop for scope, baseline, contract or other blocking failures. If only verification commands failed, send the exact failures and relevant logs to the fixer for a minimal in-scope correction, then rerun the full harness.
2. After every passing harness, delegate the audit contract in .broke-harness/commands/start-plan-audit.md, the plan path, and the current report and diff paths to a fresh independent read-only auditor. Use a new task with no prior task ID. In OpenCode V2 the audit runs in the background; wait for its `<background-result>` and read `.tmp/broke-audit-receipt.json` before continuing. Require exactly one structured JSON result with the audit contract's finding, feedback and criterion evidence fields. A malformed or blocked audit stops the workflow.
3. For a fixable audit, send only confirmed, in-scope findings to the fixer. Run the full harness again after edits and delegate another fresh audit against the new report. Use a fresh fixer for the first attempt. Resume a fixer only for a localized follow-up when the approach and evidence still hold. Start a fresh fixer when the approach changes, a finding challenges a boundary or contract, prior assumptions are disproved, or the same failure persists after two attempts.
4. Continue only with a clean audit, empty finding arrays and exactly one verified evidence record per harness criterion. Record limits on optional observations under acceptableRisk. A required alternative check needs actual evidence. Persist the result as .tmp/audit-result.json with generatedAt (current ISO-8601 time at or after the harness), planPath, harnessGeneratedAt and harnessChangeFingerprint bound to the current report. In OpenCode V2, the adapter validates and writes `.tmp/broke-audit-receipt.json` when the completed background result arrives; persist its `auditJSON` value exactly to `.tmp/audit-result.json`. Never fabricate independent evidence.

Before pausing for external review or completion approval run `node tools/harness/metrics.mjs --plan <plan-path> --waiting`. On the user's reply run the same command with `--returned`. If the host supplies a reliable cumulative token count for this execution, record it with `--tokens <total>`. Omit estimates. These metrics never authorize a workflow transition.

## Pause for the user's external review

After a clean internal audit, leave the plan in progress. Give the user the plan path, changed files, ordered verification results, evidence for each acceptance criterion, fixes and whether each fixer was fresh or resumed, remaining risks, and paths to the harness report, scoped diff and audit. Ask them to share any external feedback or confirm that review is resolved for these changes. End the turn and wait for their response before requesting completion approval. The user chooses and contacts the external reviewer. They may explicitly say they are ready to proceed without requesting an external review.

Accept pasted feedback throughout the in-progress plan, including while awaiting completion approval. Rerun the harness when the report is missing or stale. Forward the full batch verbatim, with the current plan, passing harness report and scoped diff, to a fresh independent read-only auditor. If the user sent feedback directly to the auditor, use its current independent assessment when the host can return it to this session. In OpenCode, use the configured audit task so the policy can validate its result. Require one evidence-backed assessment per supplied point, covering the claimed issue and any proposed correction, before acting on findings.

- When every point and proposed correction is confirmed and in scope, report the assessment and delegate any actionable findings to the fixer. After edits, rerun verification and a fresh internal audit, then return to external review with the new evidence. If there are no actionable findings, wait for the user to close review.
- If any point is unsupported, unverified or out of scope, or its proposed correction needs review, pause the whole batch. Give the user every assessment, its evidence and the questions or disagreements to take back to the reviewer. End the turn and wait for revised feedback or explicit direction. Audit any revised batch or owner-authorized subset before making edits. Any expansion of scope requires a plan amendment and re-approval.

Keep track of open points across review rounds and resumes. Resolve them through independent reassessment or explicit user direction to set them aside. If review history is unavailable on resume, ask the user where the review left off. Wait for the user to confirm resolution and for a clean internal audit before moving on. Any implementation change reopens external review for the new diff.

## Request completion approval

After the user closes external review on the current changes, check the freshness of the harness and audit evidence. Refresh it if needed. Report the clean audit and disposition of the feedback. Ask whether to run the completion gate, mark the plan done, archive it, and commit with a concise message describing the implementation. End the turn. The user's review confirmation is separate from completion approval.

Any unambiguous approval in a later user message authorizes completion and the local commit. Recheck that both artifacts are fresh, match the current plan and changes, and reflect the latest audit. If evidence has aged, refresh verification and the independent audit before asking again. If the diff changes or new feedback arrives, reopen external review before requesting completion approval. A declined approval leaves the plan in progress.

```text
node tools/exec-plans/complete-plan.mjs <plan-path> --harness .tmp/harness-report.json --audit .tmp/audit-result.json --approve <report.changeFingerprint> --commit-message "<implementation summary>"
```

The helper validates both artifacts before archival and stages and commits only the approved changes and archival. Honor an explicit archive-only request by omitting --commit-message. If the gate fails, leave the plan active. If Git fails after archival, report the archive and failure, preserve the files/index, and finish the scoped commit after resolving the cause without rerunning archival. Report the archive path, commit hash and message on success.
