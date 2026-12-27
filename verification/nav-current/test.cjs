const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createRequire } = require("node:module");
const ts = require("typescript-verifier");
const web = path.resolve(__dirname, "../../apps/web");
const req = createRequire(path.join(web, "package.json"));
const React = req("react");
const { renderToStaticMarkup } = req("react-dom/server");
const { MemoryRouter } = req("react-router-dom");

function load(file, overrides = {}) {
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(path.join(web, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    reportDiagnostics: true
  });
  assert.equal(diagnostics.length, 0);
  const mod = { exports: {} };
  new Function("require", "exports", "module", outputText)(
    id => Object.hasOwn(overrides, id) ? overrides[id] : req(id), mod.exports, mod
  );
  return mod.exports;
}

// Real Layout, Router Link, useLocation and class utility; only Clerk is stubbed.
const Layout = load("src/components/Layout.tsx", {
  "@clerk/clerk-react": { UserButton: () => null },
  "@/lib/utils": load("src/lib/utils.ts")
}).default;
const destinations = ["/", "/birthdays", "/archived", "/categories"];

// Known answers from the route table and existing visual selection.
// Contact form/detail pages have no active menu item; unknown paths redirect in App.
const cases = [
  ["/", "/"], ["/birthdays", "/birthdays"], ["/archived", "/archived"], ["/categories", "/categories"],
  ["/categories/?filter=one#heading", "/categories"],
  ["/contacts/new", null], ["/contacts/synthetic-id", null], ["/contacts/synthetic-id/edit", null],
  ["/not-a-route", null]
];

for (const [route, current] of cases) {
  test(`mobile and desktop current navigation: ${route}`, () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => assert.fail("Unexpected external request");
    try {
      const html = renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: [route] },
        React.createElement(Layout, null, "Synthetic content")));
      const menus = Array.from(html.matchAll(/<nav\b[^>]*>([\s\S]*?)<\/nav>/g), m => m[1]);
      assert.equal(menus.length, 2);
      for (const menu of menus) {
        const links = Array.from(menu.matchAll(/<a\b([^>]*)>/g), m => m[1]);
        assert.equal(links.length, destinations.length);
        const hrefs = links.map(a => a.match(/\bhref="([^"]+)"/)[1]);
        assert.deepEqual(hrefs, destinations);
        const selected = links.filter(a => /\bclass="[^"]*\bbg-muted text-foreground\b/.test(a));
        assert.deepEqual(selected.map(a => a.match(/\bhref="([^"]+)"/)[1]), current ? [current] : []);
        const marked = links.filter(a => /\baria-current=/.test(a));
        assert.deepEqual(marked.map(a => a.match(/\bhref="([^"]+)"/)[1]), current ? [current] : []);
        for (const link of marked) assert.match(link, /\baria-current="page"/);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}
