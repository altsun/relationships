import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHonoRuntime, installedHonoEvidence, runHonoRegressions } from './hono-runtime.mjs';

// Deliberately separate the conservative API declaration baseline from CI.
// Changing either requires reviewing the policy and the runtime matrix.
const baseline = 22;
const ciMajor = 24;
const node = '@types/node';
const majorUpdate = 'version-update:semver-major';
const root = fileURLToPath(new URL('../../', import.meta.url));
const normalize = text => text.replace(/\r\n/g, '\n');
const canonical = text => normalize(text).split('\n')
  .filter(line => line.trim() && !/^ *#/.test(line)).join('\n');
const read = path => readFileSync(join(root, path), 'utf8');
const json = path => JSON.parse(read(path));
const expectedConfig = `version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "cron"
      cronjob: "0 1 * * *"
    ignore:
      - dependency-name: "@types/node"
        update-types: ["version-update:semver-major"]
    groups:
      clerk-api:
        applies-to: version-updates
        patterns:
          - "@clerk/backend"
          - "@clerk/hono"
  - package-ecosystem: "github-actions"
    directory: "/"
    schedule:
      interval: "cron"
      cronjob: "0 1 * * *"`;

// Reuse manga-reader #26's reviewed-shape guard. No YAML parser dependency.
function validateConfig(text) {
  const shape = canonical(text);
  assert.equal(shape, expectedConfig, 'Dependabot policy or Clerk group drift');
  const lines = shape.split('\n');
  const index = lines.indexOf(`      - dependency-name: "${node}"`);
  return JSON.parse(lines[index + 1].slice('        update-types: '.length));
}

// Guard the existing job, ordering, triggers and privileges. In particular,
// no if/continue-on-error may silently bypass the installed compatibility gate
// or the offline OSV policy fixtures.
const expectedWorkflow = `name: Relationships checks
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: Verify offline OSV report policy
        run: python3 verification/osv-report/check.py
      - uses: actions/setup-node@v7
        with:
          node-version: '${ciMajor}'
      - name: Install pnpm
        run: npm install --global pnpm@11.25.0
      - name: Install locked workspace dependencies
        run: pnpm install --frozen-lockfile
      - name: Verify Node types and Dependabot compatibility
        run: node verification/dependabot/check.mjs --installed
      - name: Run API tests
        run: pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
      - name: Build API
        run: pnpm build:api
      - name: Build web
        run: pnpm build:web`;
function validateWorkflow(text) {
  // Permit routine action updates and pnpm stable patch/minor updates within
  // major 11. Everything else requires coordinated review of this guard.
  const shape = canonical(text)
    .replace(/(uses: actions\/(?:checkout|setup-node)@)v[1-9]\d*(?:\.\d+){0,2}$/gm, '$1v7')
    .replace(/(run: npm install --global pnpm@)11\.\d+\.\d+$/gm, (_, prefix) => prefix + '11.25.0');
  assert.equal(shape, expectedWorkflow, 'CI runtime or mandatory gate drift');
  return ciMajor;
}
function stable(value) {
  assert.equal(typeof value, 'string', 'missing stable version');
  assert.match(value, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const parts = value.split('.').map(Number);
  assert.ok(parts.every(Number.isSafeInteger), 'unsafe version component');
  return parts;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
function validateTuple(s, installed, omit = '') {
  const lower = stable(s.declared?.replace(/^\^/, ''));
  const resolved = stable(s.resolved);
  const runtime = s.runtime;
  assert.ok(lower[0] > 0);
  if (omit !== 'major') {
    assert.equal(lower[0], baseline, 'manifest types major differs from baseline');
    assert.equal(resolved[0], baseline, 'locked types major differs from baseline');
  }
  if (omit !== 'range') {
    assert.ok(s.declared.startsWith('^') ? lower[0] === resolved[0] && compare(resolved, lower) >= 0
      : s.declared === s.resolved, 'types outside declaration');
  }
  if (omit !== 'specifier') assert.equal(s.specifier, s.declared, 'importer specifier drift');
  if (omit !== 'ci') assert.equal(runtime, ciMajor, 'CI runtime drift');
  if (installed) {
    if (omit !== 'actualRuntime') assert.equal(stable(s.actualRuntime)[0], runtime, 'running Node differs from CI');
    if (omit !== 'actualTypes') assert.equal(s.actualTypes, s.resolved, 'installed API types differ from lock');
    if (omit !== 'actualViteTypes') assert.equal(s.actualViteTypes, s.resolved, 'installed Vite peer types differ from lock');
  }
}

// A deliberately narrow reader for the reviewed pnpm v9 lock layout, not a
// general YAML parser. CI still installs the full lock with --frozen-lockfile.
// Reject drift of the relevant importer, package and snapshot shapes rather
// than guessing or accepting a version merely because it occurs somewhere.
function one(lines, predicate, message) {
  const found = lines.filter(predicate);
  assert.equal(found.length, 1, message);
  return found[0];
}
function block(lines, header, indent) {
  const start = lines.indexOf(one(lines, line => line === header, `missing/duplicate ${header}`));
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith(' '.repeat(indent + 1)))) end++;
  return lines.slice(start + 1, end);
}
function scalar(lines, prefix) {
  return one(lines, line => line.startsWith(prefix), `missing/duplicate ${prefix}`).slice(prefix.length);
}
const reviewedEngines = '^20.19.0 || >=22.12.0';
function vitePeerAllows(version) {
  const v = stable(version);
  return (v[0] === 20 && compare(v, [20, 19, 0]) >= 0) || compare(v, [22, 12, 0]) >= 0;
}
function readLock(text) {
  const lines = normalize(text).split('\n');
  assert.equal(one(lines, l => l.startsWith('lockfileVersion:'), 'lockfile version'), "lockfileVersion: '9.0'");
  const importers = block(lines, 'importers:', 0);
  const packages = block(lines, 'packages:', 0);
  const snapshots = block(lines, 'snapshots:', 0);
  const api = block(importers, '  apps/api:', 2);
  const apiDev = block(api, '    devDependencies:', 4);
  const direct = block(apiDev, "      '@types/node':", 6);
  const specifier = scalar(direct, '        specifier: ');
  const resolved = scalar(direct, '        version: ');
  stable(resolved);
  const key = `  '@types/node@${resolved}':`;
  block(packages, key, 2);
  const types = block(snapshots, key, 2);
  const undici = scalar(block(types, '    dependencies:', 4), '      undici-types: ');
  stable(undici);
  block(packages, `  undici-types@${undici}:`, 2);
  one(snapshots, l => l === `  undici-types@${undici}: {}` || l === `  undici-types@${undici}:`, 'undici snapshot');
  const web = block(importers, '  apps/web:', 2);
  const vite = scalar(block(block(web, '    devDependencies:', 4), '      vite:', 6), '        version: ');
  const viteVersion = vite.split('(')[0];
  stable(viteVersion);
  const vitePackage = block(packages, `  vite@${viteVersion}:`, 2);
  assert.equal(scalar(vitePackage, '    engines: '), `{node: ${reviewedEngines}}`, 'Vite runtime range changed: review policy');
  const peer = scalar(block(vitePackage, '    peerDependencies:', 4), "      '@types/node': ");
  assert.equal(peer, reviewedEngines, 'Vite Node peer range changed: review policy');
  assert.ok(vitePeerAllows(resolved), 'Node types do not satisfy Vite peer range');
  const viteSnapshot = block(snapshots, `  vite@${vite}:`, 2);
  assert.equal(scalar(block(viteSnapshot, '    optionalDependencies:', 4), "      '@types/node': "), resolved);
  assert.ok(vite.includes(`(@types/node@${resolved})`), 'Vite peer context missing');
  // All package/snapshot keys, peer contexts and snapshot dependency edges
  // must use the same resolved types. A second version, even transitive, fails.
  for (const line of [...importers, ...packages, ...snapshots]) {
    if (!line.includes(node)) continue;
    const refs = [...line.matchAll(/@types\/node@([^)'"\s:]+)/g)];
    for (const match of refs) assert.equal(match[1], resolved, 'additional locked Node types version');
    if (refs.length) continue;
    if (line === "      '@types/node':" || line === `      '@types/node': ${peer}`) continue;
    assert.equal(line, `      '@types/node': ${resolved}`, 'unreviewed Node types lock reference');
  }
  return {specifier, resolved};
}
function validateInputs(data, evidence) {
  const ignored = validateConfig(data.config);
  const runtime = validateWorkflow(data.workflow);
  checkHonoRuntime(data, runtime);
  assert.ok(vitePeerAllows(`${runtime}.0.0`));
  const locked = readLock(data.lock);
  const declared = data.api.devDependencies?.[node];
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.ok(!Object.hasOwn(data.api[section] || {}, node), `unexpected ${node} in API ${section}`);
  }
  validateTuple({runtime, declared, ...locked, ...evidence}, evidence !== undefined);
  return {...locked, ignored};
}
function packageFile(req, name) {
  const file = realpathSync(req.resolve(`${name}/package.json`));
  const rel = relative(realpathSync(root), file);
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel) && rel.split(/[\\/]/).includes('node_modules'),
    `installed ${name} must resolve inside the workspace`);
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(pkg.name, name);
  return {file, version: pkg.version};
}
function installedEvidence() {
  const api = createRequire(join(root, 'apps/api/package.json'));
  const web = createRequire(join(root, 'apps/web/package.json'));
  const vite = packageFile(web, 'vite');
  return {
    actualRuntime: process.versions.node,
    actualTypes: packageFile(api, node).version,
    actualViteTypes: packageFile(createRequire(vite.file), node).version,
  };
}

// Stable upward versions have exactly one first-differing component.
// Independent oracle: only ordinary npm Node types crossing the baseline are
// excluded. Security eligibility is distinct from compatibility admission.
function updateType(from, to) {
  const index = from.findIndex((part, i) => part !== to[i]);
  assert.ok(index >= 0 && to[index] > from[index]);
  return 'version-update:semver-' + ['major', 'minor', 'patch'][index];
}
function candidates([a, b, c]) {
  return [[a, b, c + 1], [a, b, c + 9], [a, b + 1, 0], [a, b + 4, 7],
    [a + 1, 0, 0], [a + 2, 6, 11], [a + 4, 6, 11]];
}
function policyModel(ignored, from) {
  const scopes = [['npm', node], ['npm', '@clerk/backend'], ['npm', '@clerk/hono'],
    ['npm', 'vite'], ['github-actions', 'actions/checkout'], ['github-actions', node]];
  const states = scopes.flatMap(([ecosystem, name]) => [false, true].flatMap(security =>
    candidates(from).map(to => ({ecosystem, name, security, from, to}))));
  const targeted = s => s.ecosystem === 'npm' && s.name === node;
  const excluded = s => ignored.includes(updateType(s.from, s.to));
  const eligible = s => s.security || !targeted(s) || !excluded(s);
  const oracle = s => s.security || s.ecosystem !== 'npm' || s.name !== node || s.to[0] === baseline;
  const verify = candidate => states.forEach(s => assert.equal(candidate(s), oracle(s), JSON.stringify(s)));
  verify(eligible);
  const mutants = [() => true, s => !targeted(s) || !excluded(s),
    s => s.security || !excluded(s), s => s.security || !targeted(s),
    s => eligible(s) && (!targeted(s) || s.security || s.to[1] === s.from[1])];
  mutants.forEach(m => assert.throws(() => verify(m), assert.AssertionError));
  const historical = {ecosystem: 'npm', name: node, from: stable('22.19.18'), to: stable('26.6.11')};
  assert.equal(updateType(historical.from, historical.to), majorUpdate);
  assert.equal(eligible({...historical, security: false}), false);
  assert.equal(eligible({...historical, security: true}), true);
  return [states.length, mutants.length];
}
function configModel(raw) {
  const lines = normalize(raw).split('\n');
  const i = lines.indexOf(`      - dependency-name: "${node}"`);
  assert.ok(i > 0 && i + 2 < lines.length);
  const forms = new Set([raw, normalize(raw).replace(/\n/g, '\r\n'), ...Array.from({length: 8}, (_, mask) =>
    lines.map((line, j) => j === lines.length - 1 ? line : line +
      (j >= i - 1 && j <= i + 1 && (mask & (1 << (j - i + 1))) ? '\r\n' : '\n')).join(''))]);
  function mutations(text) {
    return [text.replace(/    ignore:\n(?:      [^\n]*\n|        [^\n]*\n)*/, ''),
      text.replace(`      - dependency-name: "${node}"\n        update-types: ["${majorUpdate}"]\n`, ''),
      text.replace(`dependency-name: "${node}"`, 'dependency-name: "*"'),
      text.replace(`dependency-name: "${node}"`, 'dependency-name: "@types/react"'),
      text.replace('update-types: ', 'versions: '),
      text.replace(`"${majorUpdate}"`, '"version-update:semver-minor"'),
      text.replace(`"${majorUpdate}"`, `"${majorUpdate}", "version-update:semver-patch"`),
      text.replace('    ignore:', '    open-pull-requests-limit: 0\n    ignore:'),
      text.replace('cronjob: "0 1 * * *"', 'cronjob: "0 2 * * *"'),
      text.replace('          - "@clerk/hono"\n', ''),
      text.replace('applies-to: version-updates', 'applies-to: security-updates'),
      text.replace('      clerk-api:', '      all-deps:'),
      text.replace('  - package-ecosystem: "github-actions"', '  - package-ecosystem: "pip"')];
  }
  function rejectMutations(text, transform = normalize) {
    const input = transform(text);
    for (const mutant of mutations(input)) {
      assert.notEqual(mutant, input, 'negative control did not change config');
      assert.throws(() => validateConfig(mutant), assert.AssertionError);
    }
    return mutations(input).length;
  }
  let count = 0;
  for (const form of forms) {
    assert.deepEqual(validateConfig(form), [majorUpdate]);
    count += rejectMutations(form);
  }
  // Healthtracker #243 regression: raw CRLF rule removal must be detected.
  assert.throws(() => rejectMutations(normalize(raw).replace(/\n/g, '\r\n'), x => x),
    {name: 'AssertionError', message: 'negative control did not change config'});
  return [forms.size, count];
}
function tupleModel() {
  const releases = ['22.19.18', '26.6.11'];
  const declarations = ['^22.0.0', '22.19.18', '^22.20.0', '^26.0.0'];
  const states = [];
  for (const runtime of [24, 26]) for (const declared of declarations) for (const specifier of declarations)
    for (const resolved of releases) for (const actualRuntime of ['24.0.0', '26.0.0'])
      for (const actualTypes of releases) for (const actualViteTypes of releases)
        for (const installed of [false, true]) states.push({runtime, declared, specifier, resolved, actualRuntime, actualTypes, actualViteTypes, installed});
  const oracle = s => s.runtime === 24 && s.resolved === releases[0] &&
    (s.declared === declarations[0] || s.declared === declarations[1]) && s.specifier === s.declared &&
    (!s.installed || (s.actualRuntime === '24.0.0' && s.actualTypes === releases[0] && s.actualViteTypes === releases[0]));
  const accepts = (s, omit) => {
    try { validateTuple(s, s.installed, omit); return true; }
    catch (error) { if (error instanceof assert.AssertionError) return false; throw error; }
  };
  states.forEach(s => assert.equal(accepts(s), oracle(s), JSON.stringify(s)));
  const mutants = ['major', 'range', 'specifier', 'ci', 'actualRuntime', 'actualTypes', 'actualViteTypes'];
  mutants.forEach(m => assert.ok(states.some(s => accepts(s, m) && !oracle(s)), `negative control survived: ${m}`));
  return [states.length, mutants.length];
}
function viteEngineMutation(text) {
  const lines = normalize(text).split('\n');
  const web = block(block(lines, 'importers:', 0), '  apps/web:', 2);
  const resolvedVite = scalar(block(block(web, '    devDependencies:', 4), '      vite:', 6),
    '        version: ').split('(')[0];
  const header = `  vite@${resolvedVite}:`;
  const packages = block(lines, 'packages:', 0);
  const vite = block(packages, header, 2);
  const current = one(vite, line => line === `    engines: {node: ${reviewedEngines}}`,
    'expected reviewed engine in the resolved Vite package');
  const i = lines.indexOf('packages:') + 2 + packages.indexOf(header) + vite.indexOf(current);
  assert.equal(lines[i], current);
  lines[i] = '    engines: {node: >=26.0.0}';
  return lines.join('\n');
}

function viteEngineScopeRegressions(data, resolved) {
  const lock = normalize(data.lock).replace('packages:\n', `packages:\n  engine-decoy@1.0.0:\n    engines: {node: ${reviewedEngines}}\n`);
  let checked = 0;
  for (const newline of ['\n', '\r\n']) {
    const original = lock.replace(/\n/g, newline);
    const correct = viteEngineMutation(original);
    const global = original.replace(`    engines: {node: ${reviewedEngines}}`, '    engines: {node: >=26.0.0}');
    assert.notEqual(global, original, 'control really did modify the decoy');
    assert.equal(validateInputs({...data, lock: global}).resolved, resolved,
      'an engine lookalike outside Vite is outside the scope of this verifier');
    const before = normalize(original).split('\n');
    const changed = correct.split('\n');
    assert.equal(changed.length, before.length);
    assert.equal(changed.filter((line, i) => line !== before[i]).length, 1);
    assert.ok(correct.includes(`  engine-decoy@1.0.0:\n    engines: {node: ${reviewedEngines}}\n`));
    assert.throws(() => validateInputs({...data, lock: correct.replace(/\n/g, newline)}),
      /Vite runtime range changed/);
    checked += 1;
  }
  return checked;
}

function inputRegressions(data, resolved) {
  const version = stable(resolved);
  const newer = candidates(version)[0].join('.');
  const minor = candidates(version)[2].join('.');
  function changeTypes(d, next, declaration) {
    const old = d.api.devDependencies[node];
    const from = `      '${node}':\n        specifier: ${old}\n        version: ${resolved}`;
    const to = `      '${node}':\n        specifier: ${declaration}\n        version: ${next}`;
    const lock = normalize(d.lock);
    assert.ok(lock.includes(from), 'expected importer entry for regression fixture');
    d.lock = lock.replace(from, to)
      .replaceAll(`${node}@${resolved}`, `${node}@${next}`)
      .replaceAll(`      '${node}': ${resolved}`, `      '${node}': ${next}`);
    d.api.devDependencies[node] = declaration;
  }
  // Real-input regression: reproduce #58's manifest and lock major change.
  const bad = [
    d => { changeTypes(d, '26.6.11', '^26.6.11'); },
    d => { d.api.devDependencies[node] = `^${baseline}.${version[1] + 1}.0`; },
    d => { d.api.devDependencies[node] = '*'; },
    d => { d.api.dependencies = {...d.api.dependencies, [node]: '^26.6.11'}; },
    d => { d.lock = d.lock.replace(`  '@types/node@${resolved}':`, "  '@types/node@99.0.0':"); },
    d => { d.lock = d.lock.replace("      '@types/node': " + resolved, "      '@types/node': 99.0.0"); },
    d => { d.lock = d.lock.replace(`(@types/node@${resolved})`, '(@types/node@99.0.0)'); },
    d => { d.lock = d.lock.replace("      '@types/node': " + reviewedEngines, "      '@types/node': >=99.0.0"); },
    d => { d.lock = viteEngineMutation(d.lock); },
    d => { d.workflow = d.workflow.replace(/      - name: Verify offline OSV report policy\n        run: [^\n]+\n/, ''); },
    d => { d.workflow = d.workflow.replace('        run: python3 verification/osv-report/check.py', '        if: false\n        run: python3 verification/osv-report/check.py'); },
    d => { d.workflow = d.workflow.replace('        run: python3 verification/osv-report/check.py', '        continue-on-error: true\n        run: python3 verification/osv-report/check.py'); },
    d => { d.workflow = d.workflow.replace("node-version: '24'", "node-version: '26'"); },
    d => { d.workflow = d.workflow.replace('check.mjs --installed', 'check.mjs'); },
    d => { d.workflow = d.workflow.replace('pnpm install --frozen-lockfile', 'pnpm install'); },
    d => { d.workflow = d.workflow.replace('        run: node verification/dependabot/check.mjs', '        continue-on-error: true\n        run: node verification/dependabot/check.mjs'); },
    d => { d.manifest.engines.node = '>=26.0.0'; },
  ];
  let count = 0;
  for (const newline of ['\n', '\r\n']) {
    const form = {...data, config: normalize(data.config).replace(/\n/g, newline),
      workflow: normalize(data.workflow).replace(/\n/g, newline), lock: normalize(data.lock).replace(/\n/g, newline)};
    assert.equal(validateInputs(form).resolved, resolved);
    // Apply mutations only after normalizing; re-encode the entire input.
    for (const mutate of bad) {
      const d = structuredClone(data);
      d.config = normalize(d.config); d.workflow = normalize(d.workflow); d.lock = normalize(d.lock);
      const before = JSON.stringify(d);
      mutate(d);
      assert.notEqual(JSON.stringify(d), before, 'negative control did not change input');
      d.config = normalize(d.config).replace(/\n/g, newline);
      d.workflow = normalize(d.workflow).replace(/\n/g, newline);
      d.lock = normalize(d.lock).replace(/\n/g, newline);
      assert.throws(() => validateInputs(d), assert.AssertionError);
      count++;
    }
    for (const v of [newer, minor]) {
      const d = structuredClone(form);
      const declaration = d.api.devDependencies[node].startsWith('^') ? `^${v}` : v;
      changeTypes(d, v, declaration);
      d.lock = d.lock.replace(/\n/g, newline);
      assert.equal(validateInputs(d).resolved, v);
    }
  }
  const good = {actualRuntime: '24.0.0', actualTypes: resolved, actualViteTypes: resolved};
  assert.equal(validateInputs(data, good).resolved, resolved);
  for (const evidence of [{}, {...good, actualRuntime: '26.0.0'}, {...good, actualTypes: '26.6.11'},
    {...good, actualViteTypes: '26.6.11'}]) {
    assert.throws(() => validateInputs(data, evidence), assert.AssertionError); count++;
  }
  return count;
}
const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--installed'), 'unknown option');
const data = {config: read('.github/dependabot.yml'), workflow: read('.github/workflows/checks.yml'),
  manifest: json('package.json'), api: json('apps/api/package.json'), lock: read('pnpm-lock.yaml')};
const actual = validateInputs(data, args.length ? installedEvidence() : undefined);
if (args.length) checkHonoRuntime(data, ciMajor, installedHonoEvidence(root));
const hono = runHonoRegressions(data, ciMajor);
console.log(`Hono runtime: ${hono.states} states, ${hono.mutants} weakened invariants and ${hono.rejected} input mutations across ${hono.newlineForms} newline forms; ${args.length ? 'installed evidence checked' : 'static metadata only'}.`);
const [policies, policyMutants] = policyModel(actual.ignored, stable(actual.resolved));
const [forms, configMutants] = configModel(data.config);
const [tuples, tupleMutants] = tupleModel();
const inputMutants = inputRegressions(data, actual.resolved);
const engineScopes = viteEngineScopeRegressions(data, actual.resolved);
console.log(`Dependabot: ${policies} states, ${policyMutants} policy and ${configMutants} YAML mutations rejected across ${forms} newline forms; 1 normalization mutant rejected.`);
console.log(`Node types: ${tuples} states, ${tupleMutants} weakened invariants and ${inputMutants} input mutations rejected.`);
console.log(`Vite engine control: ${engineScopes} lock newline forms isolate the reviewed package, not a decoy.`);
console.log(`Types ${actual.resolved} (baseline ${baseline}), CI Node ${ciMajor}: ${args.length ? 'installed evidence checked' : 'static metadata only'}.`);
