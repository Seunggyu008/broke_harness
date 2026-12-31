# Provenance and intentional contract changes

The deterministic runtime and original regression suites derive from the supplied reference-implementation/tools. No upstream license was supplied; this bundle asserts no new third-party rights. The normal-file fingerprint domain remains meport-change-state-v1.

Version 0.10 adds the [develop-agent branch workflow](workflow.md). For a plan started on `develop-agent`, include both pushes and the merge in the completion approval. After the scoped commit, the helper pushes the plan branch to `origin`, switches to `develop-agent`, fast-forwards it to the approved commit, pushes it to `origin` and leaves it checked out. Both branches are retained. Archive-only completion skips publication.

Version 0.9 introduces [risk-based execution](workflow.md). Only explicit light plans allow unaudited completion. Manual alternatives still require current observations. The contract and every approved command remain pinned. This supersedes the earlier universal audit and external review steps.

Version 0.8 incorporates the 0.5 OpenCode V2 adapter. It adds compact views of a single content-bound preview, local execution journals and verified pre-fix evidence. Risk and regression entries are pinned in the existing contract. Metrics are diagnostic and cannot satisfy a verification or approval requirement. Automated proof checks local command output and file hashes. The auditor still decides whether an assertion tests the reported defect.

Version 0.4 pins a coverage entry per acceptance criterion in the existing Harness Contract. Start, verification and completion validate test indexes or explicit alternative checks. The clean audit must match the approved evidence method. Historical comparison of archived plans without coverage remains available. Source assets are rendered with LF endings, and recognized editor metadata no longer suppresses the bootstrap choice.

0.2 changes the product contract to match the user-directed workflow:

- Installation accepts folders before Git initialization. Source instruction/architecture contents inform an agent-authored project design; deterministic helpers classify, preview, validate, install and diagnose it.
- A new workspace offers full project bootstrap or harness only. Existing projects receive harness only. User-owned source documents and existing project files are preserved.
- Portable command skills are the default; OpenCode is optional. Five commands cover writing, implementing, reporting, independent auditing, and explicit docs maintenance.
- /start-plan delegates a fresh read-only audit after each passing harness. The completion gate requires a clean structured audit tied to the current passing local report and explicit approval.
- /update-docs explicitly reconciles maintained docs with code and documented intent, without implementation or Git mutations.
- /commit explicitly creates a local commit of staged changes outside an in-progress plan, with a concise subject prefixed by the plan type.
- Final completion approval includes a scoped local commit with a descriptive message: any later unambiguous approval, regardless of wording, runs the gate, archival and commit through --commit-message. Invalid evidence prevents committing. Git setup, the initial baseline commit, and branch operations outside the develop-agent workflow remain user-controlled. Local lifecycle checks still depend on an initialized repository, clean starting baseline, immutable contract/criteria, scope, ordered verification and current content fingerprints. No CI setup is generated.

Existing hardening remains: Git collectors wait for close; NUL-delimited paths and both rename sides are scoped; symlink fingerprints do not follow targets; secret/traversal boundaries fail closed; verification mutations invalidate evidence; audit evidence must be complete, clean, fingerprint-bound and fresh. The reference implementation remains unchanged as historical input. Synthetic audit fixtures exercise artifact validation and the OpenCode policy hooks.
