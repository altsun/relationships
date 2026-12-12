import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const requireWeb = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const requireApi = createRequire(new URL("../../apps/api/package.json", import.meta.url));
const requireTools = createRequire(new URL("../../package.json", import.meta.url));
const alias = "typescript-verifier";
const ts = requireTools(alias);
const compilerApi = ["createSourceFile", "createPrinter", "forEachChild", "transpileModule"];
function assertCompilerIsolation({ verifier, api, web, pin, parser }) {
  const pinMatch = /^npm:typescript@(6\.\d+\.\d+)$/.exec(pin);
  assert.ok(pinMatch, "pin a TypeScript 6 compiler API for the verifier");
  assert.equal(parser.version, pinMatch[1], "installed API must match the verifier pin");
  assert.notEqual(verifier, api, "API build must not resolve the verifier compiler");
  assert.notEqual(verifier, web, "web build must not resolve the verifier compiler");
  for (const name of compilerApi) assert.equal(typeof parser[name], "function", "missing compiler API: " + name);
}
const installed = {
  verifier: realpathSync(requireTools.resolve(alias)),
  api: realpathSync(requireApi.resolve("typescript")),
  web: realpathSync(requireWeb.resolve("typescript")),
  pin: requireTools("./package.json").devDependencies?.[alias],
  parser: ts,
};
assertCompilerIsolation(installed);
for (const weakened of [
  { pin: "npm:typescript@^6.0.3" },
  { parser: { ...ts, transpileModule: undefined } },
  { verifier: installed.web },
  { verifier: installed.api },
]) assert.throws(() => assertCompilerIsolation({ ...installed, ...weakened }), { name: "AssertionError" });
console.log("Verifier compiler API is pinned and separate from both app compilers; four controls rejected.");

function packageFrom(entry, name) {
  let dir = dirname(entry);
  while (true) {
    try {
      const data = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (data.name === name) return data;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = dirname(dir);
    assert.notEqual(parent, dir, "cannot locate metadata for " + name);
    dir = parent;
  }
}

function assertToolchain({ plugin, vite, viteFromPlugin, appInternal, pluginInternal }) {
  assert.match(plugin.version, /^6\.\d+\.\d+$/, "expected an installed plugin-react 6 release");
  assert.equal(plugin.peerDependencies.vite, "^8.0.0", "unmodeled Vite peer range");
  // For stable x.y.z versions, ^8.0.0 accepts exactly the 8.x.y line.
  assert.match(vite.version, /^8\.\d+\.\d+$/, "installed Vite must satisfy the plugin peer range");
  assert.equal(viteFromPlugin.version, vite.version, "plugin and app must resolve the same Vite version");
  assert.equal(pluginInternal, appInternal, "plugin and app must resolve the same vite/internal module");
}

const source = readFileSync(new URL("../../apps/web/src/pages/ContactDetailPage.tsx", import.meta.url), "utf8");
const expectedExpression = String.raw`contact.facebook && (
  /^https?:\/\//i.test(contact.facebook) ? (
    <a href={contact.facebook} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-primary text-sm hover:underline">
      <Globe size={14} aria-hidden="true" /> Facebook
    </a>
  ) : (
    <span className="flex items-center gap-1.5 text-sm">
      <Globe size={14} aria-hidden="true" /> {contact.facebook}
    </span>
  )
)`;
const parse = (text) => ts.createSourceFile("contact.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canonical = (node, file) => ts.createPrinter({ removeComments: true })
  .printNode(ts.EmitHint.Expression, node, file);
const spec = parse("(" + expectedExpression + ")");
assert.equal(spec.parseDiagnostics.length, 0);
const expected = canonical(spec.statements[0].expression.expression, spec);

function assertFacebookBranch(text) {
  const file = parse(text);
  assert.equal(file.parseDiagnostics.length, 0, "invalid page source");
  const matching = [];
  let globeNames = 0;
  ts.forEachChild(file, function visit(node) {
    if (ts.isIdentifier(node) && node.text === "Globe") globeNames++;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.expression) &&
        node.left.expression.text === "contact" && node.left.name.text === "facebook") {
      matching.push(node);
    }
    ts.forEachChild(node, visit);
  });
  const imports = file.statements.filter((statement) => {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "lucide-react") return false;
    const named = statement.importClause?.namedBindings;
    return named && ts.isNamedImports(named) && named.elements.some(
      (item) => item.name.text === "Globe" && !item.propertyName && !item.isTypeOnly);
  });
  assert.equal(imports.length, 1, "Globe must be the real Lucide export");
  assert.equal(globeNames, 3, "expected only the import and two decorative uses");
  assert.equal(matching.length, 1, "expected one Facebook branch");
  // TypeScript's printer retains JSX text: normalize indentation-only whitespace
  // between a JSX tag and the first/last newline, not actual labels or expressions.
  const jsxIndent = (printed) => printed.replace(/(?<=\n)[ \t]+/g, "");
  const expression = canonical(matching[0], file);
  assert.equal(jsxIndent(expression), jsxIndent(expected), "Facebook rendering contract changed");
  return expression;
}

const requirePlugin = createRequire(requireWeb.resolve("@vitejs/plugin-react"));
const pair = {
  plugin: packageFrom(requireWeb.resolve("@vitejs/plugin-react"), "@vitejs/plugin-react"),
  vite: requireWeb("vite/package.json"),
  viteFromPlugin: requirePlugin("vite/package.json"),
  appInternal: realpathSync(requireWeb.resolve("vite/internal")),
  pluginInternal: realpathSync(requirePlugin.resolve("vite/internal")),
};
assertToolchain(pair);
const { Globe } = requireWeb("lucide-react");
assert.notEqual(Globe, undefined, "missing Globe export");
const acceptedExpression = assertFacebookBranch(source);

assert.throws(() => assertToolchain({ ...pair, vite: { version: "6.4.5" } }), /peer range/);
assert.throws(() => assertToolchain({ ...pair, pluginInternal: "/missing.js" }), /vite\/internal/);
for (const [before, after] of [
  ["href={contact.facebook}", 'href="#"'],
  ["/> Facebook", "/> Social"],
  ['aria-hidden="true"', 'aria-hidden="false"'],
  ["/^https?:\\/\\//i", "/^https:\\/\\//i"],
]) {
  assert(source.includes(before), "negative control must modify the source");
  assert.throws(() => assertFacebookBranch(source.replace(before, after)), /Facebook rendering contract changed/);
}

console.log("Verified the Vite/plugin peer and module identity, and the three Facebook rendering cases.");
console.log("Rejected all six negative controls.");

// Exercise the accepted source expression through actual React server rendering
// without booting the app, Clerk, or any API. Source was checked above before
// evaluating it; this regression check is additional, not the structural proof.
const js = ts.transpileModule("exports.render = (contact) => (" + acceptedExpression + ");", {
  compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS },
}).outputText;
const output = {};
new Function("exports", "React", "Globe", js)(output, requireWeb("react"), Globe);
const { renderToStaticMarkup } = requireWeb("react-dom/server");
const render = (facebook) => renderToStaticMarkup(output.render({ facebook }));
assert.equal(render(null), "");
assert.equal(render(""), "");
const url = "HTTP://example.invalid/facebook";
const link = render(url);
assert.match(link, /<a href="HTTP:\/\/example\.invalid\/facebook" target="_blank" rel="noreferrer"/);
assert.match(link, /aria-hidden="true"/);
assert.match(link, /> Facebook<\/a>/);
const nonUrl = render("Example account");
assert.doesNotMatch(nonUrl, /<a[ >]/);
assert.match(nonUrl, /aria-hidden="true"/);
assert.match(nonUrl, /> Example account<\/span>/);
console.log("Passed four isolated React rendering checks (no network/authentication).");
