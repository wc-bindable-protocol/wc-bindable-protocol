# wc-bindable-protocol

> **Authoritative scope of this document.** README explains the protocol's concept, the one-snippet end-to-end use, the package layout, and entry points to the rest of the docs. **Normative rules live in [SPEC.md](SPEC.md) (core protocol) and [SPEC-extensions.md](SPEC-extensions.md) (input/command invocation + wire format).** Runnable conformance vectors live in [CONFORMANCE.md](CONFORMANCE.md). Where README disagrees with SPEC.md or SPEC-extensions.md, those are authoritative.

**wc-bindable lets a component publish "these properties can be observed, and these events mean they changed" in one standard place** — and any reactivity system reads that same place to wire up bindings without per-component glue.

The minimal, framework-agnostic protocol works for any **EventTarget-compatible bind target**: a Web Component, a headless `EventTarget` core running in Node, Deno or a Worker, or a relay or remote proxy that has `addEventListener` and `removeEventListener` without extending `EventTarget` ([SPEC.md § Role model](SPEC.md#role-model--producer-target-vs-consumer-side-bind-target)). The same **declared interface** can be adapted to React, Vue, Svelte, Lit, plain `bind()` calls, and across-the-wire proxying. A remote proxy declares the same property, input and command names as the original, with event names of its own: its declaration is *observation-equivalent*, not a copy.

The **core protocol has zero `npm` runtime dependencies** — it runs on the platform's standard event-handling primitives (`addEventListener` / `removeEventListener` on the consumer side, `dispatchEvent` + `CustomEvent` on the producer side, plus `static` class fields for the declaration). Framework adapters depend only on their target framework (`@wc-bindable/react` on React, etc.); they do not pull in other frameworks. The one disclosure worth flagging: `@wc-bindable/signals` peer-depends on **[`signal-polyfill`](https://github.com/proposal-signals/signal-polyfill)**, which is a polyfill for the TC39 Signals proposal rather than a target framework the consumer already has — until the proposal ships natively the polyfill is the runtime, and it is the only non-framework runtime peer dep across the adapter set.

## The whole protocol in one snippet

The simplest possible end-to-end use, with no framework adapter at all:

```javascript
// 1. Component side — declare what's bindable and dispatch on change.
class MyInput extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "my-input:value-changed" }],
  };
  set value(v) {
    this._value = v;
    this.dispatchEvent(new CustomEvent("my-input:value-changed", { detail: v }));
  }
  get value() { return this._value; }
}
customElements.define("my-input", MyInput);

// 2. Consumer side — instantiate, attach, bind.
import { bind } from "@wc-bindable/core";

const el = new MyInput();
el.value = "hello";              // optional initial state
document.body.appendChild(el);   // optional in this snippet — MyInput has no connectedCallback. Default syncOn: "call" works on detached elements. Kept here only because real Web Components typically use connectedCallback to set up state that initial sync should observe.

const unbind = bind(el, (name, value) => {
  console.log(`${name} =`, value); // fires for the initial value and every change
});

el.value = "world"; // triggers a second log line: `value = world`
// later: unbind();
```

The console output is two lines: `value = hello` (the initial-sync read) followed by `value = world` (the change event). If you remove the `el.value = "hello"` line you will see `value = undefined` first — `"value" in el` is `true` because the getter is on the prototype, and the protocol delivers "the current value, even if it is `undefined`". This is by design; see [SPEC.md § Initial Value Synchronization](SPEC.md#initial-value-synchronization).

That's it. The framework adapters below (`@wc-bindable/react`, `@wc-bindable/vue`, ...) are typically small wrappers that pipe the same `(name, value)` callbacks into their framework's reactivity primitive — they add no new protocol concepts.

> **Building your own implementation? Start at [CONFORMANCE.md](CONFORMANCE.md).** Reproducible test vectors covering the easy-to-violate corners of [SPEC.md](SPEC.md) and [SPEC-extensions.md](SPEC-extensions.md) — duplicate names, empty-properties cleanup, `undefined` preservation across `CustomEvent.detail`, pre-sync `has`-trap behavior, `setWithAck` legacy interop, and more. Passing it is necessary but not sufficient for full conformance; failing any of them indicates a concrete bug the rest of this README and the spec call out in prose.
>
> **Note for third-party implementers.** The spec is authoritative, not the reference implementations. Any conformance vector they do not satisfy is listed in one place, [CONFORMANCE.md § Known divergences in the reference implementation](CONFORMANCE.md#known-divergences-in-the-reference-implementation), which CI checks against the test suite; README does not enumerate them, to avoid drift as vectors are added or fixed.

> **The "one snippet" framing is a Layer-1 conceptual demo, not a Level 2 conformance bar.** A drop-in replacement for `@wc-bindable/core` is a few hundred lines (full schema validation, name-uniqueness, MUST-NOT-throw guards, exception-safe teardown), not tens — see [SPEC.md § Discovery API](SPEC.md#discovery-api) and [§ Teardown Contract](SPEC.md#teardown-contract) for the normative rules and [SPEC.md § Conformance Levels](SPEC.md#conformance-levels) for the level boundaries.

## The protocol in three layers

If the snippet above feels small and the remote / wire-format material later feels large, that is because they live at different layers. Most consumers only ever need Layer 1.

| Layer | What it adds | When you use it | Where it lives |
|---|---|---|---|
| **1. Local observation** | `static wcBindable` declaration + `bind()` callback. Discovers reactive outputs and delivers their values. Zero runtime dependencies. | Always — this is what every framework adapter wraps. | [`@wc-bindable/core`](packages/core/), [SPEC.md](SPEC.md) |
| **2. Interface declaration** | Optional `inputs` and `commands` arrays on the same declaration. Pure metadata — no behavior at this layer, just type / doc / tooling surface. | When a tool (devtools, codegen, remote proxy, docs generator) wants to know "what can I write to / call on this component". | [SPEC.md § Schema](SPEC.md#schema) |
| **3. Remote transport profile** | `set` / `setWithAck` / `invoke` call semantics, JSON-shape wire format, declaration fingerprint, transport adapter contract. Builds on Layers 1 + 2; turns the same declaration into a network protocol. | When the Core needs to run on a different process / runtime / machine than the consumer. | [`@wc-bindable/remote`](packages/remote/), [SPEC-extensions.md](SPEC-extensions.md) |

The "zero `npm` runtime dependencies" claim refers to Layer 1, which is what `@wc-bindable/core` ships. Layers 2 and 3 are opt-in; loading them does not retroactively complicate a Layer-1-only consumer.

**You do not need `@wc-bindable/remote` to use wc-bindable with a framework.** Layer 3 is for the specific case of running the Core in a different process / runtime / machine than the consumer. The framework adapters in the [Packages](#packages) table below all operate at Layer 1 and require nothing from Layer 3.

> **Layer 3 narrows the value model.** Layer 1 (local observation) carries whatever JavaScript value the producer exposes — `Date`, `Map`, `Set`, `BigInt`, typed arrays, class instances, functions, cyclic objects, anything. Layer 2 only declares interface metadata (`inputs` / `commands`) and does not add a value transport model of its own. The remote transport profile (Layer 3) narrows **ordinary wire payloads** to **`JsonValue`** (a recursive JSON-shape type) at every wire crossing — where "ordinary wire payloads" means every value-carrying field on the wire **except** the out-of-band top-level `undefined` markers covered in the carve-out below: `Date`, `Map`, `Set`, `BigInt`, typed arrays, class instances, functions, symbols, non-finite numbers, and cyclic references are all rejected by Layer 3 validation, not silently coerced. (This exclusion set is kept in sync with [SPEC.md § Protocol Model and Assumptions → Value model](SPEC.md#protocol-model-and-assumptions); the README and SPEC enumerations cover the same set of types so the README never reads as a strictly shorter authoritative list, though the ordering and wording around them are not promised to match character-for-character.) Components that expose those shapes locally need an explicit serialization boundary (encode to plain JSON objects at the producer, decode at the consumer) before they can be used through `@wc-bindable/remote`.
>
> **`undefined` is a special case, not simply "rejected".** `JsonValue` itself cannot contain `undefined` — so `undefined` nested inside an object property, array element, command argument, or return value remains non-`JsonValue` and IS rejected by Layer 3 validation, same as `Date` / `Map` / etc. above. But a *top-level observable property* whose current value is `undefined` is a first-class wire concept and is represented out-of-band: in the initial `sync` envelope via the `undefinedProperties` list, and in subsequent `update` envelopes via an absent `value` field (a command that returns `undefined` is likewise reported by an absent `return.value`). The protocol deliberately preserves "the producer's property is currently `undefined`" across the wire — what it does not allow is `undefined` as a value buried inside a larger JSON shape. These markers flow server → client only: an input value or command argument of `undefined` is rejected before it is sent.
>
> The full algorithm and the `JsonValue` definition live in [SPEC-extensions.md § Extension 2 → Design invariants invariant 3](SPEC-extensions.md#extension-2--wire-format-remote-proxying); the out-of-band undefined-preservation rule lives in [SPEC-extensions.md § Undefined enumeration](SPEC-extensions.md#undefined-enumeration); the protocol-level model split is summarized in [SPEC.md § Protocol Model and Assumptions → Value model](SPEC.md#protocol-model-and-assumptions).

## Why?

- **Write once, use everywhere** — A Web Component that implements this protocol can be adapted to React, Vue, Svelte, Angular, Solid, and future frameworks without per-component glue. The component itself never changes; only a thin per-framework adapter ports the protocol callback into that framework's reactivity primitive.
- **No more manual wrappers** — Framework adapters automatically discover bindable properties and wire up event listeners. No per-component glue code needed.
- **Clear separation of concerns** — Component authors declare *what* is bindable; framework consumers decide *how* to bind. Neither side needs to know about the other.

## How it works

A Web Component declares bindable properties via `static wcBindable`:

```javascript
class MyInput extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "my-input:value-changed" },
    ],
    inputs: [
      { name: "value", attribute: "value" },
    ],
    commands: [
      { name: "focus" },
    ],
  };
}
```

Any framework adapter can then automatically bind to those properties — no manual wiring needed. The optional `inputs` and `commands` fields declare the component's input interface for tooling, documentation, and remote proxying — they do not create automatic two-way synchronization. The *behavioral* semantics of those fields (`set`, `invoke`, the `attribute`, `async` and `requires` hints) are defined in [SPEC-extensions.md](SPEC-extensions.md) — the core protocol itself is read-only on `properties`.

> **Behavior vs. schema validation.** Core does not execute or interpret `inputs` / `commands` — only `properties` drive `bind()`. Discovery still validates their schema; a malformed `attribute` / `async` / `requires` invalidates the declaration. Non-function `onUpdate` MUST throw `TypeError` synchronously at Level 2 — see [SPEC.md § onUpdate validity](SPEC.md#onupdate-validity). The split is intentional: core stays narrow on *runtime behavior*, but the discovery contract is *well-formedness* — which has to be complete for downstream tools (codegen, remote proxy, devtools) to trust what they see.

When the adapter binds to an element, it reads the current value of each declared property (using `name in target` so an explicitly-`undefined` value is still delivered) and then listens for subsequent change events. `bind()` returns an unbind function that removes every listener it registered; adapters re-expose this so consumers can tear down cleanly.

For DOM elements that have not yet been connected when `bind()` is called, pass `{ syncOn: "connect" }` to defer the initial read until `connectedCallback` has run. Framework adapters that bind from a mounted-element lifecycle hook (React `useEffect`, Vue `onMounted`, Angular `AfterViewInit`, etc.) do not need it, because the host already guarantees the element is attached. The imperative binders this repository ships for VanJS / MobX / RxJS / Signals do pass it internally, so callers do not have to sequence `appendChild()` and `binder.bind(el)` manually; this is a guideline rather than a spec MUST.

> **What the adapters in this repository pass.** Every adapter defers **discovery** by default — `syncOn: "define"` for the lifecycle-hook adapters, and `["define", "connect"]` for the four imperative binders, which are handed a detached element and so need both deferrals. Each adapter accepts a `syncOn` of your own if you want the historical `"call"` behavior back; see the *Late-defined elements* section in the adapter's README.

> **Prefer `syncOn: "call"` whenever the adapter can observe a mounted lifecycle.** `syncOn: "connect"` is a fallback for imperative light-DOM insertion only — it does NOT replace a proper lifecycle hook. Two reasons matter most:
>
> - **Errors from the deferred initial sync cannot be caught synchronously.** A getter throw or `onUpdate` throw during the deferred sync fires inside a `MutationObserver` microtask and surfaces as an uncaught error on the event loop (`window.onerror` / `reportError` in browsers, `process.on('uncaughtException')` in Node). There is no `try { bind(el, ...) } catch` frame the consumer can wrap to handle it. Consumers that need structured error handling MUST use `syncOn: "call"` from inside their own lifecycle hook so the throw lands on a frame they can catch.
> - **The deferred path uses a document-wide `MutationObserver`.** Shadow-root non-traversal, one observer per deferred bind, connect-then-disconnect race — full caveat list lives in [SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection).

When the element's *definition* may not have arrived yet — an import map that autoloads on first use, a CDN `<script type="module">`, a code-split route — pass `{ syncOn: "define" }` instead. Without it, `bind()` cannot tell "this target is not wc-bindable" from "this custom element has not upgraded yet": both fail discovery, both return the same no-op cleanup, and because the element reference does not change on upgrade, nothing re-runs. `"define"` waits on `customElements.whenDefined(tagName)`, re-runs discovery once, and then registers exactly as `"call"` would.

```javascript
// <my-counter> may be defined now, or in a moment, or never.
const unbind = bind(el, onUpdate, { syncOn: "define" });
```

The default is unchanged, so this only affects calls that opt in. If the declaration is already readable, `"define"` is indistinguishable from `"call"` — same synchronous frame. If the target could never be a custom element (no `-` in the tag name, a headless `EventTarget`, a runtime with no `customElements`), nothing is deferred and you get today's immediate no-op. Full rules in [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition).

`"define"` and `"connect"` answer different questions, and they compose — pass both when the element may be *neither* defined nor attached yet:

```javascript
bind(el, onUpdate, { syncOn: ["define", "connect"] });
```

That waits for the definition, then still defers the initial read until the element is connected. It is the right combination for an imperative binder handed a detached element; the binders this repository ships for VanJS / MobX / RxJS / Signals use it. Order in the array does not matter, `"call"` inside an array is inert, and unrecognized entries are ignored the same way an unrecognized bare string is.

> **`"define"` does not address the input side.** A property assigned to an element *before* upgrade becomes an own property that shadows the accessor the upgrade installs, so the component's setter never runs. That is the element author's problem to solve (conventionally, by re-applying own properties from `connectedCallback`); no `syncOn` value changes it.

| Situation | Recommended `syncOn` |
|---|---|
| React / Vue / Lit / Stencil / Angular — adapter binds from a lifecycle hook | `"call"` |
| Imperative construction followed by `appendChild()` into light DOM | `"connect"` |
| The element's definition may load after the binding code runs (import maps, CDN, code splitting) | `"define"` |
| Imperative construction where the definition may also load late | `["define", "connect"]` |
| Element may be appended into a shadow root | `"call"` from the host's own `connectedCallback` (document-level `MutationObserver` does not traverse shadow roots) |
| Bulk-binding many deferred elements at once | Audit first — each `"connect"` bind installs its own document-wide `MutationObserver`, and each `"define"` bind holds a pending `whenDefined()` promise until the tag is defined |
| Headless `EventTarget` / remote proxy / test double | `"call"` (both deferred-path gates silently fall back to `"call"` here anyway) |

### Runtime note

`@wc-bindable/core` ships **zero `npm` runtime dependencies**. The default `bind(target, onUpdate)` path uses only `static` class fields and standard `addEventListener` / `removeEventListener` calls, so it works unchanged in browsers, Node, Deno, and Cloudflare Workers. The optional `{ syncOn: "connect" }` path additionally touches three DOM globals — `HTMLElement`, `document`, `MutationObserver` — and `{ syncOn: "define" }` touches a fourth, `customElements` — all through `typeof` guards; in non-browser runtimes where these are undefined, both paths silently degrade to the synchronous `"call"` behavior. The package-manifest no-dependency posture is unaffected either way.

### Security at-a-glance

> **`getter` is executable JavaScript.** A `wcBindable` declaration's optional `getter` field is an arbitrary function that runs in the consumer's JS context on every dispatched event. Bind only to components you intentionally loaded and trust. Remote transports do NOT send `getter` over the wire — it runs on the trusted side and only the extracted value crosses the network. Full treatment in [§ Security model](#security-model) below.

## Non-goals

This protocol intentionally does **not** cover:

- **Automatic two-way synchronization** — The protocol can describe both outputs (`properties`) and inputs (`inputs`, `commands`), but it does not implement automatic synchronization between component and framework state. Setting input properties and invoking commands are always explicit actions by the consumer.
- **Form integration** — Integration with form libraries or `FormData` is outside the scope.
- **SSR / hydration** — The protocol operates at the DOM level and does not address server-side rendering or hydration strategies.
- **Application-level schema enforcement** — The core protocol passes property values to consumers as-is; it does not type-check or business-validate them. Type checking is the consumer's responsibility. (Transport-level extensions DO validate transport-shape: `@wc-bindable/remote` enforces JSON-serializability of every payload before it crosses the wire, see [SPEC-extensions.md § Extension 2](SPEC-extensions.md#extension-2--wire-format-remote-proxying). That is wire-shape validation, not application validation — the value's *application* meaning still passes through unexamined.)

## Packages

Every package below is published on npm at the same lockstep version, and each has its own test suite that runs as part of the workspace `npm test`. Until 1.0 every package is pre-1.0: its API is stable within a `0.x.y` line, per the [release notes](RELEASE_NOTES.md). They reach 1.0 together, and the **Stability** column says what each is released as then. The release candidate of 1.0 is on the dist-tag `next`: `npm install @wc-bindable/core@next` installs it, and the [release notes](RELEASE_NOTES.md) say what it is for. To upgrade from 0.x, follow [MIGRATION.md](MIGRATION.md): it says what to change, with an example before and after each change that needs code. *Stable* means the package's public API and behavior change only in a new major version; *experimental* means that part may still change in a minor one. For the specification itself, see [SPEC-extensions.md § Stability at 1.0](SPEC-extensions.md#stability-at-10).

| Package | Description | Stability |
|---|---|---|
| [@wc-bindable/core](packages/core/) | Protocol type definitions, `bind()` utility, `getWcBindableDeclaration()` and `isWcBindable()` discovery primitives | Stable |
| [@wc-bindable/react](packages/react/) | React hook — `useWcBindable()` | Stable |
| [@wc-bindable/vue](packages/vue/) | Vue.js composable — `useWcBindable()` | Stable |
| [@wc-bindable/angular](packages/angular/) | Angular directive — `wcBindable` | Stable |
| [@wc-bindable/svelte](packages/svelte/) | Svelte action — `use:wcBindable` | Stable |
| [@wc-bindable/alpine](packages/alpine/) | Alpine.js plugin — `x-wc-bindable` directive | Stable |
| [@wc-bindable/lit](packages/lit/) | Lit ReactiveController — `WcBindableController` | Stable |
| [@wc-bindable/marko](packages/marko/) | Marko helper — `wcBindable()` (Marko 5 + 6) | Stable |
| [@wc-bindable/mithril](packages/mithril/) | Mithril.js helper — `wcBindable()` / `createWcBindable()` | Stable |
| [@wc-bindable/preact](packages/preact/) | Preact hook — `useWcBindable()` | Stable |
| [@wc-bindable/qwik](packages/qwik/) | Qwik composable — `useWcBindable()` (Qwik 1.x; Qwik 2.x via `/v2`, experimental) | Stable; the `/v2` entry point is experimental |
| [@wc-bindable/riot](packages/riot/) | Riot.js helper — `wcBindable()` / `createWcBindable()` | Stable |
| [@wc-bindable/solid](packages/solid/) | SolidJS primitive — `createWcBindable()` / `wcBindableRef()` / `use:wcBindable` | Stable |
| [@wc-bindable/stencil](packages/stencil/) | Stencil controller — `WcBindableController` | Stable |
| [@wc-bindable/vanjs](packages/vanjs/) | VanJS helper — `wcBindable()` / `createWcBindable()` | Stable |
| [@wc-bindable/mobx](packages/mobx/) | MobX helper — `wcBindable()` / `createWcBindable()` | Stable |
| [@wc-bindable/rxjs](packages/rxjs/) | RxJS helper — `wcBindable()` / `createWcBindable()` (one `BehaviorSubject` per property) | Stable |
| [@wc-bindable/signals](packages/signals/) | TC39 Signals (`signal-polyfill`) helper — `wcBindable()` / `createWcBindable()` | Stable |
| [@wc-bindable/composite](packages/composite/) | Composition profile — expose many wc-bindable targets as one, with headless, declarative custom-element, and Lit authoring APIs | Stable. Implements tiers T1 and T2 of the profile; T3 is not implemented |
| [@wc-bindable/remote](packages/remote/) | Remote proxy — connect Core and Shell over a network via WebSocket or custom transport | Stable |

## Supported environments

What the packages are released for, and what CI runs to keep it true.

| | Supported | Tested in CI |
|---|---|---|
| Node.js | 22 and later (`engines`) | 22, 24 and 26: the unit tests and the build |
| Browsers | Any browser with ES2020 and custom elements | Current Chromium, Firefox and WebKit: the browser suites of `core`, `remote`, `composite`, `alpine`, and every other adapter on an element defined after it has mounted |
| TypeScript | 5.0 and later | 5.0.4 and 7.0.2: a consumer of the published types of `core`, `remote` and `composite`. The packages are built with 5.9. An adapter's types also need what its framework's types need |
| Frameworks | From the version in the table below | The lowest version, with each adapter's unit tests; the version in the lockfile, with everything; and a major that is newer than the lockfile's, with the unit tests and in a browser |

<!-- supported-frameworks:start -->
| Package | Framework | Lowest supported | Newest tested |
|---|---|---|---|
| `@wc-bindable/alpine` | `alpinejs` | 3.11.0 | 3.15.8 |
| `@wc-bindable/angular` | `@angular/core` | 17.0.0 | 22.3.2 |
| `@wc-bindable/composite` | `lit` | 2.0.0 | 3.3.2 |
| `@wc-bindable/lit` | `lit` | 2.0.0 | 3.3.2 |
| `@wc-bindable/marko` | `marko` | 5.0.0 | 6.5.4 |
| `@wc-bindable/mithril` | `mithril` | 2.0.1 | 2.3.8 |
| `@wc-bindable/mobx` | `mobx` | 6.0.0 | 7.1.8 |
| `@wc-bindable/preact` | `preact` | 10.5.0 | 11.2.0 |
| `@wc-bindable/qwik` | `@builder.io/qwik` | 1.0.0 | 1.19.2 |
| `@wc-bindable/react` | `react` | 18.0.0 | 19.2.4 |
| `@wc-bindable/riot` | `riot` | 9.0.0 | 10.1.4 |
| `@wc-bindable/rxjs` | `rxjs` | 7.0.0 | 7.8.2 |
| `@wc-bindable/signals` | `signal-polyfill` | 0.2.0 | 0.2.2 |
| `@wc-bindable/solid` | `solid-js` | 1.0.0 | 2.0.4 |
| `@wc-bindable/stencil` | `@stencil/core` | 3.0.0 | 4.43.4 |
| `@wc-bindable/svelte` | `svelte` | 4.0.0 | 5.53.7 |
| `@wc-bindable/vanjs` | `vanjs-core` | 1.5.0 | 1.6.0 |
| `@wc-bindable/vue` | `vue` | 3.2.13 | 3.5.29 |
<!-- supported-frameworks:end -->

A peer range has no upper bound. A new major version of a framework is expected to work. It is added to the table once it is tested, and no release is made while one is out that is not. The Angular adapter is also built into a real application at both ends of its range. `@wc-bindable/qwik/v2` (experimental) pins one beta of `@qwik.dev/core` and is not in the table.

The packages run in a browser, and `engines` is about the Node.js they are tested and built on, which is also where `@wc-bindable/remote` runs a server.

## Quick start

```bash
# Install core + your framework adapter
npm install @wc-bindable/core @wc-bindable/react
```

### Vanilla (`@wc-bindable/core` alone)

For a target you already hold a reference to, call `bind()` directly — every adapter below is a thin wrapper around this same primitive:

```ts
import { bind } from "@wc-bindable/core";

const el = document.querySelector("my-input");
const unbind = bind(el, (name, value) => {
  // fires once for every declared property's initial value, then once per change event
  console.log(`${name} =`, value);
});

// later, when the view is torn down:
unbind();
```

### React

`<my-input>` is the element from the snippet above. It does not have to be defined before this component renders: the adapter binds when the definition arrives.

```tsx
import { useWcBindable } from "@wc-bindable/react";

function App() {
  const [ref, values] = useWcBindable<HTMLElement, { value: string }>({ value: "" });
  return (
    <>
      <my-input ref={ref} />
      <p>{values.value}</p>
    </>
  );
}
```

### Other framework adapters

Every other adapter follows the same pattern (`useWcBindable` / `createWcBindable` / `WcBindableController` / `use:wcBindable` — exact name varies). The detailed snippet for each lives in its own README; click through for the idiomatic call shape.

| Adapter | Quick reference |
|---|---|
| [@wc-bindable/vue](packages/vue/README.md) | `useWcBindable()` composable returning `{ ref, values }` |
| [@wc-bindable/angular](packages/angular/README.md) | `wcBindable` directive emitting `(wcBindableChange)` |
| [@wc-bindable/svelte](packages/svelte/README.md) | `use:wcBindable={{ onUpdate }}` action |
| [@wc-bindable/preact](packages/preact/README.md) | `useWcBindable()` hook (React-shaped) |
| [@wc-bindable/solid](packages/solid/README.md) | `createWcBindable()` returning `[values, directive]`, for Solid 1 and 2 |
| [@wc-bindable/lit](packages/lit/README.md) | `WcBindableController` (Lit ReactiveController) |
| [@wc-bindable/stencil](packages/stencil/README.md) | `WcBindableController` (Stencil controller) |
| [@wc-bindable/alpine](packages/alpine/README.md) | `x-wc-bindable` directive (Alpine plugin) |
| [@wc-bindable/marko](packages/marko/README.md) | `wcBindable()` helper (Marko 5 + 6) |
| [@wc-bindable/mithril](packages/mithril/README.md) | `createWcBindable()` with `oncreate` / `onremove` |
| [@wc-bindable/qwik](packages/qwik/README.md) | `useWcBindable()` (Qwik 1.x; Qwik 2.x via `/v2`, experimental) |
| [@wc-bindable/riot](packages/riot/README.md) | `createWcBindable()` with `{ update }` callback |
| [@wc-bindable/vanjs](packages/vanjs/README.md) | `createWcBindable()` exposing `binder.states.<name>` |
| [@wc-bindable/mobx](packages/mobx/README.md) | `createWcBindable()` exposing `binder.state.<name>` (one observable) |
| [@wc-bindable/rxjs](packages/rxjs/README.md) | `createWcBindable()` exposing `binder.subjects.<name>` (BehaviorSubject per property) |
| [@wc-bindable/signals](packages/signals/README.md) | `createWcBindable()` exposing `binder.signals.<name>` (TC39 Signals via `signal-polyfill`) |

### What every adapter does, and where they differ

Every adapter does the same three things, and that is the contract a 1.0 adapter keeps:

1. It calls `bind()` from `@wc-bindable/core` on the element, by default with a `syncOn` that includes `"define"`, so an element whose definition arrives later still binds.
2. It hands every update to the framework in the framework's own idiom.
3. It unbinds when the framework tears the binding down.

What the idiom is differs, on purpose. An adapter is a few dozen lines that fit one framework; giving all of them the same three features would mean inventing APIs that their frameworks do not have a place for.

| Adapter | The latest value of each property, as state | Every update, as a call | The bound element |
|---|---|---|---|
| React, Preact | `values`, second item of `useWcBindable()` | `onUpdate` option | third item of `useWcBindable()` |
| Vue | `values` (reactive) | `onUpdate` option | `ref.value` |
| Qwik | `values` (store) | — | `ref.value` |
| Solid | `values()` from `createWcBindable()` | `wcBindableRef()` with a callback, or the `wcBindable` directive in Solid 1 | your own `ref` |
| Lit, Stencil | `controller.values` | — | the target you gave the controller |
| Alpine | written into `x-data` | — | `$el` |
| Mithril, Riot | `values` from `createWcBindable()` | `wcBindable(el, onUpdate)` | the element you pass |
| MobX, RxJS, TC39 Signals, VanJS | `state` / `subjects` / `signals` / `states` from `createWcBindable()` | `wcBindable(el, onUpdate)` | the element you pass |
| Angular | — | `(wcBindableChange)` output | a template reference variable |
| Svelte | — | `onUpdate` in `use:wcBindable` | `bind:this` |
| Marko | — | `wcBindable(el, onUpdate)` | the element you pass |

Two things follow from the table.

- **State keeps the latest value; a call sees every update.** Two events in a row, or the same value twice, can reach a render as one change. An output whose events are occurrences — a message, a completed request — wants the call. Where an adapter has no call column, use `bind()` from core for such an output.
- **Where an adapter has no state column, you keep the state**, in the framework's usual way, from the call.

Calling a command or assigning an input is not the adapter's job in any of them: it is done on the element (see [Non-goals](#non-goals)).

## Examples

The `examples/` directory contains working demos that verify the protocol across environments:

| Example | Description |
|---|---|
| [Vanilla — Counter](examples/vanilla/counter/) | Basic counter using `bind()` directly |
| [Vanilla — Fetch](examples/vanilla/fetch/) | Headless `<my-fetch>` component with async state |
| [React — Counter](examples/react/counter/) | Counter bound via `useWcBindable` hook |
| [React — Fetch](examples/react/fetch/) | Fetch bound via `useWcBindable` hook |
| [Vue — Counter](examples/vue/counter/) | Counter bound via `useWcBindable` composable |
| [Vue — Fetch](examples/vue/fetch/) | Fetch bound via `useWcBindable` composable |

Every other adapter has the same demos under `examples/<framework>/` — a counter, a fetch and a Lit to-do list — and `examples/index.html` links them all. `examples/node/` runs a Core without a browser.

### Running the examples

```bash
npm run examples
```

Open `http://localhost:5173` to see the example index.

### Web Components as invisible service layers

> Terminology note: this section talks about DOM-mounted Web Components that have no visual surface (e.g. `<my-fetch>`). It is **not** the same as the "headless target" concept in SPEC.md, which refers to plain `EventTarget` subclasses that run with no DOM at all (Node / Deno / Workers). Both patterns benefit from the protocol; they differ in whether the target is in the document tree.

The `<my-fetch>` example demonstrates using Web Components as **invisible service layers** — not UI widgets. The component handles HTTP requests internally and exposes `value`, `loading`, `error`, and `status` via the protocol. Framework code contains zero async logic:

```tsx
// React — no fetch(), no async/await, no loading state management
import type { MyFetchValues } from "./my-fetch/types.js";
const [ref, values] = useWcBindable<HTMLElement, MyFetchValues>();
// values.loading, values.value, values.error — all reactive
```

## Security model

wc-bindable assumes the target you bind to is **trusted code you intentionally loaded**. A custom-element `getter` is an arbitrary function executed in the consumer's JavaScript context on every event — do not bind to components whose `getter` implementations you did not vet.

**Treat a `static wcBindable` declaration like executable component code, not like inert metadata.** Because the `getter` field is a function, a wc-bindable declaration is fundamentally different from a JSON or schema artifact — loading a component from an untrusted source loads a function-valued field that will run with consumer-context privileges on every dispatched event. Threat models that allow "just serialized metadata" but disallow "third-party code" need to treat declarations as the latter.

**Discovery itself touches the target.** Even reading `target.constructor.wcBindable` to discover a declaration goes through JavaScript property access, which means a hostile target may expose `constructor`, `wcBindable`, or any descriptor field through `Proxy` traps or accessor properties that have side effects on read. The core's `getWcBindableDeclaration()` helper wraps its **entire validation body** in a single `try / catch` so a throw from any access during validation funnels to a clean `return undefined`, and each Schema-typed field is snapshotted into a local *once* within a given validator function so the uniqueness gate cannot fall out of step with the type checks that share it. **This snapshotting does NOT extend across the validator → `bind()` pipeline:** `bind()` re-reads `prop.name`, `prop.event`, and `prop.getter` independently when it installs listeners and performs initial sync, so a hostile accessor that returns different values on successive reads can still present one shape to discovery and another to `bind()`. Fully closing that gap would require discovery to hand `bind()` a normalized snapshot of the declaration rather than re-walking the live target; the reference implementation does not do this because the spec's threat model assumes a trusted target. The helper cannot prevent side effects from running either. Consumers should bind only to targets they intentionally loaded; the helper's no-throw posture is a safety net for already-trusted code, not a sandbox.

For remote targets (`@wc-bindable/remote`), the proxy layer is a **protocol layer, not a security boundary**: authentication, authorization, rate limiting, and **application-level** payload validation beyond the wire-shape `JsonValue` check are the responsibility of the layer that owns the transport. (Wire-shape `JsonValue` validation is the protocol layer's MUST on both sides — see [SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants); domain validation of what each `input` / `command` accepts is what lives above that.) Do not expose a Core directly to an untrusted peer without those guardrails. `getter` functions are NEVER transported as code — they run on the trusted side and only extracted values cross the wire.

See [SPEC.md § Trust Boundaries](SPEC.md#trust-boundaries) and [packages/remote/README.md § Security model](packages/remote/README.md#security-model--trust-boundary) for the full contract.

## Advanced: extracting Core to a server

For most use cases, ignore this section — the local-binding examples above are the protocol's main path. Read on only if you want to run the Core on a server and have the client interact with it through a network transport.

The `@wc-bindable/remote` package splits the wc-bindable Core/Shell boundary across a network. The server runs the real Core; the client gets a proxy `EventTarget` that works transparently with `bind()` and every framework adapter — the consumer-side code is identical to the local case.

```typescript
// Server
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
const core = new MyFetchCore();
const shell = new RemoteShellProxy(core, new WebSocketServerTransport(socket));
```

```typescript
// Client
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { bind } from "@wc-bindable/core";

const proxy = createRemoteCoreProxy(
  MyFetchCore.wcBindable,
  new WebSocketClientTransport(new WebSocket("ws://localhost:3000")),
);

bind(proxy, (name, value) => {
  console.log(name, value); // works exactly as if Core were local
});

// `setWithAck` is the safe default whenever a later `invoke` depends on
// a prior `set` — it waits for the assignment `core.url = "/api/users"`
// to actually execute on the trusted side before resolving.
await proxy.setWithAck("url", "/api/users");
const result = await proxy.invoke("fetch");
```

Four things to keep in mind on the remote path; all four have authoritative treatments in SPEC-extensions:

- **Prefer `setWithAck` over `set` when an `invoke` depends on the prior write.** `set` is fire-and-forget (at-most-once, can be silently dropped on a transient outage); `setWithAck` waits for the JS-level assignment on the trusted side. **Security-relevant inputs (URL, HTTP method, auth state, feature flag, anything token-like) MUST use `await setWithAck()` before a dependent `invoke()`** — a silently-dropped `set("authToken", …)` followed by `invoke("savePayment")` runs the command against whatever the producer last saw, with no error on either side. The proxy's queue is FIFO but not transactional: it does NOT cancel the `invoke` when the prior `set` is lost. Full caveat: [SPEC-extensions.md § Methods](SPEC-extensions.md#methods), the `set` row.
- **`setWithAck` does NOT wait for async side effects of the setter** (database writes, downstream pipelines). If the next command depends on async work, model it as its own command. Full contract: [SPEC-extensions.md § Methods](SPEC-extensions.md#methods), the `setWithAck` row.
- **The proxy's call queue is FIFO, NOT transactional.** A later `invoke` does not auto-cancel if an earlier queued `setWithAck` ends up rejecting (e.g. the setter throws on the producer). When a command depends on a prior input assignment, `await` the assignment first — the snippet's `await proxy.setWithAck(...)` before `await proxy.invoke(...)` is the conformant pattern, not just stylistic. Full rule: [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) → "Queue ordering is not transactional".
- **Every value crossing the wire MUST be a `JsonValue`.** Encode `Date` / `Map` / `Set` / `BigInt` / class instances (including `Error`) into plain JSON objects at the application boundary before sending or returning them. Full algorithm: [SPEC-extensions.md § Extension 2 invariant 3](SPEC-extensions.md#extension-2--wire-format-remote-proxying).

For the full wire format, error envelope, back-pressure controls, transport adapter contract, and security model, see [SPEC-extensions.md](SPEC-extensions.md) and [packages/remote/README.md](packages/remote/README.md).

## Development

```bash
npm install
npm test
```

## Specification

See [SPEC.md](SPEC.md) for the full protocol specification.

## License

MIT
