'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('controlled native-acceptance CI failure', () => {
  assert.equal(1, 2, 'intentional failure for the CI-failure merge-gate control');
});
