// node --test verification/contact-card-archive-name/test.cjs
// Offline: real ContactCard, Button, Card, CategoryBadge and Router Link rendered
// to static markup with synthetic contacts. No network, API or archive action.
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
function load(file, overrides = {}, edit = s => s) {
  const { outputText, diagnostics } = ts.transpileModule(edit(fs.readFileSync(path.join(web, file), "utf8")), {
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
function loadCard(edit) {
  const utils = load("src/lib/utils.ts");
  return load("src/components/contacts/ContactCard.tsx", {
    "@/components/CategoryBadge": load("src/components/CategoryBadge.tsx", { "@/lib/utils": utils }),
    "@/components/ui/button": load("src/components/ui/button.tsx", { "@/lib/utils": utils }),
    "@/components/ui/card": load("src/components/ui/card.tsx", { "@/lib/utils": utils })
  }, edit).default;
}
const ContactCard = loadCard();
const contact = (id, fullName) => ({
  id, fullName, userId: "synthetic-user", categories: [], phone: null, jobTitle: null, hometown: null
});
function render(Card, c, onArchive) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail("Unexpected external request");
  try {
    return renderToStaticMarkup(React.createElement(MemoryRouter, null,
      React.createElement(Card, { contact: c, onArchive })));
  } finally {
    globalThis.fetch = originalFetch;
  }
}
const buttons = html => Array.from(html.matchAll(/<button\b([^>]*)>/g), m => m[1]);
// Tokenizes the attribute list so names match exactly (no suffix/prefix match such as
// data-aria-label) and text inside quoted values is never read as an attribute.
function attr(attrs, name) {
  const token = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
  for (let m; token.lastIndex < attrs.length;) {
    if (/\s|\//.test(attrs[token.lastIndex])) { token.lastIndex++; continue; }
    if (!(m = token.exec(attrs))) break;
    if (m[1] === name) return m[2] ?? m[3] ?? m[4] ?? "";
  }
  return undefined;
}
// Known answers, written independently of the component's template string.
const expected = [
  [contact("synthetic-a", "Contact A"), "Lưu trữ Contact A", "/contacts/synthetic-a"],
  [contact("synthetic-b", "Contact B"), "Lưu trữ Contact B", "/contacts/synthetic-b"]
];
function assertNames(Card) {
  for (const [c, name] of expected) {
    const found = buttons(render(Card, c, () => {}));
    assert.equal(found.length, 1);
    assert.equal(attr(found[0], "aria-label"), name);
  }
}
test("archive buttons have distinct contact-specific accessible names", () => {
  assertNames(ContactCard);
  const names = expected.map(([c]) => attr(buttons(render(ContactCard, c, () => {}))[0], "aria-label"));
  assert.equal(new Set(names).size, 2);
});
test("icon, title, styling and detail link are preserved", () => {
  for (const [c, , href] of expected) {
    const html = render(ContactCard, c, () => {});
    const [btn] = buttons(html);
    assert.equal(attr(btn, "title"), "Lưu trữ");
    assert.match(attr(btn, "class"), /\btext-muted-foreground\b/);
    assert.match(html, /<button\b[^>]*>\s*<svg\b[^>]*lucide-archive/);
    const links = Array.from(html.matchAll(/<a\b([^>]*)>/g), m => attr(m[1], "href"));
    assert.deepEqual(links, [href]);
    assert.ok(html.includes(`>${c.fullName}</p>`));
  }
});
test("no archive button without an archive callback", () => {
  for (const [c] of expected) {
    const html = render(ContactCard, c, undefined);
    assert.deepEqual(buttons(html), []);
    assert.ok(!html.includes("Lưu trữ"));
  }
});
test("archive callback receives only the contact id", () => {
  for (const [c] of expected) {
    const calls = [];
    const tree = ContactCard({ contact: c, onArchive: (...args) => calls.push(args) });
    const find = node => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
      if (node.props?.["aria-label"] !== undefined && node.props.onClick) return node;
      return find(node.props?.children);
    };
    const btn = find(tree);
    assert.ok(btn, "archive button element not found");
    btn.props.onClick();
    assert.deepEqual(calls, [[c.id]]);
  }
});
test("negative control: generic-name button (aria-label removed) is rejected", () => {
  const generic = loadCard(src => {
    const label = "aria-label={`Lưu trữ ${contact.fullName}`}";
    assert.ok(src.includes(label), "aria-label not found in ContactCard.tsx");
    return src.replace(label, "");
  });
  assert.throws(() => assertNames(generic), assert.AssertionError);
  // Sanity: the generic variant still renders the same button, so the failure is the missing name.
  const [btn] = buttons(render(generic, expected[0][0], () => {}));
  assert.equal(attr(btn, "aria-label"), undefined);
  assert.equal(attr(btn, "title"), "Lưu trữ");
});
test("attr() enforces an exact attribute-name boundary", () => {
  for (const [, name] of expected) {
    // Decoy with a different attribute name carrying the expected text.
    const decoy = `class="x" data-aria-label="${name}" title="Lưu trữ"`;
    assert.equal(attr(decoy, "aria-label"), undefined);
    assert.equal(attr(decoy, "data-aria-label"), name);
    // Text that looks like an attribute inside another attribute's value.
    const inValue = `title='aria-label="${name}"' class="y"`;
    assert.equal(attr(inValue, "aria-label"), undefined);
    assert.equal(attr(inValue, "title"), `aria-label="${name}"`);
    // Real attribute is still found when a decoy precedes it.
    assert.equal(attr(`data-aria-label="decoy" aria-label="${name}"`, "aria-label"), name);
  }
});
test("negative control: decoy data-aria-label button is rejected as an accessible name", () => {
  for (const [, name] of expected) {
    const decoyButton = `type="button" data-aria-label="${name}" title="Lưu trữ"`;
    assert.throws(
      () => assert.equal(attr(decoyButton, "aria-label"), name),
      err => err instanceof assert.AssertionError && err.actual === undefined && err.expected === name
    );
  }
});
