// CHROME=/path/to/chromium node verification/contact-search/test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "../../apps/web");
const { build, normalizePath } = createRequire(join(root, "package.json"))("vite");
const mocks = {
  "@clerk/clerk-react": "const getToken = async () => null; export const useAuth = () => ({ getToken });",
  "@/components/Layout": "export default ({ children }) => children;",
  "@/components/contacts/ContactCard": "export default ({ contact }) => contact.fullName;",
  "@/lib/api": `
    export const api = {
      categories: { list: async () => [] },
      contacts: { list: async (_, query) => {
        window.queries.push(query);
        return ["An", "Bình"].filter(name => name.includes(query)).map(fullName => ({ id: fullName, fullName }));
      } },
    };
  `,
};

// Negative control: the real page with only its explicit label removed, so the
// computed name falls back to the placeholder.
const label = 'aria-label="Tìm liên hệ theo tên hoặc số điện thoại"';
const removeLabel = {
  name: "remove-contact-search-label",
  enforce: "pre",
  transform(code, id) {
    if (!normalizePath(id).endsWith("/src/pages/ContactsPage.tsx")) return;
    assert.ok(code.includes(label), "explicit label not found in ContactsPage.tsx");
    return code.replace(label, "");
  },
};

async function run(extraPlugins = []) {
  const [bundle] = await build({
    root,
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "error",
    resolve: { alias: { "@": join(root, "src") }, dedupe: ["react", "react-dom", "react-router-dom"] },
    plugins: [{
      name: "synthetic-contacts",
      enforce: "pre",
      resolveId(id) {
        const key = normalizePath(id).replace(normalizePath(join(root, "src")), "@");
        if (Object.hasOwn(mocks, key)) return "\0" + key;
      },
      load(id) { if (id.startsWith("\0")) return mocks[id.slice(1)]; },
    }, ...extraPlugins],
    build: {
      write: false,
      lib: { entry: join(import.meta.dirname, "fixture.jsx"), name: "fixture", formats: ["iife"] },
    },
  });

  const dir = mkdtempSync(join(tmpdir(), "contact-search-"));
  try {
    writeFileSync(join(dir, "fixture.js"), bundle.output[0].code);
    const html = join(dir, "index.html");
    writeFileSync(html, '<meta charset="utf-8"><div id="root"></div><script src="fixture.js"></script>');
    const result = execFileSync(process.env.CHROME || "chromium", [
      "--headless", "--disable-background-networking", "--user-data-dir=" + dir,
      "--enable-blink-features=ComputedAccessibilityInfo",
      "--virtual-time-budget=5000", "--dump-dom", pathToFileURL(html).href,
    ], { encoding: "utf8" });
    return result.match(/data-result="([^"]+)"/)?.[1];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

assert.equal(await run(), "passed");
assert.equal(await run([removeLabel]), "Wrong accessible name: Tìm kiếm tên, số điện thoại...");
