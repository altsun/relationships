import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

// Reviewed policy, distinct from the Vite engine/peer range and Node types.
export const rootNodePolicy = '24.x';
const honoEngine = '>=22.12.0';
const adapters = ['@clerk/hono', '@hono/node-server'];
const normalize = text => text.replace(/\r\n/g, '\n');
function stable(v) {
  assert.equal(typeof v, 'string', 'missing stable version');
  assert.match(v, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const result = v.split('.').map(Number);
  assert.ok(result.every(Number.isSafeInteger), 'unsafe version');
  return result;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
function inHonoRange(declared, resolved) {
  const lower = stable(declared?.replace(/^\^/, ''));
  const actual = stable(resolved);
  return lower[0] === 5 && actual[0] === 5 && (declared.startsWith('^')
    ? compare(actual, lower) >= 0 : declared === resolved);
}
function one(lines, pred, label) {
  const found = lines.filter(pred);
  assert.equal(found.length, 1, `missing/duplicate ${label}`);
  return found[0];
}
function block(lines, header, indent) {
  const start = lines.indexOf(one(lines, l => l === header, header));
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith(' '.repeat(indent + 1)))) end++;
  return lines.slice(start + 1, end);
}
function scalar(lines, prefix) {
  return one(lines, l => l.startsWith(prefix), prefix).slice(prefix.length);
}
function lockParts(text) {
  const lines = normalize(text).split('\n');
  assert.equal(one(lines, l => l.startsWith('lockfileVersion:'), 'lockfileVersion'), "lockfileVersion: '9.0'");
  const api = block(block(lines, 'importers:', 0), '  apps/api:', 2);
  const dependencies = block(api, '    dependencies:', 4);
  const direct = block(dependencies, '      hono:', 6);
  const specifier = scalar(direct, '        specifier: ');
  const version = scalar(direct, '        version: ');
  stable(version);
  const packages = block(lines, 'packages:', 0);
  const snapshots = block(lines, 'snapshots:', 0);
  const header = `  hono@${version}:`;
  const pkg = block(packages, header, 2);
  const engineLine = scalar(pkg, '    engines: ');
  // Only the reviewed exact scalar shape is accepted, not arbitrary YAML.
  const match = /^\{node: '(>=\d+\.\d+\.\d+)'\}$/.exec(engineLine);
  assert.ok(match, 'unreviewed Hono engine shape');
  one(snapshots, l => l === header || l === `${header} {}`, 'Hono snapshot');
  // Scope peer contexts to the actual API importer and its resolved snapshots.
  for (const adapter of adapters) {
    const declared = block(dependencies, `      '${adapter}':`, 6);
    const context = scalar(declared, '        version: ');
    stable(context.split('(')[0]);
    const peers = [...context.matchAll(/\(hono@([^()]+)\)/g)].map(m => m[1]);
    assert.deepEqual(peers, [version], `${adapter} Hono peer context mismatch`);
    const snapshot = block(snapshots, `  '${adapter}@${context}':`, 2);
    assert.equal(scalar(block(snapshot, '    dependencies:', 4), '      hono: '), version,
      `${adapter} Hono snapshot edge mismatch`);
  }
  return {specifier, version, engine: match[1]};
}

// Internal omission seam for mutation testing; production calls omit nothing.
function validateState(s, omit = '') {
  const gate = (id, condition, message) => { if (omit !== id) assert.ok(condition(), message); };
  gate('root', () => s.root === rootNodePolicy, 'root Node range changed: review policy');
  gate('api', () => s.api === rootNodePolicy, 'API Node range changed: review policy');
  gate('ci', () => s.ci === 24, 'CI Node range changed: review policy');
  gate('specifier', () => s.specifier === s.declared, 'Hono importer specifier drift');
  gate('range', () => inHonoRange(s.declared, s.version), 'Hono version outside declaration/reviewed major');
  gate('engine', () => s.engine === honoEngine, 'Hono runtime range changed: review policy');
  if (s.installed !== undefined) {
    const i = s.installed;
    gate('runtime', () => stable(i.runtime)[0] === 24, 'installed Node runtime differs from policy');
    gate('installedVersion', () => i.version === s.version, 'installed Hono version differs from lock');
    gate('installedEngine', () => i.engine === s.engine, 'installed Hono engine differs from lock');
    gate('identity', () => typeof i.path === 'string' && isAbsolute(i.path) &&
      Array.isArray(i.adapterPaths) && i.adapterPaths.length === adapters.length &&
      i.adapterPaths.every(p => p === i.path), 'split/missing installed Hono instance');
  }
}
export function checkHonoRuntime(data, ci, installed) {
  for (const section of ['devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.ok(!Object.hasOwn(data.api[section] || {}, 'hono'), `unexpected Hono in API ${section}`);
  }
  const lock = lockParts(data.lock);
  const state = {root: data.manifest.engines?.node, api: data.api.engines?.node, ci,
    declared: data.api.dependencies?.hono, ...lock, installed};
  validateState(state);
  return lock;
}

// Hono 5 does not export ./package.json. Resolve its real entry, then walk
// up to its own manifest; never silently accept a global/foreign package.
export function installedHonoEvidence(root, runtime = process.versions.node) {
  const workspace = realpathSync(root);
  const api = createRequire(join(workspace, 'apps/api/package.json'));
  function within(p) {
    const rel = relative(workspace, p);
    assert.ok(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) &&
      rel.split(sep).includes('node_modules'), 'Hono must resolve inside workspace node_modules');
    return p;
  }
  function locate(req) {
    const entry = within(realpathSync(req.resolve('hono')));
    let dir = dirname(entry);
    while (dir !== dirname(dir)) {
      const candidate = join(dir, 'package.json');
      if (existsSync(candidate)) {
        const file = within(realpathSync(candidate));
        const pkg = JSON.parse(readFileSync(file, 'utf8'));
        if (pkg.name === 'hono') return {path: file, version: pkg.version, engine: pkg.engines?.node};
      }
      if (dir === workspace) break;
      dir = dirname(dir);
    }
    assert.fail('cannot locate Hono package manifest');
  }
  const direct = locate(api);
  const adapterPaths = adapters.map(name => locate(createRequire(within(realpathSync(api.resolve(name))))).path);
  return {runtime, ...direct, adapterPaths};
}

// Independent oracle for this finite fault domain: exactly the empty fault
// set may pass. Every weakened invariant must admit its single-fault witness.
function boundedModel() {
  const p = join(process.cwd(), 'fixture-hono/package.json');
  const good = {root: '24.x', api: '24.x', ci: 24, declared: '^5.0.0', specifier: '^5.0.0',
    version: '5.0.0', engine: '>=22.12.0', installed: {runtime: '24.0.0', version: '5.0.0',
      engine: '>=22.12.0', path: p, adapterPaths: [p, p]}};
  const faults = [
    ['root', s => {s.root = '^20.19.0 || >=22.12.0';}],
    ['api', s => {s.api = undefined;}],
    ['ci', s => {s.ci = 22;}],
    ['specifier', s => {s.specifier = '^5.1.0';}],
    ['range', s => {s.declared = s.specifier = '^6.0.0';}],
    ['engine', s => {s.engine = '>=26.0.0';}],
    ['runtime', s => {s.installed.runtime = '22.12.0';}],
    ['installedVersion', s => {s.installed.version = '5.1.0';}],
    ['installedEngine', s => {s.installed.engine = '>=26.0.0';}],
    ['identity', s => {s.installed.adapterPaths[0] = p + '.other';}],
  ];
  // The range and engine single-fault cases must not also violate equality
  // with installed evidence. The test domain is an explicit product of faults.
  function make(mask) {
    const s = structuredClone(good);
    for (const [i, [, change]] of faults.entries()) if (mask & (1 << i)) change(s);
    if ((mask & (1 << 4)) && (mask & (1 << 3))) s.specifier = '^5.1.0';
    if ((mask & (1 << 5)) && !(mask & (1 << 8))) s.installed.engine = s.engine;
    if ((mask & (1 << 5)) && (mask & (1 << 8))) s.installed.engine = '>=27.0.0';
    return s;
  }
  const accepts = (s, omit) => {try {validateState(s, omit); return true;} catch (e) {
    if (e instanceof assert.AssertionError) return false; throw e;
  }};
  const count = 1 << faults.length;
  for (let mask = 0; mask < count; mask++) assert.equal(accepts(make(mask)), mask === 0, `fault set ${mask}`);
  for (const [i, [name]] of faults.entries()) assert.equal(accepts(make(1 << i), name), true, `mutant ${name}`);
  // Static mode intentionally accepts no installed evidence; installed mode
  // is invoked separately by the mandatory --installed CI gate.
  assert.equal(accepts({...good, installed: undefined}), true);
  return {states: count, mutants: faults.length};
}
export function runHonoRegressions(data, ci) {
  const base = normalize(data.lock);
  const {version, specifier} = checkHonoRuntime(data, ci);
  const header = `  hono@${version}:`;
  const engine = `    engines: {node: '${honoEngine}'}`;
  const mutateEngine = (text, replacement) => {
    const lines = normalize(text).split('\n');
    const packages = block(lines, 'packages:', 0);
    const pkg = block(packages, header, 2);
    const i = lines.indexOf('packages:') + 2 + packages.indexOf(header) + pkg.indexOf(one(pkg, l => l === engine, 'Hono engine'));
    assert.equal(lines[i], engine);
    lines[i] = replacement;
    return lines.join('\n');
  };
  let rejected = 0;
  for (const nl of ['\n', '\r\n']) {
    const encode = s => normalize(s).replace(/\n/g, nl);
    const input = {...data, lock: encode(base)};
    checkHonoRuntime(input, ci);
    const decoy = base.replace('packages:\n', `packages:\n  hono-engine-decoy@1.0.0:\n${engine}\n`);
    assert.notEqual(decoy, base);
    const wrongScope = decoy.replace(engine, "    engines: {node: '>=26.0.0'}");
    assert.notEqual(wrongScope, decoy);
    checkHonoRuntime({...data, lock: encode(wrongScope)}, ci);
    const scoped = mutateEngine(decoy, "    engines: {node: '>=26.0.0'}");
    assert.ok(scoped.includes(`  hono-engine-decoy@1.0.0:\n${engine}`));
    const bad = [
      d => {d.manifest.engines.node = '^20.19.0 || >=22.12.0';},
      d => {delete d.api.engines;},
      d => {d.api.dependencies.hono = '^6.0.0';},
      d => {d.lock = scoped;},
      d => {d.lock = mutateEngine(base, '');},
      d => {d.lock = mutateEngine(base, `${engine}\n${engine}`);},
      d => {d.lock = mutateEngine(base, "    engines: {node: '>=20.0.0'}");},
      d => {d.lock = base.replace(`      hono:\n        specifier: ${specifier}`, '      hono:\n        specifier: ^6.0.0');},
      d => {d.lock = base.replace(`\n${header}\n`, '\n  hono@99.0.0:\n');},
      d => {
        const split = base.indexOf('\nsnapshots:\n');
        assert.ok(split >= 0);
        d.lock = base.slice(0, split) + base.slice(split).replace(`\n${header}`, '\n  hono@99.0.0:');
      },
      d => {d.lock = base.replace(`(hono@${version})`, '(hono@99.0.0)');},
      d => {d.lock = base.replace(`      hono: ${version}`, '      hono: 99.0.0');},
    ];
    for (const mutate of bad) {
      const d = structuredClone(input);
      d.lock = normalize(d.lock);
      const before = JSON.stringify(d);
      mutate(d);
      assert.notEqual(JSON.stringify(d), before, 'negative control did not change input');
      d.lock = encode(d.lock);
      assert.throws(() => checkHonoRuntime(d, ci), assert.AssertionError);
      rejected++;
    }
    // Synthetic same-major patch/minor updates with unchanged engines and
    // synchronized direct/peer versions remain eligible, not blanket-pinned.
    const [major, minor, patch] = stable(version);
    if (specifier.startsWith('^')) for (const v of [`${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`]) {
      const updated = base.replaceAll(`hono@${version}`, `hono@${v}`)
        .replaceAll(`      hono: ${version}`, `      hono: ${v}`)
        .replace(`      hono:\n        specifier: ${specifier}\n        version: ${version}`,
          `      hono:\n        specifier: ${specifier}\n        version: ${v}`);
      assert.equal(checkHonoRuntime({...data, lock: encode(updated)}, ci).version, v);
    }
  }
  return {...boundedModel(), rejected, newlineForms: 2};
}
