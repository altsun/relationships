const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const api = path.join(root, 'apps/api');
const options = require(path.join(api, 'tsconfig.json')).compilerOptions;
const packageDir = path.join(api, "node_modules/typescript");
const tsc = path.resolve(packageDir, JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"))).bin.tsc);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relationships-node20-'));
const write = (name, data) => {
  const file=path.join(dir,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof data==='string' ? data : JSON.stringify(data));
};
try {
  assert.equal(options.module, 'Node20');
  assert.equal(options.target, 'ES2022');
  assert.ok(!options.moduleResolution);
  assert.equal(require(path.join(api,'package.json')).type ?? 'commonjs','commonjs');

  write('node_modules/conditions/package.json', {name:'conditions', exports:{
    require:{types:'./cjs.d.cts',default:'./cjs.cjs'},
    import:{types:'./esm.d.mts',default:'./esm.mjs'},
  }});
  write('node_modules/conditions/cjs.d.cts', 'export declare function kind(): "commonjs";');
  write('node_modules/conditions/cjs.cjs', 'exports.kind = () => "commonjs";');
  write('node_modules/conditions/esm.d.mts', 'export declare function kind(): "module";');
  write('node_modules/conditions/esm.mjs', 'export const kind = () => "module";');
  write('src/main.ts', 'import { kind } from "conditions"; const actual: "commonjs" = kind(); if(actual !== "commonjs") throw Error(actual);');
  const vectors=[
    {type:null, mode:options.module, res:null, ok:true},
    {type:'commonjs', mode:options.module, res:null, ok:true},
    {type:'module', mode:options.module, res:null, ok:false},
    {type:null, mode:'CommonJS', res:'node', ok:false},
  ];
  for(const row of vectors){
    fs.rmSync(path.join(dir,'out'),{recursive:true,force:true});
    write('package.json',row.type?{type:row.type}:{});
    write('tsconfig.json',{compilerOptions:{...options,module:row.mode,
      ...(row.res?{moduleResolution:row.res}:{}), types:[],noEmitOnError:true,
      outDir:'out', rootDir:'src'},include:['src']});
    const run=spawnSync(process.execPath,[tsc,'--project','tsconfig.json'],{cwd:dir,encoding:'utf8'});
    assert.equal(run.status===0,row.ok,JSON.stringify(row)+run.stdout+run.stderr);
    if(row.ok){
      const out=path.join(dir,'out/main.js');
      assert.match(fs.readFileSync(out,'utf8'),/require\("conditions"\)/);
      execFileSync(process.execPath,[out]);
    }
  }
  const built=path.join(api,'dist/index.js');
  assert.match(fs.readFileSync(built,'utf8'),/Object\.defineProperty\(exports, "__esModule"/);
  const value=execFileSync(process.execPath,['-e',`
    globalThis.fetch=async()=>{ throw Error('Unexpected network'); };
    (async()=>{ const app=require(process.argv[1]).default;
    const response=await app.request('/');
    if(response.status!==200||(await response.json()).ok!==true) process.exitCode=1;
    else console.log('health OK'); })().catch(e=>{console.error(e);process.exitCode=1;});
  `,built],{env:{PATH:process.env.PATH,DATABASE_URL:'postgresql://fixture:fixture@127.0.0.1/test',
    CLERK_SECRET_KEY:'sk_test_fixture_only_not_a_credential',
    CLERK_PUBLISHABLE_KEY:'pk_test_'+Buffer.from('clerk.fixture.invalid$').toString('base64'),
    CLERK_TELEMETRY_DISABLED:'1',WEB_ORIGIN:'http://127.0.0.1:5173'},encoding:'utf8'});
  assert.equal(value.trim(),'health OK');
  console.log('Four conditional-export cases, two rejected configurations, and the compiled health smoke passed.');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
