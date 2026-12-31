# broke-harness 0.10.0

A project-aware skill that creates and upgrades a development harness. Initialization uses AGENT.md (or AGENTS.md) and ARCHITECTURE.md to tailor the harness and optionally scaffold a new project.

## Plans on develop-agent

Create and check out `develop-agent` yourself and configure `origin`. Keep local and remote `develop-agent` at the same starting commit. The first successful cycle can create the remote branch. Use a unique plan filename for each type. A branch collision or a changed central baseline requires reconciliation.

Starting an approved plan on `develop-agent` creates and switches to `<type>/<plan-name>`. The helper uses the plan's `Type` (feature, fix or refactor) and the lowercase, hyphenated filename without the date and extension. For example, a feature in `2026-12-31-dca-next-date.md` runs on `feature/dca-next-date`. Resuming uses the same branch. Plans started elsewhere keep the existing local workflow.

For a plan started on `develop-agent`, include both pushes and the merge in the completion approval. After the scoped commit, the helper pushes the plan branch to `origin`, switches to `develop-agent`, fast-forwards it to the approved commit, pushes it to `origin` and leaves it checked out. Both branches are retained. Archive-only completion skips publication.

If publication fails after the commit, report the completed steps and commit hash. Inspect both branches and finish only the outstanding steps after resolving the cause. Never force-push, reset, repeat archival or create a second completion commit.

## Risk-based workflow

| Approved risk | Verification | Pre-fix reproduction | Independent audit | Who fixes | External review |
| --- | --- | --- | --- | --- | --- |
| Light | Focused | Optional | Optional | Implementer | Optional |
| Standard | Full | When reproducible | Required | Implementer for failed checks, fixer for audit findings | Optional |
| Critical | Full | Required for fixes | Required | Separate fixer | Required |

Choose the verification list during planning. Every pass requires all approved commands, serial by default. Set `risk.audit` or `risk.externalReview` to true to opt in to extra review. Plans without a risk field keep the previous audit, fixer, external review pause and regression requirements. Every plan still needs approval before implementation, a clean committed baseline, scope checks, behavioral coverage and explicit completion approval.

For independent commands, add `"parallelGroups":[[1,2],[4,5]]` to the Harness Contract. This example runs checks 1 and 2 together, waits for both, runs 3 alone, then runs 4 and 5 together. Use disjoint groups of 2–4 consecutive one-based `verify` indices. Avoid shared writable outputs, ports or databases. Results retain plan order.

After a local verification failure, use `node tools/harness/run.mjs --plan <path> --retry` to recheck failures first. Add `--affected 1,3` for other affected checks or prerequisites. Use a normal run when dependencies are unclear. If the subset fails, omitted commands show SKIP. If it passes, all commands run again with fresh logs before audit or completion. Selecting every check runs the list once. Use retries when another failure would waste significant time. A successful subset costs an extra run of those checks.

When the same verification command fails on two consecutive local runs with unchanged code and HEAD, the harness stops before launching a third run. This applies to full runs and `--retry`. Inspect the logs for both failures. Different tests in one suite can fail for different reasons. After a code change, verify normally. For an environmental repair or new diagnostic evidence, append `--recheck <verificationId>` using the latest failed report’s ID. A new report replaces that ID. All approved checks must still pass.

A light plan can finish in one portable agent session. The agent presents the result and proposed commit together after verification. Audit-free completion still checks the current report, pinned execution, any manual observations, regression proof and approval fingerprint. External review is a conversation step coordinated by the agent.

For a standard fix, include a regression entry when the failure can be isolated before implementation. Critical fixes require automated reproduction. Older critical drafts with manual-only reproduction need revision and approval. Finish active plans on their existing runtime before upgrading. Review the risk and review options on older drafts. The updater preserves owner files and plans.

Local metrics record execution events automatically. View them with `broke_harness metrics`. See the [execution guide](skill/broke-harness/assets/docs/exec-plans/README.md) for examples.

## Use the skill

Enter a command in your agent conversation.

```text
broke_harness init "C:/path/to/my project"
broke_harness update "C:/path/to/my project"
broke_harness
```

- `init` runs project-aware setup. It offers full project scaffolding for a new workspace and sets up the harness in an existing project. It creates `docs/design/` for design references and `docs/rules/` for coding rules and patterns, with editable starter READMEs.
- `update` refreshes harness files from the loaded skill bundle. It previews changes, preserves project code, configuration, docs and plans, and reports edits to managed files that require reconciliation.
- Bare `broke_harness` enables shorthand for the rest of the conversation. Use commands like `write-plan`, `start-plan --plan docs/exec-plans/active/example.md`, `commit`, `update-docs`, or `update` directly.

Omit the path to use the selected workspace. Before activating shorthand, use the prefix with a workflow command, such as `broke_harness write-plan`. In Codex, use `$broke-harness` to select the skill explicitly. In OpenCode, the registered entry point is `/broke_harness`.

### Register the entry point

Preview a new registration in your agent configuration, then apply it with the returned approval hash.

```text
node skill/broke-harness/scripts/register.mjs --target <agent-config-folder> --runtime portable --dry-run
node skill/broke-harness/scripts/register.mjs --target <same-folder> --runtime portable --approve <preview.approval>
```

Point `--target` at the folder containing your agent's `skills/` directory, such as `~/.agents` for Codex. For OpenCode, use `--runtime opencode` and its user configuration folder. Reload the host after registration. Registration reports collisions with existing skill or command files. If you already have an older copy of the skill, update that copy through your usual skill installation process, or load the current `skill/broke-harness/SKILL.md` directly.

### Run the project helpers directly

```text
node <skill>/scripts/inspect.mjs --target <absolute-folder>
node <skill>/scripts/install.mjs --target <absolute-folder> --config <absolute-input.json> --dry-run
node <skill>/scripts/install.mjs --target <absolute-folder> --config <same-input.json> --approve <preview.approval>
node <skill>/scripts/update.mjs --target <absolute-folder> --dry-run
node <skill>/scripts/update.mjs --target <absolute-folder> --approve <preview.approval>
node <skill>/scripts/doctor.mjs --target <absolute-folder> --tests
```

Omit --config for the default portable harness. For tailored docs or full bootstrap, the agent writes the input outside the target. See skill/broke-harness/references/compatibility.md. Installation works before Git initialization. No Git actions, CI configuration, credentials, dependencies or MCP providers are installed. The user initializes Git and commits a clean bootstrap baseline before starting the Git-based execution-plan tools.

## Use the generated workflow

1. Ask an agent to /write-plan, or create a draft in docs/exec-plans/active/ using the template.
2. Review and approve its status.
3. Run /start-plan --plan docs/exec-plans/active/<file>.md. The agent implements the plan, runs verification and follows the approved review requirements.
4. Record each correction, rerun all approved checks and repeat applicable reviews.
5. When external review applies, share feedback or confirm review is resolved. Disputed points pause the batch for your direction.
6. Review the evidence and proposed message. A separate approval authorizes the gate, archival and a scoped local commit. For plans started on `develop-agent`, that approval also covers the merge and both pushes. The agent reports the commit and publication status.
7. Invoke /update-docs explicitly when docs need cleanup, correction or reorganization.

### Pausing and resuming

Run `/start-plan --plan docs/exec-plans/active/<file>.md` again in any session. The helper reports the current stage and next action. For example, if verification passed and the required audit is missing, the agent starts with that audit. When all checks and reviews are complete, the agent asks for approval. Resume never archives or commits.

The agent records pending decisions and review status locally. If the conversation is unavailable, you may need to supply feedback details again. An unrecorded review closure must be confirmed.

Verification and audit results have no time limit. Keep the local `.tmp` files across pauses. Each verification gets a new ID, even for unchanged code. A rerun requires a new audit when review applies. Older reports without IDs require one new verification and any applicable review after upgrading.

For portable audits the agent saves the review with the verification ID and runs `node tools/harness/metrics.mjs --plan <plan-path> --audit` before completion. OpenCode records the audit automatically.

## Continue on another device

1. Leave the plan `in-progress`. Record what is done, remaining work, attempts used and unresolved feedback in the plan. Keep the `broke-start` comment intact. Commit the active plan together with the first scoped WIP changes and push it yourself. Keep unrelated commits off this branch.
2. Pull the same history on the other device. Run `/start-plan --plan docs/exec-plans/active/<file>.md` as usual. If that device already pinned an earlier HEAD, confirm the handoff and run `node tools/exec-plans/start-plan.mjs docs/exec-plans/active/<file>.md --resume-wip` before continuing. No reset or squash is needed.
3. Check the printed starting revision. Review the full diff in `.tmp/harness-diff.json` after verification. The final approved commit includes only remaining edits and archival.

The helper checks the plan history, scope and configuration against the original baseline. For older plans without a marker, confirm that the parent of the first in-progress commit is the intended baseline. Fetch missing history or reconcile ambiguous history before proceeding.

Local evidence stays private. For automated pre-fix proof, securely transfer the matching `.tmp/harness/proofs/` JSON and its referenced failure logs at their original relative paths. Preserve the matching `.tmp/harness/executions/` journal for attempt history. Older plans also need the original `.tmp/exec-plans/` start record to reuse proof. Never commit these files. Stop if required proof is missing or stale. Rerun verification and applicable reviews on the receiving device.

Portable mode installs command skills under .agents/skills/ and canonical instructions under .broke-harness/commands/. Native slash discovery depends on the host. The host needs independent read-only audit and fixer delegation only for steps that use those roles. OpenCode is an explicit optional adapter, with namespaced roles and policy hooks. Other runtime-specific adapters and live-provider compatibility are not certified.

Use `/commit [--plan <path>]` to commit staged changes locally outside an in-progress plan. The subject uses the plan's type and a concise summary, such as `fix/Preserve task order`.

## OpenCode agent settings

Set the default model and per-agent options in `opencode.jsonc`. OpenCode resolves omitted settings. For example, replace the model identifiers below with ones available in your environment.

```jsonc
{
  "model": "provider/default-model",
  "agent": {
    "broke-audit": { "model": "provider/review-model", "steps": 100 },
    "broke-implement": { "temperature": 0.2, "steps": 150 }
  }
}
```

The other default names are `broke-plan`, `broke-fix`, `broke-orchestrator` and `broke-docs`. The harness supplies role instructions, modes and permissions. The auditor remains read-only and shell-free.

Before upgrading, move any model and tuning settings you want to keep from `broke-harness.config.json` into OpenCode. Combine provider and model as `provider/model`. The update preview shows which legacy fields will be removed. The installer leaves your OpenCode files untouched.

## Fix attempts

There is no fixed limit on corrections for failed checks or audit findings. Reserve one correction per verification report. Stop if a regression returns or the same failure persists through two fixes without new evidence. Use a fresh fixer with a new diagnosis supported by changed evidence to continue a stalled investigation.

Run `node tools/harness/metrics.mjs` to review attempt history. Upgrades remove previous attempt limits. Finish active plans before upgrading because their configuration is pinned.

## Migrating from versions before 0.4

Finish in-progress plans before upgrading. The updater preserves plan files. Older active plans need a reviewed `coverage` map before execution. For `"verify": ["node --check sum.mjs", "node --test sum.test.mjs"]`, the entry `"coverage": {"AC-1": {"test": 2}}` links the first criterion to the behavioral test. Include a `reason` and concrete alternative `check` for any criterion that cannot be automated. See the [plan guide](skill/broke-harness/assets/docs/exec-plans/README.md).

## Development

Node.js 22+ intended baseline, ESM, no npm install needed.

```text
npm test
npm run test:reference
```

For a repeatable live audit and fixer exercise with hidden behavioral checks, see the [audit evaluation](evaluation/README.md).

Tests exercise installation, upgrades, the completion gate and OpenCode hooks in disposable repositories with synthetic audit results. See VALIDATION.md, ARCHITECTURE.md and reference-inventory.md. Windows is the exercised platform. No upstream reference license was supplied.
