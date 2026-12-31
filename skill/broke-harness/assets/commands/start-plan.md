# Execute an approved plan

Accept exactly `--plan docs/exec-plans/active/<file>.md`. Read the root AGENT.md or AGENTS.md, ARCHITECTURE.md, docs/exec-plans/README.md, the plan and relevant project docs through docs/INDEX.md. Follow the approved Harness Contract. Use the risk level and optional flags it specifies.

| Risk | Verification | Corrections | Review |
| --- | --- | --- | --- |
| Light | Focused list | Implementer fixes directly | Independent audit and external review optional |
| Standard | Full list | Implementer fixes failed checks, separate fixer handles audit findings | Fresh independent audit required, external review optional |
| Critical | Full list | Separate fixer | Fresh independent audit and external review required |
| Legacy without risk | Full list | Separate fixer | Retain independent audit and external review pause |

`risk.audit: true` or `risk.externalReview: true` requires that review. Honor requests for additional review. For critical work require external review before completion. For legacy work the user can explicitly close the review step without seeking outside feedback. Require user approval for any change to the pinned contract, scope, risk or criteria.

## Start or resume

Check host capabilities for the selected workflow. Light work can run in one portable session. Require fresh read-only delegation for independent audits and separate fixer delegation only where needed. If unavailable, stop at the affected step. Never substitute a self-audit or nested agent CLI. Default role budgets where supported are 150 implementation steps, 150 fix steps and 100 audit steps.

Require approved or in-progress status. Run `node tools/exec-plans/start-plan.mjs <plan-path>` before edits. Confirm the printed workflow, objective, allowedPaths, criteria, verification and alternative checks. Stop for a rejected baseline, conflicting instructions or scope changes. Preserve pending work. On local resume inspect prior evidence and outstanding feedback. Reuse the latest passing verification and applicable reviews while the pinned execution, HEAD, plan and fingerprint still match. A pause alone never requires a rerun. Refresh missing or invalid evidence before completion.

Starting an approved plan on `develop-agent` creates and switches to `<type>/<plan-name>`. The helper uses the plan's `Type` (feature, fix or refactor) and the lowercase, hyphenated filename without the date and extension. For example, a feature in `2026-12-31-dca-next-date.md` runs on `feature/dca-next-date`. Resuming uses the same branch. Plans started elsewhere keep the existing local workflow. Tell the user which branch the helper selected. Stop on a branch mismatch or collision.

On resume, read the helper's `Resume state` JSON. Tell the user what remains valid, the next action and any blocker. Follow `nextAction` and `reason` instead of restarting from implementation. Keep the approved workflow and all completion checks.

- For `inspect-implementation` inspect the diff and criteria before deciding what remains. For `verify` check changed work and run verification. Never recreate missing pre-fix proof over an implementation.
- For `fix` use the normal reservation and risk route. For `resume-fix` inspect the existing attempt without reserving it again. If the original fixer cannot continue, reconcile pending edits and reverify before another delegation.
- For `record-audit` confirm the portable result came from the independent review of this exact run. If uncertain, repeat that audit. For `persist-audit` use the OpenCode receipt. Recover missing evidence or repeat the affected step. Never relabel evidence.
- For `owner-direction`, disputed feedback or conflicting evidence, stop at the blocker. For `request-completion-approval` go to Completion. A resume never grants approval.

Use `node tools/harness/metrics.mjs --plan <plan-path> <flag>` for conversation decisions. Record `--paused` for a pending owner decision or declined completion, and `--continued` only after explicit direction to proceed. A routine session break needs no marker.

For a user-created Git handoff, follow docs/exec-plans/README.md. A fresh checkout automatically recovers the baseline. If a local record pins an earlier HEAD, use `node tools/exec-plans/start-plan.mjs <plan-path> --resume-wip` only for a confirmed handoff. Inspect the printed baseline and include committed work in review. Preserve prior fix counts and outstanding feedback. Never reset, commit or push a WIP checkpoint on the user's behalf.

## Implement and verify

For each automated regression entry write only the listed tests first, then run `node tools/harness/run.mjs --plan <plan-path> --reproduce`. Confirm the intended failure before application edits. Reuse valid proof on resume. Never reset work to recover missing proof or edit the captured test. Stop for reconciliation if evidence is stale. Expected reproduction failures cost no fix attempts. Skip reproduction without automated entries.

Follow .broke-harness/commands/implement-plan.md. In portable mode implement directly. In OpenCode the orchestrator delegates application edits to the configured implement agent and runs lifecycle commands itself.

Run `node tools/harness/run.mjs --plan <plan-path>` after implementation and every correction. Read .tmp/harness-report.json. Stop on scope, baseline, proof or other blocking issues. For command failures use the correction route above.

After correcting a failed check, append `--retry` when the failed checks can run independently and are cheaper than the full list. Add `--affected 1,3` with the one-based verify indices of other checks affected by the fix, including any prerequisites. Use normal full verification for audit fixes, missing or mismatched reports, or uncertain dependencies. A failed retry marks omitted checks SKIP. A successful subset automatically triggers full verification. Only a full PASS allows audit or completion.

If a command fails twice on unchanged code, stop automatic reruns. Compare the failing tests and errors in both sets of logs. Use focused diagnostics where available. Follow the correction route for in-scope changes and verify normally after edits. If an environmental repair or new evidence justifies another run on unchanged code, explain what changed and append `--recheck <verificationId>` from the latest failed report. Never loop over new IDs to obtain a pass. Report unresolved or out-of-scope blockers to the user.

On a pass inspect the mapped assertions and results and collect actual observations for alternative checks. For light plans without independent audit, only when manual checks exist, write .tmp/observations.json with the report's verificationId and changeFingerprint (as harnessChangeFingerprint) and an evidence object mapping each manual coverage or regression AC ID to its observed result. Never fabricate evidence.

When an audit is required or requested, delegate .broke-harness/commands/start-plan-audit.md to a fresh independent read-only agent after every pass. Include plan, current report and diff. Require a single structured JSON result. In portable mode save it to .tmp/audit-result.json with the reviewed report's planPath, verificationId and changeFingerprint (as harnessChangeFingerprint). Run `node tools/harness/metrics.mjs --plan <plan-path> --audit` to record the result and assign its auditId and sequence. Never relabel an earlier audit. In OpenCode V2 wait for the background result and persist the exact auditJSON from .tmp/broke-audit-receipt.json for a clean audit. Stop on malformed or blocked results. Correct confirmed in-scope findings and repeat verification and any required audit. Continue only with a clean audit when auditing.

## Corrections and automatic metrics

Corrections for failed checks and audit findings have no fixed attempt limit. Reserve once per report before correcting. Portable sessions run `node tools/harness/metrics.mjs --plan <plan-path> --fix`. OpenCode reserves at delegation. The helper records the attempt and reads relevant audit evidence automatically. Use the implementer for light work and standard verification failures. Delegate other corrections to the configured fixer. Stop on denied reservations. Always verify the last attempt.

Stop on recurring regressions or two stalled fixes without new evidence. For a new diagnosis use a fresh context. Optional .tmp/fix-attempt.json fields are hypothesis, approach, uncertainty, diagnosisEvidence, boolean resumed and verificationId. OpenCode accepts the four notes as named prompt lines. Keep notes sanitized, single-line and at most 400 characters each.

Execution metrics are automatic. No routine history lookups, wait tracking or notes are required. Use `node tools/harness/metrics.mjs --plan <plan-path> --history` for diagnosis or a handoff if needed.

## External review

When optional and unrequested, go directly to completion approval. Otherwise share the scoped diff, checks, evidence, audit if any and remaining risks. Leave the plan in progress and wait for the user to close external review. The user contacts the reviewer.

Record `--waiting` when sending work for review, `--returned` on receipt of feedback or revised direction, and `--disputed` for an unresolved batch. After the user explicitly closes review of the current evidence, record `--review-closed`. Use the metrics command above. Record only the state. If feedback details are unavailable on resume, ask for them before acting. Closure applies only to that verification and audit sequence.

For pasted feedback, assess each point and proposed correction against current evidence before any edit. Use the independent auditor when auditing, otherwise the light implementer assesses it. A disputed, unverified or out-of-scope point pauses the entire batch for user direction. Reassess revised feedback. A scope expansion requires amendment and approval. Route confirmed audit findings through the same correction and verification loop. On unaudited light work handle confirmed user feedback as an implementation revision, then rerun verification. Reopen applicable review after changes. Keep unresolved feedback open across resumes.

## Completion

Share changed paths, criterion evidence, risks and any feedback resolution. Ask for explicit approval to run the gate, mark done, archive and commit with a proposed descriptive message. For a managed plan, name the plan branch and include pushing it to `origin`, merging into `develop-agent` and pushing `develop-agent` in the same question. Wait for a later unambiguous reply. Review closure alone is insufficient. A decline leaves the plan active. Refresh stale verification and applicable audits before asking again. Changed work or new feedback requires reassessment.

```text
node tools/exec-plans/complete-plan.mjs <plan-path> --harness .tmp/harness-report.json [--audit .tmp/audit-result.json] --approve <report.changeFingerprint> --commit-message "<implementation summary>"
```

Include the audit argument whenever audited. Omit it only for unaudited light work. Omit --commit-message only for an explicit archive-only request. A gate failure leaves the plan active. If the scoped commit fails after archival, preserve files and staging and finish the scoped commit after resolving the cause without rerunning archival. Report archive path, commit hash, message and any publication result. Only the completion helper may publish managed plans. For all other plans stop after the local commit.

If publication fails after the commit, report the completed steps and commit hash. Inspect both branches and finish only the outstanding steps after resolving the cause. Never force-push, reset, repeat archival or create a second completion commit.
