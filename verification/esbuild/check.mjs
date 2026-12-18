/**
 * Run after a frozen install: node verification/esbuild/check.mjs .
 * With --fixture-only, runs the same CLI/SQL oracle on a baseline checkout.
 * The bounded model checks two pinned paths and a nonempty patched graph,
 * not all pnpm behavior or all possible Drizzle outputs.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

const pinned = '0.28.2';
const expected = 'CREATE TABLE "verify_records" ( "id" integer PRIMARY KEY NOT NULL, "label" text NOT NULL );';
const pathSelectors = ['drizzle-kit@0.31.11>esbuild', '@esbuild-kit/core-utils@3.3.2>esbuild'];

function isPatched(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version ?? '');
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return [major, minor, patch].every(Number.isSafeInteger) &&
    (major > 0 || minor > 28 || (minor === 28 && patch >= 1));
}

function admissible(direct, indirect, locked) {
  return direct === pinned && indirect === pinned && locked.length > 0 && locked.every(isPatched);
}

function assertSql(sql) {
  const normalized = sql.trim().replace(/\s+/g, ' ');
  assert.equal(normalized, expected, 'SQL must exactly implement the two-column fixture contract');
  return normalized;
}

function verifyModel() {
  // Independent known-answer table: the two override edges must be exact;
  // other graph entries may use stable patched releases.
  const known = [
    ['0.18.20', false, false], ['0.25.12', false, false], ['0.28.0', false, false],
    ['0.28.1', false, true], ['0.28.2', true, true], ['0.29.0', false, true],
    ['1.0.0', false, true], ['0.28.2-rc.1', false, false], [undefined, false, false],
  ];
  const graphs = [
    [[], false], ...known.map(([v, , valid]) => [[v], valid]),
    [['0.28.1', '0.28.2'], true], [['0.28.2', '0.18.20'], false],
  ];
  let cases = 0;
  for (const [left, lhsPinned] of known) {
    for (const [right, rhsPinned] of known) {
      for (const [versions, allPatched] of graphs) {
        assert.equal(admissible(left, right, versions), lhsPinned && rhsPinned && allPatched);
        cases += 1;
      }
    }
  }
  assert(admissible('0.28.2', '0.28.2', ['0.28.2']), 'positive control is reachable');
  for (const malformed of [
    expected.replace('"label" text', '"label" integer'),
    expected.replace('"label" text NOT NULL', '"label" text'),
    expected + ' SELECT 1;',
  ]) assert.throws(() => assertSql(malformed), /two-column fixture contract/);
  return cases;
}

function assertOverrides(root) {
  const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const overrides = /(?:^|\n)overrides:\r?\n((?:[ \t]+[^\r\n]+\r?\n?)+)/.exec(yaml)?.[1];
  assert(overrides, 'workspace override section not found');
  for (const selector of pathSelectors) {
    const line = overrides.split(/\r?\n/).find(s => s.trimStart().startsWith("'" + selector + "':"));
    assert.equal(line?.trim(), "'" + selector + "': " + pinned, 'missing override: ' + selector);
  }
  assert(!/^\s+['"]?esbuild(?:@[^:]+)?['"]?\s*:/m.test(overrides), 'standalone esbuild override is too broad');
}

function drizzleDir(api) {
  return realpathSync(join(api, 'node_modules/drizzle-kit'));
}

function installedAndLock(root, api) {
  assertOverrides(root);
  const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  const section = lock.split(/^packages:[ \t]*\r?$/m)[1]?.split(/^snapshots:[ \t]*\r?$/m)[0];
  assert(section, 'pnpm package section not found');
  const versions = [...section.matchAll(/^ {2}['"]?esbuild@([^'":\r\n]+)['"]?:[ \t]*\r?$/gm)].map(m => m[1]);
  // Follow Node's search order without assuming a scoped path layout or
  // that a package exports package.json. Stop if resolution escapes the tree.
  const dependency = (parent, name) => {
    const search = createRequire(join(parent, 'package.json')).resolve.paths(name);
    for (const directory of search ?? []) {
      let found;
      try { found = realpathSync(join(directory, name)); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      const within = relative(realpathSync(root), found);
      assert(within && !isAbsolute(within) && !within.startsWith('..' + sep) && within !== '..',
        'resolved ' + name + ' outside candidate: ' + within);
      return found;
    }
    throw new Error('Missing installed dependency: ' + name);
  };
  const version = (directory, name) => {
    const metadata = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    assert.equal(metadata.name, name);
    return metadata.version;
  };
  const kit = drizzleDir(api);
  const loader = dependency(kit, '@esbuild-kit/esm-loader');
  const core = dependency(loader, '@esbuild-kit/core-utils');
  const direct = version(dependency(kit, 'esbuild'), 'esbuild');
  const indirect = version(dependency(core, 'esbuild'), 'esbuild');
  assert(admissible(direct, indirect, versions),
    'Expected two patched Drizzle paths and only patched esbuild: ' + JSON.stringify({ direct, indirect, versions }));
  assert(versions.includes(pinned), 'installed override version must occur in the lockfile');
}

function generate(api) {
  const kit = drizzleDir(api);
  const manifest = JSON.parse(readFileSync(join(kit, 'package.json'), 'utf8'));
  const executable = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin['drizzle-kit'];
  assert(executable);
  const scratch = mkdtempSync(join(api, '.esbuild-fixture-'));
  const relative = './' + basename(scratch);
  try {
    writeFileSync(join(scratch, 'schema.ts'), [
      'import { pgTable, integer, text } from "drizzle-orm/pg-core";',
      'export const tracks = pgTable("verify_records", {',
      '  id: integer("id").primaryKey(), label: text("label").notNull(),',
      '});',
    ].join('\n'));
    writeFileSync(join(scratch, 'fixture.config.ts'), 'export default ' + JSON.stringify({
      dialect: 'postgresql', schema: relative + '/schema.ts', out: relative + '/output',
    }) + ';');
    const env = Object.fromEntries(
      ['PATH', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR'].filter(key => process.env[key])
        .map(key => [key, process.env[key]])
    );
    // Generation only: no DB credentials, DATABASE_URL, push, migrate or Studio.
    execFileSync(process.execPath, [join(kit, executable), 'generate', '--config=' + relative + '/fixture.config.ts'],
      { cwd: api, env, timeout: 45_000, stdio: ['ignore', 'pipe', 'pipe'] });
    const output = join(scratch, 'output');
    const files = readdirSync(output).filter(file => file.endsWith('.sql'));
    assert.equal(files.length, 1, 'exactly one synthetic migration expected');
    return assertSql(readFileSync(join(output, files[0]), 'utf8'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const fixtureOnly = process.argv.includes('--fixture-only');
const root = resolve(process.argv.slice(2).find(arg => arg !== '--fixture-only') ?? '.');
const api = join(root, 'apps/api');
const cases = verifyModel();
if (!fixtureOnly) installedAndLock(root, api);
const sql = generate(api);
console.error(cases + ' bounded lock policy cases, 3 SQL negative controls, real Drizzle generation: PASS');
console.log(sql);
