# Web dependency compatibility

After the normal locked workspace install, run:

```sh
pnpm install --frozen-lockfile
node verification/web-dependency-compatibility/check.mjs
pnpm build:web
```

## Properties and evidence

The verifier uses the root-only dev dependency `typescript-verifier` (the
TypeScript 6 compiler API). Both app builds still run TypeScript 7, which does
not ship that JavaScript API. The verifier checks the resolved compiler
locations and required API functions; four negative controls reject a moving
version pin, a missing API function, and sharing either app compiler.
The existing Vite/React checks and their six negative controls still run.


1. **Vite/plugin agreement.** The installed React plugin declares Vite `^8.0.0`;
   a stable Vite 8 release is within that range. The app and plugin resolve
   the same Vite version and the same real path for `vite/internal`. The checker
   queries installed package metadata and Node's actual module resolution. It
   rejects both Vite 6 and a divergent internal module as negative controls.
2. **Facebook rendering contract.** The application source is parsed as TSX and
   the complete Facebook conditional is compared with the canonical contract.
   Case analysis of that accepted expression covers all declared contact values:
   a missing/empty value renders no Facebook action; a value matching the
   existing case-insensitive HTTP(S) predicate yields the original URL, label,
   target and rel; every other nonempty string stays plain text. The replacement
   Globe is imported from Lucide and hidden from assistive technology in both
   branches. Four negative controls alter the href, accessible label, decorative
   flag, or URL predicate; each must be rejected.

The test passed against the new lockfile, rejecting all six controls. Four
additional isolated renders of the accepted expression using real React
covered null, empty, HTTP(S) URL, and plain text without authentication or
network access. The checks
target peer/module resolution and the source-level rendering of this conditional,
not the internals of the libraries, React rendering of unrelated fields, or a
live Vercel/Cloudflare deployment. The locked build exercises Vite's actual ESM
pipeline separately from Node's resolution check. Vite emits a nonblocking
warning that the existing `__dirname` alias will need changing if a future
Vite release defaults to its native configuration loader. The alias and
deployment settings are unchanged in this update.
