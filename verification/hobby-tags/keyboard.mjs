// CHROME=/path/to/chromium node verification/hobby-tags/keyboard.mjs
// Requires Python Playwright and the workspace dependencies. No app server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../apps/web");
const { build, normalizePath } = createRequire(join(root, "package.json"))("vite");
const mocks = {
  "@clerk/clerk-react": "const getToken = async () => null; export const useAuth = () => ({ getToken });",
  "@/lib/api": "export const api = { categories: { list: async () => [] } };",
};

async function bundle(wrongIndex) {
  const [output] = await build({
    root,
    configFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    resolve: { alias: { "@": join(root, "src") }, dedupe: ["react", "react-dom"] },
    plugins: [{
      name: "synthetic-hobbies",
      enforce: "pre",
      resolveId(id) {
        const key = normalizePath(id).replace(normalizePath(join(root, "src")), "@");
        if (Object.hasOwn(mocks, key)) return "\0" + key;
      },
      load(id) { if (id.startsWith("\0")) return mocks[id.slice(1)]; },
      transform(code, id) {
        if (!wrongIndex || !id.endsWith("/contacts/ContactForm.tsx")) return;
        // Mutate the actual binding only in the negative-control bundle.
        const binding = "onClick={() => removeTag(i)}";
        assert.equal(code.split(binding).length, 2);
        return code.replace(binding, "onClick={() => removeTag(0)}");
      },
    }],
    build: {
      write: false,
      lib: { entry: join(import.meta.dirname, "fixture.jsx"), name: "fixture", formats: ["iife"] },
    },
  });
  return output.output[0].code;
}

const dir = mkdtempSync(join(tmpdir(), "hobby-tags-"));
try {
  const original = join(dir, "original.js");
  const mutant = join(dir, "wrong-index.js");
  writeFileSync(original, await bundle(false));
  writeFileSync(mutant, await bundle(true));
  execFileSync("python3", [join(import.meta.dirname, "keyboard.py"), original, mutant], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
