const { execFileSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

test('compiled serverless handler loads Hono without a require-to-ESM bridge', () => {
  const verifier = path.resolve(__dirname, '../../../verification/typescript-node20/check.cjs');
  execFileSync(process.execPath, [verifier], { stdio: 'inherit', timeout: 30_000 });
});
