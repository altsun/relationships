const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const api = path.resolve(__dirname, '../../apps/api');
const tsconfig = path.join(api, 'tsconfig.json');
const manifest = require(path.join(api, 'package.json'));
const options = require(tsconfig).compilerOptions;
assert.equal(manifest.type, 'module');
assert.equal(options.module, 'NodeNext');
assert.deepEqual(options.types, ['node']);
assert.deepEqual(options.typeRoots, ['./node_modules/@types']);
const tsPackage = require.resolve('typescript/package.json', { paths: [api] });
const compiler = path.resolve(path.dirname(tsPackage), require(tsPackage).bin.tsc);
const external = fs.mkdtempSync(path.join(os.tmpdir(), 'relationships-runtime-config-'));
const outDir = fs.mkdtempSync(path.join(api, '.runtime-verify-'));
const config = path.join(external, 'tsconfig.json');
const env = {
  PATH: process.env.PATH,
  DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/test',
  CLERK_SECRET_KEY: 'sk_test_fixture_only_not_a_credential',
  CLERK_PUBLISHABLE_KEY: 'pk_test_' + Buffer.from('clerk.fixture.invalid$').toString('base64'),
  CLERK_TELEMETRY_DISABLED: '1',
  WEB_ORIGIN: 'https://relationships.fixture.invalid',
};
const run = (args) => {
  const p = spawnSync(process.execPath, args, { cwd: api, env, encoding: 'utf8', timeout: 25_000 });
  assert.ifError(p.error);
  assert.equal(p.signal, null);
  return { status: p.status, text: p.stdout + p.stderr };
};
try {
  fs.writeFileSync(config, JSON.stringify({
    extends: tsconfig,
    compilerOptions: {
      rootDir: api, outDir, noCheck: false, sourceMap: true,
      inlineSources: true, incremental: false, composite: false,
      rewriteRelativeImportExtensions: true,
    },
    files: [path.join(api, 'api/index.ts')], include: [], exclude: [],
  }));
  let result = run([compiler, '-p', config, '--pretty', 'false']);
  assert.equal(result.status, 0, result.text);
  const handler = path.join(outDir, 'api/index.js');
  const app = fs.readFileSync(path.join(outDir, 'src/index.js'), 'utf8');
  assert.match(app, /import\s+\{[^}]*Hono[^}]*\}\s+from\s+["']hono["']/);
  const oracle = `
    import assert from 'node:assert/strict';
    import { pathToFileURL } from 'node:url';
    globalThis.fetch = async () => { throw Error('Unexpected outbound network'); };
    const { default: handler } = await import(pathToFileURL(process.argv[1]).href);
    const origin = 'https://relationships.fixture.invalid';
    let count = 0;
    for (const [method, url, headers, expected, cors] of [
      ['GET', '/', {}, 200, undefined],
      ['OPTIONS', '/api/contacts', {origin, 'access-control-request-method':'GET',
        'access-control-request-headers':'authorization,content-type'}, 204, origin],
      ['OPTIONS', '/api/categories', {origin, 'access-control-request-method':'GET'}, 204, origin],
      ['OPTIONS', '/api/contacts', {origin:'https://other.fixture.invalid',
        'access-control-request-method':'GET'}, 204, undefined],
      ['GET', '/api/contacts', {}, 401, undefined],
    ]) {
      const req = { url, method, headers: {host:'api.fixture.invalid', ...headers},
        readableEnded:true, on(){} };
      const got = {};
      const res = {setHeader(k,v){got[k]=v;}, end(buf){this.body=buf.toString();}};
      await handler(req,res);
      assert.equal(res.statusCode, expected, method + ' ' + url + ': ' + res.body);
      assert.equal(got['access-control-allow-origin'],cors);
      if (url === '/') assert.deepEqual(JSON.parse(res.body), {ok:true});
      if (expected === 401) assert.equal(got['cache-control'],'no-store');
      count++;
    }
    console.log(count + ' handler states passed');
  `;
  result = run(['--no-experimental-require-module', '--input-type=module', '-e', oracle, handler]);
  assert.equal(result.status, 0, result.text);
  assert.match(result.text, /5 handler states passed/);
  result = run(['--no-experimental-require-module', '-e', 'require("hono")']);
  assert.notEqual(result.status, 0);
  assert.match(result.text, /ERR_REQUIRE_ESM/);
  console.log('5 real handler states and the CommonJS loading negative control passed.');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.rmSync(external, { recursive: true, force: true });
}
