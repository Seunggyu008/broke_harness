# Execution Plan: <short title>

## Metadata

- Status: `draft`
- Type: `feature | refactor | fix`
- Created: `YYYY-MM-DD`
- Owner: `<person or agent>`
- Target Area: `<target repository area>`
- Source Request: `<short summary or link>`

## Objective

<Describe the observable outcome in 1-3 sentences.>

## Non-Goals

- <Explicitly out of scope work>

## Active Plan Coordination

- Reviewed: `<each relevant file under docs/exec-plans/active/, or "No other active plans">`
- Coordination: `<path/scope/assumption overlap and confirmed ordering or scope decision, or "No material interaction">`

Before creating this file, inspect every active plan's planned changes and `Harness Contract.allowedPaths`. If another active plan may change this plan's paths, contracts, behavior, or implementation assumptions—or this plan may change theirs—obtain explicit confirmation from the user or designated owner before choosing an ordering, scope split, supersession, or combined behavior and before creating the plan. Record that decision above. Do not assume that a later plan or implementation will rebase automatically. For shared files with no material conflict, explain why sequential edits preserve both contracts.

## Context

- Docs: `<relevant existing project documents; use the documentation index when present>`
- Inspect: `<existing path>` — <why it matters>
- Current behavior: <brief facts needed to implement safely>

Do not list `AGENTS.md`, `docs/INDEX.md`, or this workflow guide; `/start-plan` already loads them. Do not use archived plans as current specifications.

## Planned Changes

- `<path or area>`: <concise change and any important contract effect>

This section explains the implementation. It does not add edit scope beyond `Harness Contract.allowedPaths`.

## Harness Contract

```json
{
  "risk": { "level": "standard", "reason": "<affected behavior and impact>" },
  "allowedPaths": [
    "<reviewed repository-relative path or glob>"
  ],
  "verify": [
    "<reviewed command that runs behavioral assertions>"
  ],
  "coverage": {
    "AC-1": { "test": 1 },
    "AC-2": { "test": 1 }
  },
  "requiresDocs": true
}
```

Choose light, standard or critical based on consequences. Critical needs an additional `check` describing a specific integration or boundary observation, optionally a one-based behavioral `test`. Use a focused verify list for light work and full verification otherwise. For fixes add a `regression` map when opting in on light work, when reproducible on standard work, and always for critical work. Independent audit is optional only for light work. External review is optional for light and standard. Set `risk.audit` or `risk.externalReview` to true to request extra review. See the [guide](README.md) for required proof and exception formats.

`allowedPaths` is the sole edit and audit scope. `verify` is the sole required-command list. Commands run from the repository root. The plan file itself is excluded from scope checks.

Map each criterion in `coverage` to its behavioral test using the one-based position in `verify`. Include test files in scope when assertions need changes. Static checks can run as additional commands. If automation is infeasible or inapplicable, replace that criterion's entry with a specific exception such as `{"reason":"The runner has no display","check":"Review the supplied recording for focus returning to the trigger when the modal closes"}`. Explicitly review exceptions with the user.

## Acceptance Criteria

- <One concrete observable outcome per top-level bullet>
- <Include required deterministic coverage or compatibility behavior>

The harness assigns stable-in-order IDs (`AC-1`, `AC-2`, and so on). The implementation report explains the evidence and remaining uncertainty for each criterion. When auditing, the independent auditor provides exactly one verified evidence record per ID before the agent requests completion approval.

## Optional Runtime Checks

Include only when rendered, device, or human observation would add useful evidence. These checks are not `/start-plan` completion gates.

- <Optional runtime observation>

## Risks / Follow-Ups

- <Known risk, open question, or explicitly optional later work>
