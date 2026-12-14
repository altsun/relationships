# API compiler module boundary

The API package emits CommonJS while using modern Node resolution for package
exports. TypeScript 7 no longer accepts `moduleResolution: node` (Node10).
`module: Node20` selects modern resolution without changing the ES2022 target
or adding `"type": "module"` to the API package.

After the locked workspace install, run:

```sh
pnpm build:api
node verification/typescript-node20/check.cjs
pnpm build:web
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
```

The bounded verifier uses a synthetic dependency that exposes contradictory
types and runtime values on its CommonJS and ESM branches. It enumerates four
configuration cases. Both supported CommonJS package settings choose the
correct type declaration and runtime export; the ESM flip and the old
CommonJS/Node10 configuration are rejected. The real compiled API must have a
CommonJS export and return HTTP 200 with `{ "ok": true }` for its health route
under Node 24 with synthetic configuration and fetch disabled.

Verified locally with TypeScript 7.0.2 at the PR baseline and with 5.9.3 at
the corresponding main baseline: all four cases and the compiled API smoke
passed. On the TS7 candidate, both builds and 64 API tests passed. The original
TS7 API build failed with TS5108. This does not verify remote deployment or
routes that require real database or Clerk access.

## Explicit Node ambient types

On main `b586aac29dc4ede77152ca2b63a978abe4cbddc1`, the Vercel API
build and GitHub verify job both reported TS2591 on `process` and TS7006
on a callback that depended on its inferred type. The locked workspace
reproduced both diagnostics before this patch. The API already declares
`@types/node`; its API-only config explicitly selects that ambient package
without changing the runtime, dependency graph, or module format.

```sh
pnpm install --frozen-lockfile
pnpm build:api
node --test apps/api/test/node-globals-build.test.cjs
node verification/typescript-node20/check.cjs
```

The bounded compiler check exercises four configurations against the same
synthetic `process.env` and strict callback expression: the live API
allowlist, no allowlist, an empty allowlist, and an invalid package name.
The first must compile. The first two negative controls must reject
missing `process` and lost callback inference; the invalid package must
report the unresolved ambient declaration. The oracle is the installed
TypeScript compiler's exit status and diagnostics, not a string search
over the configuration. All four cases and the existing compiled
CommonJS/health smoke passed on Node 24.24.0. This does not exercise the
hosted Vercel bundler or a real production deployment.

Full API suite: 85 passed, no skips. API and web production builds passed.
