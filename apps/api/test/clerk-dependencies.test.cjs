const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readGraph, verify } = require("../../../verification/clerk-auth/check-dependencies.cjs");

function accepted(graph) {
  try { verify(graph); return true; } catch (error) {
    if (error.code !== "ERR_ASSERTION") throw error;
    return false;
  }
}

// Exhaustive finite fault model over both previously installed pins, the new
// pair, and hypothetical future exact pins. Each fault is independently
// forbidden by the specification; only the empty fault set may pass.
test("bounded dependency coherence model rejects every nonempty fault set", () => {
  const base = path.resolve(os.tmpdir(), "fixture-backend");
  const entry = path.join(base, "index.js");
  const internal = path.join(base, "internal.js");
  const other = path.resolve(os.tmpdir(), "fixture-split");
  const faults = [
    ["deprecated", { deprecatedDeclared: true }],
    ["adapter pin absent", { adapterDeclared: undefined }],
    ["backend range", { backendDeclared: "^3.37.0" }],
    ["adapter version mismatch", { adapterInstalled: "99.0.0" }],
    ["API backend version mismatch", { backendInstalled: "99.0.0" }],
    ["adapter backend version mismatch", { backendViaAdapterInstalled: "99.0.0" }],
    ["same-version split root", { backendViaAdapter: path.join(other, "index.js") }],
    ["same-version split internal", { internalViaAdapter: path.join(other, "internal.js") }],
    ["both root paths absent", { backendFromApi: undefined, backendViaAdapter: undefined }],
    ["both internal paths absent", { internalFromApi: undefined, internalViaAdapter: undefined }],
  ];
  let checked = 0, allowed = 0;
  for (const [adapter, backend] of [["0.1.108", "3.33.0"], ["1.0.3", "3.37.0"], ["2.0.0", "4.0.0"]]) {
    const good = {
      deprecatedDeclared: false,
      adapterDeclared: adapter, adapterInstalled: adapter,
      backendDeclared: backend, backendInstalled: backend, backendViaAdapterInstalled: backend,
      backendFromApi: entry, backendViaAdapter: entry,
      internalFromApi: internal, internalViaAdapter: internal,
    };
    for (let mask = 0; mask < (1 << faults.length); mask++) {
      const graph = { ...good };
      const labels = [];
      for (const [i, [name, fault]] of faults.entries()) {
        if (mask & (1 << i)) { Object.assign(graph, fault); labels.push(name); }
      }
      const actual = accepted(graph);
      assert.equal(actual, mask === 0, `unexpected gate decision: ${labels.join(", ")}`);
      checked++;
      allowed += Number(actual);
    }
    // Equal but unpinned or absent versions must not pass equality alone.
    for (const pin of [undefined, "^3.37.0", "latest"]) {
      assert.equal(accepted({ ...good, backendDeclared: pin, backendInstalled: pin, backendViaAdapterInstalled: pin }), false);
      assert.equal(accepted({ ...good, adapterDeclared: pin, adapterInstalled: pin }), false);
    }
  }
  assert.equal(checked, 3072);
  assert.equal(allowed, 3);
  console.log(`Dependency model: ${checked} fault-set cases, ${allowed} coherent, ${checked - allowed} rejected; 18 extra invalid-pin controls`);
});

// No SDK, network, real credentials or database: exercise Node's real module
// resolution using synthetic packages in independent disposable directories.
function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clerk-graph-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manifest = path.join(root, "package.json");
  const modules = path.join(root, "node_modules", "@clerk");
  const backend = path.join(modules, "backend");
  const adapter = path.join(modules, "hono");
  const pins = options.old ? ["0.1.108", "3.33.0"] : ["1.0.3", "3.37.0"];
  const [honoPin, backendPin] = pins;
  fs.writeFileSync(manifest, JSON.stringify({
    dependencies: { "@clerk/backend": options.declaredBackend || backendPin, "@clerk/hono": honoPin },
    devDependencies: options.deprecated ? { "@hono/clerk-auth": "3.1.1" } : {},
  }));
  function pkg(dir, name, version, withInternal = false) {
    fs.mkdirSync(dir, { recursive: true });
    const exports = { ".": "./index.js" };
    if (withInternal) exports["./internal"] = "./internal.js";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version, exports }));
    fs.writeFileSync(path.join(dir, "index.js"), "module.exports = {};\n");
    if (withInternal) fs.writeFileSync(path.join(dir, "internal.js"), "module.exports = {};\n");
  }
  pkg(backend, "@clerk/backend", options.installedBackend || backendPin, !options.missingInternal);
  pkg(adapter, "@clerk/hono", options.installedAdapter || honoPin);
  if (options.splitVersion) {
    pkg(path.join(adapter, "node_modules", "@clerk", "backend"), "@clerk/backend", options.splitVersion, true);
  }
  return manifest;
}

test("actual Node resolution accepts a single synthetic backend on old and new pins", t => {
  for (const old of [true, false]) verify(readGraph(fixture(t, { old })));
});

test("actual Node resolution rejects split versions and equal-version physical copies", t => {
  assert.throws(() => verify(readGraph(fixture(t, { splitVersion: "3.33.0" }))), /adapter backend pin mismatch/);
  assert.throws(() => verify(readGraph(fixture(t, { splitVersion: "3.37.0" }))), /split backend instance/);
});

test("actual Node resolution fails closed for pin drift, deprecated adapter and missing internal export", t => {
  for (const [options, expected] of [
    [{ installedAdapter: "0.1.108" }, /adapter pin mismatch/],
    [{ installedBackend: "3.33.0" }, /backend pin mismatch/],
    [{ declaredBackend: "^3.37.0" }, /exact stable pin/],
    [{ deprecated: true }, /deprecated adapter/],
    [{ missingInternal: true }, { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }],
  ]) assert.throws(() => verify(readGraph(fixture(t, options))), expected);
});
