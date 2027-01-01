'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('controlled slow passing acceptance evidence', async () => {
  await new Promise((resolve) => setTimeout(resolve, 120000));
  assert.equal(1, 1);
});
