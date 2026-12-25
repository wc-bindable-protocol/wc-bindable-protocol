# v1.0.0-rc.5

The fifth release candidate of 1.0. It fixes the order in which
`@wc-bindable/remote` applies updates that arrive while the `sync` response is
processed (#92). The code of the other packages is that of 1.0.0-rc.4. It is
published under the dist-tag `next`, so a plain `npm install` keeps getting
0.14.0.

```bash
npm install @wc-bindable/core@next @wc-bindable/react@next
```

Install every `@wc-bindable/*` package of an application from `next`. A package
of the candidate depends on the candidate's `@wc-bindable/core`, and npm puts it
next to a 0.14 one instead of replacing it.

**Coming from 1.0.0-rc.4:** there is nothing to change. **Coming from 1.0.0-rc.2
or 1.0.0-rc.3:** there is nothing to change either, unless you set `maxDepth` to
32 as the README suggested: set it to 64 or more (see 1.0.0-rc.4 below).
**Coming from 0.13, 0.14 or 1.0.0-rc.1:** the changes of 1.0.0-rc.2 apply — see
its section below and [MIGRATION.md § 5](MIGRATION.md#5-the-framework-adapters).
**Coming from 0.12 or earlier:** 0.13.0 carries the rest of the breaking changes
of 1.0, and [MIGRATION.md](MIGRATION.md) says what to change.

No change in this candidate is breaking, so the four-week candidate trial that
started with 1.0.0-rc.2 goes on.

## Fixes since `1.0.0-rc.4`

- **`@wc-bindable/remote` — an `update` no longer overtakes older ones while the
  `sync` response is processed (#92).** An `update` that arrives at that time is
  held and applied after the snapshot. When a `bind()` callback for one of the
  held updates made the transport deliver another one synchronously, that newer
  one was applied ahead of those still waiting. If one of them was for the same
  property, the proxy and its subscribers ended with the older value. Updates are
  now applied in the order they arrived, as SPEC-extensions.md § Remote proxy
  lifecycle requires. Only a transport that delivers synchronously, such as an
  in-process one, could reach this; a WebSocket does not.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 1.0.0-rc.5 |
| `@wc-bindable/react` | 1.0.0-rc.5 |
| `@wc-bindable/vue` | 1.0.0-rc.5 |
| `@wc-bindable/angular` | 1.0.0-rc.5 |
| `@wc-bindable/svelte` | 1.0.0-rc.5 |
| `@wc-bindable/alpine` | 1.0.0-rc.5 |
| `@wc-bindable/lit` | 1.0.0-rc.5 |
| `@wc-bindable/marko` | 1.0.0-rc.5 |
| `@wc-bindable/mithril` | 1.0.0-rc.5 |
| `@wc-bindable/preact` | 1.0.0-rc.5 |
| `@wc-bindable/qwik` | 1.0.0-rc.5 |
| `@wc-bindable/riot` | 1.0.0-rc.5 |
| `@wc-bindable/solid` | 1.0.0-rc.5 |
| `@wc-bindable/stencil` | 1.0.0-rc.5 |
| `@wc-bindable/vanjs` | 1.0.0-rc.5 |
| `@wc-bindable/mobx` | 1.0.0-rc.5 |
| `@wc-bindable/rxjs` | 1.0.0-rc.5 |
| `@wc-bindable/signals` | 1.0.0-rc.5 |
| `@wc-bindable/composite` | 1.0.0-rc.5 |
| `@wc-bindable/remote` | 1.0.0-rc.5 |

---

# v1.0.0-rc.4

The fourth release candidate of 1.0. It fixes a long `timeoutMs` in
`@wc-bindable/remote` (#122), makes the server log a frame that its client may
drop (#121), and corrects a limit that the package README suggested (#123). The
code of the other packages is that of 1.0.0-rc.3. It is published under the
dist-tag `next`, so a plain `npm install` keeps getting 0.14.0.

```bash
npm install @wc-bindable/core@next @wc-bindable/react@next
```

Install every `@wc-bindable/*` package of an application from `next`. A package
of the candidate depends on the candidate's `@wc-bindable/core`, and npm puts it
next to a 0.14 one instead of replacing it.

**Coming from 1.0.0-rc.2 or 1.0.0-rc.3:** there is nothing to change, unless you
set `maxDepth` to 32 as the README suggested: set it to 64 or more (see
Documentation below). **Coming from 0.13, 0.14 or 1.0.0-rc.1:** the changes of
1.0.0-rc.2 apply — see its section below and
[MIGRATION.md § 5](MIGRATION.md#5-the-framework-adapters). **Coming from 0.12 or
earlier:** 0.13.0 carries the rest of the breaking changes of 1.0, and
[MIGRATION.md](MIGRATION.md) says what to change.

No change in this candidate is breaking, so the four-week candidate trial that
started with 1.0.0-rc.2 goes on.

## Fixes since `1.0.0-rc.3`

- **`@wc-bindable/remote` — a long `timeoutMs` is kept (#122).** A call made
  with a `timeoutMs` above 2 147 483 647 ms (about 24.8 days) rejected with
  `WC_BINDABLE_TIMEOUT` after about 1 ms, because `setTimeout` cannot hold such
  a delay. `invokeWithOptions` and `setWithAckOptions` now wait for the deadline
  they were given, whatever its length: `timeoutMs: Number.MAX_SAFE_INTEGER`
  means "practically never". Shorter deadlines and `timeoutMs: 0` behave as
  before.
- **`@wc-bindable/remote` — the server logs a frame that its peer may drop
  (#121).** When a property grows past the client's `maxFrameBytes`, 1 MiB by
  default, the client drops the `update` and keeps the previous value, and until
  now nothing on the server side showed it. `WebSocketServerTransport` now logs a
  warning when it sends a frame over the default limit. It names the property,
  and appears once per connection for each property and each other kind of
  message. The frame is sent as before, and the connection stays up. If the
  clients were configured with a larger `maxFrameBytes`, the warning is
  harmless.

## Documentation

- **`@wc-bindable/remote` — what a value too large for a frame does (#121).**
  The README has a new section,
  [A value too large for a frame](packages/remote/README.md#a-value-too-large-for-a-frame).
  It covers the stale value, and a harder case: the `sync` response carries every
  property, so one value over the limit also stops every new connection, with
  `WC_BINDABLE_SYNC_TIMEOUT`. SPEC-extensions.md § Transport adapter contract
  says the same of a dropped `update`, without a change to a requirement
  ([SPEC-CHANGELOG.md](SPEC-CHANGELOG.md)). The stale value itself remains, and
  #121 stays open for it.
- **`@wc-bindable/remote` — the suggested `maxDepth` is no longer 32 (#123).**
  The README's table of starting points named a value below the 64 levels that
  the specification requires every receiver to accept. A deployment that took it
  refuses values that a conformant peer may send, and should go back to 64 or
  more; the default of 256 was and is fine. The table and the comment of the
  option now name the floor. An option below 64 is still accepted.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 1.0.0-rc.4 |
| `@wc-bindable/react` | 1.0.0-rc.4 |
| `@wc-bindable/vue` | 1.0.0-rc.4 |
| `@wc-bindable/angular` | 1.0.0-rc.4 |
| `@wc-bindable/svelte` | 1.0.0-rc.4 |
| `@wc-bindable/alpine` | 1.0.0-rc.4 |
| `@wc-bindable/lit` | 1.0.0-rc.4 |
| `@wc-bindable/marko` | 1.0.0-rc.4 |
| `@wc-bindable/mithril` | 1.0.0-rc.4 |
| `@wc-bindable/preact` | 1.0.0-rc.4 |
| `@wc-bindable/qwik` | 1.0.0-rc.4 |
| `@wc-bindable/riot` | 1.0.0-rc.4 |
| `@wc-bindable/solid` | 1.0.0-rc.4 |
| `@wc-bindable/stencil` | 1.0.0-rc.4 |
| `@wc-bindable/vanjs` | 1.0.0-rc.4 |
| `@wc-bindable/mobx` | 1.0.0-rc.4 |
| `@wc-bindable/rxjs` | 1.0.0-rc.4 |
| `@wc-bindable/signals` | 1.0.0-rc.4 |
| `@wc-bindable/composite` | 1.0.0-rc.4 |
| `@wc-bindable/remote` | 1.0.0-rc.4 |

---

# v1.0.0-rc.3

The third release candidate of 1.0. It corrects a documentation comment in
`@wc-bindable/remote` (#116) and adds two rows to the specification's table of
open questions (#118, #67). Nothing changes at run time or in the types of any
package. It is published under the dist-tag `next`, so a plain `npm install`
keeps getting 0.14.0.

```bash
npm install @wc-bindable/core@next @wc-bindable/react@next
```

Install every `@wc-bindable/*` package of an application from `next`. A package
of the candidate depends on the candidate's `@wc-bindable/core`, and npm puts it
next to a 0.14 one instead of replacing it.

**Coming from 1.0.0-rc.2:** there is nothing to change. **Coming from 0.13, 0.14
or 1.0.0-rc.1:** the changes of 1.0.0-rc.2 apply — see its section below and
[MIGRATION.md § 5](MIGRATION.md#5-the-framework-adapters). **Coming from 0.12 or
earlier:** 0.13.0 carries the rest of the breaking changes of 1.0, and
[MIGRATION.md](MIGRATION.md) says what to change.

No change in this candidate is breaking, so the four-week candidate trial that
started with 1.0.0-rc.2 goes on.

## Fixes since `1.0.0-rc.2`

- **`@wc-bindable/remote` — the documentation comment of `syncTimeoutMs` names
  the code the deadline rejects with (#116).** The comment, which editors show
  on hover, still said `WC_BINDABLE_PROTOCOL_ERROR`, the code up to 0.12. Since
  0.13.0 the deadline rejects with `WC_BINDABLE_SYNC_TIMEOUT`, as
  SPEC-extensions.md and the package README say. The comment now names that
  code and says how it differs from a refused `sync` response: a refusal comes
  back on every reconnect, and a missing response can be transient. Nothing
  changes at run time or in the types.

## Specification

- **Two proposed descriptor fields are listed as open questions (#118, #67).**
  SPEC-extensions.md § Stability at 1.0 → Open questions names them: a field on
  a property descriptor that says whether an output is a current value, an
  occurrence or a live resource, and a field on an input descriptor that says
  which side holds the input's value when a binding is established. For each,
  the table states the condition under which it can be added after 1.0 without
  breaking. Neither field is part of 1.0, and no requirement changes
  ([SPEC-CHANGELOG.md](SPEC-CHANGELOG.md)).

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 1.0.0-rc.3 |
| `@wc-bindable/react` | 1.0.0-rc.3 |
| `@wc-bindable/vue` | 1.0.0-rc.3 |
| `@wc-bindable/angular` | 1.0.0-rc.3 |
| `@wc-bindable/svelte` | 1.0.0-rc.3 |
| `@wc-bindable/alpine` | 1.0.0-rc.3 |
| `@wc-bindable/lit` | 1.0.0-rc.3 |
| `@wc-bindable/marko` | 1.0.0-rc.3 |
| `@wc-bindable/mithril` | 1.0.0-rc.3 |
| `@wc-bindable/preact` | 1.0.0-rc.3 |
| `@wc-bindable/qwik` | 1.0.0-rc.3 |
| `@wc-bindable/riot` | 1.0.0-rc.3 |
| `@wc-bindable/solid` | 1.0.0-rc.3 |
| `@wc-bindable/stencil` | 1.0.0-rc.3 |
| `@wc-bindable/vanjs` | 1.0.0-rc.3 |
| `@wc-bindable/mobx` | 1.0.0-rc.3 |
| `@wc-bindable/rxjs` | 1.0.0-rc.3 |
| `@wc-bindable/signals` | 1.0.0-rc.3 |
| `@wc-bindable/composite` | 1.0.0-rc.3 |
| `@wc-bindable/remote` | 1.0.0-rc.3 |

---

# v1.0.0-rc.2

The second release candidate of 1.0. It fixes an unsoundness in the TypeScript
types of the stateful adapters when `initialValues` is omitted or partial (#113)
and fixes `@wc-bindable/vue` when its template `ref` changes after mount (#114).
It is published under the dist-tag `next`, so a plain `npm install` keeps
getting 0.14.0.

```bash
npm install @wc-bindable/core@next @wc-bindable/react@next
```

Install every `@wc-bindable/*` package of an application from `next`. A package
of the candidate depends on the candidate's `@wc-bindable/core`, and npm puts it
next to a 0.14 one instead of replacing it.

**Coming from 0.13, 0.14 or 1.0.0-rc.1:** nothing changes at run time except the
Vue bug fix below; in TypeScript, a stateful adapter called with `V` and without
complete `initialValues: V` now types its returned state as `Partial<V>` — see
[MIGRATION.md § 5](MIGRATION.md#5-the-framework-adapters). **Coming from 0.12 or
earlier:** 0.13.0 carries the rest of the breaking changes of 1.0, and
[MIGRATION.md](MIGRATION.md) says what to change.

Because tightening the omitted-`initialValues` return type is a breaking type
change relative to `1.0.0-rc.1`, the four-week candidate trial starts from this
candidate.

## Fixes since `1.0.0-rc.1`

- **Breaking (types) — omitted or partial `initialValues` are reflected in the
  return type (#113).** Calling `useWcBindable<El, V>()` (React, Vue, Preact,
  Qwik and `/v2`), `createWcBindable<V>()` (Solid, Mithril, Riot, MobX) or
  `new WcBindableController<V>()` (Lit, Stencil) without complete
  `initialValues: V` previously typed `values` / `state` as `V`, allowing
  unguarded reads under `strict: true` that threw on the initial render before
  `bind()` ran. Passing complete `initialValues: V` keeps `V`; omitting
  `initialValues` or passing `Partial<V>` now types `values` / `state` as
  `Partial<V>`, and in `@wc-bindable/rxjs`, `@wc-bindable/signals` and
  `@wc-bindable/vanjs` types `subjects` / `signals` / `states` as
  `Partial<…>`. Untyped calls keep `Record<string, unknown>`. The API reports in
  [api/](api/) for the thirteen affected packages are updated.
- **`@wc-bindable/vue` — `useWcBindable()` rebinds when the template `ref`
  changes (#114).** `useWcBindable()` previously called `bind()` once in
  `onMounted` and `unbind()` in `onUnmounted`. An element rendered conditionally
  after mount (`v-if`) was never bound, and hiding or replacing an element left
  the subscription on the detached node while ignoring the new one. It now
  watches the template `ref`, tearing down the previous binding via `onCleanup`
  and binding the current element whenever the ref changes.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 1.0.0-rc.2 |
| `@wc-bindable/react` | 1.0.0-rc.2 |
| `@wc-bindable/vue` | 1.0.0-rc.2 |
| `@wc-bindable/angular` | 1.0.0-rc.2 |
| `@wc-bindable/svelte` | 1.0.0-rc.2 |
| `@wc-bindable/alpine` | 1.0.0-rc.2 |
| `@wc-bindable/lit` | 1.0.0-rc.2 |
| `@wc-bindable/marko` | 1.0.0-rc.2 |
| `@wc-bindable/mithril` | 1.0.0-rc.2 |
| `@wc-bindable/preact` | 1.0.0-rc.2 |
| `@wc-bindable/qwik` | 1.0.0-rc.2 |
| `@wc-bindable/riot` | 1.0.0-rc.2 |
| `@wc-bindable/solid` | 1.0.0-rc.2 |
| `@wc-bindable/stencil` | 1.0.0-rc.2 |
| `@wc-bindable/vanjs` | 1.0.0-rc.2 |
| `@wc-bindable/mobx` | 1.0.0-rc.2 |
| `@wc-bindable/rxjs` | 1.0.0-rc.2 |
| `@wc-bindable/signals` | 1.0.0-rc.2 |
| `@wc-bindable/composite` | 1.0.0-rc.2 |
| `@wc-bindable/remote` | 1.0.0-rc.2 |

---

# v1.0.0-rc.1

The first release candidate of 1.0. It is the code of 0.14.0: no package changes
its code or its public API. It is published under the dist-tag `next`, so a plain
`npm install` keeps getting 0.14.0.

```bash
npm install @wc-bindable/core@next @wc-bindable/react@next
```

Install every `@wc-bindable/*` package of an application from `next`. A package
of the candidate depends on the candidate's `@wc-bindable/core`, and npm puts it
next to a 0.14 one instead of replacing it.

**Coming from 0.13 or 0.14:** nothing has to change. **Coming from 0.12 or
earlier:** 0.13.0 carries the breaking changes of 1.0, and
[MIGRATION.md](MIGRATION.md) says what to change.

## What the candidate is for

1.0.0 is this code, if a real project uses it for four weeks and needs no change
that breaks something. A fix that breaks nothing is the next candidate, and the
four weeks go on. A fix that breaks something is the next candidate too, and they
start again.

From 1.0.0 on, these change incompatibly only in a new major version:

- the public API and the behavior of every package that the README's Stability
  column calls *Stable*. The API is the one the reports in [api/](api/) record;
- the stable parts of the specification:
  [SPEC-extensions.md § Stability at 1.0](SPEC-extensions.md#stability-at-10)
  lists them, and [SPEC.md § Versioning](SPEC.md#versioning) is the promise;
- the wire format, which peers from 0.10 on speak.

If one of them has to change, now is the time to say so: open an issue.

Two parts are experimental and not covered by the promise: the Qwik 2 entry point
`@wc-bindable/qwik/v2`, and tier T3 of the composition profile, which has no
implementation.

## Packages

No package changes its code since 0.14.0.

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 1.0.0-rc.1 |
| `@wc-bindable/react` | 1.0.0-rc.1 |
| `@wc-bindable/vue` | 1.0.0-rc.1 |
| `@wc-bindable/angular` | 1.0.0-rc.1 |
| `@wc-bindable/svelte` | 1.0.0-rc.1 |
| `@wc-bindable/alpine` | 1.0.0-rc.1 |
| `@wc-bindable/lit` | 1.0.0-rc.1 |
| `@wc-bindable/marko` | 1.0.0-rc.1 |
| `@wc-bindable/mithril` | 1.0.0-rc.1 |
| `@wc-bindable/preact` | 1.0.0-rc.1 |
| `@wc-bindable/qwik` | 1.0.0-rc.1 |
| `@wc-bindable/riot` | 1.0.0-rc.1 |
| `@wc-bindable/solid` | 1.0.0-rc.1 |
| `@wc-bindable/stencil` | 1.0.0-rc.1 |
| `@wc-bindable/vanjs` | 1.0.0-rc.1 |
| `@wc-bindable/mobx` | 1.0.0-rc.1 |
| `@wc-bindable/rxjs` | 1.0.0-rc.1 |
| `@wc-bindable/signals` | 1.0.0-rc.1 |
| `@wc-bindable/composite` | 1.0.0-rc.1 |
| `@wc-bindable/remote` | 1.0.0-rc.1 |

---

# v0.14.0

Pre-1.0 minor release with no breaking change, which 1.0 asks for before its
release candidate. It makes `@wc-bindable/solid` work with Solid 2, corrects the
Marko 6 example, and tests every major version of a framework that is out.

**Coming from 0.12 or earlier:** 0.13.0 carries the breaking changes of 1.0.
[MIGRATION.md](MIGRATION.md) says what to change.

## Solid 2: `@wc-bindable/solid` works with it

Solid 2.0.0 was released on 2026-11-17, and `npm install solid-js` installs
Solid 2. With it, the adapter up to 0.13.0 stopped the application in Solid's
development build as soon as an element got the `ref` that the README shows: it
registered its cleanup in the `ref` callback, which Solid 2 refuses
(`CLEANUP_IN_FORBIDDEN_SCOPE`). The same source now works in Solid 1 and 2.

- **`createWcBindable()`** works in both. In Solid 2 its binding ends with the
  component that called it, or when the directive is given another element. In
  Solid 1 it ends with the branch that renders the element, as before.
- **New: `wcBindableRef(onUpdate, options?)`** makes a `ref` that calls
  `onUpdate` for every update:
  `<my-input ref={wcBindableRef((name, value) => …)} />`. It works in both, and
  its binding ends with the branch that renders the element. Solid 2 has no
  `use:` directives; this is what takes the place of `use:wcBindable` there.
- An event that an element dispatches while a component or a computation runs
  reaches `values()` in Solid 2, which refuses such a write otherwise.
- One change in Solid 1: a directive from `createWcBindable()` that is called
  where Solid has no owner, from a timer for example, used to stay bound for
  good, with a warning from Solid. Its binding now ends with the component that
  called `createWcBindable()`, or when the directive is given another element.

## Every framework major that is out is tested

A peer range has no upper bound, so it admits a new major on the day it is
released. Five were out that nothing here had run: Angular 22, Marko 6, MobX 7,
Preact 11 and Solid 2. All five are tested now, with the adapter's unit tests
and in a browser, and no release is made while one is out that is not.

- The adapters work with Angular 22, MobX 7 and Preact 11 as they are.
- **Marko 6:** the adapter works, and the example in its README did not. A tag
  name with a hyphen has to be a dynamic tag, and the tag variable of an element
  is a function, so the call is `wcBindable(inputEl(), …)`. The example is
  corrected, and a test runs it as it is printed.
- The browser suites run in Chromium 159, Firefox 159 and WebKit 27.2. For
  0.13.0 they ran in the browsers of April 2026: Chromium 147, Firefox 148 and
  WebKit 26.4.

## Packages

`@wc-bindable/solid` is the only package whose code changes, and
`@wc-bindable/marko` changes in its README. The others are released in lockstep.

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.14.0 |
| `@wc-bindable/react` | 0.14.0 |
| `@wc-bindable/vue` | 0.14.0 |
| `@wc-bindable/angular` | 0.14.0 |
| `@wc-bindable/svelte` | 0.14.0 |
| `@wc-bindable/alpine` | 0.14.0 |
| `@wc-bindable/lit` | 0.14.0 |
| `@wc-bindable/marko` | 0.14.0 |
| `@wc-bindable/mithril` | 0.14.0 |
| `@wc-bindable/preact` | 0.14.0 |
| `@wc-bindable/qwik` | 0.14.0 |
| `@wc-bindable/riot` | 0.14.0 |
| `@wc-bindable/solid` | 0.14.0 |
| `@wc-bindable/stencil` | 0.14.0 |
| `@wc-bindable/vanjs` | 0.14.0 |
| `@wc-bindable/mobx` | 0.14.0 |
| `@wc-bindable/rxjs` | 0.14.0 |
| `@wc-bindable/signals` | 0.14.0 |
| `@wc-bindable/composite` | 0.14.0 |
| `@wc-bindable/remote` | 0.14.0 |

---

# v0.13.0

Pre-1.0 minor release, and the last one to break anything before 1.0. It
removes the APIs that were announced for removal, gives the limits that were
unlimited a default, changes the error code of the `sync` deadline in
`@wc-bindable/remote`, and raises four peer ranges. The rest fixes defects,
states what the packages and the specification promise at 1.0, and tests it.
Every package is released at the same version, as every release is.

**Upgrading from 0.x to 1.0:** [MIGRATION.md](MIGRATION.md) says what to
change, with an example before and after each change that needs code. This
release carries every breaking change of 1.0.

## Breaking: the APIs announced for removal in 1.0 are removed

Each of these was marked deprecated, or documented as going away in 1.0, in an
earlier release ([#46](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/46)).

| Removed | Package | Use instead |
|---|---|---|
| `SUPPORTED_PROTOCOL_VERSION` | `@wc-bindable/core` | `MIN_COMPATIBLE_VERSION`. It is the same value, `1`. |
| `invokeWithOptions(name, options, ...args)` | `@wc-bindable/remote` | `invokeWithOptions(name, args, options)`: the wire arguments as one array, the options last. `invokeWithOptions("save", { timeoutMs: 0 }, 1, 2)` becomes `invokeWithOptions("save", [1, 2], { timeoutMs: 0 })`. |
| The `preSyncBehavior` option of `createRemoteCoreProxy`, with its `"eager"` mode | `@wc-bindable/remote` | Nothing: remove the option. Calls made before the `sync` response are held and sent in caller order once it has been processed, which was the default. |
| The `RemoteInvokeOptions` type | `@wc-bindable/remote` | `RemoteRequestOptions`. It is the same type. |

| What to check | Why |
|---|---|
| JavaScript that still calls `invokeWithOptions(name, options, ...args)`. TypeScript reports it at compile time. | The options object is now read as the argument array, and the call rejects with `WC_BINDABLE_INVALID_JSON_VALUE` ("args is not an array"). Nothing is sent. |
| Code that passes `preSyncBehavior: "eager"`. | The option is ignored, so the calls are no longer on the wire before the `sync` response. A call made before the response now waits for it, bounded by `syncTimeoutMs`, and counts against `maxPreSyncQueue`. Nothing reaches a producer whose `sync` response the proxy refuses. |
| Code that passes `preSyncBehavior: "queue"`. | Remove the option. The behavior is unchanged. |

## Breaking: limits that were unlimited have a default

([#48](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/48)) Changing a default after 1.0 is a breaking change, so the ones
that existed only to preserve older behavior are settled now. All of them are
in one table in the README of `@wc-bindable/remote`, "Limits and their
defaults".

| Option | Was | Is |
|---|---|---|
| `maxPendingInvocations` (`createRemoteCoreProxy`) | no limit | 1 024 |
| `maxPreOpenQueue` (`WebSocketClientTransport`) | no limit | 1 024 |
| `maxSyncUpdateBuffer` (`RemoteShellProxy`) | never warns | warns once past 16 384; still not a limit |
| `maxDepth` (proxy and shell) | 256, for values sent | 256, for values sent and received |
| `maxPendingCalls` (`RemoteShellProxy`), new | — | 1 024 |
| `maxBufferedBytes` (both transports), new | — | 16 MiB |

Each of them accepts `Infinity` for the old behavior. Kept as they were: the
30 s call timeout and `syncTimeoutMs`, `maxPreSyncQueue` (1 024),
`maxFrameBytes` (1 MiB), `includeStack` and `includeCause` (`false`).

| What to check | Why |
|---|---|
| Code that has more than 1 024 acknowledged calls waiting for a reply at once. | The next one rejects with `WCB_REMOTE_PENDING_LIMIT`. Raise `maxPendingInvocations`, or pass `Infinity`. |
| A command that stays pending for a long time, called by one connection more than 1 024 times at once. | The shell answers the next call with `WCB_REMOTE_SHELL_PENDING_LIMIT`. Raise `maxPendingCalls`. |
| Values nested deeper than 256 levels, in either direction. | They were refused when sent; they are now refused when received as well. Raise `maxDepth` on both sides together. |
| A peer that is slow to read while much is sent to it. | Once 16 MiB wait in the socket's send buffer, the transport closes the connection. Raise `maxBufferedBytes` if that is expected. |
| Code that passed `Infinity` to `maxPreOpenQueue`, `maxPendingInvocations` or `maxSyncUpdateBuffer`. | It used to throw, although the error message asked for it. It is accepted now. |
| Code that relied on a payload object with a `toString()` being parsed by a bundled transport. | Only text and bytes are parsed. |
| Code that reads the message of a `WC_BINDABLE_INVALID_RETURN_VALUE` rejection to find the failing path. | The path is in the producer's log. |
| A Core that compares a received value by identity with what a same-process transport handed over. | The shell hands the Core the validated copy. |
| Log assertions and log processing. | Names and ids in messages are quoted as before, but cut to 64 characters and escaped; after 32 warnings caused by one peer on one transport, the rest are not logged. |

## Breaking: the `sync` deadline has an error code of its own

When the server does not answer the `sync` request within `syncTimeoutMs`,
the calls made since the transport was attached now reject with
`WC_BINDABLE_SYNC_TIMEOUT`; they rejected with `WC_BINDABLE_PROTOCOL_ERROR`,
which stays the code of a `sync` response that arrived and was refused. The
two call for different handling: a missing response may arrive on the next
connection, so reconnect with a backoff; a refused one is refused again until
the server or the client changes. Code that branches on
`WC_BINDABLE_PROTOCOL_ERROR` to detect the timeout has to branch on the new
code. See "The specification reviewed layer by layer" below.

## Breaking: Node.js 22, and four peer ranges that start higher

Every package declares `engines.node >=22`. Four adapters raise the lowest
version of their framework to one their tests run on: `@wc-bindable/alpine`
to `alpinejs >=3.11.0`, `@wc-bindable/preact` to `preact >=10.5.0`,
`@wc-bindable/vue` to `vue >=3.2.13` and `@wc-bindable/mithril` to
`mithril >=2.0.1`. The adapter did not work, or was never run, on the versions
below. See "Supported environments are stated, and tested at both ends" below.

## Security: `@wc-bindable/remote` reviewed against its threat model

The package was reviewed as a whole against the threat model of
SPEC-extensions.md, for a hostile consumer and for a hostile producer
([#65](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/65)). Two of the findings let one peer end the process of the
other side. **Upgrade if a `RemoteShellProxy` of yours faces peers you do not
control.**

| Finding | Who could do it | Fixed by |
|---|---|---|
| **One message ends the process.** A `set` or `cmd` whose `name` is an object that cannot be converted to a string (`{"toString":1}` is valid JSON) made the shell throw out of its message handler; a `return` or `throw` with such an `id` did the same to the proxy. Under a socket library that is an uncaught exception. | Any peer, through a transport that runs `JSON.parse` and does not check the shape. The bundled WebSocket transports dropped these frames first. | The handlers check a message before they format any part of it, read each field once, and catch what is left. |
| **One frame after `dispose()` ends the process.** A transport's `dispose()` removed the only `error` listener it had put on the socket and left the socket open. On the `ws` library an `error` without a listener is an uncaught exception. | A peer that breaks the WebSocket framing after the application has disposed the shell and before the socket is closed, for example between `shell.dispose()` and the end of the closing handshake. | `dispose()` leaves a listener that does nothing. The socket is still the application's to close. |
| The shell kept the `id` of every unanswered call, without a limit on their number or their length. | A peer that keeps a slow command busy. | `maxPendingCalls` (default 1 024): a call beyond it is answered at once with a `throw`, code `WCB_REMOTE_SHELL_PENDING_LIMIT`. An `id` longer than 256 characters is malformed. |
| A peer-supplied `name` or `id` went into the log as it was: a megabyte line, a forged line after a newline, a terminal escape sequence. Each bad frame cost a warning with a stack trace, without a limit. | Any peer. | Peer-supplied strings are quoted, cut to 64 characters and escaped. Each transport lifetime gets 32 warnings caused by the peer, then one line that says the rest are not logged. |
| A received value could be nested as deep as the validator's own stack allowed, which is thousands of levels. The application was then handed a value that `JSON.stringify` and `structuredClone` refuse. | Any peer. | `maxDepth` (256) applies to received values too. |
| Nothing bounded the bytes waiting to be sent to a peer that does not read. Each `sync` request, 15 bytes, is answered with the whole state: against a Core that holds 100 KB, a thousand of them queue 100 MB. | A consumer that sends and does not read. | `maxBufferedBytes` (default 16 MiB) on both transports: past it, the transport reports a close and ends the connection. |
| `maxFrameBytes` did not apply to a payload that was neither text nor bytes, such as the array the `ws` library delivers with `binaryType = "fragments"`. It was converted with `String()` and parsed. | A consumer, on a server configured that way. | Such a payload is refused. |
| The reply for a return value that is not a `JsonValue` said where it failed, for example `return.user.createdAt is Date`: field and class names of a server-side object. | Any consumer that can call such a command. | The reply says that the value could not be sent. The path goes to the producer's log. |

Smaller ones: a `sync` value and the `cause` of a `throw` are validated like an
`update` value; the proxy's own `WCB_REMOTE_PENDING_LIMIT` can no longer be
sent by a producer; a message of an unknown `type` is logged by the shell and
the proxy, as the spec asks, and not only by the bundled transports; a byte
order mark is rejected for `ArrayBuffer` payloads as it was for a `Buffer`.

What the review accepted, and why, is in the README of the package under
"What the package does on its own": every connected peer receives every
property, the per-node `JsonValue` limits stay with the application, and a
transport has to hand over plain data.

## Fixed: `@wc-bindable/angular` could not be used in an Angular application

**Every earlier release of `@wc-bindable/angular` fails to compile in an
application built with the Angular compiler**, which is every `ng build` and
`ng serve`. The usage example of its README stops at
`NG2012: Component imports must be standalone components, directives, pipes,
or must be NgModules`, at `imports: [WcBindableDirective]`.

The package was built with plain `tsc`. Angular reads a library's directives
from metadata that only its own compiler writes into the `.d.ts`, so the class
was not a directive to it. The unit tests construct the directive by hand and
never went through Angular, and the Angular example in this repository calls
`bind()` from core, so nothing noticed.

The package is now built with the Angular compiler in partial compilation mode
(the Angular Package Format). The directive, its selector, its input and its
output are unchanged.

- A new integration suite builds the README example as a real application with
  the Angular CLI, from the packed package, and runs it in Chromium: at Angular
  17.0.0, the lowest version the peer range admits, and at the version the
  repository is installed with (21.2.1). It checks that the application
  compiles with the package's `.d.ts` type-checked, that the directive binds
  an element defined after the application has started, and that an update
  reaches the template. One build serves both: the compiler of 21 writes a
  declaration that the linker of 17 accepts.
- With Angular 22.3.0 the example compiles; it was not run in a browser, since
  the Angular CLI of 22 needs a newer Node.js than the machine this was
  prepared on.

Found while preparing the real-browser tests of the adapters
([#55](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/55)).

## Fixed: the types of a composite element rejected what its README shows

A class returned by `defineCompositeClass()`, `defineComposite()` or
`CompositeLitElement()` was typed as an element with `dispose()` and nothing
else. The README has a subclass read and write composed members
(`this["ai.answer"]`, `this["ai.prompt"] = ""`) and says that a subclass
overriding `connectedCallback` must call `super.connectedCallback()`. Under
`strict`, neither compiled.

The instance type now says what an instance carries, as the new exported type
`CompositeInstance`: `dispose()`, the tier claim under
`COMPOSITE_TIERS_SYMBOL`, and the composed surface by composed name, each
member typed `unknown`. The plain element also declares `connectedCallback()`.
Nothing changes at run time.

Found by type-checking the tests, which nothing did before
([#54](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/54)).

## Supported environments are stated, and tested at both ends

([#57](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/57)) The README has a § Supported environments, and CI runs what it
says.

- **Node.js 22 and later.** Every package declares `engines.node >=22`. CI
  runs the unit tests and the build on 22, 24 and 26.
- **Browsers: Chromium, Firefox and WebKit.** The browser suites ran in
  Chromium only; they run in all three now, and pass. The packages need ES2020
  and custom elements.
- **TypeScript 5.0 and later.** A consumer of the published types of `core`,
  `remote` and `composite` is compiled under 5.0.4 and 7.0.2, with
  `skipLibCheck` off.
- **Frameworks: the peer ranges now start at a version that is tested.** A
  range such as `react >=18` was tested at the one version in the lockfile.
  `peer-minimums.json` names the lowest version of each framework, CI installs
  it and runs that adapter's unit tests, and a check fails when a range and
  its tested minimum differ. All eighteen pass at their minimum.

**Breaking, for four adapters:** their range claimed versions on which they
were never run, and on some of which they do not work.

| Package | Was | Is | Why |
|---|---|---|---|
| `@wc-bindable/alpine` | `alpinejs >=3` | `>=3.11.0` | The plugin calls `Alpine.$data`, which Alpine 3.4.0 does not have. The suite fails on 3.10.0 and passes on 3.11.0 |
| `@wc-bindable/preact` | `preact >=10` | `>=10.5.0` | The suite fails on 10.4.0 and passes on 10.5.0. On 10.0.0, Node cannot resolve `preact/hooks` as an ES module |
| `@wc-bindable/vue` | `vue >=3` | `>=3.2.13` | The test tooling needs `vue/compiler-sfc` and `@vue/server-renderer` from a plain `vue` install. The suite cannot start on 3.2.0 and passes on 3.2.13 |
| `@wc-bindable/mithril` | `mithril >=2` | `>=2.0.1` | The first 2.x release on npm; there is no 2.0.0 |

The other ranges say the same as before with a full version number
(`react >=18.0.0`). No range has an upper bound.

## The public API is written down

([#49](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/49)) `api/<package>.api.md` lists what each entry point of each
package exports, with its declaration, generated from the built `.d.ts`. CI
fails when a package's public API differs from its report, so a change to it
has to be made on purpose.

- **Breaking, for code that reached into the proxy:** four members of
  `RemoteCoreProxy` that existed for its own Proxy handler were public in the
  types: `_hasDeclaredProperty`, `_hasCachedValue`, `_isDeclaredInput`,
  `_getCachedValue`. They are no longer declared. Use `name in proxy` and
  `proxy[name]`.
- `new RemoteCoreProxy(declaration, transport)` now rejects a reserved name,
  as `createRemoteCoreProxy()` does. The factory remains the way to make a
  proxy that `bind()` can read.
- The `WCB_REMOTE_` prefix stays the namespace of the error codes that are
  this package's own (`WCB_REMOTE_PENDING_LIMIT`,
  `WCB_REMOTE_SHELL_PENDING_LIMIT`); the `WC_BINDABLE_` prefix belongs to the
  specification's registry.
- The README says what every adapter does and where the adapters differ:
  which give state, which a call for every update, and where the bound
  element is. The differences are intended.

## Fixed: smaller defects of `@wc-bindable/remote`

Found while closing the review notes of TODO.md
([#58](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/58)).

- **A malformed call that carries an `id` is answered.** The bundled
  `WebSocketServerTransport` dropped a `set` or `cmd` that failed its
  validation (a `name` that is not a string or is reserved, `args` that is not
  an array) before the shell saw it. For one that carries an `id` the
  specification asks for a `throw`, so the consumer's call ended only at its
  timeout. The transport now hands such a message on, and the shell, which
  validates every field itself, answers it.
- The shell reports a reserved name as `WC_BINDABLE_RESERVED_NAME`. It
  reported it as undeclared.
- **The warning about a fingerprint mismatch says what differs**: each field
  that differs, and for a list of names the names that are on one side only,
  for example `commands: ["abort"] only on the server`. It used to print both
  fingerprints, each cut at 512 characters, so with a large declaration the
  difference could be past the cut. The specification asks the warning to
  identify the fields. Log processing that reads `Local=` and `Remote=` from
  it needs a change.
- The proxy logs, at warn level, a message that reaches it after `dispose()`
  or from a transport it no longer uses (a SHOULD, vector 27). It dropped it
  silently.
- `WebSocketServerTransport.onMessage()` called after `dispose()` no longer
  adds a second listener to a socket that has no way to remove the first.

## `@wc-bindable/composite`: nested shells are specified, and four defects are fixed

From the same review
([#58](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/58)).

- **Nested shells.** The last open question of tier T1 is answered. An outer
  shell runs one notification cycle per event of the shells it composes, so
  one source reached through two intermediate shells gives the outer shell one
  cycle per path, in the order the intermediate shells subscribed. The package
  already did this; Extension 4 § 6 now says so, and C48 tests it.
- **A source accessor that throws is no longer swallowed.** Reading the
  composed property returned `undefined`, and `bind(shell)` delivered that
  `undefined` as the property's value. The error now reaches the reader, and
  `bind(shell)` throws as `bind(source)` does; the shell keeps observing its
  sources. A `CompositeLitElement` whose own setup meets such a source removes
  its source listeners and throws from `connectedCallback`. New vector C55.
- **One source id given to two sources is rejected.** `defineComposite`,
  `defineCompositeClass`, `CompositeLitElement`, `registerCompositeDefinitions`
  and `CompositeController` accepted it, created both sources, and observed
  only the second.
- **A source's declaration is validated as `createCompositeTarget` validates
  it**, with core's discovery. The declarative paths accepted declarations
  that discovery refuses (a command whose `async` is not a boolean, version 0,
  a property without `event`, a `requires` hint that is a string), and the
  element they produced was then not wc-bindable itself.
- **A command the source has no method for** throws a `TypeError` that names
  the source and the method, instead of `Cannot read properties of undefined
  (reading 'apply')`. A `RemoteCoreProxy` source is such a source: it takes
  commands through `invoke()`. The README says so.

| What to check | Why |
|---|---|
| Code that reads a composed property whose source accessor can throw. | It throws now, instead of reading `undefined`. |
| A source list that repeats an id. | It is rejected. Give each source an id of its own. |
| A source whose declaration core's discovery refuses. | The declarative paths reject it. Fix the declaration. |

## `@wc-bindable/core`: an implementation written from the specification alone

([#60](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/60)) An implementation of `bind()`,
`getWcBindableDeclaration()` and `isWcBindable()` was written from SPEC.md
alone, without the package's source, and passed all 110 core conformance
tests on its first run. Where it had to choose because the text did not say,
it recorded the choice: 24 of them. Each is now settled in SPEC.md, and five
showed the reference implementation breaking a rule the text already had or
now states:

- **An options object whose `syncOn` accessor throws, or a revoked `Proxy` as
  `syncOn`, made `bind()` throw.** A malformed `syncOn` must not. `syncOn` is
  now read once, when `bind()` is called.
- **A target whose `isConnected` read throws** (a `Proxy`) left the listeners
  attached under `syncOn: "connect"`: the decision to defer was taken outside
  the guard that tears them down.
- **Under `syncOn: "connect"`, an `onUpdate` that unbinds and then throws ran
  the cleanup twice.**
- **A registry whose `whenDefined()` returns no promise** made `bind()` throw,
  and left behind a wait that later binds on the same tag joined and never
  left.
- **A declaration changed while a binding was live** made `unbind()` remove a
  listener under the new event name and leave the original one attached.
  Each descriptor is now read once, when its property is registered.

And one change of behavior, which the specification now requires:

| What to check | Why |
|---|---|
| An `onUpdate` that calls its own `unbind()` during a deferred initial sync (`syncOn: "connect"` or `"define"`) | It no longer receives the remaining properties of that sync. Nothing is delivered after the cleanup has been called. |
| Code that changes a declaration's descriptors while a binding is live, expecting the binding to follow | The binding keeps what it read when it registered. Bind again to pick up a new declaration. |
| Code that changes `options.syncOn` after calling `bind()` | The bind keeps the modes it was called with. |

`BindOptions.syncOn` also accepts a `readonly` array, so `{ syncOn: ["define",
"connect"] as const }` type-checks.

SPEC.md's JavaScript reference block, run as it is against the conformance
suite, passes all of it; it now carries the same fixes, and is stated to be
informative. Two tests asked for more than the specification: the
one-wait-per-tag check of vector 38, which the vector itself calls optional,
and a test that counted reads of the declaration where the specification
allows re-reading. Both now test only what is required.

## The specification reviewed layer by layer

([#61](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/61)) SPEC.md and
SPEC-extensions.md were reviewed in seven layers: the model and its
assumptions, the state machines, the wire format, errors and recovery,
versioning, security, and the normative language. No finding was fatal. Every
finding whose later fix would have tightened a stable part is settled in this
release; [SPEC-CHANGELOG.md](SPEC-CHANGELOG.md) lists each change, and seven
findings that can be answered later by an addition are tracked as issues.

What it changes in the packages:

| What to check | Why |
|---|---|
| **Breaking.** Code that branches on `WC_BINDABLE_PROTOCOL_ERROR` to detect that the server never answered the handshake | The `sync` deadline now rejects with `WC_BINDABLE_SYNC_TIMEOUT`. `WC_BINDABLE_PROTOCOL_ERROR` stays for a `sync` response that arrived and was refused. Reconnect with a backoff after a timeout; after a refusal, not until one side has changed. |
| A string, or an object key, with an unpaired surrogate (`"\uD800"`) | It is not a `JsonValue`: `set()` throws and `setWithAck()` / `invoke()` reject with `WC_BINDABLE_INVALID_JSON_VALUE`, and a received one is refused like any invalid value. A message whose `name` has one is answered with `WC_BINDABLE_PROTOCOL_ERROR`, and one whose `id` has one is dropped. |
| A `sync` response that lists a name more than once across `values`, `undefinedProperties` and `getterFailures` | It is refused as malformed. |

Two defects of `RemoteCoreProxy`, both reachable only from code that runs
while the `sync` response is processed:

- **An `update` delivered during the initial sync** — a transport may deliver
  one synchronously, from code a `bind()` callback runs — was applied at once,
  and the older value from the snapshot could then overwrite it. It is now
  applied after the snapshot, before the queued calls are sent.
- **A `bind()` callback that disposed the proxy, or closed its transport,**
  did not stop the initial sync: the remaining events were dispatched, and the
  released cache was written. Both stop now, and nothing queued is sent.

A peer's text is now escaped — DEL, the C1 controls and the Unicode line
separators included — in the fingerprint-mismatch warning, in the path of a
value that fails validation, and in the errors for a `protocol` mismatch and a
malformed `throw`. `@wc-bindable/composite` renames the internal brand of the
element classes it generates to `Symbol.for("@wc-bindable/composite:element")`,
because `Symbol.for` keys that begin with `wc-bindable.` are now reserved for
the specification; a class defined by an earlier release in the same page is
no longer recognized as one of the package's own. The README of
`@wc-bindable/remote` gains the `WC_BINDABLE_SYNC_TIMEOUT` row and an `Origin`
allow-list in its deployment checklist.

New vectors: 60 (a transport refuses a frame over its limit before parsing it,
for both bundled transports) and 61 (a later `version`, and keys this
revision does not define, are accepted). Vectors 7, 20, 23, 26, 31, 36, 44,
47, 48 and 54 are extended.

## Spec & conformance

- **The review notes of TODO.md are closed**
  ([#58](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/58)).
  Vectors 55 to 59 cover rules that had none: the bound on the pre-sync
  queue, an undeclared name given to `setWithAck` or `invoke`, call order
  across the five call methods, a signal that is already aborted, and unknown
  fields on an envelope. Fifteen vectors are corrected where they could not
  be followed as written, or could be passed without meeting their rule.
  Requirements are tightened where the text was ambiguous or contradicted
  itself: a producer sends an `update` only for a declared name, and at most
  one reply per `id`; a consumer checks a name before anything else; the
  bounds of 1 024 entries and 30 s apply wherever the deployment sets no
  other. The reference implementation met all of them, except the
  fingerprint warning above. In Extension 4, § 4, § 5, § 6 and § 9 are
  tightened as the composite section above describes, C55 is added, and a
  scope `[reader]` takes the two vectors that ask nothing of a shell.
  SPEC-CHANGELOG.md lists every change.

- **What 1.0 promises, part by part**
  ([#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59)).
  SPEC-extensions.md gets § Stability at 1.0. The core protocol, Extension 1,
  Extension 2 and tiers T1 and T2 of Extension 4 are stable. Extension 3 is
  informational. Tier T3 of Extension 4 is experimental: no implementation of
  it exists, and its fifteen vectors have never been run. The section also
  lists the open questions and says which of them can be answered additively
  after 1.0. No requirement changes.
- SPEC.md § Versioning says that version `1` is the specification as released
  at 1.0. What was added before 1.0 is part of version `1`, and the rules for
  bumping the integer apply to the revisions after it.
- **SPEC-CHANGELOG.md** (new) records the changes to the normative documents,
  release by release, each classified as a clarification, an addition, a
  tightening or a break. It starts with a full entry for 0.12.0 and summaries
  of the releases before it.
- COMPOSITE.md no longer calls itself a draft or the package an experiment. It
  is the companion to Extension 4, and its list of vectors is named as what it
  is: the list that became C1 to C50 of CONFORMANCE.md.

## Documentation

- **TODO.md is gone.** Its items are closed, in this release or an earlier
  one, and the three findings left for after 1.0 are issues, each with its
  reason
  ([#91](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/91),
  [#92](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/92)).
  The README's React quick start says where `<my-input>` comes from, and the
  Examples table says where the other adapters' examples are.
- The README's package table has a **Stability** column
  ([#50](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/50)).
  Every package reaches 1.0 in the same release, and the column says what each
  is released as: all are stable, except that the `/v2` entry point of
  `@wc-bindable/qwik` is experimental, and `@wc-bindable/composite` implements
  tiers T1 and T2 of the profile and not T3.

## Examples

- **The Svelte examples did not run.** `mount(...) is not available on the
  server`: from Vite 6 on, a list of resolve conditions set by a plugin
  replaces the default one, and the default one is where `browser` comes
  from. The examples' Vite configuration now names the default conditions.
  The packages were not affected.
- Each framework's examples gain a `late` page, the fixture of the adapter
  suite below.

## Tests

- **Type tests, and type-checked tests** ([#54](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/54)). Every package has
  `tests/types.test.ts` with assertions on its public types, and
  `npm run test:types` runs `tsc` over every package's tests; CI runs it.
  vitest strips types, so until now a test file with type errors passed, and
  68 such errors had accumulated. Three of them were the composite typing
  defect above; the others were in the tests themselves.
- **A hostile peer.** `packages/remote/tests/hostilePeer.test.ts` pins what the
  security review closed, and the generated-sequence tests send names and ids
  that cannot be converted to a string
  ([#65](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/65)).
- **A coverage floor per package** ([#56](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/56)). `coverage-thresholds.json`
  holds the lowest accepted coverage of each package's source, at today's
  figures less half a point, and CI fails below it. Every `v8 ignore` comment
  says why its code cannot be reached.
- **Both ends of every supported range**: the lowest version of each
  framework, the lowest and the newest TypeScript, and three browser engines.
  See "Supported environments" above.
- **Every adapter in a real browser** (`npm run test:adapters`). Fifteen
  adapters each mount on a tag that is not defined yet; the element is then
  defined, and the bound value has to reach what the framework renders. The
  unit tests could only simulate this, because their environment does not
  implement custom element upgrade. All fifteen pass. Alpine has its own
  suite, and so does Angular:
- **The Angular adapter in a real application**, built with the Angular CLI at
  the lowest supported Angular and at the workspace's
  ([#55](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/55)).
- **Vectors 13 and 33 in a real browser.** What the unit tests cannot show is
  the platform's half of `syncOn: "connect"`: that a real `MutationObserver`
  reports the connection after the events dispatched before it, and that a
  throw in the deferred initial sync reaches the page as an uncaught error,
  not as an unhandled rejection, after the listener and the observer have
  been torn down. Both pass in Chromium, Firefox and WebKit.

## Packages

Every package now ships the LICENSE file: `@wc-bindable/alpine`,
`@wc-bindable/composite`, `@wc-bindable/preact` and `@wc-bindable/remote` did
not.

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.13.0 |
| `@wc-bindable/react` | 0.13.0 |
| `@wc-bindable/vue` | 0.13.0 |
| `@wc-bindable/angular` | 0.13.0 |
| `@wc-bindable/svelte` | 0.13.0 |
| `@wc-bindable/alpine` | 0.13.0 |
| `@wc-bindable/lit` | 0.13.0 |
| `@wc-bindable/marko` | 0.13.0 |
| `@wc-bindable/mithril` | 0.13.0 |
| `@wc-bindable/preact` | 0.13.0 |
| `@wc-bindable/qwik` | 0.13.0 |
| `@wc-bindable/riot` | 0.13.0 |
| `@wc-bindable/solid` | 0.13.0 |
| `@wc-bindable/stencil` | 0.13.0 |
| `@wc-bindable/vanjs` | 0.13.0 |
| `@wc-bindable/mobx` | 0.13.0 |
| `@wc-bindable/rxjs` | 0.13.0 |
| `@wc-bindable/signals` | 0.13.0 |
| `@wc-bindable/composite` | 0.13.0 |
| `@wc-bindable/remote` | 0.13.0 |

---

# v0.12.1

Re-release of 0.12.0. **Use 0.12.1, not 0.12.0.**

The 0.12.0 packages on npm were published from a checkout of an unreleased
working branch instead of the release commit, so they do not contain what
the v0.12.0 notes below describe. 0.12.1 does: it is the code of the v0.12.0
release, unchanged, with the version raised. 0.12.0 is deprecated on npm.

- **Upgrading from 0.11.x:** read the v0.12.0 section below. 0.12.1 adds
  nothing to it.
- **If you installed 0.12.0:** it carried changes that are planned for
  0.13.0, and 0.12.1 takes them back out. They return in 0.13.0, with their
  release notes.

| Package | 0.12.0 as published | 0.12.1 |
|---|---|---|
| `@wc-bindable/core` | `SUPPORTED_PROTOCOL_VERSION` removed | Present again, as the deprecated alias of `MIN_COMPATIBLE_VERSION`. |
| `@wc-bindable/remote` | `invokeWithOptions(name, options, ...args)`, `preSyncBehavior` and `RemoteInvokeOptions` removed. `maxPendingInvocations`, `maxPreOpenQueue` and `maxSyncUpdateBuffer` have finite defaults; `maxPendingCalls` and `maxBufferedBytes` are new; received values are depth-limited; message handling is hardened against malformed input. | As the v0.12.0 notes describe: the removed APIs are back, those limits are unlimited unless set, the new options do not exist. The hardening is in 0.13.0. |
| `@wc-bindable/angular` | Built with the Angular compiler | Built with `tsc`, as in every earlier release: an Angular application that imports `WcBindableDirective` does not compile. Fixed in 0.13.0. |
| `@wc-bindable/composite` | The `CompositeInstance` type | Not there. |
| Every package | `engines.node >=22`; peer ranges `alpinejs >=3.11.0`, `preact >=10.5.0`, `vue >=3.2.13`, `mithril >=2.0.1` | No `engines` field; the peer ranges of 0.11 (`alpinejs >=3`, `preact >=10`, `vue >=3`, `mithril >=2`). |

## Tooling

- **A package refuses to be published unless the checkout is the release.**
  Every package's `prepublishOnly` runs `scripts/check-publish.mjs`. It
  requires HEAD to be the commit the tag `v<version>` points to, a clean
  working tree, and a root `npm run build` made at that commit (recorded in
  `.build-stamp.json` by `scripts/stamp-build.mjs`, the last step of the
  root build). This is what would have stopped 0.12.0.
- **`node scripts/check-release.mjs <version> --published` checks where each
  package was published from.** Besides the version, it compares the
  `gitHead` npm recorded for each package with the local tag, and it asks
  the registry past npm's cache.
- The release checklist (`.claude/skills/release/SKILL.md`) has the
  operator publish from their own checkout of the tag, and a recovery path
  for a release published from the wrong tree.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.12.1 |
| `@wc-bindable/react` | 0.12.1 |
| `@wc-bindable/vue` | 0.12.1 |
| `@wc-bindable/angular` | 0.12.1 |
| `@wc-bindable/svelte` | 0.12.1 |
| `@wc-bindable/alpine` | 0.12.1 |
| `@wc-bindable/lit` | 0.12.1 |
| `@wc-bindable/marko` | 0.12.1 |
| `@wc-bindable/mithril` | 0.12.1 |
| `@wc-bindable/preact` | 0.12.1 |
| `@wc-bindable/qwik` | 0.12.1 |
| `@wc-bindable/riot` | 0.12.1 |
| `@wc-bindable/solid` | 0.12.1 |
| `@wc-bindable/stencil` | 0.12.1 |
| `@wc-bindable/vanjs` | 0.12.1 |
| `@wc-bindable/mobx` | 0.12.1 |
| `@wc-bindable/rxjs` | 0.12.1 |
| `@wc-bindable/signals` | 0.12.1 |
| `@wc-bindable/composite` | 0.12.1 |
| `@wc-bindable/remote` | 0.12.1 |

---

# v0.12.0

Pre-1.0 minor release. It changes `@wc-bindable/remote` and
`@wc-bindable/composite`. `core` and the framework adapters are unchanged
and are released at the same version, as every release is.

**`@wc-bindable/remote` changes behavior in many places. Read the two
"Breaking" sections and the "What to check" tables before upgrading.** Since
0.11.0 every conformance vector got a test, the spec's lifecycle tables were
completed, and the package was tested against a reference model and
model-checked. Each change below brings the package in line with
SPEC-extensions.md, or with a rule that work added to it. Between two peers
on 0.10 or later the wire format is unchanged.

## Breaking: a remote property that becomes `undefined` reaches `bind()` as `undefined`

`bind()` on a `RemoteCoreProxy`, and every framework adapter on top of it,
used to receive `null` when the producer drove a property to `undefined`,
while `proxy.<name>` read `undefined`. Both now agree on `undefined`
(CONFORMANCE.md vector 6, the divergence the documents have listed since
0.7). It applies to an `update` without a `value` key and to a name listed in
`undefinedProperties`.

| What to check | Why |
|---|---|
| Code that tests a bound value with `=== null` to detect "the producer has no value". | It now receives `undefined`. `value == null` covers both. A `null` the producer sends is still `null`. |
| Code that read `proxy.<name>` to work around the `null`. | It keeps working; the workaround is no longer needed. |
| Code that inspects `proxy.constructor.wcBindable`. | Each property descriptor now carries a `getter`. It is the same function for every property and does nothing but restore the `undefined`. |
| Code that listens to the synthetic `@wc-bindable/remote:<name>` events directly. | `event.detail` is still `null` for an undefined transition, as for any `CustomEvent`. Apply the descriptor's `getter` to the event to get `undefined`. |

A composite shell with a `RemoteCoreProxy` source reads its sources through
their getters, so it delivers `undefined` for these transitions as well.

## Breaking: peers older than 0.10 are no longer supported

`@wc-bindable/remote` now interoperates with peers on **0.10.0 or later**. Every
code path that existed for an older peer is removed
([#51](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/51)).
The wire format did not change between 0.10 and 0.11, so nothing changes
between two peers on 0.10 or later. A test runs the published 0.10.0 against
the current source in both directions.

| Peer | What happens |
|---|---|
| Client or server on 0.10 or later | Full interoperation. |
| Server on 0.7.1 to 0.9 | The connection works, but the server is outside the guarantee: a thrown non-`Error` value arrives as `WC_BINDABLE_PROTOCOL_ERROR`. |
| Server on 0.4.0 to 0.7.0 | The client refuses the `sync` response and ends the channel with `WC_BINDABLE_PROTOCOL_ERROR`. |
| Client on 0.9 or older | Works, except that `set(name, undefined)` is dropped by the server with a warning. Outside the guarantee. |

The client decides at the handshake instead of degrading silently. A `sync`
response must carry the **wire baseline**: `capabilities.setAck`,
`capabilities.undefinedProperties` and `capabilities.getterFailures`, each
`true`, and a `declarationFingerprint` with its `protocol`. Every release
since 0.7.1 sends all of it.

| What to check | Why |
|---|---|
| Code that branches on `WC_BINDABLE_SET_ACK_UNSUPPORTED`, typically to fall back to `set()`. | The proxy no longer builds this code. A server without `setAck` is refused at the handshake. The branch is dead; remove it. No release ever shipped such a server. |
| A hand-written producer, or a custom `ServerTransport` that builds `sync` responses. | It must send the wire baseline. `buildDeclarationFingerprint(declaration)` is exported for the fingerprint. |
| Tests that hand a proxy a minimal `{ type: "sync", values }`. | The proxy refuses it. Add the three capabilities and the fingerprint. |
| A server that relied on `set(name, undefined)` from an old client reaching the setter. | A `set` without `value` is malformed now: an id-bearing one gets a `WC_BINDABLE_PROTOCOL_ERROR` `throw`, any other is logged and dropped. Clients on 0.10 or later reject `undefined` at the call site and never send one. |
| TypeScript code that builds `ServerMessage`, `RemoteCapabilities` or `DeclarationFingerprint` values. | `capabilities` and `declarationFingerprint` are required on a `sync` message, the three capability flags are required, and `DeclarationFingerprint.protocol` is required. `value` is required on a `set` message. |

What is gone, path by path:

| Removed | It existed for |
|---|---|
| Rejecting `setWithAck` locally with `WC_BINDABLE_SET_ACK_UNSUPPORTED` | A server without the `setAck` capability. None was ever released. |
| Guessing that a property a `sync` omits has become `undefined` | A server without the `undefinedProperties` capability (0.4.0 to 0.7.0). The guess misread a failed getter as a reset. |
| Accepting a `sync` without a fingerprint | A server on 0.4.0 to 0.7.0. |
| Accepting a fingerprint without `protocol` | Nothing. No release ever sent one. |
| Applying a `set` without `value` as an assignment of `undefined` | A client on 0.9 or older. |
| Presenting a raw non-`Error` `throw` as a `NonErrorThrow` (see the table below) | A server on 0.9 or older. |

## Behavior changes in `@wc-bindable/remote`

Places where the package did not do what SPEC-extensions.md requires.
They were found by giving every conformance vector a test
([#53](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/53));
none of them is reachable with a current, well-behaved peer on the bundled
transports.

| Change | Before |
|---|---|
| The shell drops a `cmd` or an id-bearing `set` whose `id` belongs to a command it has not answered yet. The message is logged, not applied and not answered (vector 21). | It was executed and answered. An id-bearing `set` that reused the id of a pending command was acknowledged at once, and the consumer took that `return` as the command's reply. |
| The proxy validates the `sync` response. A malformed one ends the channel: pending and queued calls reject with `WC_BINDABLE_PROTOCOL_ERROR`, and the transport is disposed (vector 23). The WebSocket transport hands a malformed `sync` to the proxy instead of dropping it. | Through the WebSocket transport the frame was dropped and the proxy ended the same way only when `syncTimeoutMs` elapsed. Through a transport that does not validate, a `sync` without `values` threw inside the message handler, and a call made with `timeoutMs: 0` never settled. |
| The proxy drops an `update` whose `name` is not a string or whose value is not a `JsonValue`, with a warning that names the field (vector 32). | A non-`JsonValue` value was cached and delivered to `bind()`. |
| The proxy decides whether an `update` carries a value by the presence of the `value` key (vector 25). | It read `msg.value`. |
| The proxy rejects a call whose `return` carries a value that is not a `JsonValue`, with `WC_BINDABLE_PROTOCOL_ERROR` and a warning. Only that call is affected: the channel stays usable (vector 24, the `return` half). A `return` is read by the presence of its `value` key too. | An `invoke` resolved with the value as it arrived. A `setWithAck` resolved. |
| The proxy rejects a call whose `throw` is malformed — `error` missing, not an object, or without a string `name` and `message` — with a `WC_BINDABLE_PROTOCOL_ERROR` it builds itself. The payload is neither the rejection nor its `cause`; what was well-formed is quoted in the message (vector 24, the `throw` half). | The payload was turned into an `Error` named `NonErrorThrow` with no `code`, and attached as its `cause`. |

A custom transport that passes objects by reference is affected by the third
and fifth rows if a producer on the other side sends values that are not
`JsonValue`s. The shell has refused to send those since 0.10.

The fifth and sixth rows are the cases where `WC_BINDABLE_PROTOCOL_ERROR` does
not mean the channel has ended. Code that rebuilds the proxy on that code still
works; it rebuilds one that was usable.

**The sixth row ends compatibility with producers older than 0.10 for one
case.** Those producers sent a thrown non-`Error` value as it was
(`error: "boom"`), and the proxy presented it as a `NonErrorThrow`. That
envelope is malformed by the spec, and the proxy now rejects it as a protocol
error, with the value quoted in the message. A producer on 0.10 or later sends
`{ name: "NonErrorThrow", message }`, which is well-formed and arrives as
before.

Two more changes concern what the proxy does with a `sync` response that
arrives after `reconnect()`:

| Change | Before |
|---|---|
| A property the new `sync` leaves out of `values`, `undefinedProperties` and `getterFailures` is removed from the cache: it reads `undefined` and is no longer `in` the proxy. No event is dispatched (vector 29). | The property kept the value the previous producer had sent. |
| Every property a `sync` reports is notified to `bind()` again, a property listed in `undefinedProperties` included, whether or not the value changed. | A property that was `undefined` before and after was not notified. |

The first row is reached when the producer no longer has a property the
consumer has cached: after reconnecting to a producer whose declaration lacks
it, or whose Core does not define the member.

### Lifecycle rules that were undefined, or not followed

[#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74)
defined the parts of the lifecycle the spec left open. Four of them change
what `@wc-bindable/remote` does.

| Change | Before |
|---|---|
| An `update` that arrives before the `sync` response is dropped. | The proxy applied it. A server forwards a change that happens before it has read the `sync` request, so on an ordered channel that `update` can land first: the property became present before the handshake, and `bind()` received the same initial value twice. **This was reachable with the bundled shell.** |
| A second `sync` response on the same transport is dropped with a warning. | The proxy processed it: every property was re-notified and the cache replaced. The spec has said to drop it; no test covered the rule. |
| When a call fails more than one check, the error reported follows one order for every method: name → disposed → terminal → value → `AckOptions` → aborted signal → capacity. | `invoke` checked its arguments before the proxy's state, while `set` and `setWithAck` checked the state first. An aborted signal was reported before invalid options after the `sync` response and after them before it. A full pre-sync queue was reported before invalid options or an aborted signal. |
| A `sync` request that reaches the shell while it is building a response is answered by that response. | The shell started a second snapshot inside the first, sent two responses, and stopped buffering the outer one early. Only reachable when a Core getter causes the request, on a transport that delivers synchronously. |

Code that hands a proxy two `sync` responses on one transport to simulate a
re-sync has to use `reconnect()` with a second transport instead. The first
row needs no change in application code.

### Found by testing against a model

[#75](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/75)
added tests that apply generated sequences of operations to the proxy, to the
shell and to a reference model written from the spec (see Tests below). They
found the following, and each is fixed. The third row was found by reading
the code while the first two were being fixed.

| Change | Before |
|---|---|
| A call made before the `sync` response keeps the deadline it got at the call (vector 50). | The deadline started again when the call left the queue. A call with `timeoutMs: 100` that waited 90 ms for the `sync` response could stay open for 190 ms. |
| When the pending calls are rejected together (the transport closes, or `dispose()`), a call that waited in the pre-sync queue rejects in caller order with the calls sent directly (vector 51). | A call that had been queued rejected one microtask later than a call sent directly, so the caller saw the later call fail first. A `send` that threw while the queue was replayed had the same effect. |
| A call made while the queue is being replayed goes out after the entries still waiting. | It went out at once, ahead of them. Only code that runs inside `transport.send()` can do this. |
| The shell leaves a declared property the Core does not have (`name in core` is `false`) out of `undefinedProperties` (vector 52). | It listed the property, so a remote `bind()` received an initial `undefined`, and `name in proxy` was `true`, for a member that does not exist. A local `bind()` on the same Core delivers nothing for it. |
| The shell answers a `set` / `cmd` whose `name` is not a string with `WC_BINDABLE_PROTOCOL_ERROR`. | It answered `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND`. The bundled WebSocket transport drops such a message before the shell sees it, so this concerns custom transports. |
| The shell ignores an inbound message that is not an object, with a warning. The argument-list validator rejects a revoked `Proxy`. | Both threw. |

| What to check | Why |
|---|---|
| A call made right after `createRemoteCoreProxy()` or `reconnect()` with a `timeoutMs` shorter than the handshake can take. | The wait for the `sync` response now counts against it. Raise `timeoutMs`, or make the call after the handshake. |
| Code that expects an initial `undefined`, or `name in proxy === true`, for a property the server-side Core declares but does not define. | The property is absent until the Core dispatches its change event. Give the Core a field or an accessor for it if it should read as `undefined`. |

## Behavior changes in `@wc-bindable/composite`

| Change | Before |
|---|---|
| `remoteCompatible: true` is refused, with an `Error` at construction, on a shell that has no local facade and still declares inputs or commands (vector C35). `createCompositeTarget`, `defineComposite`, `defineCompositeClass`, `CompositeLitElement` and `CompositeController` all refuse it. | The flag was copied onto the tier claim, although `RemoteShellProxy` could not drive the names the shell declared. |
| An element shell carries its tier claim from construction, as an own property nothing can redefine. A read before the first connection and a read after it return the same object (vectors C29, C43). | The claim was installed on first connection; an unconnected instance had none. |
| A T2 element shell carries its command members from construction. A call before the first connection throws `command <name> called before the element was first connected`; a reference taken early delegates once the element is connected. | The members did not exist until the first connection, so a call was a `TypeError`. |
| An element shell defines a property's getter when the value is known: on connection if the source reports the member present, otherwise at the source's first value. Until then `name in element` is `false`, and `bind()` delivers no initial value for it (vector C11). | Every declared property was `in` the element from the first connection, and `bind()` delivered a premature `undefined` for one whose source member was not there yet. |

The last row changes nothing for a source that is an ordinary custom element
with class accessors or fields: its members are present from the start.

## Spec & conformance

- **For authors of a custom transport: nothing may be lost on the way to the
  consumer**
  ([#76](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/76)).
  § Transport adapter contract gets invariant 8. For as long as a transport
  has not reported a close, every server → client message reaches the
  consumer, once and in order; a transport that cannot guarantee that across
  an outage reports a close instead of masking it. The contract used to say
  "1:1" in one place and "may be lost during a masked outage" in another. A
  lost `update` leaves the proxy Active with a value the producer no longer
  has, and nothing repairs it short of a re-sync. A message on its way to the
  producer may still be lost during a masked outage, as documented for
  fire-and-forget `set`. The bundled WebSocket transports mask nothing and
  need no change. CONFORMANCE.md vector 53.
- The lifecycle tables of SPEC-extensions.md get the rows a formal model
  showed to be missing: a refused `sync` response leads from SyncProcessing
  to TerminalFailure; the `sync` deadline is a way out of PreSync; a call made
  in SyncProcessing or Reconnecting is queued and one made in TransientFailure
  is sent; `dispose()` leads to Disposed from Constructed and Reconnecting
  too. None of this changes what the reference implementation does.
- SPEC-extensions.md says in so many words what the generated tests had to
  decide
  ([#75](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/75)):
  `timeoutMs` counts from the call (§ AckOptions); an entry keeps its place in
  caller order after it has left the pre-sync queue, also when the transport
  fails during the replay (§ Pre-sync call state machine); an own `value` key
  that holds `undefined` carries that value and is not a malformed envelope
  (§ Update envelope value field); a producer drops something that is not an
  envelope without throwing (§ Design invariants).
- CONFORMANCE.md gets vector 50 (`timeoutMs` counts from the call), vector 51
  (caller order across queued and directly sent calls) and vector 52 (a
  declared property the Core does not have is in none of the snapshot's
  lists).
- SPEC-extensions.md gets a compatibility statement, § Wire baseline: what a
  `sync` response and a `set` must carry, that a consumer refuses a response
  without it, and which releases of the reference implementation that covers.
  The passages about legacy producers and consumers are removed with the
  paths, the reference pseudocode for `sync` handling is rewritten without
  its legacy branch, and `WC_BINDABLE_SET_ACK_UNSUPPORTED` is marked retired
  in the error-code registry: never emitted, never reused.
- CONFORMANCE.md: vector 10 is now "a `sync` response without the baseline
  capabilities is refused", and vector 36 "a `sync` response without a
  fingerprint that carries `protocol` is refused". Vector 41 treats a `set`
  without `value` as malformed. Vector 16 no longer needs a legacy producer
  to make a queued call reject. The sample `sync` responses carry the
  baseline, written `...baseline`. AP2 says which relaying appliers can be
  handed `undefined`; its relay row is now tested on a composed shell.
- SPEC-extensions.md defines the rest of the lifecycle
  ([#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74)):
  § Order of call-site checks makes the order normative; § Producer-side shell
  lifecycle gives the shell its three states (Active, BuildingSyncSnapshot,
  Disposed); § Remote proxy lifecycle says what a consumer does with a `sync`
  response that answers no request and with an `update` that precedes the
  response, and which of `dispose()` and a transport close decides. The
  lifecycle tables no longer mention the `setAck` capability, which the wire
  baseline replaced.
- CONFORMANCE.md gets vectors 46 (order of call-site checks), 47 (messages
  outside their window), 48 (`dispose()` and a transport close) and 49 (the
  producer-side shell's lifecycle). Vector 34's invariant and vector 40's note
  on precedence now state the normative order.
- CONFORMANCE.md § Known divergences in the reference implementation is empty.
  The eleven vectors the conformance suite found to diverge are all satisfied:
  6, 21, 23, 24, 25, 29, 32 and C11, C29, C35, C43. No test is declared as an
  expected failure.
- CONFORMANCE.md vector 29 gets a variant: a new `sync` that changes nothing
  re-notifies every property it reports.
- SPEC-extensions.md: the reference pseudocode for `sync` handling gains the
  step that removes a cached property the producer no longer reports. The rule
  on a consumer-side `getter` names the out-of-band form next to the sentinel
  form. § Discovering remote compatibility says that a non-T2 shell with no
  inputs and no commands may carry `remoteCompatible: true`. The notes on the
  reference implementation's `null` divergence are replaced by a description of
  what it does now.
- SPEC-extensions.md § Return envelope value field says how its rule for a
  `setWithAck` reply ("ignore the value and resolve") meets the malformed-`return`
  row: the rule is about a well-formed envelope, and a value that is not a
  `JsonValue` makes the `return` malformed whichever call it answers. Vector 24
  already read it that way.
- CONFORMANCE.md vector 24: the payload in the example was `{ NaN: true }`,
  which is a `JsonValue`. It is now `{ n: NaN }`.

## Tests

- **CI.** Every pull request and `main` run the unit tests and the build on
  Node 22, 24 and 26, the real-browser integration suites, a check that every
  conformance vector has a test, and a check that the packages are in
  lockstep
  ([#52](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/52)).
- **A named test for every conformance vector**
  ([#53](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/53)).
  Of 111 vectors, 91 are implemented by a test that carries the vector's id in
  its title, and 20 do not apply to the reference implementation and are
  listed with the reason. `node scripts/check-conformance.mjs` fails when a
  vector has no test.
- **Interoperation with 0.10.0** is tested against the published package, in
  both directions.
- **Generated sequences against a reference model**
  ([#75](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/75)).
  Two reference models, written from the state tables of SPEC-extensions.md
  and not from the implementation, stand next to `RemoteCoreProxy` and
  `RemoteShellProxy`. [fast-check](https://fast-check.dev/) generates
  sequences of operations — calls, aborts, time passing, well-formed and
  malformed inbound messages, a transport that closes or whose `send`
  throws, `reconnect()`, `dispose()`; on the producer side also a Core whose
  getters dispatch events, deliver messages or dispose the shell while a
  snapshot is built — and after every operation the implementation and the
  model must agree on everything observable. A failure prints its seed and
  shrinks to a minimal sequence.
- Property-based tests for `JsonValue` validation, against a serialize-parse-
  compare oracle, and for `getWcBindableDeclaration()`, against the list of
  conditions in SPEC.md § Discovery API: sparse arrays, cycles, symbol keys,
  accessors, and Proxies whose traps throw.
- `node scripts/check-model-power.mjs` puts 26 defects back into the source
  one at a time — the eight fixed since 0.11.0 among them — and expects those
  tests to fail. Each is caught on every seed tried.
- **A model of the remote lifecycle, checked exhaustively**
  ([#76](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/76)).
  [formal/](formal/README.md) holds a [Quint](https://quint-lang.org) model of
  a consumer-side proxy, a channel and a producer-side shell, written from the
  spec's tables with their names. The TLC model checker explores every
  interleaving within a small scope — three calls, one reconnect, a channel
  that closes, loses a frame and delivers one malformed — and checks single
  settlement, order and the wire baseline as a gate, and cache coherence. They
  hold; the largest scope is 117 million states. Seven variants of the model,
  each with one rule taken out, must fail the property that rule is there for,
  and 22 witness states must be reachable. A CI workflow runs the default
  scopes whenever `formal/` changes.
- `fast-check` is a new development dependency of the repository. No published
  package depends on it.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.12.0 |
| `@wc-bindable/react` | 0.12.0 |
| `@wc-bindable/vue` | 0.12.0 |
| `@wc-bindable/angular` | 0.12.0 |
| `@wc-bindable/svelte` | 0.12.0 |
| `@wc-bindable/alpine` | 0.12.0 |
| `@wc-bindable/lit` | 0.12.0 |
| `@wc-bindable/marko` | 0.12.0 |
| `@wc-bindable/mithril` | 0.12.0 |
| `@wc-bindable/preact` | 0.12.0 |
| `@wc-bindable/qwik` | 0.12.0 |
| `@wc-bindable/riot` | 0.12.0 |
| `@wc-bindable/solid` | 0.12.0 |
| `@wc-bindable/stencil` | 0.12.0 |
| `@wc-bindable/vanjs` | 0.12.0 |
| `@wc-bindable/mobx` | 0.12.0 |
| `@wc-bindable/rxjs` | 0.12.0 |
| `@wc-bindable/signals` | 0.12.0 |
| `@wc-bindable/composite` | 0.12.0 |
| `@wc-bindable/remote` | 0.12.0 |

---

# v0.11.0

Pre-1.0 minor release. Closes
[#37](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/37)–[#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43).

**`@wc-bindable/remote` changes behavior in several places — review the table
below before upgrading.** Each change brings the package in line with a rule
SPEC-extensions.md already stated; the wire format itself is unchanged.

`core` types the declaration lists as `readonly` and gains an optional
`requires` hint on command descriptors. The React, Preact and Vue adapters
gain an `onUpdate` option, and the React and Preact hooks return the element.

## Breaking changes in `@wc-bindable/remote` — review before upgrading

| Change | Migration |
|---|---|
| Calls made before the `sync` response are **queued** (`preSyncBehavior` now defaults to `"queue"`). Nothing but `sync` is sent until the server answers, and fire-and-forget `set()` waits on the same queue, so the wire order is the caller's order. | Usually none. Code that reads a request id off the transport right after `invoke()`, or needs a `set()` on the wire before the handshake completes, waits for the handshake or passes `preSyncBehavior: "eager"`. |
| The `sync` request has a **deadline** (`syncTimeoutMs`, default 30 s). If the server has not answered by then, pending calls reject with `WC_BINDABLE_PROTOCOL_ERROR`, the proxy enters TerminalFailure, and the transport is disposed. Previously the proxy waited forever. | Raise `syncTimeoutMs` for a server that is slow to build its first snapshot. No value disables it. |
| `throw` envelopes **no longer carry `stack` or `cause`**. | On a link both ends of which you trust: `new RemoteShellProxy(core, transport, { includeStack: true, includeCause: true })`. A thrown non-`Error` value is its own cause, so without `includeCause` only its stringified message arrives. |
| An **abort** rejects with a new `AbortError` carrying `code: "WC_BINDABLE_ABORTED"`. The signal's `reason` is its `cause`; it used to be the rejection value itself. | Replace `err === signal.reason` and `err instanceof DOMException` with `err.code === "WC_BINDABLE_ABORTED"`; read `err.cause` for the reason. `err.name === "AbortError"` keeps working. |
| A `send()` that throws surfaces as `WC_BINDABLE_TERMINAL_FAILURE`, with the transport's error as `cause`. It used to be the transport's raw error, for the failed call, the calls it drained and every later call. | Match on `code`. The transport's message is still part of `err.message`, and the error itself is `err.cause`. |
| A declared name that starts with `@wc-bindable/` (in any letter case) is rejected at construction, on both sides. | Rename the member. |

**Mixed versions.** A new consumer against an older producer works: queueing
and the deadline are consumer-side. An older consumer against a new producer
works too; it simply stops receiving `stack` and `cause`.

## Remote

- **Every locally built failure carries a code**
  ([#39](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/39)).
  Newly coded: timeouts (`WC_BINDABLE_TIMEOUT`), aborts
  (`WC_BINDABLE_ABORTED`), invalid `timeoutMs`
  (`WC_BINDABLE_INVALID_ACK_OPTIONS`), an eagerly sent `setWithAck` against a
  legacy producer (`WC_BINDABLE_SET_ACK_UNSUPPORTED`), a failed `send()`
  (`WC_BINDABLE_TERMINAL_FAILURE`), and reserved names rejected at
  construction (`WC_BINDABLE_RESERVED_NAME`). The `maxPendingInvocations`
  limit, which has no registry entry, rejects with `WCB_REMOTE_PENDING_LIMIT`
  (exported as `PENDING_LIMIT_ERROR_CODE`).
- **`syncTimeoutMs`**
  ([#37](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/37)).
  Armed whenever a transport is attached, including by `reconnect()`. A call
  made with `timeoutMs: 0` before the handshake used to never settle against a
  server that did not answer.
- **`preSyncBehavior: "queue"` is the default.** It was announced for 0.8.0 and
  not shipped. `"eager"` stays as an explicit, non-conformant opt-out, and an
  unrecognized value now selects `"queue"`.
- **`includeStack` / `includeCause`** on `RemoteShellProxyOptions`
  ([#38](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/38)).
  Both default to `false`, and neither field is read from the thrown error
  unless it will be sent.
- **The `@wc-bindable/` name prefix is reserved**, as § Reserved names rule 1
  requires. Only the three prototype-pollution names were checked.
- **README**
  ([#40](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/40)).
  The divergence table and the error-handling section describe current
  behavior and no longer name a version for a future fix.

## Core

- **Declaration lists are `readonly`**
  ([#41](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/41)).
  A declaration written `as const`, or typed with readonly lists, can be passed
  to `createRemoteCoreProxy` and the other APIs that only read it. This is a
  type-level change: code that mutates a declaration it obtained, or assigns
  one of its lists to a mutable-array type, no longer compiles — copy the list
  first.
- **`requires` on command descriptors**
  ([#43](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/43)).
  `WcBindableCommand.requires?: readonly string[]`. Discovery checks the type;
  a value that is not an array of non-empty strings invalidates the
  declaration, as a malformed `async` does.

## Adapters

- **`onUpdate` option on the React, Preact and Vue adapters**
  ([#42](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/42)).
  `values` is state, so several events in one tick, or the same value twice,
  reached an effect or watcher as one change. `onUpdate(name, value)` is
  called for every update.
- **The React and Preact hooks return `[ref, values, el]`.** Two-entry
  destructuring keeps working. In Vue the element is `ref.value`.
- **Vue README.** The example attached the ref with `:ref="ref"`, which binds
  nothing in `<script setup>`. It now uses the static `ref="input"` form.
- **README links.** All package READMEs linked to `../../SPEC.md` and its
  siblings, which are not in the published packages. They now link to GitHub.
- The other adapters are unchanged.

## Composite

- A source command's `requires` hint is rewritten to composed names rather
  than copied; a name whose member the shell does not expose is left out.

## Spec & conformance

- **Abort and timeout rejections are built by the proxy** (§ AckOptions). The
  text allowed an abort to reject with the signal's `reason`, which cannot
  satisfy the code-emission rule: `abort()` without an argument still sets
  `reason` to a `DOMException`.
- **`syncTimeoutMs` cannot be configured away**: an implementation that exposes
  it rejects a value that is not a positive finite number.
- **The `requires` hint** (§ The `requires` hint; Extension 4 § 9). Declaration
  only. Whether a binding applier may hold a call until the named members are
  truthy is left open.
- **Vectors 44** (`sync` response timeout), **45** (`requires` type
  validation) and **C54** (composed `requires`).
- The "0.7.x" label on the `detail: undefined` → `null` divergence is removed;
  the divergence itself still holds.

## Tests

- 852 unit tests (was 710). New suites cover the error codes, the `sync`
  deadline, the pre-sync queue including `set()`, throw-envelope disclosure,
  frozen declarations, the `requires` hint, and the adapters' `onUpdate`.
- The Vue README example is compiled and mounted by a test.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.11.0 |
| `@wc-bindable/react` | 0.11.0 |
| `@wc-bindable/vue` | 0.11.0 |
| `@wc-bindable/angular` | 0.11.0 |
| `@wc-bindable/svelte` | 0.11.0 |
| `@wc-bindable/alpine` | 0.11.0 |
| `@wc-bindable/lit` | 0.11.0 |
| `@wc-bindable/marko` | 0.11.0 |
| `@wc-bindable/mithril` | 0.11.0 |
| `@wc-bindable/preact` | 0.11.0 |
| `@wc-bindable/qwik` | 0.11.0 |
| `@wc-bindable/riot` | 0.11.0 |
| `@wc-bindable/solid` | 0.11.0 |
| `@wc-bindable/stencil` | 0.11.0 |
| `@wc-bindable/vanjs` | 0.11.0 |
| `@wc-bindable/mobx` | 0.11.0 |
| `@wc-bindable/rxjs` | 0.11.0 |
| `@wc-bindable/signals` | 0.11.0 |
| `@wc-bindable/composite` | 0.11.0 |
| `@wc-bindable/remote` | 0.11.0 |

---

# v0.10.0

Pre-1.0 minor release with one breaking package: **`@wc-bindable/remote` now
enforces the `JsonValue` gate the wire spec has always required**
([#30](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/30)).

Until now the consumer validated with `try { JSON.stringify }`, so non-JSON
values were silently reshaped and the caller saw success:
- a `Date` input arrived as an ISO string, `NaN` as `null`, and a `Map` as `{}`;
- an `undefined` argument arrived as `null`;
- a command returning a `Date` resolved with a string;
- a command returning a `BigInt` left the caller waiting for its timeout.

These values are now rejected with a coded error before anything is sent.

The spec gains an **applier profile** in Extension 1 for code that applies
inputs and commands to a live component. It answers three proposals about
binders: `undefined` writes
([#27](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/27)),
command arguments
([#28](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/28)),
and attribute reflection
([#29](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/29)).
`@wc-bindable/composite` gets two fixes. `core` and the framework adapters have
no behavior change.

## Breaking changes in `@wc-bindable/remote` — review before upgrading

| Change | Migration |
|---|---|
| Non-`JsonValue` inputs and arguments are rejected with `WC_BINDABLE_INVALID_JSON_VALUE` instead of being coerced. This covers `Date`, `NaN`, `Map`, nested `undefined`, sparse arrays, class instances, and so on, and also reactive-library values that carry accessors or symbol keys. | Convert values before sending: MobX `toJS()`; Solid `unwrap()`, then `structuredClone` or a JSON round-trip; Vue `toRaw()`. |
| `set(name, undefined)` and `proxy.x = undefined` throw. Previously the producer was assigned `undefined`. | Assign `null`, and have the Core treat `null` as reset. |
| `proxy.x = <invalid value>` throws from the assignment expression. | Validate or convert before assigning. |
| A command that returns a non-`JsonValue` rejects with `WC_BINDABLE_INVALID_RETURN_VALUE`. This happens even if only the producer is upgraded. | Return JSON values, for example `date.toISOString()`. |
| A non-`JsonValue` property value is no longer sent. A `Date` output used to arrive as an ISO string; now the `update` is dropped, and in `sync` the property is absent. | Expose JSON values from the Core. |
| Outbound values nested deeper than 256 are rejected as a resource limit. | Raise the new `maxDepth` option if needed. |
| A thrown non-`Error` arrives as an `Error` named `NonErrorThrow`. | Throw `Error` instances. |
| Values are copied before sending, so object identity is not preserved over a transport that does not serialize (such transports are already out of contract). | — |

**Mixed versions.**
- A 0.9 consumer talking to a 0.10 producer keeps working for
  `set(name, undefined)`: the producer still applies the value-less `set` that
  older consumers send. However, a 0.9 consumer still reshapes `NaN` / `Date`
  before sending, and the producer cannot detect that.
- A 0.10 consumer talking to a 0.9 producer rejects invalid values locally.

## Remote

- **New `jsonValue` module** (`isJsonValue`, `describeNonJsonValue`, `toJsonValue`
  are exported). It implements the deep validator from SPEC-extensions.md
  § Design invariants, invariant 3. Senders **validate and copy**, then
  serialize the copy. As a result, a Proxy whose descriptors lie, a reachable
  `toJSON`, or a value mutated while queued before `sync` cannot change what
  crosses the wire.
- **Consumer checks.** `set` / `setWithAck` / `invoke` validate at the call site
  in the order name → disposed → terminal → value. A serialization failure at
  send fails only that call; the transport stays up.
- **Producer: inbound.** Inbound `set.value` / `cmd.args` are validated before
  the Core is touched (for commands, before the method lookup).
- **Producer: outbound.** Return values are validated and produce
  `WC_BINDABLE_INVALID_RETURN_VALUE` on failure. Property values are validated
  too: a failing value is dropped with a warning, and in `sync` the name is
  listed in `getterFailures`.
- **Error codes.** `err.code` now carries the producer's code.
  - The shell replaces application codes in the `WC_BINDABLE_` namespace with
    `WC_BINDABLE_REMOTE_THROW`.
  - The consumer does the same for consumer-only codes (`DISPOSED`, `TIMEOUT`, …)
    that arrive in a `throw` envelope, so a thrown object can no longer make an
    adapter treat a live proxy as disposed.
  - Non-Error throws are canonicalized (`NonErrorThrow`).
  - Every error the shell synthesizes carries a code, including the
    consumer-side `UNDECLARED_INPUT` / `UNDECLARED_COMMAND`, which the README
    already documented.
- **`maxDepth` option** on `createRemoteCoreProxy` and `RemoteShellProxy`
  (default 256). It applies to values each side **sends**; inbound values are
  not depth-limited, because the limit is not negotiated.
- **Smaller fixes.**
  - The proxy reports the wrapped declaration's `version` instead of a
    hardcoded `1`.
  - The consumer logs the warning that `getterFailures` requires.
  - Messages with an empty or non-string `id` are dropped before any Core
    access.

## Composite

- A composed shell no longer copies a source input's `attribute` hint into its
  own declaration. The hint named an attribute of the source element that the
  shell does not map
  ([#32](https://github.com/wc-bindable-protocol/wc-bindable-protocol/pull/32)).
- An input written to a declarative composite element before it connects is
  now forwarded to the source when it connects. This covers a write after
  `createElement()` but before insertion, and even one before the tag is
  defined. Previously the facade overwrote the value silently, which broke the
  usual "create, set props, append" order. Writes are forwarded in the order
  they were made, with the last value per input winning. A source setter that
  throws is reported, and the remaining writes are still applied
  ([#33](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/33)).

## Spec & conformance

- **Extension 1 § Applier profile** (claim shorthand `{applier}`).
  - *Relaying appliers* MUST satisfy it: the producer-side shell (now part of
    the Level 3 row), wire-less Extension-1 harnesses, and Extension 4 T2 shells
    (and T3 shells for plain-local delegation kinds).
  - *Binding appliers* (binders, template systems, framework integrations) MAY
    claim it.
  - **A1:** never write, rewrite or remove the attribute an input's `attribute`
    hint names, and never fall back to it before upgrade.
  - **A2:** relaying appliers forward `undefined` unchanged. A binding applier
    skips an `undefined` that has no previous evaluation or follows another
    `undefined`, and applies one that follows a value. This is what React 19
    does for custom elements.
  - **A3:** call commands with `this` set to the target and the arguments as
    given, and propagate the completion.
- **Extension 1 § Producer guidance for inputs (P1–P4).** Restore the initial
  state on `undefined`, document `null`, own attribute reflection, and re-apply
  early properties. These are listed in SPEC.md § Producer Obligations.
- **Extension 2.**
  - `undefined` never travels client → server, and a producer MAY accept the
    legacy value-less `set`.
  - Arrays must have `Array.prototype`.
  - Producers validate inbound values before touching the Core.
  - Return values are validated.
  - Dropped property values are listed in `getterFailures`, whose definition
    now covers "could not transmit".
  - A consumer-only code arriving in a `throw` envelope is surfaced as
    `WC_BINDABLE_REMOTE_THROW`.
  - A declared but unimplemented command produces `WC_BINDABLE_REMOTE_THROW`.
  - The `invoke` end-to-end diagram adopts thenables.
- **Extension 4.** Composed shells do not carry source `attribute` hints (§ 2).
  The T2 / T3 tiers reference the applier profile.
- **CONFORMANCE.md.**
  - Vector 7 is amended, and vector 30 gains sub-case (h).
  - New vectors 40–43 are added to the Extension 2 minimum list.
  - New applier-profile procedures AP1–AP3.
  - New Extension 4 vectors C51–C53b.
- No `version` bump: nothing is added to the declaration or wire schema.

## Tests

- `packages/remote` gains validator tests and tests for the behaviors behind
  vectors 7, 30(h) and 40–43. These include queued-value mutation, deep-stack
  serialization failure and hostile thrown values.
- `packages/composite` gains a Playwright suite (`test:integration`) for the
  cases that need real custom element upgrade: an element upgraded in place by
  `define()`, and a detached element upgraded on insertion. Like the other
  suites, it loads built `dist/`, so `npm run build` must run first.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.10.0 |
| `@wc-bindable/react` | 0.10.0 |
| `@wc-bindable/vue` | 0.10.0 |
| `@wc-bindable/angular` | 0.10.0 |
| `@wc-bindable/svelte` | 0.10.0 |
| `@wc-bindable/alpine` | 0.10.0 |
| `@wc-bindable/lit` | 0.10.0 |
| `@wc-bindable/marko` | 0.10.0 |
| `@wc-bindable/mithril` | 0.10.0 |
| `@wc-bindable/preact` | 0.10.0 |
| `@wc-bindable/qwik` | 0.10.0 |
| `@wc-bindable/riot` | 0.10.0 |
| `@wc-bindable/solid` | 0.10.0 |
| `@wc-bindable/stencil` | 0.10.0 |
| `@wc-bindable/vanjs` | 0.10.0 |
| `@wc-bindable/mobx` | 0.10.0 |
| `@wc-bindable/rxjs` | 0.10.0 |
| `@wc-bindable/signals` | 0.10.0 |
| `@wc-bindable/composite` | 0.10.0 |
| `@wc-bindable/remote` | 0.10.0 |

---

# v0.9.0

Pre-1.0 minor release built around a single defect: `bind()` could not tell
**"this target is not wc-bindable"** apart from **"this custom element has not
upgraded yet"**. Both failed discovery, both returned the same no-op cleanup,
and because an element keeps its identity across upgrade, nothing ever re-ran
to notice. The failure was completely silent — no throw, no log, no return
value a caller could branch on ([#22](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/22)).

`core` gains the vocabulary for "not yet", and **every adapter now uses it by
default**. That default is the one behavior change in this release: an element
that used to be skipped permanently now binds when its definition lands. Every
adapter accepts a `syncOn` of your own to opt back out.

## Core

- **`syncOn: "define"`** — when discovery fails and the target is an element
  whose tag name contains a `-`, `bind()` defers discovery and listener
  registration until `customElements.whenDefined(tagName)` resolves, upgrades
  the target, re-runs discovery **once**, and then registers exactly as
  `syncOn: "call"` would. When the declaration is already readable it is
  indistinguishable from `"call"` — same synchronous frame, same ordering,
  `whenDefined()` never consulted.
- **`syncOn` accepts an array** — `SyncOnMode | SyncOnMode[]`. The two
  deferrals answer different questions, so an array is a set of independently
  applied deferrals rather than an ordered pipeline: order is insignificant,
  `"call"` is inert, duplicates are idempotent, and unrecognized entries are
  ignored exactly as an unrecognized bare string collapses to `"call"`.
  `["define", "connect"]` is the correct setting for an imperative binder handed
  a detached element built from a definition that may not have loaded yet.
- **`SyncOnMode`** is exported.
- Deferred waits are **pooled per tag name**, so cancelling a pending bind
  releases its target instead of pinning it until the tag is defined —
  unbounded under mount / unmount churn against a tag that never arrives. A
  waiter that throws is isolated from its siblings and re-raised on its own
  rejection.
- The default stays `"call"`. Nothing changes for callers that do not opt in,
  and an implementation predating the array form degrades to `"call"` in the
  usual direction.

## Adapters

- All 17 adapters drop the redundant `isWcBindable()` gate — `bind()` has
  always returned a no-op cleanup for a non-bindable target, and the gate was
  what prevented `"define"` from ever reaching one.
- The 13 lifecycle-hook adapters default to `syncOn: "define"`.
- The 4 imperative binders (`vanjs`, `mobx`, `rxjs`, `signals`) default to
  `["define", "connect"]` from `createWcBindable().bind()`, since they are
  handed a detached element and need both deferrals; their standalone
  `wcBindable()` helper uses `"define"`.
- Each adapter takes a caller-supplied `syncOn` in whatever slot is idiomatic:
  an options argument for the hooks and binders, a params field for the Svelte
  action, `@Input() wcBindableSyncOn` for the Angular directive, a fourth
  constructor argument for the Lit and Stencil controllers, and a plugin option
  for Alpine.
- **`@wc-bindable/lit` / `@wc-bindable/stencil`** no longer re-attach on every
  host update while nothing is bound. That polling retry only recovered a late
  target if the host happened to re-render; the single `whenDefined()` wait
  replaces it.
- **`@wc-bindable/composite`** is unchanged — it already awaits
  `customElements.whenDefined()` for every source tag before composing.

## Spec & conformance

- **`SPEC.md`** — adds § Deferring Discovery Until Definition and § Composing
  `syncOn` modes as normative sections; adds the `AwaitingDefinition` state to
  the `bind()` state machine; extends § Teardown Contract with the deferred-
  discovery reporting channel (an unhandled rejection, kept deliberately
  distinct from the uncaught error the `"connect"` path produces), the
  `whenDefined()`-rejection rule, and the re-entrant-teardown MUST; and records
  in § Failure model summary that a failed discovery is terminal with exactly
  one exception.
- **`CONFORMANCE.md`** — adds vectors 38 (deferral: late define, cancel-while-
  pending, independence, failure isolation, re-entrant teardown, release-on-
  cancel) and 39 (the non-deferral matrix, reserved names, composition, and the
  default-mode regression).

## Tests

- Two new Playwright suites cover what `happy-dom` cannot express, since it
  does not implement custom element upgrade at all: `packages/core` for real
  in-place upgrade, node identity, the `customElements.upgrade()` MUST for
  detached targets, and the two async error channels; `packages/alpine` for the
  adapter whose scope resolution needs a node that is still in the tree.
- Both are excluded from `npm test` and run via `test:integration` per
  workspace. They load built `dist/`, so `npm run build` must precede them.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.9.0 |
| `@wc-bindable/react` | 0.9.0 |
| `@wc-bindable/vue` | 0.9.0 |
| `@wc-bindable/angular` | 0.9.0 |
| `@wc-bindable/svelte` | 0.9.0 |
| `@wc-bindable/alpine` | 0.9.0 |
| `@wc-bindable/lit` | 0.9.0 |
| `@wc-bindable/marko` | 0.9.0 |
| `@wc-bindable/mithril` | 0.9.0 |
| `@wc-bindable/preact` | 0.9.0 |
| `@wc-bindable/qwik` | 0.9.0 |
| `@wc-bindable/riot` | 0.9.0 |
| `@wc-bindable/solid` | 0.9.0 |
| `@wc-bindable/stencil` | 0.9.0 |
| `@wc-bindable/vanjs` | 0.9.0 |
| `@wc-bindable/mobx` | 0.9.0 |
| `@wc-bindable/rxjs` | 0.9.0 |
| `@wc-bindable/signals` | 0.9.0 |
| `@wc-bindable/composite` | 0.9.0 |
| `@wc-bindable/remote` | 0.9.0 |

---

# v0.8.0

Substantial pre-1.0 minor release. Adds **`@wc-bindable/composite`** as a new
published package, promotes the composition profile into the normative
extension spec, and ships the first reference implementation for composing many
wc-bindable targets into one shell. Existing `core`, adapter, and `remote`
consumers remain on the same lockstep line; the new surface is additive.

## New package

- **`@wc-bindable/composite`** — reference implementation of the Composition
  profile (Extension 4), exposing many wc-bindable sources as one ordinary
  wc-bindable shell.
  - Headless JavaScript API via `createCompositeTarget()`.
  - Declarative custom-element authoring via `defineComposite()`,
    `defineCompositeClass()`, and `registerCompositeDefinitions()`.
  - Lit authoring support via `@wc-bindable/composite/lit`.
  - Implements T1 observation and T2 local-facade composition with an explicit
    per-instance tier claim; T3 / Extension-1 method routing remains out of
    scope for this package.

## Spec & conformance

- **`SPEC-extensions.md`** — now includes **Extension 4: Composition** as the
  authoritative normative home for the composed-shell profile, including tier
  claims, collision rules, event rewriting, delegation semantics, remote
  compatibility, and lifecycle requirements.
- **`COMPOSITE.md`** — retained as the companion design document for Extension
  4, with rationale, worked examples, package-API guidance, and open questions.
- **`CONFORMANCE.md`** — adds composition vectors covering declaration
  synthesis, initial sync, three-phase fan-out, facade delegation, reserved
  names, teardown, remote-compatibility claims, and tier-claim discovery.

## Documentation

- **`README.md`** — package inventory updated to 20 published workspaces and
  now lists `@wc-bindable/composite` alongside the rest of the family.
- **Composite package docs** — new package README documents the headless,
  declarative, and Lit authoring surfaces plus the T1/T2 capability split.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.8.0 |
| `@wc-bindable/react` | 0.8.0 |
| `@wc-bindable/vue` | 0.8.0 |
| `@wc-bindable/angular` | 0.8.0 |
| `@wc-bindable/svelte` | 0.8.0 |
| `@wc-bindable/alpine` | 0.8.0 |
| `@wc-bindable/lit` | 0.8.0 |
| `@wc-bindable/marko` | 0.8.0 |
| `@wc-bindable/mithril` | 0.8.0 |
| `@wc-bindable/preact` | 0.8.0 |
| `@wc-bindable/qwik` | 0.8.0 |
| `@wc-bindable/riot` | 0.8.0 |
| `@wc-bindable/solid` | 0.8.0 |
| `@wc-bindable/stencil` | 0.8.0 |
| `@wc-bindable/vanjs` | 0.8.0 |
| `@wc-bindable/mobx` | 0.8.0 |
| `@wc-bindable/rxjs` | 0.8.0 |
| `@wc-bindable/signals` | 0.8.0 |
| `@wc-bindable/composite` | 0.8.0 |
| `@wc-bindable/remote` | 0.8.0 |

---

# v0.7.1

Patch release. Closes the long tail of review items raised against the
v0.7.0 PR, tightens the spec across every layer, and ships
[CONFORMANCE.md](CONFORMANCE.md) — a new test-vector document for
third-party implementers. All public surfaces from v0.7.0 remain
backward-compatible; additions are strictly additive.

## Spec & conformance

- **`CONFORMANCE.md` (new)** — first organized set of test vectors covering
  discovery, initial-sync, teardown, error codes, deferred-sync observer
  cleanup, remote dispose / reconnect / cache lifecycle, getter failures,
  malformed updates, set terminal/transient, and fingerprint mismatch
  handling.
- **SPEC.md** — clarifications across protocol model, roles, producer
  obligations, `bind()` state machine, layer-3 value model and `undefined`
  handling, JsonValue validation, `has`-trap contract scope, declaration
  fingerprint comparison rules, version-bump classification, minimum
  version policy, and normative naming for runtime entry points.
- **SPEC-extensions.md** — tightened on call-order preservation,
  microtask/macrotask semantics, duplicate pending-id rejection,
  at-most-once delivery wording for transport adapters, snapshotting
  during validation, safe-stringification, security notes around
  `setWithAck` / `invoke` and sensitive inputs, and Level 2 conformance
  for the "one snippet" demo.
- **Error code registry** — split code-emission rule by emission site;
  `WC_BINDABLE_DISPOSED` tightened to MUST; `set()` terminal throws
  pinned to `WC_BINDABLE_TERMINAL_FAILURE`; new
  `WC_BINDABLE_INVALID_ACK_OPTIONS` added; UNDECLARED registry broadened
  to cover consumer-side detection (RangeError-shaped).

## Added (additive only)

- **`@wc-bindable/core`** — new exports:
  - `getWcBindableDeclaration(target)` — sole discovery entry point that
    proxies / wrappers can implement isolated from `EventTarget`.
  - `MIN_COMPATIBLE_VERSION` (alias of `SUPPORTED_PROTOCOL_VERSION`) for
    forward-compat readers.
  - `isWcBindable()` parameter type broadened from `EventTarget` to
    `unknown` so it accepts proxies/non-EventTargets safely. Strictly
    broader, so existing call sites are unaffected.
- **`@wc-bindable/remote`** — new module and exports:
  - `buildDeclarationFingerprint`, `declarationFingerprintsEqual`, and the
    `DeclarationFingerprint` type for explicit producer/consumer
    declaration matching.
  - `DeclarationFingerprint` gains a `protocol` field so legacy producers
    that omit it continue to interoperate cleanly.

## Fixes

- **Core** — deferred-sync observer setup throw no longer leaks listeners
  (Issue C). The cleanup path now runs whether the observer setup throws
  before or after listener attachment.
- **Remote** — assorted internal-contradiction and gap fixes from the
  0.7.0 review queue (≥80 review items closed across spec / core /
  remote / docs).

## Tooling

- **`examples/stencil/components`** dep range bumped from `^0.6.0` to
  `^0.7.1` so the example resolves to the in-tree workspace instead of
  pulling a stale `0.6.1` from the registry. Example workspace only;
  not published.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.7.1 |
| `@wc-bindable/react` | 0.7.1 |
| `@wc-bindable/vue` | 0.7.1 |
| `@wc-bindable/angular` | 0.7.1 |
| `@wc-bindable/svelte` | 0.7.1 |
| `@wc-bindable/alpine` | 0.7.1 |
| `@wc-bindable/lit` | 0.7.1 |
| `@wc-bindable/marko` | 0.7.1 |
| `@wc-bindable/mithril` | 0.7.1 |
| `@wc-bindable/preact` | 0.7.1 |
| `@wc-bindable/qwik` | 0.7.1 |
| `@wc-bindable/riot` | 0.7.1 |
| `@wc-bindable/solid` | 0.7.1 |
| `@wc-bindable/stencil` | 0.7.1 |
| `@wc-bindable/vanjs` | 0.7.1 |
| `@wc-bindable/mobx` | 0.7.1 |
| `@wc-bindable/rxjs` | 0.7.1 |
| `@wc-bindable/signals` | 0.7.1 |
| `@wc-bindable/remote` | 0.7.1 |

---

# v0.7.0

Substantial pre-1.0 minor release. Tightens the core protocol contract on
five long-standing gaps identified during review (initial-sync semantics,
teardown contract, version forward-compatibility, `set` / `invoke`
ordering, name-collision behavior) and adds a new `SPEC-extensions.md`
spec document for the input/command invocation surface and the remote
wire format (Extensions 1 and 2). All 19 packages stay lockstep
on `0.7.0`.

## Behavior changes (pre-1.0 minor — review before upgrading)

These are technically observable changes from `0.6.x`. Most consumers won't
notice; a couple of edge-case integrations might.

1. **Initial sync now uses the `in` operator** instead of
   `target[name] !== undefined`. A property that is explicitly assigned
   `undefined` on the target is now delivered to `onUpdate` on first sync
   (previously skipped). Properties that the target does not declare at
   all remain silently ignored — that case is unchanged. Frameworks that
   shallow-equal compare `undefined → undefined` will re-render once
   extra in this edge case.
2. **`vanjs` / `mobx` / `rxjs` / `signals` binders default to
   `syncOn: "connect"`.** `binder.bind(el)` no longer reads pre-connect
   state if `el` is not yet in the DOM — it defers the initial-value read
   until `el` is connected (observed via `MutationObserver` on
   `document`). For already-connected elements and headless targets, the
   behavior is unchanged. The previously-required pattern of "always call
   `bind()` after `appendChild()`" is no longer necessary; either order
   works.
3. **`@wc-bindable/remote` `RemoteCoreProxy` adds a `has` trap.**
   `"name" in proxy` now returns `true` for declared properties that the
   proxy has cached a value for (previously always `false` for declared
   properties). This is what makes core's new `in`-operator initial sync
   work transparently against a remote proxy. Code that uses `in` to
   detect "is this a non-proxy property" on a `RemoteCoreProxy` should
   migrate to an explicit check.
4. **`isWcBindable()` now accepts `version >= 1`** instead of
   `version === 1`. v1 adapters will accept declarations from future v2+
   components (per the new forward-compatibility policy: breaking
   changes require a new `protocol` identifier, not a version bump).
   Acceptance is strictly broader, so existing code is unaffected.

## Spec changes

- **SPEC.md** restructured:
  - Teardown contract is now normative — `bind()` MUST return a function
    that removes every listener and observer it installed, including the
    no-op return for non-bindable targets.
  - Initial-value synchronization mandates the `in` operator and explains
    why the previous `!== undefined` gate is insufficient.
  - Versioning section defines the forward-compatibility policy (`version
    >= N` accept, additive-only bumps, new `protocol` identifier required
    for breaks).
  - Property / input / command descriptors gain `name` uniqueness rules,
    explicit "ignore unknown fields" tolerance, and shared-event allowance
    documentation.
  - **Discovery Contract** section codifies that `target.constructor.wcBindable`
    is the sole discovery path and that proxies/wrappers MUST expose an
    equivalent isolated `constructor.wcBindable`.
  - **Trust Boundaries** section documents that `getter` runs on the
    consumer side and cannot cross a trust boundary as code.
  - **Event detail vs Property Read** documents that the event payload is
    authoritative when it diverges from a property re-read.
  - Reference implementation guards `HTMLElement` / `document` /
    `MutationObserver` with `typeof` so the code runs unmodified in
    Node / Deno / Workers.

- **SPEC-extensions.md** (new) extracts the optional input/command
  invocation contract from core:
  - `set` / `setWithAck` / `invoke` semantics, including explicit
    at-most-once / no-at-least-once rationale (non-idempotent inputs).
  - **Call-order preservation**: proxies MUST preserve caller order onto
    a single logical channel; wire-level ordering is the transport's
    responsibility (WebSocket inherits TCP order, so the documented
    `set` → `await invoke` pattern is safe on it).
  - `attribute` / `async` are declarative hints — core does not interpret
    them.
  - Initial-sync `undefined`-enumeration on the wire is explicitly tied
    to core's `in`-operator semantics.

## Added

- **`bind(target, onUpdate, options?)`** accepts a `BindOptions` third
  argument with `syncOn: "call" | "connect"`. `"call"` (default) is
  backward-compatible; `"connect"` defers the initial-value read for
  unconnected `HTMLElement`s.
- **`UnbindFn`** and **`SUPPORTED_PROTOCOL_VERSION`** are now exported
  from `@wc-bindable/core`.
- **Shadow DOM limitation** for `syncOn: "connect"` is documented in
  both SPEC.md and the `BindOptions` JSDoc — `MutationObserver` does not
  traverse shadow roots, so ref-owning adapters SHOULD use their own
  framework lifecycle hook with the default `syncOn: "call"`.

## Tooling

- **`.gitattributes`** (`* text=auto eol=lf` + binary list) and
  **`.editorconfig`** added to lock line endings to LF across platforms
  and enforce consistent indentation / final-newline / UTF-8. Pre-existing
  files were already LF in the index; the new files prevent future
  CRLF / LF drift from contributor-side `core.autocrlf` settings.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.7.0 |
| `@wc-bindable/react` | 0.7.0 |
| `@wc-bindable/vue` | 0.7.0 |
| `@wc-bindable/angular` | 0.7.0 |
| `@wc-bindable/svelte` | 0.7.0 |
| `@wc-bindable/alpine` | 0.7.0 |
| `@wc-bindable/lit` | 0.7.0 |
| `@wc-bindable/marko` | 0.7.0 |
| `@wc-bindable/mithril` | 0.7.0 |
| `@wc-bindable/preact` | 0.7.0 |
| `@wc-bindable/qwik` | 0.7.0 |
| `@wc-bindable/riot` | 0.7.0 |
| `@wc-bindable/solid` | 0.7.0 |
| `@wc-bindable/stencil` | 0.7.0 |
| `@wc-bindable/vanjs` | 0.7.0 |
| `@wc-bindable/mobx` | 0.7.0 |
| `@wc-bindable/rxjs` | 0.7.0 |
| `@wc-bindable/signals` | 0.7.0 |
| `@wc-bindable/remote` | 0.7.0 |

---

# v0.6.1

Patch release. No source changes from v0.6.0.

## Why

The v0.6.0 npm publish completed cleanly for 17 of 19 packages, but `@wc-bindable/qwik` and `@wc-bindable/stencil` ended up in an inconsistent state on the registry: their `0.6.0` tarballs were uploaded, but the package metadata index was missing (`npm view` returned 404 while `registry.npmjs.org/<pkg>/0.6.0` returned 200). npm permanently reserves a version slot once a tarball lands, so `0.6.0` cannot be re-published for those two scopes.

To restore lockstep alignment across the family, **all 19 packages were re-cut at `0.6.1`**.

## Notes

- `^0.6.0` dep ranges in adapters already accept `0.6.1` (npm caret rule for `0.x.y` with `x > 0`), so inter-package specifiers were left untouched.
- The v0.6.0 git tag remains in place, but users should install `0.6.1` or newer.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.6.1 |
| `@wc-bindable/react` | 0.6.1 |
| `@wc-bindable/vue` | 0.6.1 |
| `@wc-bindable/angular` | 0.6.1 |
| `@wc-bindable/svelte` | 0.6.1 |
| `@wc-bindable/alpine` | 0.6.1 |
| `@wc-bindable/lit` | 0.6.1 |
| `@wc-bindable/marko` | 0.6.1 |
| `@wc-bindable/mithril` | 0.6.1 |
| `@wc-bindable/preact` | 0.6.1 |
| `@wc-bindable/qwik` | 0.6.1 |
| `@wc-bindable/riot` | 0.6.1 |
| `@wc-bindable/solid` | 0.6.1 |
| `@wc-bindable/stencil` | 0.6.1 |
| `@wc-bindable/vanjs` | 0.6.1 |
| `@wc-bindable/mobx` | 0.6.1 |
| `@wc-bindable/rxjs` | 0.6.1 |
| `@wc-bindable/signals` | 0.6.1 |
| `@wc-bindable/remote` | 0.6.1 |

---

# v0.6.0

Substantial minor release. Adds **10 new adapter packages**, bringing the family to 19 total. Existing adapters from v0.5.0 are unchanged at the API level — no source-level migration is required.

> **Publish note:** v0.6.0 only made it cleanly to 17 of 19 packages on npm. See [v0.6.1](#v061) for the fix. Users should install `0.6.1` or newer.

## New Framework Adapters

- **Lit** (`@wc-bindable/lit`) — `WcBindableController` (Lit ReactiveController integration)
- **Marko** (`@wc-bindable/marko`) — `wcBindable()` helper, supports both Marko 5 (class components) and Marko 6 (Tags API via `<lifecycle>`)
- **Mithril.js** (`@wc-bindable/mithril`) — `createWcBindable()` with `oncreate` / `onremove` hooks; hooks must attach to the bindable element vnode directly
- **Qwik** (`@wc-bindable/qwik`) — `useWcBindable()`. Qwik 1.x via the main export; Qwik 2.x via the experimental `/v2` export
- **Riot.js** (`@wc-bindable/riot`) — `createWcBindable()` with `{ update }` callback to trigger re-renders; bind from `onMounted` with `this.$("my-input")`
- **Stencil** (`@wc-bindable/stencil`) — `WcBindableController` (Stencil custom-element controller)
- **VanJS** (`@wc-bindable/vanjs`) — `createWcBindable()` exposes `binder.states.<name>` (one `van.state` per declared property). `bind()` should be deferred with `queueMicrotask` after `van.add()` so initial-sync sees post-connect values

## New Non-Framework Reactivity Adapters

- **MobX** (`@wc-bindable/mobx`) — `createWcBindable()` exposes `binder.state.<name>`, backed by a single `observable.object`. Writes are wrapped in `runInAction`; lazy keys are added with `set()`.
  - **Design note**: state is created with `{ deep: false }` so MobX does *not* deep-enhance assigned arrays or plain objects. This preserves the wc-bindable contract that property values are passed as-is (`state.items === emittedArray` holds for any value the component dispatches). The trade-off — mutating a nested array/object in place will not trigger reactions — matches the protocol's intent: components publish whole values, consumers don't mutate them.
- **RxJS** (`@wc-bindable/rxjs`) — `createWcBindable()` exposes `binder.subjects.<name>` (one `BehaviorSubject` per declared property), subscribable with standard RxJS operators.
- **TC39 Signals** (`@wc-bindable/signals`) — `createWcBindable()` exposes `binder.signals.<name>` (one `Signal.State` per declared property) via `signal-polyfill`. Observe by wrapping reads in `Signal.Computed` and attaching `Signal.subtle.Watcher`.

## Documentation

- `README.md` Packages table and Quick-start snippets reorganized into a consistent tier order:
  1. Vanilla / `@wc-bindable/core`
  2. Major frameworks by share: React → Vue.js → Angular → Svelte
  3. Other frameworks alphabetically: Alpine.js → Lit → Marko → Mithril.js → Preact → Qwik → Riot.js → SolidJS → Stencil → VanJS
  4. Non-framework reactivity libs alphabetically: MobX → RxJS → TC39 Signals
  5. `@wc-bindable/remote`
- `examples/index.html` rows reordered to match the same tier order.
- Framework display names normalized to their official forms: `Vue` → `Vue.js`, `Mithril` → `Mithril.js`, `Solid` → `SolidJS`.
- Quick-start snippets added for the 7 packages that previously had only a Packages-table entry: Marko, Mithril.js, Riot.js, VanJS, TC39 Signals, MobX, RxJS.

## Tooling

- `CLAUDE.md` notes that `npm install` now requires `--legacy-peer-deps`. `@qwik.dev/core@2.0.0-beta.35` declares a peer of `vitest@">=2 <4"` but the workspace runs `vitest@^4`. The conflict is benign for the test suite, but plain `npm install` ERESOLVE-fails without the flag.

## Compatibility

- Existing v0.5.0 adapters (`@wc-bindable/core`, `react`, `vue`, `svelte`, `angular`, `solid`, `preact`, `alpine`, `remote`) are unchanged at the API level. No code changes required for v0.5.0 → v0.6.x migration.
- All packages stay on the lockstep version line.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.6.0 |
| `@wc-bindable/react` | 0.6.0 |
| `@wc-bindable/vue` | 0.6.0 |
| `@wc-bindable/angular` | 0.6.0 |
| `@wc-bindable/svelte` | 0.6.0 |
| `@wc-bindable/alpine` | 0.6.0 |
| `@wc-bindable/lit` | 0.6.0 (new) |
| `@wc-bindable/marko` | 0.6.0 (new) |
| `@wc-bindable/mithril` | 0.6.0 (new) |
| `@wc-bindable/preact` | 0.6.0 |
| `@wc-bindable/qwik` | 0.6.0 (new) |
| `@wc-bindable/riot` | 0.6.0 (new) |
| `@wc-bindable/solid` | 0.6.0 |
| `@wc-bindable/stencil` | 0.6.0 (new) |
| `@wc-bindable/vanjs` | 0.6.0 (new) |
| `@wc-bindable/mobx` | 0.6.0 (new) |
| `@wc-bindable/rxjs` | 0.6.0 (new) |
| `@wc-bindable/signals` | 0.6.0 (new) |
| `@wc-bindable/remote` | 0.6.0 |

---

# v0.5.0

## `@wc-bindable/remote` — API additions

- **Acknowledged delivery**: new `setWithAck()` / `setWithAckOptions()` on `RemoteCoreProxy` for input writes that need server-side validation feedback. The fire-and-forget `set()` is unchanged. Servers advertise support via `capabilities.setAck` in the initial sync response; legacy servers without that capability cause `setWithAck` calls to reject cleanly instead of hanging.
- **Cancellation and timeouts**: `invokeWithOptions()` accepts `AbortSignal` and `timeoutMs`. `invoke()` and `setWithAck()` apply a default 30s client-side timeout (`timeoutMs: 0` disables it). The legacy `invokeWithOptions(name, options, ...args)` overload is **deprecated** in favor of the explicit `invokeWithOptions(name, args, options)` form, and scheduled for removal in v1.0.
- **Opt-in back-pressure**:
  - `createRemoteCoreProxy(decl, transport, { maxPendingInvocations })` — bound the in-flight `setWithAck`/`invoke` map.
  - `new WebSocketClientTransport(ws, { maxPreOpenQueue })` — bound the pre-open send buffer.
  - `new RemoteShellProxy(core, transport, { maxSyncUpdateBuffer })` — warn when sync-time getter side-effects flood the update buffer.
  - All defaults remain `Infinity` for backward compatibility.
- **Pluggable logger**: every remote class accepts `{ logger }`, and `Logger` / `consoleLogger` are exported so structured loggers (pino, winston, bunyan, …) can replace the default `console.warn` / `console.error` routing.
- **Sync robustness**: getter failures during the initial sync are reported via `getterFailures[]` so the client preserves its cached value instead of reverting to `undefined`. Properties whose getter returns `undefined` are explicitly enumerated in `undefinedProperties[]` so reset events fire correctly even on the very first sync. Older servers that omit either field continue to interoperate.

## Documentation

- Removed legacy HAWC references from README, the examples landing page, and `@wc-bindable/remote`'s README. RELEASE_NOTES retains historical mentions intact.
- Added `CLAUDE.md` describing the monorepo structure, the protocol contract, remote-package invariants, and test environment quirks for AI coding assistants.
- Added `.claude/skills/release.md` codifying the lockstep release procedure.

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.5.0 |
| `@wc-bindable/react` | 0.5.0 |
| `@wc-bindable/vue` | 0.5.0 |
| `@wc-bindable/svelte` | 0.5.0 |
| `@wc-bindable/angular` | 0.5.0 |
| `@wc-bindable/solid` | 0.5.0 |
| `@wc-bindable/preact` | 0.5.0 |
| `@wc-bindable/alpine` | 0.5.0 |
| `@wc-bindable/remote` | 0.5.0 |

---

# v0.4.0

## New Package

- **Remote** (`@wc-bindable/remote`) — Splits the HAWC Core/Shell boundary across a network. The server runs the real Core via `RemoteShellProxy`; the client gets a proxy `EventTarget` via `RemoteCoreProxy` that works transparently with `bind()` and all framework adapters.
  - `WebSocketClientTransport` / `WebSocketServerTransport` — Built-in WebSocket transport (browsers, Node.js, Deno, Bun)
  - Pluggable transport interface — Any FIFO channel (MessagePort, BroadcastChannel, WebTransport, etc.)
  - `set()` / `setWithAck()` — Fire-and-forget or acknowledged input setting
  - `invoke()` / `invokeWithOptions()` — Remote command invocation with timeout and AbortSignal support
  - `reconnect()` — Reattach transport after disconnect without losing `bind()` subscribers
  - Sync protocol — Atomic initial state snapshot with getter failure reporting
  - Error serialization — Server errors reconstructed on client with stack traces preserved

## Documentation

- **README**: Added `@wc-bindable/remote` to package table and Remote usage section
- **HAWC article**: Added "Remote: Core/Shell Separation Over the Network" section covering the network boundary as the third axis alongside runtime and framework boundaries

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.4.0 |
| `@wc-bindable/react` | 0.4.0 |
| `@wc-bindable/vue` | 0.4.0 |
| `@wc-bindable/svelte` | 0.4.0 |
| `@wc-bindable/angular` | 0.4.0 |
| `@wc-bindable/solid` | 0.4.0 |
| `@wc-bindable/preact` | 0.4.0 |
| `@wc-bindable/alpine` | 0.4.0 |
| `@wc-bindable/remote` | 0.4.0 (new) |

---

# v0.3.0

## New Framework Adapters

- **Preact** (`@wc-bindable/preact`) — `useWcBindable` hook, same API as React adapter
- **Alpine.js** (`@wc-bindable/alpine`) — `x-wc-bindable` directive plugin, binds properties directly into `x-data`

## Improvements

- **Callback ref pattern**: Switched React and Preact adapters from `useRef` to callback ref, fixing edge cases where element swaps in conditional rendering were not detected
- **Vue type fix**: Resolved build errors with `reactive()` type casting

## Examples — Full Framework Coverage

All 8 frameworks now have complete examples across 3 demo components (Counter, Fetch, Lit Todo):

| Framework | Counter | Fetch | Lit Todo |
|-----------|---------|-------|----------|
| Vanilla JS | o | o | o |
| React | o | o | o |
| Angular | o | o | o |
| Vue.js | o | o | o |
| Svelte | o | o | o |
| Alpine.js | o | o | o |
| Preact | o | o | o |
| SolidJS | o | o | o |

- Each example page includes a **Source Code** viewer showing the framework-specific binding code
- Examples index page organized as a framework x sample matrix table

## Node.js Support

- Added `examples/node/fetch/` — `MyFetchCore` (EventTarget) + `bind()` running in Node.js with zero DOM dependencies
- Validates HAWC Core/Shell separation: Core components are runtime-agnostic

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.3.0 |
| `@wc-bindable/react` | 0.3.0 |
| `@wc-bindable/vue` | 0.3.0 |
| `@wc-bindable/svelte` | 0.3.0 |
| `@wc-bindable/angular` | 0.3.0 |
| `@wc-bindable/solid` | 0.3.0 |
| `@wc-bindable/preact` | 0.3.0 (new) |
| `@wc-bindable/alpine` | 0.3.0 (new) |

---

# v0.2.0

## Features

- **Improved type safety**: Added generic type parameter `V` to `useWcBindable` (React / Vue) and `createWcBindable` (Solid), allowing explicit typing of bound values
- **Examples and documentation**: Added Vanilla, React, and Vue examples (Counter & Fetch), along with README usage guide and SPEC document

## Packages

| Package | Version |
|---------|---------|
| `@wc-bindable/core` | 0.2.0 |
| `@wc-bindable/react` | 0.2.0 |
| `@wc-bindable/vue` | 0.2.0 |
| `@wc-bindable/svelte` | 0.2.0 |
| `@wc-bindable/angular` | 0.2.0 |
| `@wc-bindable/solid` | 0.2.0 |
