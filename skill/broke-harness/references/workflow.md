# Installed development workflow

The user owns Git initialization, the initial baseline commit, branches and pushes. Installation accepts a normal folder. The deterministic execution-plan tools use Git diff and HEAD, so the user must establish a clean committed baseline before starting the first plan. Keep implementation uncommitted until the user approves completion and its local commit.

Use /write-plan, or ask any agent to write a draft under docs/exec-plans/active/ using TEMPLATE.md. Map each criterion to a behavioral test in the ordered verify list or justify an alternative check. The user reviews the coverage and approves the plan. Coordinate materially overlapping active plans before authoring. Read the root AGENT.md/AGENTS.md and ARCHITECTURE.md, then select relevant project docs through docs/INDEX.md.

Run /start-plan --plan docs/exec-plans/active/<file>.md using the agent chosen by the user. It starts or resumes the pinned plan, implements within allowedPaths and runs ordered verification. After a passing harness it delegates a fresh read-only audit. A fixer handles verification failures and confirmed audit findings, with five total attempts across both. The agent reruns the full harness after each fix and delegates a fresh audit once it passes. Ask about clarification or divergence before dependent changes. Scope, baseline, failed verification and stale evidence remain blockers.

After a clean audit, store the result in .tmp/audit-result.json and share the plan, scoped diff, verification results, criterion evidence and remaining risks for the user's external review. Leave the plan in progress and wait for the user to share feedback or confirm review is resolved. They can paste feedback into the implementation or audit session. The orchestrator gets a point-by-point independent assessment before delegating any edits. Confirmed, in-scope fixes go through verification and a fresh internal audit, followed by another external review pause. If any point or proposed correction is disputed, the entire batch waits while the user takes the assessment back to the external reviewer.

Once the user closes external review and the current internal audit is clean, ask for approval for completion, archival and a scoped commit with a concise message. Any unambiguous approval in a later message authorizes those actions while the reported evidence remains current. Run the completion helper with both artifacts.

```text
node tools/exec-plans/complete-plan.mjs docs/exec-plans/active/<file>.md --harness .tmp/harness-report.json --audit .tmp/audit-result.json --approve <current-change-fingerprint> --commit-message "<implementation summary>"
```

Completion requires a clean, complete, fresh audit matching the current passing harness. Changed implementation requires new verification, a fresh independent audit, and external review on the new diff before completion approval. Refresh aged evidence before asking for approval again. The helper validates first, archives the plan, then stages and commits the approved files plus archival. A failed gate never commits. If Git fails, report the failure, preserve archival and any staging, and finish the scoped commit after resolving the cause. Report the archive path, commit hash and message. Declined approval leaves the plan in-progress and uncommitted. For an explicit archive-only request, omit --commit-message.

/update-docs is a separate, explicitly user-invoked maintenance command. It cleans maintained docs and updates their index/links from repository evidence. It never runs automatically after a plan and does not modify application code or historical plans.

`/commit [--plan <path>]` creates a local commit from staged changes outside an in-progress plan. It uses the plan's type as the subject prefix, for example `feature/Add task filters`.

Invoke `broke_harness` once to use bare workflow command names during the current agent conversation. Refresh the installed harness from the current skill bundle with `broke_harness update`.

Portable mode installs .agents/skills/<command>/SKILL.md plus canonical instructions in .broke-harness/commands/. Use the host's normal skill invocation or explicitly ask it to follow the file if slash discovery differs. The host's actual tools/permissions govern access; this mode does not install a sandbox. The optional OpenCode adapter supplies six command bridges, dedicated namespaced roles, and policy hooks. Both runtimes require independent audit and fixer delegation. OpenCode also delegates application writes. Live OpenCode compatibility must be verified in the target environment. CI setup is out of scope.
