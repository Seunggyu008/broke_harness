# broke-harness 0.8

A project-aware skill that creates and upgrades a development harness. Initialization uses AGENT.md (or AGENTS.md) and ARCHITECTURE.md to tailor the harness and optionally scaffold a new project.

## What changed in 0.8

- Preview installation or upgrade with `--dry-run --summary`. Inspect individual edits with `--dry-run --diff "<path>"`. Omitting either view returns the full preview. Each view uses the same content-bound approval. Stop on owner conflicts. Run `doctor.mjs --tests --summary` for concise successful test counts and full failures.
- Plans now classify risk as light, standard or critical. Every tier retains approval, ordered verification, independent audit, external review and the completion gate. Critical changes require a specific check and its observed outcome.
- For a reproducible fix, write only the regression test, then run `node tools/harness/run.mjs --plan <path> --reproduce` before application edits. The harness verifies the same test and its passing output after the fix. Review a specific alternative check when reproduction is impractical.
- Use `broke_harness metrics` or `node tools/harness/metrics.mjs` in an installed project. Add `--plan <active-path> --history` to see failures and previous fixes in the current execution. Metrics are local and optional. Approval and verification rely on separate evidence.
- The OpenCode adapter supports V2 background audit receipts and the legacy server interface. The same six roles handle all risk levels.

Finish any in-progress plan on its current runtime before upgrading. Review older fix drafts for regression coverage before approval. See the [execution guide](skill/broke-harness/assets/docs/exec-plans/README.md) for examples.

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
3. Run /start-plan --plan docs/exec-plans/active/<file>.md using the chosen agent. It implements the plan, runs the harness and delegates a fresh read-only audit after verification passes.
4. Verification failures and confirmed audit findings share five standard fix attempts. Each further attempt requires evidence of progress, up to eight by default. The orchestrator reruns verification after every fix and requests a fresh independent audit after every pass. Audits do not consume fix attempts.
5. After a clean audit, the agent shares the evidence and waits for your external review. Paste feedback into the implementation or audit session. The auditor assesses each point, then the orchestrator assigns confirmed, in-scope fixes and repeats verification and audit. If any point is disputed, take the complete assessment back to the reviewer before continuing.
6. Confirm the external review is resolved. The agent then asks for approval to run the completion gate, mark the plan done, archive it and commit with the proposed message. Your approval in a later message authorizes the local commit. The agent reports its hash and message.
7. Invoke /update-docs explicitly when docs need cleanup, correction or reorganization.

Portable mode installs command skills under .agents/skills/ and canonical instructions under .broke-harness/commands/. Native slash discovery depends on the host. The chosen host needs independent read-only audit and fixer delegation to run /start-plan. OpenCode is an explicit optional adapter, with namespaced roles and policy hooks. Other runtime-specific adapters and live-provider compatibility are not certified.

Use `/commit [--plan <path>]` to commit staged changes locally outside an in-progress plan. The subject uses the plan's type and a concise summary, such as `fix/Preserve task order`.

### Fix attempts

Set `policy.maxCombinedFixAttempts` in the install configuration to an integer from 5 through 8. A value of 5 disables extensions. The default of 8 permits up to three additional fixes, one at a time. Upgrading a legacy fixed limit of 3 or 5 adopts this default. Finish active plans before upgrading because their configuration is pinned.

Each extension requires a changed worktree and fewer failed commands, newly passing verification, fewer audit findings without more must-fix findings, or a fresh diagnosis supported by changed evidence. A recurring regression or two unsuccessful attempts at the same failure without new evidence stop the loop early. Run `node tools/harness/metrics.mjs` to see the reason for each extension, total `extendedAttempts` and the number of plans `completedAfterExtension`.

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
