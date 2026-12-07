const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join, posix } = require("node:path");

const config = JSON.parse(readFileSync(join(__dirname, "../vercel.json"), "utf8"));

// Vercel uses minimatch, defaults unmatched branches to true, and deploys
// when any matching rule is true. Valid Git ref components never start with
// a dot, so ** covers every valid branch and preview/** covers descendants
// of preview/. Pin the exact policy; do not infer arbitrary Vercel glob rules.
// https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled
const expectedRules = { "**": false, main: true, "preview/**": true };

test("automatic Git deployments are opt-in except main", () => {
  assert.deepEqual(config.git, { deploymentEnabled: expectedRules });
});

test("API monorepo install, function duration, and rewrites are retained", () => {
  const { git, ...api } = config;
  assert.deepEqual(api, {
    installCommand: "cd ../.. && pnpm install --frozen-lockfile",
    functions: { "api/index.ts": { maxDuration: 30 } },
    rewrites: [{ source: "/(.*)", destination: "/api/index" }],
  });
});

// The built-in Node glob matcher is an offline cross-check for these three
// literal patterns, not a substitute for Vercel's hosted minimatch engine.
// CI uses Node 24; there is no dependency or deployment API call here.
const branches = [
  ["main", true],
  ["preview/api", true],
  ["preview/api/nested", true],
  ["fix/vite8-lucide-compatibility", false],
  ["dependabot/npm_and_yarn/apps/api/update", false],
  ["codex/fix-api", false],
  ["feature/new-contact", false],
  ["release/v1", false],
  ["preview", false],
  ["preview-fix", false],
  ["Preview/api", false],
  ["fix/preview/api", false],
  ["main-fix", false],
];
for (const [branch, expected] of branches) {
  test(`Git branch ${branch}: ${expected ? "deploy" : "skip"}`, () => {
    const rules = config.git.deploymentEnabled;
    const matches = Object.entries(rules).filter(([pattern]) => posix.matchesGlob(branch, pattern));
    assert.ok(matches.length > 0, `Branch ${branch} must match the catch-all policy`);
    const enabled = matches.some(([, value]) => value === true);
    assert.equal(enabled, expected);
  });
}
