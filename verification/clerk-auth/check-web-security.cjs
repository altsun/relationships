'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

// Relationship between the advisory floors and the installed web resolution.
// Sources: GHSA-w24r-5266-9c3c and GHSA-qjx8-664m-686j. The scope here is
// version/graph acceptance of the current major, not exploitability or auth.
function exact(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  return version.split('.').map(Number);
}
function accepts(clerk, cookie) {
  const c = exact(clerk), k = exact(cookie);
  return !!(c && k && c[0] === 5 && k[0] === 3 &&
    (c[1] > 61 || c[1] === 61 && c[2] >= 6) &&
    (k[1] > 0 || k[2] >= 7));
}
function packageAt(entry, expected) {
  for (let dir = path.dirname(fs.realpathSync(entry)); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const p = path.join(dir, 'package.json');
    if (fs.existsSync(p)) {
      const pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (pkg.name === expected) return pkg.version;
    }
  }
  throw new Error(`Cannot resolve package version for ${expected}`);
}

// Explicit, independent acceptance sets at advisory boundaries and in adjacent
// majors. The checker then walks the installed chain, not a stale alert row.
const clerkPass = new Set(['5.61.6', '5.61.12', '5.62.0']);
const cookiePass = new Set(['3.0.7', '3.0.8', '3.1.0']);
const clerks = [...clerkPass, '4.99.0', '5.9.0', '5.60.99', '5.61.3', '5.61.5', '5.61.6-rc.0', '6.4.3'];
const cookies = [...cookiePass, '2.1.0', '3.0.0', '3.0.5', '3.0.6', '3.0.7-rc.0', '4.0.0'];
for (const c of clerks) for (const k of cookies) {
  assert.equal(accepts(c, k), clerkPass.has(c) && cookiePass.has(k), `${c} / ${k}`);
}
const root = path.resolve(__dirname, '../..');
const web = createRequire(path.join(root, 'apps/web/package.json'));
const react = web.resolve('@clerk/clerk-react');
const shared = createRequire(react).resolve('@clerk/shared/react');
const cookie = createRequire(shared).resolve('js-cookie');
const versions = [
  packageAt(react, '@clerk/clerk-react'),
  packageAt(shared, '@clerk/shared'),
  packageAt(cookie, 'js-cookie'),
];
assert.ok(accepts(versions[0], versions[2]), `Web dependency path not patched: ${versions.join(' -> ')}`);
const lock = fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8');
for (const match of lock.matchAll(/^  js-cookie@(\d+\.\d+\.\d+):/gm)) {
  assert.ok(accepts(versions[0], match[1]), `Unpatched cookie lock node: ${match[1]}`);
}
console.log(`PASS: ${clerks.length * cookies.length} bounded version pairs; installed path ${versions.join(' -> ')}`);
