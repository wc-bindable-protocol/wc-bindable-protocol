# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

This is an npm workspaces monorepo. Run from the repository root unless noted.

```bash
npm install --legacy-peer-deps  # bootstrap all workspaces (see note below)
npm test                      # run vitest across the whole repo (excludes integration/)
npm run test:watch            # vitest watch mode
npm run test:types            # tsc over every package's tests: the test files and the type tests (vitest strips types)
npm run test:coverage         # the unit tests with coverage, against each package's floor in coverage-thresholds.json
npm run build                 # tsc build for every workspace (core first)
npm run examples              # vite dev server for examples/ (http://localhost:5173)
```

Single test / single workspace:

```bash
npx vitest run path/to/file.test.ts            # one test file (root config, src aliases applied)
npx vitest run -t "name fragment"              # filter by test name
npm test --workspace @wc-bindable/remote       # only one package
```

Integration tests (Playwright, real browser — excluded from `npm test`). All of them need `npm run build` first, because they load the packages' built `dist/` through an import map rather than the TypeScript source:

```bash
npm run build                                            # required first
npm run test:integration --workspace @wc-bindable/remote  # real WebSocket round-trip
npm run test:integration --workspace @wc-bindable/core    # real custom element upgrade
npm run test:integration --workspace @wc-bindable/alpine  # real upgrade, through Alpine's scope tree
npm run test:integration --workspace @wc-bindable/composite  # real upgrade of a composite element: inputs written beforehand, and what it carries before it connects
npm run test:integration --workspace @wc-bindable/angular  # a real Angular application, built with the Angular CLI at the lowest supported Angular and at the workspace's; needs the network, about a minute per version
npm run test:integration --workspaces --if-present       # every suite, as CI runs them
npm run test:adapters                                    # every other framework adapter, on the examples' development server
npm run test:majors                                      # the adapters with a framework major newer than the lockfile's; needs the network
```

The `core`, `alpine` and `composite` suites exist for one reason: **happy-dom does not implement custom element upgrade**, which is the platform behavior `syncOn: "define"` (and a composite element's handling of inputs written before it upgrades) is built on. Two divergences (verified against happy-dom 20.8.3) make the relevant cases untestable under vitest — an instance created before `customElements.define()` keeps `constructor === HTMLElement` forever even after `customElements.upgrade()`, and an element already in the document has its *node replaced* by `define()` rather than upgraded in place. The unit tests simulate the prototype swap, which pins our logic but not the platform's half of the contract; these suites cover the rest. Anything that depends on a real upgrade belongs here, not in `tests/*.test.ts`.

`npm run test:adapters` ([integration/adapters/](integration/adapters/lateDefinition.spec.ts)) is the same question for the framework adapters: each one mounts on a tag that is not defined yet, the element is defined afterwards, and the value has to reach what the framework renders. The fixtures are the `late` page of each framework under `examples/` (`examples/<framework>/late/`), compiled by the examples' own Vite development server, which the suite starts; `examples/vite.config.ts` already has every framework's compiler. An adapter added to the repository gets a `late` page and a line in the suite's list. Alpine and Angular are covered by their own suites instead, and the Qwik 2.x entry point is not run.

`npm run test:majors` ([integration/majors/](integration/majors/majors.spec.ts)) is for the majors that are out and newer than the lockfile's: marko 6, mobx 7, preact 11 and solid 2 at present. The workspace cannot hold them next to its own versions, so the directory is a package of its own, outside the workspaces, with its own lockfile; the suite packs the built adapters and installs them there, without `--legacy-peer-deps`. Angular's newer major is in the Angular suite. Its command-line tools need a newer Node than the packages do, so it is skipped locally on an older one, and never in CI.

The browser suites run in three engines, so they need all three installed: `npx playwright install chromium firefox webkit`. `--project=chromium` runs one. The Angular suite uses Chromium only.

The supported environments have two more checks, both of which install from the registry:

```bash
node scripts/test-peer-minimum.mjs          # each adapter's unit tests with the lowest version of its framework; a few minutes, rewrites node_modules/ and restores it
node scripts/test-peer-minimum.mjs --newer  # the same with the majors that are newer than the lockfile's
node scripts/test-peer-minimum.mjs --check  # no install: the peer ranges and the README table agree with peer-minimums.json and the lockfile
node scripts/test-peer-minimum.mjs --check-registry  # no install: asks npm whether a framework major is out that nothing here tests
node scripts/check-typescript-versions.mjs  # the built .d.ts under the lowest and the newest TypeScript (needs the build)
```

[peer-minimums.json](peer-minimums.json) holds the lowest version of each framework and what to install to test it. A peer range's lower bound is that version: `--check` fails when they differ, so a range cannot be widened without the test following. The upper end is open: a framework's new major is admitted on the day it is released. `newer` names a major that is out and newer than the lockfile's, with what to install and the browser suite that runs it, and `--check-registry`, which the release checklist runs, fails for a major that nothing here tests. When the lockfile moves to a major, its `newer` entry goes. The README's table of frameworks is generated from that file and from the lockfile (`--write-readme`); after a dependency update that moves a framework, regenerate it.

The model check ([formal/](formal/README.md)) is a package of its own, outside the workspaces, and needs a JDK (17 or later):

```bash
cd formal && npm ci && node check.mjs   # about 4 minutes; --all adds the two large scopes, --traces prints counterexamples
```

It has a CI workflow of its own ([model-check.yml](.github/workflows/model-check.yml)) that runs only when `formal/` or that file changes. The model does not read the library's code, so nothing else can change its result, and a run takes seven to nine minutes on a runner.

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every pull request and on `main`: `npm ci --legacy-peer-deps`, `npm test` and `npm run build` on Node 22, 24 and 26; every workspace's `test:integration` and `npm run test:adapters` in Chromium, Firefox and WebKit; each adapter's unit tests against the lowest version of its framework, and against a major newer than the lockfile's, which `npm run test:majors` runs in Chromium; and the published types under the lowest and the newest TypeScript. These are the environments of the README's § Supported environments, and that section and the jobs change together.

Its eight jobs are required status checks on `main`, by the repository ruleset "main: CI must pass" (GitHub: Settings → Rules): a pull request is merged only when all of them have passed, and nobody is exempt. The ruleset names the jobs. A job of ci.yml that is renamed, added or removed needs the ruleset changed with it, which is the user's to do or to ask for: a required name that no job reports blocks every merge. Model check is not required, because it does not run on every pull request.

CI starts from a clean checkout, which a local tree with a leftover `dist/` and `node_modules/` does not, so two things can pass locally and fail there:

- **The Angular adapter is built with `ngc`, not `tsc`.** An Angular application reads a library's directives from metadata that only the Angular compiler writes (`compilationMode: "partial"` in [packages/angular/tsconfig.json](packages/angular/tsconfig.json)). Built with `tsc`, the directive passes its unit tests, which construct it by hand, and does not compile in any application; that shipped until 0.12.0. The integration suite of the package is what checks it. `@angular/compiler-cli` stays on the same version as `@angular/core` in the lockfile.
- **Build order.** Every package's tsconfig references `core` and takes its types from `packages/core/dist`. A package built before core fails with TS6305, which is why `npm run build` builds `@wc-bindable/core` first. Keep it that way if the script changes.
- **The lockfile must install with `npm ci`.** A lockfile written on one OS can lack another OS's optional packages; it lacked every non-Windows `@esbuild/*` build until this was fixed after v0.11.0. After changing dependencies, run `npm ci --legacy-peer-deps --dry-run` in a checkout that has no `node_modules/`.

`npm install` requires `--legacy-peer-deps`: `@qwik.dev/core@2.0.0-beta.35` declares a peer of `vitest@">=2 <4"`, but the repo is on `vitest@^4`. The conflict is benign for our test suite, but plain `npm install` will ERESOLVE-fail.

## Releasing

The release checklist is [.claude/skills/release/SKILL.md](.claude/skills/release/SKILL.md), loaded as the `release` skill. **Follow it from the first step of a release** — the version bump and the release notes — not only when it is time to publish. `node scripts/check-release.mjs` checks what the checklist asks for: without arguments that the packages are in lockstep (CI runs this), with a version that the tree is that release, and with `--published` that every package is on the registry under the right dist-tag (npm may list a version only minutes after the publish, so it asks again for ten minutes). **Pushing the tag `v<version>` publishes**: it starts [publish.yml](.github/workflows/publish.yml), which builds the tagged commit and publishes every package by npm's trusted publishing, after an approval in the GitHub environment `npm`. The human operator pushes the tag and approves, never Claude, and Claude does not run `npm publish` either. npm knows the workflow by its file name and its environment: renaming either breaks the publish of every package. Every package's `prepublishOnly` runs [scripts/check-publish.mjs](scripts/check-publish.mjs), which refuses unless HEAD is the commit of `v<version>`, the tree is clean, and the last root `npm run build` was made at that commit; it lets a prerelease go to the dist-tag `next` only, and nothing else go there. 0.12.0 was published from a checkout of an unreleased branch, which is why the guard exists and why 0.12.1 re-released it.

## Architecture

### Workspace layout

`packages/*` are published to npm under the `@wc-bindable/*` scope. The root `package.json` is private and exists only to host devDeps and scripts. Two distinct package families live here:

- **Protocol + adapters** — `core` defines the protocol contract; `react`, `vue`, `svelte`, `angular`, `solid`, `preact`, `alpine` are thin framework adapters that consume `bind()` to bridge component state into each framework's reactivity model. Adapters do not import each other.
- **Remote** — `remote` re-implements the same Core/Shell boundary across a network (WebSocket or custom transport). It depends only on `@wc-bindable/core` and is itself transport-agnostic.

`SPEC.md` is authoritative for the core protocol contract; [SPEC-extensions.md](SPEC-extensions.md) is authoritative for the input/command invocation surface, the wire format, and the composition profile (Extensions 1, 2, and 4; Extension 3 is informational). [COMPOSITE.md](COMPOSITE.md) is the non-authoritative companion design doc for Extension 4. [CONFORMANCE.md](CONFORMANCE.md) hosts runnable test vectors for all of them. [SPEC-CHANGELOG.md](SPEC-CHANGELOG.md) records the changes to those three documents, release by release: a change to a requirement or a vector adds an entry under its `## Unreleased` heading in the same commit. Which parts of the specification are stable, informational or experimental at 1.0 is stated in [SPEC-extensions.md § Stability at 1.0](SPEC-extensions.md#stability-at-10), and for the packages in the Stability column of the README's package table. [FORMAL_VERIFICATION.md](FORMAL_VERIFICATION.md) is a non-normative design note (in Japanese) on formal verification and model-based testing: which layers are worth it, the properties to check, and a five-step roadmap whose first three steps are 1.0 gates. [formal/](formal/README.md) holds a Quint model of the remote lifecycle — consumer, channel and producer — and the script that model-checks it; a change to a lifecycle table of SPEC-extensions.md changes `formal/remote.qnt` in the same commit, and a new rule gets a scope in `formal/scopes.qnt` that takes it out and is expected to fail. `README.md` is the user-facing intro. Treat `ls packages/` as the source of truth for the published-package set if the README and disk ever drift.

### The core contract (≈60 LOC)

The entire protocol is in [packages/core/src/index.ts](packages/core/src/index.ts):

- A class extends `EventTarget` and exposes `static wcBindable: { protocol: "wc-bindable", version: 1, properties, inputs?, commands? }`.
- `properties[]` are **outputs** — each entry binds an event name to a property name (with optional `getter` extracting the value from the event). `bind(target, onUpdate)` subscribes to those events and reads each property's current value once for initial sync.
- `inputs[]` and `commands[]` are **declarations only** — they describe the component's input surface for tooling, docs, and remote proxying. They do not create any implicit two-way binding; consumers explicitly assign properties or call methods.
- This explicit-input-side stance is a deliberate non-goal listed in README/SPEC. Do not introduce automatic two-way sync into adapters.

### Framework adapters

All adapters call `bind()` from core and translate updates into their reactivity primitive (`useState`, `ref`, `$state`, signals, etc.). The pattern is uniform across packages — when changing core's `bind()` signature or initial-sync behavior, expect every adapter to need a corresponding update and regression test.

### Remote package

`@wc-bindable/remote` lets the Core run on a server while the client gets a `RemoteCoreProxy` that is itself an `EventTarget`, so `bind()` and every framework adapter work transparently against it. Key invariants documented in [packages/remote/README.md](packages/remote/README.md):

- The client proxy rewrites each declared property to a synthetic per-property event name (`@wc-bindable/remote:<name>`) and the server applies `getter` server-side, so wire values are already-extracted per-property values. **Subscribing to original Core event names on the proxy will not fire** — `bind()` (or property access) is required.
- Wire format is JSON-only. Custom transports must serialize at the boundary even on transports whose native channel could carry richer values, so all transports present the same lossy view.
- `RemoteShellProxy`/`RemoteCoreProxy` are a **protocol layer, not a security boundary** — auth/authz/rate-limiting belong upstream. Do not add ad-hoc auth checks inside the proxy classes.
- `set()` is fire-and-forget (at-most-once); `setWithAck()` is acknowledged delivery. Do not silently change those semantics.

Sibling repos (e.g. `csbc-dev`) consume `@wc-bindable/remote` but are intentionally **not referenced** from this repo's docs. Keep wc-bindable neutral about its consumers — relationship docs belong on the consumer side.

### Public API reports

[api/](api/) holds one report per package, `api/<package>.api.md`: everything a caller can import from each entry point, with its declaration, generated from the built `.d.ts`. `node scripts/check-api.mjs` runs in CI after the build and fails when a package's public API differs from its report. A change that is meant to alter the API regenerates the report in the same commit (`npm run build && node scripts/check-api.mjs --update`), so that the alteration is reviewed as one. Something that should not be public is kept out of the types — `@internal` with `stripInternal` in `@wc-bindable/remote` — and not listed in the report. The four members of `RemoteCoreProxy` that its Proxy handler calls (`_hasDeclaredProperty` and the like) are internal in that sense.

### Conformance vectors

Every vector in [CONFORMANCE.md](CONFORMANCE.md) is named in the title of a test: `vector 23` for the numbered vectors, `AP1` for the applier profile, `C12` for the composition profile. A title that carries a vector id is a claim that the test implements that vector's Setup → Action → Expected, so do not put an id on a test that only touches the same area.

`node scripts/check-conformance.mjs` runs in CI (`--list` prints the whole map). It fails when a vector has no test, when a title names a vector that does not exist, or when the "Known divergence" callouts in CONFORMANCE.md differ from the tests declared with `.fails`. Vectors that do not apply to the reference implementation are listed with a reason in [conformance-exceptions.json](conformance-exceptions.json). Add a vector and its test in the same change.

### Test environment

- Root [vitest.config.ts](vitest.config.ts) aliases `@wc-bindable/core` and `@wc-bindable/remote` to their `src/index.ts`, so tests run against TypeScript source rather than built `dist/`. When adding a new published package whose tests import sibling packages, add the corresponding alias here or tests will resolve against possibly-stale `dist/`.
- Default test environment is `happy-dom`. Anything DOM-heavy that happy-dom mishandles (focus, layout, animation frames) should either be moved into the per-package Playwright integration suite or worked around explicitly in the test.
- `**/integration/**` is excluded from the root `npm test` pass — run those via `test:integration` per workspace.
- **Coverage floors.** [coverage-thresholds.json](coverage-thresholds.json) holds, for each package, the lowest accepted coverage of lines, branches, functions and statements. `npm run test:coverage` ([scripts/check-coverage.mjs](scripts/check-coverage.mjs)) fails below a floor, and CI runs it. After adding tests, `node scripts/check-coverage.mjs --update` raises the floors; it sets each one half a point below what it measured, because the generated-sequence tests reach slightly different branches on every run, and it never lowers one. Lowering a floor is an edit to that file and needs a reason in the pull request. A `v8 ignore` comment carries its reason after ` -- `: say why the code cannot be reached, not that it is not.
- **Type tests.** Every package has `tests/types.test.ts`: `expectTypeOf` assertions on the public types — an `as const` declaration is accepted where a declaration is expected, the type arguments and the return type of each adapter's entry point, the literal types of the exported error codes. vitest strips types and runs, so a failing assertion there passes in `npm test`; `npm run test:types` ([scripts/typecheck-tests.mjs](scripts/typecheck-tests.mjs)) runs `tsc` with each package's `tsconfig.test.json` and is what checks them, together with every other test file. CI runs it. A type test compiles against the sources; what is emitted into `dist/*.d.ts` is checked by the API reports. A change to a public type changes its type test in the same commit.
- **Generated-sequence tests.** [modelBased.consumer.test.ts](packages/remote/tests/modelBased.consumer.test.ts) and [modelBased.shell.test.ts](packages/remote/tests/modelBased.shell.test.ts) apply `fast-check` operation sequences to `RemoteCoreProxy` / `RemoteShellProxy` and to the reference models in [packages/remote/tests/model/](packages/remote/tests/model/), and compare the two after every operation. The models are written from SPEC-extensions.md, **not** from the implementation, and cite the section behind each rule. When the two disagree, read that section (and CONFORMANCE.md) before changing either; a change to a lifecycle rule changes the model in the same commit. [jsonValue.property.test.ts](packages/remote/tests/jsonValue.property.test.ts) and [declaration.property.test.ts](packages/core/tests/declaration.property.test.ts) are property-based tests for the validators. All four run in `npm test` with a fresh seed each time. A failure prints its seed and path; replay it with `FC_SEED=… FC_PATH=… npx vitest run <file>`, and raise the run count with `FC_NUM_RUNS`.
- **Power check.** `node scripts/check-model-power.mjs` puts known defects back into the source one at a time and expects the generated-sequence tests to fail (`--list` shows the mutants). It takes a few minutes and rewrites source files while it runs, restoring them at the end, so it is not part of `npm test` or CI. Run it after changing a model, a generator or the code a mutant touches, and add a mutant when a new kind of defect is fixed. A mutant whose text no longer matches stops the script: update it, do not delete it.
- [packages/remote/tests/compat-0.10.test.ts](packages/remote/tests/compat-0.10.test.ts) runs the **published** `@wc-bindable/remote` 0.10.0 against the current source in both directions. 0.10.0 is the oldest peer the remote package supports ([SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline)); the release is installed from the registry under the alias `wc-bindable-remote-0.10` in the root `package.json`. If the supported floor moves, change the alias, the test and that section together.
