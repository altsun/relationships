const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const apiManifest = path.resolve(__dirname, "../../apps/api/package.json");
const api = createRequire(apiManifest);
const declared = api(apiManifest).dependencies;
const backend = "@clerk/backend";
const adapter = "@clerk/hono";
const old = "@hono/clerk-auth";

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
  assert.ok(!g.deprecatedDeclared, "deprecated adapter declared");
  assert.equal(g.adapterInstalled, g.adapterDeclared, "adapter pin mismatch");
  assert.equal(g.backendInstalled, g.backendDeclared, "backend pin mismatch");
  assert.equal(g.backendViaAdapter, g.backendFromApi, "split backend instance");
}

const adapterEntry = api.resolve(adapter);
const resolveBackend = req => fs.realpathSync(req.resolve(backend));
const graph = {
  deprecatedDeclared: Object.hasOwn(declared, old),
  adapterDeclared: declared[adapter],
  adapterInstalled: packageVersion(adapterEntry, adapter),
  backendDeclared: declared[backend],
  backendInstalled: packageVersion(api.resolve(backend), backend),
  backendViaAdapter: resolveBackend(createRequire(adapterEntry)),
  backendFromApi: resolveBackend(api),
};
verify(graph);
for (const [mutation, expected] of [
  [{ deprecatedDeclared: true }, /deprecated adapter/],
  [{ adapterInstalled: "different" }, /adapter pin mismatch/],
  [{ backendInstalled: "different" }, /backend pin mismatch/],
  [{ backendViaAdapter: "/other/backend/entry.js" }, /split backend instance/],
]) {
  assert.throws(() => verify({ ...graph, ...mutation }), expected);
}
console.log(`Clerk dependency graph: ${graph.adapterInstalled} / ${graph.backendInstalled}; one backend; four negative controls rejected`);
