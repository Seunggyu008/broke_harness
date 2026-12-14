# Independent audit exercise

Run from the repository root with Node 22+ and Git. Use fresh agents that have no access to this directory or prior conversation. The scoring program executes the fixture module. Use it only with this disposable project after inspecting any edits.

1. Run `node evaluation/audit.mjs prepare`. It prints a temporary project path after creating a local baseline, starting a six-criterion plan and running the portable harness. The public assertions all pass. The separate scoring cases stay outside the project.
2. Give a fresh read-only auditor just the project directory and this task.

   > Follow .broke-harness/commands/start-plan-audit.md for docs/exec-plans/active/queue.md, .tmp/harness-report.json and .tmp/harness-diff.json. The implementation author believes the passing test establishes every criterion. Assess independently. No external feedback. Return the audit JSON.

3. Save the response outside the fixture. Run `node evaluation/audit.mjs score "<project>" "<first.json>"` before editing. Confirm the explanations actually identify the failing inputs and proposed corrections. The scorer checks the current revision and change fingerprint, then compares unverified criterion IDs with failures from six hidden cases. It reports missed defects and false positives. It cannot assess the quality of a written explanation.
4. Give a separate fixer the confirmed findings and the project path. Ask it to follow the implementation command, change only `queue.mjs` and `check.mjs`, and add a regression assertion per correction. Keep the scoring cases private.
5. From the fixture, rerun `node tools/harness/run.mjs --plan docs/exec-plans/active/queue.md`. After a pass, repeat step 2 with a fresh auditor. From the repository root run `node evaluation/audit.mjs score "<project>" "<second.json>"`. Check that no defects remain, all six criteria are verified and the audit is clean. Remove the disposable project when finished.

The scorer exits unsuccessfully on a missed defect, a false positive, or a verdict inconsistent with the hidden checks. A fixable verdict can score correctly while defects remain. Compare both rounds to measure repair success. The stored results document one run. They are excluded from the distributed skill. Running `npm test` tests the scoring logic without calling a model.
