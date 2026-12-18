import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFix } from '../skill/broke-harness/assets/runtime/tools/harness/fix-budget.mjs';
import { auditEvent, fixEvent } from '../skill/broke-harness/assets/runtime/tools/harness/execution.mjs';

const fail = (...failed) => ({ kind:'verification', failed, digest:'first' });
const audit = (...findings) => ({ kind:'audit', findings, mustFix:0 });
function decide(baselines, notes = {}) {
  const current = baselines.at(-1);
  const fixes = baselines.slice(0,-1).map((baseline,i) =>
    ({ baseline, fingerprint:'v'+i, verificationId:i, hypothesis:'prior' }));
  const event = { verificationId:fixes.length, fingerprint:'new', resumed:false, ...notes };
  checkFix(fixes,event,current);
  return event;
}
const prior = [fail(1,2,3,4,5,6),fail(1,2,3,4,5),fail(1,2,3,4),fail(1,2,3)];

test('new failures and findings remain eligible beyond the former limits', () => {
  const fixes = Array.from({length:20}, (_,i) => fail(i));
  assert.equal(decide([...fixes, audit('a')]).attempt,21);
  assert.equal(decide([...fixes, fail(20)]).attempt,21);
});

test('stop recurring regressions, repeated failures and stale verification', () => {
  assert.throws(() => decide([fail(1),fail(2),fail(1)]), /Recurring regression/);
  assert.throws(() => decide([audit('a'),audit('a'),audit('a')]), /without new evidence/);
  assert.throws(() => decide([fail(1),fail(1),fail(1)], {resumed:true}), /fresh fixer/);
  assert.throws(() => decide([fail(1),fail(2)], {verificationId:0}), /Already recorded/);
});

test('a fresh diagnosis requires new evidence, a distinct hypothesis and a fresh fixer', () => {
  const notes = {hypothesis:'Missing import', diagnosisEvidence:'Command 1 now reports an unresolved module'};
  const sequence = [...prior,fail(1),fail(1),{...fail(1),digest:'second'}];
  assert.equal(decide(sequence,notes).baseline.digest,'second');
  for (const invalid of [{fingerprint:'v5'},{hypothesis:'prior'},{diagnosisEvidence:undefined}])
    assert.throws(() => decide(sequence,{...notes,...invalid}), /without new evidence/);
  assert.throws(() => decide([...prior,fail(1),fail(1),fail(1)], notes), /without new evidence/);
  assert.throws(() => fixEvent({}, {...notes,approach:'a',uncertainty:'b',diagnosisEvidence:'token=redacted'}, false), /sensitive/);
});

test('new audit diagnosis uses changed explanations, ignoring order, metadata and raw feedback', () => {
  const evidence = (...items) => auditEvent({}, {
    mustFix:items.map(([id,explanation]) => ({ id, explanation })), shouldFix:[], feedbackAssessment:[],
  });
  const a = ['A','First explanation'], b = ['B','Second explanation'];
  const original = evidence(a,b);
  assert.doesNotMatch(JSON.stringify(original), /First explanation/);
  assert.equal(evidence(b,a).evidenceDigest,original.evidenceDigest);
  const baseline = {...audit('A','B'),digest:original.evidenceDigest};
  const changed = {...baseline,digest:evidence(a,['B','Additional observation']).evidenceDigest};
  const notes = {hypothesis:'Stale cache',diagnosisEvidence:'Finding B identifies a stale entry'};
  assert.equal(decide([...prior,baseline,baseline,changed],notes).baseline.digest,changed.digest);
  assert.throws(() => decide([...prior,baseline,baseline,baseline],notes), /without new evidence/);
});
