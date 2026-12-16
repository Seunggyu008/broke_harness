# Configuration and compatibility

Node.js 22+ is the intended baseline; tests run on the available Node version. Installation requires an existing folder, not an initialized Git repository. Running the canonical regression suites with --tests still requires the Git executable. The plan lifecycle requires Git and a user-created clean committed baseline. No dependencies, credentials, MCP servers or CI are installed. macOS/Linux and native command discovery in other hosts require target validation.

Default runtime is portable. It installs command skills for the user's chosen agent without model selection or runtime hooks. OpenCode is an optional adapter with configurable role/provider/model identifiers. Other dedicated runtime adapters and cross-runtime orchestration are not supplied; portable command instructions can be followed by any capable agent using its existing tools.

Configuration is schemaVersion 1. Unspecified values inherit defaults. Example agent-authored bootstrap input, stored outside the workspace and passed with --config to preview and apply:

```json
{
  "schemaVersion": 1,
  "runtime": "portable",
  "bootstrap": "project",
  "project": {
    "summary": "Project boundaries and initial scope derived from AGENT.md and ARCHITECTURE.md.",
    "documentation": [
      { "path": "docs/PRODUCT.md", "content": "# Product\n\nProject-specific scope and implemented versus planned behavior.\n" }
    ],
    "scaffold": [
      { "path": "src/main.mjs", "content": "export const ready = true;\n" },
      { "path": "package.json", "content": "{\"type\":\"module\",\"scripts\":{\"check\":\"node --check src/main.mjs\"}}\n" }
    ]
  },
  "documentationSync": {
    "rules": [{ "trigger": ["src/**"], "require": ["docs/PRODUCT.md"] }]
  }
}
```

This schema is an illustration, not a universal application scaffold. The agent chooses actual files from the source documents. bootstrap: project requires a new workspace, both source documents and non-empty scaffold. bootstrap: harness never accepts application scaffold. Generated documentation must be Markdown under docs/, outside exec-plans. Traversal, secrets, hidden infrastructure, source instruction/architecture files and owned harness paths are refused. Existing-file conflicts never overwrite user content. Generated project files become mutable after install. [Harness upgrade](update.md) uses the manifest to refresh canonical assets.

To opt into OpenCode, set runtime: opencode. Partial role overrides use roles.plan, roles.implement, roles.audit, roles.fix with agent, provider, model, optional temperature and steps. Defaults use namespaced agent names to avoid changing built-in build/plan. Existing role collisions fail preview or runtime overlay loading rather than replacing owner settings. Names and model IDs do not establish provider availability. The OpenCode audit role is shell-free and read-only. Portable execution requires delegation only for the roles used by the approved workflow.

OpenCode defaults to 60 steps for planning, 150 for implementation, 100 for audits, and 150 for fixes. Portable step limits depend on the host's available controls.

The fixed policy fields are standardFixAttempts (5), requireIndependentAudit (true), auditReadOnly (true) and requireCompletionApproval (true). Set maxCombinedFixAttempts to an integer from 5 through 8 (default 8). Upgrades migrate legacy fixed limits of 3 and 5 to the new defaults and retain custom role settings. The standardFixAttempts field distinguishes an explicit new cap of 5 from a legacy installation.

Completion's approval token binds the reviewed diff, not a human identity or conversation turn. --commit-message creates the approved local commit only after validation and archival. The agent asks for both actions in its final question. The OpenCode shell grammar accepts a double-quoted message of up to 120 characters using letters, numbers, spaces and . , : / _ - ( ) punctuation. The standalone `/commit` helper accepts staged commits with `feature/`, `refactor/`, or `fix/` subjects. Raw Git commands remain denied. The requireIndependentAudit invariant protects required audits. Explicit light plans can omit the audit unless opted in. Any supplied audit must be clean and bound to the current passing local harness.

Every configured documentation-sync trigger requires at least one matching documentation change. The agent derives rules from actual project ownership, with user direction for ambiguity. Empty rules add no special synchronization contract; requiresDocs in each plan still applies. Never invent verification commands or claim an unexecuted check passed. OpenCode V2 plugin loading, agent registration, role-model enforcement, and background audit-result binding are integration-tested with synthetic child results; live provider/model availability and managed overrides remain environment-specific. The adapter uses the V2 `id` + `setup` definition and keeps a `server()` export for OpenCode 1.18.29+.
