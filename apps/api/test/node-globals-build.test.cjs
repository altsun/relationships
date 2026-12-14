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
    const { types: configured, ...rest } = compilerOptions;
    const vectors = [
      { name: 'configured', types: configured, diagnostic: null },
      { name: 'omitted', types: undefined, diagnostic: /TS2591:.*process/ },
      { name: 'empty', types: [], diagnostic: /TS2591:.*process/ },
      { name: 'missing package', types: ['relationships-missing-node-types'],
        diagnostic: /TS2688:/ },
    ];
    for (const { name, types, diagnostic } of vectors) {
      const tsconfig = {
        compilerOptions: { ...rest, types, rootDir: '.', noEmit: true },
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
