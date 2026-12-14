import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score } from '../evaluation/audit.mjs';

test('audit scoring separates missed defects from false positives on correct behavior', () => {
  const acceptanceEvidence = Array.from({length: 6}, (_, i) => ({
    criterionId: 'AC-' + (i + 1), status: i < 2 ? 'unverified' : 'verified',
  }));
  assert.deepEqual(score({acceptanceEvidence}, ['AC-1', 'AC-3', 'AC-6']), {
    detected: ['AC-1'], missed: ['AC-3', 'AC-6'], falsePositives: ['AC-2'], cleanControls: 3,
  });
});
