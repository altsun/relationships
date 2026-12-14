const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const api = path.resolve(__dirname, '..');
const { compilerOptions } = require('../tsconfig.json');
const compilerPackage = require.resolve('typescript/package.json');
const compiler = path.resolve(path.dirname(compilerPackage), require(compilerPackage).bin.tsc);

test('API compiler loads Node globals explicitly and keeps strict inference', () => {
  assert.deepEqual(compilerOptions.types, ['node']);
  // Use API's real installed types via normal ancestor lookup. No shims.
  const dir = fs.mkdtempSync(path.join(api, '.node-globals-test-'));
  try {
    fs.writeFileSync(path.join(dir, 'probe.ts'), `
      const origins: string[] = (process.env.WEB_ORIGIN ?? '')
        .split(',').map(origin => origin.trim());
      void origins;
    `);
    const { types: configured, typeRoots, ...rest } = compilerOptions;
    const vectors = [
      { name: 'configured', types: configured, diagnostic: null },
      { name: 'omitted', types: undefined, diagnostic: /TS2591:.*process/ },
      { name: 'empty', types: [], diagnostic: /TS2591:.*process/ },
      { name: 'missing package', types: ['relationships-missing-node-types'],
        diagnostic: /TS2688:/ },
    ];
    for (const { name, types, diagnostic } of vectors) {
      const tsconfig = {
        compilerOptions: { ...rest, types, typeRoots: typeRoots.map(root => path.resolve(api, root)),
          rootDir: '.', noEmit: true },
        files: ['probe.ts'],
      };
      const configPath = path.join(dir, 'tsconfig.json');
      fs.writeFileSync(configPath, JSON.stringify(tsconfig));
      const run = spawnSync(process.execPath, [compiler, '-p', configPath, '--pretty', 'false'], {
        cwd: dir, encoding: 'utf8', timeout: 20_000,
      });
      assert.ifError(run.error);
      assert.equal(run.signal, null);
      const output = run.stdout + run.stderr;
      if (diagnostic) {
        assert.notEqual(run.status, 0, name);
        assert.match(output, diagnostic, name);
        if (name === 'omitted' || name === 'empty') assert.match(output, /TS7006:.*origin/);
      } else {
        assert.equal(run.status, 0, output);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('serverless compiler resolves Node types from an external project config', () => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relationships-vercel-types-'));
  const options = {
    rootDir: api, sourceMap: true, inlineSources: true, declaration: false,
    incremental: false, composite: false, noCheck: false,
    rewriteRelativeImportExtensions: true,
  };
  try {
    assert.deepEqual(compilerOptions.typeRoots, ['./node_modules/@types']);
    const cases = [
      { name: 'inherited roots', overrides: {}, ok: true },
      { name: 'empty roots', overrides: { typeRoots: [] }, ok: false },
      { name: 'roots resolved from temporary project',
        overrides: { typeRoots: ['./node_modules/@types'] }, ok: false },
      { name: 'wrong ambient package',
        overrides: { types: ['relationships-missing-node-types'] }, ok: false },
    ];
    for (const [i, { name, overrides, ok }] of cases.entries()) {
      const outDir = path.join(dir, 'output-' + i);
      const configPath = path.join(dir, 'tsconfig.json');
      fs.writeFileSync(configPath, JSON.stringify({
        extends: path.join(api, 'tsconfig.json'),
        compilerOptions: { ...options, ...overrides, outDir },
        files: [path.join(api, 'api/index.ts')], include: [], exclude: [],
      }));
      const run = spawnSync(process.execPath, [compiler, '-p', configPath, '--pretty', 'false'], {
        cwd: api, encoding: 'utf8', timeout: 20_000,
      });
      assert.ifError(run.error);
      assert.equal(run.signal, null);
      const output = run.stdout + run.stderr;
      if (ok) {
        assert.equal(run.status, 0, output);
        assert.ok(fs.statSync(path.join(outDir, 'api/index.js')).size > 0);
      } else {
        assert.notEqual(run.status, 0, name);
        assert.match(output, /TS2688:/, name);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
