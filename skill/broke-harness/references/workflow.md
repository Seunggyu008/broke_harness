# Installed development workflow

The user owns Git initialization and the initial baseline commit. Installation accepts a normal folder. The deterministic execution-plan tools use Git diff and HEAD, so the user must establish a clean committed baseline before starting the first plan. Leave implementation uncommitted until the user approves completion. For user-created WIP checkpoints follow the device handoff instructions in docs/exec-plans/README.md.

Starting an approved plan on `develop-agent` creates and switches to `<type>/<plan-name>`. The helper uses the plan's `Type` (feature, fix or refactor) and the lowercase, hyphenated filename without the date and extension. For example, a feature in `2026-12-31-dca-next-date.md` runs on `feature/dca-next-date`. Resuming uses the same branch. Plans started elsewhere keep the existing local workflow.

For a plan started on `develop-agent`, include both pushes and the merge in the completion approval. After the scoped commit, the helper pushes the plan branch to `origin`, switches to `develop-agent`, fast-forwards it to the approved commit, pushes it to `origin` and leaves it checked out. Both branches are retained. Archive-only completion skips publication.

Use /write-plan to draft scope, ordered checks, coverage, risk and any regression proof. Review overlapping work and obtain plan approval. Run /start-plan --plan docs/exec-plans/active/<file>.md and follow .broke-harness/commands/start-plan.md.

| Approved risk | Verification | Pre-fix reproduction | Independent audit | Who fixes | External review |
| --- | --- | --- | --- | --- | --- |
| Light | Focused | Optional | Optional | Implementer | Optional |
| Standard | Full | When reproducible | Required | Implementer for failed checks, fixer for audit findings | Optional |
| Critical | Full | Required for fixes | Required | Separate fixer | Required |

Choose the verification list during planning. Every pass requires all approved commands, serial by default. Set `risk.audit` or `risk.externalReview` to true to opt in to extra review. Plans without a risk field keep the previous audit, fixer, external review pause and regression requirements. Every plan still needs approval before implementation, a clean committed baseline, scope checks, behavioral coverage and explicit completion approval.

For independent commands, add `"parallelGroups":[[1,2],[4,5]]` to the Harness Contract. This example runs checks 1 and 2 together, waits for both, runs 3 alone, then runs 4 and 5 together. Use disjoint groups of 2–4 consecutive one-based `verify` indices. Avoid shared writable outputs, ports or databases. Results retain plan order.

After a local verification failure, use `node tools/harness/run.mjs --plan <path> --retry` to recheck failures first. Add `--affected 1,3` for other affected checks or prerequisites. Use a normal run when dependencies are unclear. If the subset fails, omitted commands show SKIP. If it passes, all commands run again with fresh logs before audit or completion. Selecting every check runs the list once. Use retries when another failure would waste significant time. A successful subset costs an extra run of those checks.

Run --reproduce before application edits for every automated regression entry. Use the same approved commands after corrections. Corrections have no fixed attempt limit. Stop on recurring regressions or repeated failures without new evidence. Review disputed feedback with the user before edits. After all applicable reviews, request explicit approval for archival and a scoped commit with a proposed message. Refresh stale evidence and reopen applicable review after edits.

```text
node tools/exec-plans/complete-plan.mjs docs/exec-plans/active/<file>.md --harness .tmp/harness-report.json [--audit .tmp/audit-result.json] --approve <current-change-fingerprint> --commit-message "<implementation summary>"
```

Omit --audit only for unaudited light work. The helper validates first, archives the plan, then stages and commits the approved files plus archival. A failed gate never commits. If the commit fails, report the failure, preserve archival and any staging, and finish the scoped commit after resolving the cause. Report the archive path, commit hash, message and any publication result. If publication fails after the commit, report the completed steps and commit hash. Inspect both branches and finish only the outstanding steps after resolving the cause. Never force-push, reset, repeat archival or create a second completion commit. Declined approval leaves the plan in-progress and uncommitted. For an explicit archive-only request, omit --commit-message.

/update-docs is a separate, explicitly user-invoked maintenance command. It cleans maintained docs and updates their index/links from repository evidence. It never runs automatically after a plan and does not modify application code or historical plans.

`/commit [--plan <path>]` creates a local commit from staged changes outside an in-progress plan. It uses the plan's type as the subject prefix, for example `feature/Add task filters`.

Invoke `broke_harness` once to use bare workflow command names during the current agent conversation. Refresh the installed harness from the current skill bundle with `broke_harness update`.

Portable mode installs .agents/skills/<command>/SKILL.md plus canonical instructions in .broke-harness/commands/. Use the host's normal skill invocation or explicitly ask it to follow the file if slash discovery differs. The host's actual tools/permissions govern access; this mode does not install a sandbox. The optional OpenCode adapter targets the V2 plugin API: it registers six namespaced roles through an agent transform, preserves OpenCode agent settings, and binds the completed background audit result to the current harness run before writing `.tmp/broke-audit-receipt.json`. OpenCode 1.18.29+ can still call the legacy `server()` export. Require independent audit and fixer delegation where selected by the approved workflow. OpenCode also delegates application writes. Live OpenCode compatibility must be verified in the target environment. CI setup is out of scope.
