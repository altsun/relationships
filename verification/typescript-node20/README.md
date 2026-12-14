# Relationships API compiler and runtime boundary

The API emits native ESM using `module: NodeNext` and an API-only
`"type": "module"` package scope. Relative TypeScript source imports use
`.js` specifiers so the emitted JavaScript works without a custom loader.
The historical directory name is retained for existing links.

On production commit `0a4e2707f3592d9bf50914bd765534ecef945059`, the
Vercel function build succeeded but its runtime failed before handling contact
and category preflights: the emitted CommonJS required the ESM-only Hono 5.
The prior API production deployment emitted the same runtime error. The locked
baseline reproduced `ERR_REQUIRE_ESM` under Node 24 with the CommonJS-to-ESM
require bridge disabled.

After a frozen workspace install:

```sh
pnpm build:api
node verification/typescript-node20/check.cjs
pnpm build:web
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
```

The verifier uses the installed compiler and an external config that extends
the API config, then imports the emitted Vercel handler with the CommonJS-to-ESM
require bridge disabled. A compiled import assertion and a rejected
`require("hono")` negative control verify that passing cannot rely on that
bridge. The independent response oracle fixes the expected status and CORS
outcome for five cases: health, contact/category preflights, rejected origin,
and unauthorized contacts with no-store. It uses synthetic configuration,
rejects outbound fetches, and reads no user data.

Observed locally under Node 24.24.0: five states and the CommonJS negative
control passed, along with all 87 API tests, no skips. This models the module
boundary and handler in isolation, not the Vercel runtime or hosted routing.
Validate a real API preview at runtime before any production merge.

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

## Vercel's second compiler invocation

The hosted deploy of main `1c513b17a1289e58730b6d9c391a74a2ad491d18`
passed the ordinary API build but failed in the subsequent Vercel Node builder
with TS2688. The [Vercel native compiler implementation](https://github.com/vercel/vercel/blob/main/packages/node/src/typescript.ts)
builds from a temporary project that extends the application's config. The
relative `typeRoots` in the API config anchors Node's declarations to the API
package even when the derived project is outside the checkout. No dependencies
were moved or upgraded.

Run `node --test apps/api/test/node-globals-build.test.cjs` after the frozen
workspace install. The external-config check uses the real serverless entrypoint
and installed TypeScript compiler. The bounded invariant is that inherited roots
compile and emit the handler, while empty roots, a root relative to the external
directory, and an invalid ambient package each fail with TS2688. The old main
configuration also reproduced TS2688 against the equivalent external project.
This models the compiler boundary, not Vercel's full hosted build pipeline.
An API preview of the actual branch is the remaining hosted check; a green web
preview is not evidence for the API.

Observed locally: both builds, 86 API tests with no skips, the four external
configurations (three negative controls), and compiled health smoke passed.
