import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { computeChangeFingerprint } from "./change-state.mjs";
import {
  matchesGlob,
  parseAcceptanceCriteria,
  runVerification,
  runChecks,
  validateContract,
  validateCoverage,
} from "./run.mjs";

test("parallel groups overlap only approved neighbors and retain result order", async () => {
  const contract = { allowedPaths: ['src/**'], requiresDocs: false, verify: ['a','b','c','d','e'], parallelGroups: [[2,3]] };
  validateContract(contract, 'plan');
  for (const parallelGroups of [null, [1], [[1]], [[1,3]], [[0,1]], [[4,5,6]], [[1,2],[2,3]], [[1,2,3,4,5]]]) {
    assert.throws(() => validateContract({...contract, parallelGroups}, 'plan'), /parallelGroups/);
  }
  const events = [];
  const results = await runChecks(contract, '.', undefined, async command => {
    events.push(command);
    if (command === 'b') await Promise.resolve();
    events.push(command.toUpperCase());
    return command;
  });
  assert.equal(events.join(''), 'aAbcCBdDeE');
  assert.deepEqual(results, contract.verify);
});

test("coverage maps every criterion to a behavioral command or a justified alternative", () => {
  const criteria = [{id: "AC-1"}, {id: "AC-2"}];
  const alternative = {reason: "Device unavailable to the runner", check: "Inspect a recording of the real device reconnecting"};
  const verify = ["node --check queue.mjs", "node --test"];
  const valid = {"AC-1": {test: 2}, "AC-2": alternative};
  validateCoverage({verify, coverage: valid}, criteria);
  for (const coverage of [undefined, {}, [], {"AC-1": {test: 2}}, {...valid, "AC-3": alternative}]) {
    assert.throws(() => validateCoverage({verify, coverage}, criteria), /map every AC/);
  }
  for (const entry of [null, {test: 0}, {test: 3}, {test: "2"}, {test: 1.5}, {...alternative, test: 2},
    {reason: "TBD", check: "Inspect"}, {reason: "No device"}, {...alternative, check: " "}]) {
    assert.throws(() => validateCoverage({verify, coverage: {...valid, "AC-2": entry}}, criteria), /AC-2/);
  }
});

test("syntax checks can supplement behavioral tests but cannot stand in for them", () => {
  for (const command of ["node --check add.mjs", "node -c add.js && git diff --check", "npm run lint",
    "python3 -m py_compile app.py", "npx tsc --noEmit", "dotnet build", "git diff --check"]) {
    const coverage = {"AC-1": {test: 1}};
    assert.throws(() => validateCoverage({verify: [command, "npm test"], coverage}, [{id: "AC-1"}]), /static check/);
  }
});

test("parseAcceptanceCriteria assigns stable IDs to concrete criteria", () => {
  assert.deepEqual(
    parseAcceptanceCriteria(`# Example

## Acceptance Criteria

- First observable outcome.
- Second observable outcome.

## Risks / Open Questions

- A risk.
`),
    [
      { id: "AC-1", text: "First observable outcome." },
      { id: "AC-2", text: "Second observable outcome." },
    ],
  );
});

test("parseAcceptanceCriteria rejects missing, empty, and placeholder criteria", () => {
  assert.throws(
    () => parseAcceptanceCriteria("# Example\n"),
    /missing an `Acceptance Criteria` section/,
  );
  assert.throws(
    () => parseAcceptanceCriteria("## Acceptance Criteria\n\n## Risks / Open Questions\n"),
    /at least one concrete bullet/,
  );
  assert.throws(
    () => parseAcceptanceCriteria("## Acceptance Criteria\n\n- <Observable outcome>\n"),
    /at least one concrete bullet/,
  );
});

test("computeChangeFingerprint changes when changed-file content changes", async () => {
  const repoRoot = await createTempDir("harness-fingerprint-");
  const filePath = path.join(repoRoot, "example.txt");
  await writeFile(filePath, "first", "utf8");
  const first = await computeChangeFingerprint(repoRoot, ["example.txt"]);

  await writeFile(filePath, "second", "utf8");
  const second = await computeChangeFingerprint(repoRoot, ["example.txt"]);

  assert.notEqual(first, second);
});

test("runVerification captures stdout and stderr in artifacts and excerpts", async () => {
  const diagnosticDir = await createTempDir("harness-diagnostics-");
  const result = await runVerification(
    `node -e "console.log('captured stdout'); console.error('captured stderr'); process.exit(2)"`,
    1,
    diagnosticDir,
  );

  assert.equal(result.status, "FAIL");
  assert.equal(result.exitCode, 2);
  assert.match(result.stdoutExcerpt, /captured stdout/);
  assert.match(result.stderrExcerpt, /captured stderr/);
  assert.match(await readFile(result.stdoutPath, "utf8"), /captured stdout/);
  assert.match(await readFile(result.stderrPath, "utf8"), /captured stderr/);
});

test("matchesGlob matches *.tsx within a single segment", () => {
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/screens/*.tsx",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/components/Card.tsx",
      "frontend/mobile/src/components/*.tsx",
    ),
    true,
  );
});

test("matchesGlob does not let * cross path separators", () => {
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/nested/DashboardScreen.tsx",
      "frontend/mobile/src/screens/*.tsx",
    ),
    false,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/screens/*.tsx",
    ),
    true,
  );
});

test("matchesGlob keeps ? matching exactly one character", () => {
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/screens/Dashboard?creen.tsx",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/screens/Dashboard?reen.tsx",
    ),
    false,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/b.tsx",
      "frontend/mobile/src/screens/?b.tsx",
    ),
    false,
  );
});

test("matchesGlob keeps ** recursive matching intact", () => {
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/**",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/**/*.tsx",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/screens/DashboardScreen.tsx",
      "frontend/mobile/src/**",
    ),
    true,
  );
});

test("matchesGlob escapes literal regex characters", () => {
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/utils/format.ts",
      "frontend/mobile/src/utils/format.ts",
    ),
    true,
  );
  assert.equal(
    matchesGlob(
      "frontend/mobile/src/utils/formatXts",
      "frontend/mobile/src/utils/format.ts",
    ),
    false,
  );
});

async function createTempDir(prefix) {
  const { mkdtemp } = await import("node:fs/promises");
  return mkdtemp(path.join(os.tmpdir(), prefix));
}
