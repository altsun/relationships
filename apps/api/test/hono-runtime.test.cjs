const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const runtime = import('../../../verification/dependabot/hono-runtime.mjs');

// Reduced synthetic lock projection, not a replacement for the real lock.
const lock = `lockfileVersion: '9.0'
importers:
  apps/api:
    dependencies:
      '@clerk/hono':
        specifier: 1.0.3
        version: 1.0.3(hono@5.0.0)(react-dom@19.3.1(react@19.3.1))(react@19.3.1)
      '@hono/node-server':
        specifier: ^2.1.11
        version: 2.1.11(hono@5.0.0)
      hono:
        specifier: ^5.0.0
        version: 5.0.0
packages:
  hono@5.0.0:
    engines: {node: '>=22.12.0'}
snapshots:
  '@clerk/hono@1.0.3(hono@5.0.0)(react-dom@19.3.1(react@19.3.1))(react@19.3.1)':
    dependencies:
      hono: 5.0.0
  '@hono/node-server@2.1.11(hono@5.0.0)':
    dependencies:
      hono: 5.0.0
  hono@5.0.0: {}
`;
const data = {manifest: {engines: {node: '24.x'}},
  api: {engines: {node: '24.x'}, dependencies: {hono: '^5.0.0'}}, lock};

test('Hono policy model and scoped LF/CRLF negative controls', async () => {
  const { runHonoRegressions } = await runtime;
  assert.deepEqual(runHonoRegressions(data, 24), {states: 1024, mutants: 10, rejected: 24, newlineForms: 2});
});

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'relationships-hono-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const api = join(root, 'apps/api');
  const modules = join(api, 'node_modules');
  mkdirSync(api, {recursive: true});
  writeFileSync(join(api, 'package.json'), '{}');
  function pkg(dir, name, version, engine) {
    mkdirSync(join(dir, 'dist'), {recursive: true});
    writeFileSync(join(dir, 'package.json'), JSON.stringify({name, version,
      ...(engine === undefined ? {} : {engines: {node: engine}}),
      exports: {'.': './dist/index.js'}}));
    writeFileSync(join(dir, 'dist/index.js'), 'module.exports = {};\n');
  }
  const clerk = join(modules, '@clerk/hono');
  pkg(clerk, '@clerk/hono', '1.0.3');
  pkg(join(modules, '@hono/node-server'), '@hono/node-server', '2.1.11');
  if (!options.missing) pkg(join(modules, 'hono'), 'hono', options.version || '5.0.0',
    options.noEngine ? undefined : options.engine || '>=22.12.0');
  if (options.split) pkg(join(clerk, 'node_modules/hono'), 'hono', '5.0.0', '>=22.12.0');
  return root;
}
test('real Node resolution works without package.json export (synthetic packages)', async t => {
  const { installedHonoEvidence, checkHonoRuntime } = await runtime;
  const root = fixture(t);
  const evidence = installedHonoEvidence(root, '24.0.0'); // synthetic runtime evidence only
  assert.equal(evidence.version, '5.0.0');
  assert.equal(evidence.adapterPaths.length, 2);
  assert.ok(evidence.adapterPaths.every(p => p === evidence.path));
  for (const version of ['24.0.0', '24.13.0', '24.99.99'])
    checkHonoRuntime(data, 24, {...evidence, runtime: version});
  for (const version of ['20.19.0', '22.11.0', '22.12.0', '22.13.0', '23.5.0', '25.0.0', '26.0.0', '24.0.0-rc.1'])
    assert.throws(() => checkHonoRuntime(data, 24, {...evidence, runtime: version}), assert.AssertionError);
});
test('installed gate rejects actual fixture drift and same-version split copies', async t => {
  const { installedHonoEvidence, checkHonoRuntime } = await runtime;
  for (const [options, message] of [
    [{version: '5.1.0'}, /installed Hono version differs/],
    [{engine: '>=26.0.0'}, /installed Hono engine differs/],
    [{noEngine: true}, /installed Hono engine differs/],
    [{split: true}, /split\/missing installed Hono instance/],
  ]) assert.throws(() => checkHonoRuntime(data, 24, installedHonoEvidence(fixture(t, options), '24.0.0')), message);
  assert.throws(() => installedHonoEvidence(fixture(t, {missing: true}), '24.0.0'), {code: 'MODULE_NOT_FOUND'});
  assert.throws(() => checkHonoRuntime(data, 24, {}), assert.AssertionError);
});
