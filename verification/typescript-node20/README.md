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
