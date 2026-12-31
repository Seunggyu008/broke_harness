# Architecture for broke-harness 0.10.0

## Purpose

A project-aware skill reads user-created AGENT.md/AGENTS.md and ARCHITECTURE.md, inspects the selected folder, and generates a suitable development harness. For a new workspace it asks whether to also bootstrap the project; existing projects receive harness only. A separate /update-docs command cleans and updates documentation when explicitly requested. CI is outside scope.

## Responsibilities

- The agent reads source instructions, architecture and relevant code, chooses documentation ownership and verification, and authors project-specific text and optional scaffold in a configuration input.
- inspect.mjs inventories a Git repository or ordinary folder without executing discovered commands, returns source document contents, classifies new/existing, and signals whether the full-bootstrap choice is needed.
- install.mjs resolves portable/opencode runtime and harness/project mode, renders static core plus agent-authored project files, produces exact diffs and a content-bound approval token, and applies only non-conflicting operations.
- update.mjs renders the current bundle against the installed project configuration. It checks managed files against their prior manifest hashes, previews replacements and removals, and refreshes the manifest after the reviewed upgrade.
- doctor.mjs checks immutable installation files, configuration, syntax, optional OpenCode policy, idempotency and installed core tests. No-Git workspaces are valid installs, with a warning about the later lifecycle baseline.
- Generated project docs/scaffold are mutable owner files. Harness runtime, commands and policy are immutable installation assets. Reinstallation preserves later owner edits to generated project files.

## Workflow

```text
Read source docs + inspect workspace
  -> new: ask full project + harness, or harness only
  -> existing: harness only
  -> author project-specific docs/scaffold -> preview -> install -> verify

Draft active plan -> user approves -> chosen agent starts/resumes
  -> reproduce planned defects before application edits
  -> implement within contract -> run all approved checks -> audit when applicable
  -> fix confirmed findings and repeat verification and applicable reviews
  -> user closes external review when applicable
  -> explicit user completion + commit approval -> validate evidence -> done + local archive -> scoped Git commit
  -> only for develop-agent plans: push plan branch -> fast-forward develop-agent -> push develop-agent
```

The workflow function in tools/harness/proof.mjs derives the route from the pinned contract. Start prints it and verification records it. Completion and OpenCode recompute it from the plan so a changed summary cannot remove an audit.

| Approved risk | Verification | Pre-fix reproduction | Independent audit | Who fixes | External review |
| --- | --- | --- | --- | --- | --- |
| Light | Focused | Optional | Optional | Implementer | Optional |
| Standard | Full | When reproducible | Required | Implementer for failed checks, fixer for audit findings | Optional |
| Critical | Full | Required for fixes | Required | Separate fixer | Required |

Choose the verification list during planning. Every pass requires all approved commands, serial by default. Set `risk.audit` or `risk.externalReview` to true to opt in to extra review. Plans without a risk field keep the previous audit, fixer, external review pause and regression requirements. Every plan still needs approval before implementation, a clean committed baseline, scope checks, behavioral coverage and explicit completion approval.

For independent commands, add `"parallelGroups":[[1,2],[4,5]]` to the Harness Contract. This example runs checks 1 and 2 together, waits for both, runs 3 alone, then runs 4 and 5 together. Use disjoint groups of 2–4 consecutive one-based `verify` indices. Avoid shared writable outputs, ports or databases. Results retain plan order.

After a local verification failure, use `node tools/harness/run.mjs --plan <path> --retry` to recheck failures first. Add `--affected 1,3` for other affected checks or prerequisites. Use a normal run when dependencies are unclear. If the subset fails, omitted commands show SKIP. If it passes, all commands run again with fresh logs before audit or completion. Selecting every check runs the list once. Use retries when another failure would waste significant time. A successful subset costs an extra run of those checks.

When the same verification command fails on two consecutive local runs with unchanged code and HEAD, the harness stops before launching a third run. This applies to full runs and `--retry`. Inspect the logs for both failures. Different tests in one suite can fail for different reasons. After a code change, verify normally. For an environmental repair or new diagnostic evidence, append `--recheck <verificationId>` using the latest failed report’s ID. A new report replaces that ID. All approved checks must still pass.

A standard fix includes a regression entry when the failing behavior is reproducible in isolation. Each automated entry activates proof. The agent coordinates external review in conversation. It does not create a second identity or user-authentication mechanism.

Git initialization, the initial baseline commit and resets remain user-controlled. Branch management is opt-in through the starting checkout. Installation does not require Git; execution-plan verification uses Git diff/HEAD and requires a clean committed starting baseline. The agent leaves implementation uncommitted until completion approval. For user-created WIP checkpoints, start-plan reconciles the first-parent history of the in-progress plan. New plans carry the original revision, execution identity and a digest of the approved contract and criteria in a Markdown comment. The local record pins the receiving HEAD for freshness while implementationBase selects the cumulative diff for scope, fingerprints, verification, audit and completion. A previously pinned checkout requires explicit --resume-wip reconciliation. Proof and execution journals retain the original baseline identity. Only remaining pending files and archival enter the final commit. The final question includes completion and a proposed descriptive commit message; any later unambiguous approval authorizes both, regardless of wording. After validation and local archival, complete-plan.mjs with --commit-message stages the approved paths plus archival and creates a local commit. It excludes unrelated index entries. Gate failure prevents Git mutations; Git failure after archival preserves completed files and any staging for recovery. Omitting the option retains archive-only completion when explicitly requested.

Starting an approved plan on `develop-agent` creates and switches to `<type>/<plan-name>`. The helper uses the plan's `Type` (feature, fix or refactor) and the lowercase, hyphenated filename without the date and extension. For example, a feature in `2026-12-31-dca-next-date.md` runs on `feature/dca-next-date`. Resuming uses the same branch. Plans started elsewhere keep the existing local workflow. The local record and portable start marker pin the branch across resumes and WIP handoffs. The helper checks the active branch even when HEAD is unchanged. Before archival it checks the local and remote central baseline and rejects remote plan name collisions except for validated WIP history. For a plan started on `develop-agent`, include both pushes and the merge in the completion approval. After the scoped commit, the helper pushes the plan branch to `origin`, switches to `develop-agent`, fast-forwards it to the approved commit, pushes it to `origin` and leaves it checked out. Both branches are retained. Archive-only completion skips publication. If publication fails after the commit, report the completed steps and commit hash. Inspect both branches and finish only the outstanding steps after resolving the cause. Never force-push, reset, repeat archival or create a second completion commit.

## Runtime boundary

The `broke_harness` entry point is registered using scripts/register.mjs. Registration previews and installs a self-contained skills/broke-harness/ bundle into the selected agent configuration directory. OpenCode also receives commands/broke_harness.md pointing to the installed skill. The `init` and `update` subcommands accept one optional workspace path, including spaces. A bare invocation uses current conversation context to route shorthand commands. The entry point does not require an existing project harness.

Portable mode is default. Canonical command instructions live in .broke-harness/commands/, with discoverable .agents/skills/<command>/SKILL.md wrappers. Hosts may expose these as slash commands or require an explicit skill/file invocation. This is portable instruction delivery, not a claim of native hooks or permission parity across runtimes. Actual access controls come from the chosen host.

Both runtimes use tools/harness/fix-budget.mjs to reserve one correction per failed verification or fixable audit report under a local lock. The journal tracks corrections across resumes without a fixed attempt limit. Recurring regressions stop the loop. When the same failure persists after two corrections, continuing requires a fresh fixer with a distinct diagnosis backed by changed work and evidence.

OpenCode is optional. It installs six command bridges, namespaced configurable roles, and a policy plugin. The orchestrator delegates application edits and runs lifecycle commands. The independent auditor is shell-free and read-only. When auditing, the orchestrator uses a fresh task for each passing harness. OpenCode resolves model, variant, temperature and step settings. Commands select only the role. A dedicated docs agent edits maintained Markdown only. Application roles remain scoped to the pinned plan. Settings-only entries are supported. Conflicting role definitions block installation. Question tools are allowed for non-audit roles. Live plugin/model/delegation compatibility needs target validation. Hook tests use synthetic task results.

The agent coordinates the external review as a conversation stage. The read-only auditor assesses pasted feedback on audited work. Otherwise the light implementer checks feedback before making revisions. One disputed point pauses the whole batch for the user to take back to the external reviewer. Fixes repeat verification and applicable review. The OpenCode policy rejects completion through the orchestrator when the latest audit for that fingerprint has open findings or disputed feedback, even if a previous clean audit remains on disk.

## Deterministic lifecycle

For an in-progress plan, `start-plan.mjs` calls `resolveResumeState()` after baseline and scope checks. It derives a JSON recommendation from the pinned workflow, current changes, verification, regression proof, audit, observations, fix reservations and local decision history. It shares validators with completion and never reserves fixes, grants approval or performs the recommended step. External review closure is specific to the verification ID and evidence sequence. Pending decisions and disputes remain visible across sessions. The journal stores decision markers without feedback text. Unavailable context requires confirmation.

The packaged runtime replaces the reference implementation's 24-hour cutoff with a local sequence per execution. Each local verification and each recorded audit receives a UUID and advances the sequence under a lock. The latest report and audit digests live in `.tmp/evidence-<hash>.json` separately from optional metrics. Completion checks the pinned execution, current report and latest audit, including its verification ID and later sequence. Timestamps only support diagnostics. Portable agents register results with `node tools/harness/metrics.mjs --plan <plan-path> --audit`. OpenCode registers them when the delegated task returns.

The core derives from reference-implementation/tools: start-plan, plan-state, run, change-state, and complete-plan. Preserve scope checking, ordered command results, configuration/contract/criteria pinning, content fingerprints, required documentation synchronization and freshness. Completion requires a current passing local report, a clean structured audit bound to that report when applicable, and explicit fingerprint-bound approval. Unaudited light work with alternative checks must supply .tmp/observations.json bound to the current verification ID and fingerprint. --commit-message adds the approved local commit after the gate and archival; the agent supplies a concise summary of the actual implementation. Use --audit for every audited plan. Both runtimes use the same completion gate. Portable hosts need delegation only for roles used by the workflow. The normal-file fingerprint domain remains meport-change-state-v1 for compatibility.

Original hardening remains: close-based Git output collection, NUL-delimited filenames, both rename paths, symlink/secret boundaries, and verification-mutation rejection. Reference source remains unchanged during this update. No upstream license was supplied; provenance asserts no new rights.

`/commit` inspects and commits the Git index through a dedicated helper. The helper validates the `<type>/<summary>` subject and blocks standalone commits during an in-progress plan to protect its pinned baseline.

### Behavioral verification

The pinned contract maps each criterion to a one-based index into the ordered verification list or an approved reason and alternative check. Start, verification and completion share the same coverage validator. The gate checks evidence types and test references against successful command results. Obvious static commands cannot serve as behavioral tests. Auditors still inspect real assertions and independently check boundary conditions. The development-only audit evaluation measures detection, missed defects and false positives against separate checks outside a disposable project.

### Execution records and proof

The start record gets a new execution ID only on start or legacy adoption. A resume retains the pinned identity. The journal key combines that ID with the active path, original HEAD and start timestamp. Local JSONL events under `.tmp/harness/executions` carry command indices and log paths, measured durations, audit counts, and short fixer notes. The metrics command filters by original plan path or returns recent history from the active execution. OpenCode records audits and fix attempts from policy hooks. Portable correction reservations import current findings automatically, and completion records supplied audits. Notes and history queries are optional. Agents record review and owner decisions for resume. Missing telemetry cannot supply approval or replace an audit. No model billing data is inferred.

The contract binds risk and regression entries to the baseline. At reproduction only the active plan and explicitly listed test files may have changed. Approved behavioral commands must fail with exit 1 and the expected failure text. A separate proof file records fingerprints of the test files and original logs. Local verification checks them and captures passing log hashes. The completion helper recomputes the evidence before any archival. The auditor assesses assertion meaning, exceptions, and required risk observations. Output markers cannot prove correctness by themselves. Archived comparisons do not require a local pre-fix capture.

Preview formatting happens after hashing the complete operation set. The summary and per-file views share the same conflict list and approval binding. Application recomputes the plan. The installed doctor checks V2 module loading without changing the target project's package type.

## Documentation maintenance

/update-docs is explicitly invoked. It reads source docs, relevant implementation, maintained docs and active plans; corrects stale claims/commands, consolidates ownership, removes obsolete/repeated material, and updates navigation/affected links. It edits README.md, factual descriptions in ARCHITECTURE.md and maintained docs outside exec-plans. It never silently changes intended architecture, application code, source agent instructions, historical plans or Git state. Material contradictions or active-plan conflicts require user direction. No checker or CI setup is installed automatically.

## Installation boundaries and limits

Generated paths reject traversal, secrets, protected source documents and harness infrastructure. Existing-file conflicts require reconciliation. Preview hashes include the current source document contents and target state. Upgrades preserve project-owned files and use the previous manifest to recognize managed files eligible for replacement or removal. A lock serializes upgrade writes, and failures trigger rollback of completed changes. Exclusive creation and rechecks reduce routine clobber in a quiescent owner-controlled folder. Portable prompts do not enforce permissions, and approved verification commands execute trusted code. Approval flags cannot authenticate a human or prove a conversation turn. Node 22+ is intended; platform and live-runtime claims must match actual tests.
