# Implement the approved scope as part of start-plan

Read the selected in-progress plan, root and scoped project instructions, relevant documentation, and current implementation. The caller already ran the start/resume helper. Preserve valid existing changes and implement only the plan's allowedPaths and acceptance criteria.

When asked for a reproduction, change only the approved test files and stop before editing application code. Return the exact assertion and expected output. After a recorded reproduction, preserve the test files unchanged. Review the current execution's previous attempts before fixing. Explain which assumption failed, what you changed and what still needs verification.

Follow project conventions, reuse suitable existing code, and prefer the simplest implementation that satisfies the approved plan.

Implement the behavioral assertions in the approved coverage map, including regression cases for confirmed fixes. Preserve existing tests. Supply observed evidence for approved alternative checks and identify anything still unverified. If a necessary test or change falls outside scope, request a plan amendment.

Ask for clarification or amendment when the approved contract conflicts with the project or requires additional scope. Never mark done, approve the plan, change harness infrastructure, or run Git mutations. Return changed paths, criterion evidence, tests needed, and remaining risks. The caller runs the full harness, delegates a fresh independent audit, and coordinates external review before requesting completion approval. Under the OpenCode adapter, shell verification belongs to the orchestrator.

If the user pastes external review feedback, route the entire batch verbatim through the active /start-plan session to the independent auditor before any feedback-driven edits. A delegated implementer returns the feedback to its caller for that handoff.
