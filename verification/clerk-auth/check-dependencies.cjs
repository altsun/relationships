const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const apiManifest = path.resolve(__dirname, "../../apps/api/package.json");
const backend = "@clerk/backend";
const adapter = "@clerk/hono";
const old = "@hono/clerk-auth";
const exactStablePin = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function packageVersion(entry, name) {
  let dir = path.dirname(fs.realpathSync(entry));
  while (dir !== path.dirname(dir)) {
    const candidate = path.join(dir, "package.json");
    if (fs.existsSync(candidate)) {
      const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (pkg.name === name) return pkg.version;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Cannot locate package manifest for ${name}`);
}

function verify(g) {
  assert.equal(g.deprecatedDeclared, false, "deprecated adapter declared or unknown");
  for (const [name, version] of [[adapter, g.adapterDeclared], [backend, g.backendDeclared]]) {
    assert.ok(typeof version === "string" && exactStablePin.test(version), `${name}: exact stable pin required`);
  }
  assert.equal(g.adapterInstalled, g.adapterDeclared, "adapter pin mismatch");
  assert.equal(g.backendInstalled, g.backendDeclared, "backend pin mismatch");
  assert.equal(g.backendViaAdapterInstalled, g.backendDeclared, "adapter backend pin mismatch");
  for (const [apiEntry, adapterEntry, message] of [
    [g.backendFromApi, g.backendViaAdapter, "split backend instance"],
    [g.internalFromApi, g.internalViaAdapter, "split backend internal entry"],
  ]) {
    assert.ok(typeof apiEntry === "string" && path.isAbsolute(apiEntry), "missing backend realpath");
    assert.equal(adapterEntry, apiEntry, message);
  }
}

// Inspect the installed graph, not hard-coded release numbers or lockfile text.
// The optional manifest is a seam for isolated filesystem fixtures only.
function readGraph(manifestPath = apiManifest) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const declared = manifest.dependencies || {};
  const api = createRequire(manifestPath);
  const adapterEntry = api.resolve(adapter);
  const fromAdapter = createRequire(adapterEntry);
  const resolve = (req, name) => fs.realpathSync(req.resolve(name));
  return {
    deprecatedDeclared: ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
      .some(section => Object.hasOwn(manifest[section] || {}, old)),
    adapterDeclared: declared[adapter],
    adapterInstalled: packageVersion(adapterEntry, adapter),
    backendDeclared: declared[backend],
    backendInstalled: packageVersion(api.resolve(backend), backend),
    backendViaAdapterInstalled: packageVersion(fromAdapter.resolve(backend), backend),
    backendViaAdapter: resolve(fromAdapter, backend),
    backendFromApi: resolve(api, backend),
    internalViaAdapter: resolve(fromAdapter, `${backend}/internal`),
    internalFromApi: resolve(api, `${backend}/internal`),
  };
}

function run() {
  const graph = readGraph();
  verify(graph);
  console.log(`Clerk dependency graph: ${graph.adapterInstalled} / ${graph.backendInstalled}; one backend and internal entry`);
  return graph;
}

module.exports = { readGraph, verify, run };
if (require.main === module) run();
