# wc-bindable-protocol Conformance Test Vectors

> **Authoritative scope of this document.** CONFORMANCE.md is the **authoritative source for the runnable starter test vectors** — concrete Setup → Action → Expected → Spec-reference cases that any third-party implementation should reproduce. It is **necessary but not sufficient** for conformance: the test cases here are a curated subset of the rules defined in [SPEC.md](SPEC.md) and [SPEC-extensions.md](SPEC-extensions.md), and those documents remain authoritative on the rules themselves. Where a vector below disagrees with the linked spec section, the spec section is authoritative — file an issue against this document.

This file is a **starter set** of test vectors for implementations of `@wc-bindable/core` and/or `@wc-bindable/remote`. The list is intentionally short — it covers the rules that are easy to get wrong in ways that compile, pass naive tests, and only surface under specific runtime patterns.

**Scoping rule.** Each vector applies to one or more of the conformance claims defined in [SPEC.md § Conformance Levels](SPEC.md#conformance-levels). Implementations are expected to pass **every vector applicable to the level and role they claim** — not every vector in the file. A Level 2 core implementation should pass the core / local-observation vectors and is not obligated to pass remote / wire vectors. An Extension 2 remote consumer-side proxy should pass the consumer-side wire vectors and the local 1O bind-target vectors its proxy supports; a producer-side remote shell should pass the producer-side wire vectors and the local 1P vectors for the target it exposes. The "Applies to" column on each row identifies the claim it tests, using the facet-annotated shorthand from SPEC.md § Conformance Levels (`{1O, 2}`, `{1P, 3-producer}`, etc.).

Passing every applicable vector is **necessary but not sufficient** for full conformance; failing any indicates a concrete bug that [SPEC.md](SPEC.md) or [SPEC-extensions.md](SPEC-extensions.md) calls out in prose.

Each vector below is structured the same way: **Setup → Action → Expected → Spec reference**. The spec reference is authoritative; the vector here exists to give implementers a runnable target.

> The vector descriptions are framework-agnostic JavaScript pseudocode. Concrete TypeScript tests for the reference implementation live under [`packages/core/tests/`](packages/core/tests/) and [`packages/remote/tests/`](packages/remote/tests/); reading those gives the in-tree shape, but this file is what a third-party reimplementer reads first.
>
> **How the reference implementation tracks these vectors.** Every vector is named in the title of at least one test in this repository — `vector 23`, `AP1`, `C12` — and `node scripts/check-conformance.mjs` fails when a vector has no test, or when a test names a vector that does not exist. The vectors the reference implementation does not satisfy are listed in [§ Known divergences in the reference implementation](#known-divergences-in-the-reference-implementation); the ones that do not apply to it are in [`conformance-exceptions.json`](conformance-exceptions.json), each with a reason.

> **`sync` responses in the samples.** A consumer refuses a `sync` response that lacks the wire baseline ([SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline); vectors 10 and 36). In the samples, `...baseline` stands for the two fields every well-formed response carries: `capabilities: { setAck: true, undefinedProperties: true, getterFailures: true }` and `declarationFingerprint`, the fingerprint of the declaration the proxy under test was created with. A sample that is about one of those two fields writes it out instead.

## Summary

Conformance is **facet-based, not monolithic** — an implementation does not need to pass every vector to be conformant; it needs to pass the vectors applicable to the level + role combination it claims. The facets:

| Facet | What it means |
|---|---|
| **`{1O}`** | Consumer-side: can observe a wc-bindable target via `bind()`-equivalent semantics (the `in`-operator initial-sync rule, `syncOn` modes, teardown / exception-safety, `onUpdate` validity) |
| **`{1P}`** | Producer-side: a target that exposes a valid `static wcBindable` declaration and dispatches the declared events (the contract a component author writes against) |
| **`{2}`** | Drop-in Core JS API compatibility — exports `bind`, `getWcBindableDeclaration`, `isWcBindable` with the exact normative signatures. The three exports are observer-side surfaces, so `{2}` implies `{1O}`. If the same implementation also ships producer targets or producer helpers (component base classes, declaration generators, etc.), that producer surface MUST additionally satisfy `{1P}`; an observer-only library that ships no producer helpers is `{2}` conformant on `{1O}` alone. See [SPEC.md § Level 1 facets → Facet implication for higher levels](SPEC.md#level-1-facets) for the authoritative rule |
| **`{3-consumer}`** | Remote consumer-side proxy — implements Extension 2's wire format and Extension 1's call methods (`set`, `setWithAck`, `invoke`) from the consumer side |
| **`{3-producer}`** | Remote producer-side shell — accepts the wire format on the producer side, dispatches per-property updates, runs `getter` server-side |
| **`{3-both}`** | Implementation that ships both sides (the reference `@wc-bindable/remote` is `{1O + 1P, 2, 3-both}` — it ships the consumer-side proxy `{1O}`, the producer-side shell `{1P}`, the Level 2 JS API, and both Level 3 sides) |
| **`{applier}`** | The Extension 1 applier profile ([SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile)) — code that applies `set` / `invoke` to a live target. Required of every relaying applier: a producer-side shell (so every `{3-producer}` claim includes it), a wire-less Extension-1 surface such as a devtools or automation harness, an Extension 4 T2 shell, and a T3 shell for a plain-local delegation kind. A binding applier (application binder, template system, framework integration) MAY claim it. Tested by the procedures in [§ Extension 1 applier profile vectors](#extension-1-applier-profile-vectors) |

Compound shorthand: `{1O, 2}` means "Level 1 observer facet + Level 2"; `{3-consumer}` is the consumer-side of an Extension 2 implementation; `{3-both}` ships both Level 3 sides. `{1O}` standalone means any 1O-claiming implementation regardless of higher levels. The full definitions live in [SPEC.md § Conformance Levels](SPEC.md#conformance-levels) — this legend is a navigation aid, not a re-definition.

| # | Area | Applies to | Test case | Spec section |
|---|---|---|---|---|
| 1 | Discovery | `{1O, 2}` (and `{3-consumer}` / `{3-both}` for the proxy's local bindable declaration exposed to core `bind()` — i.e. the wrapper's own `constructor.wcBindable`, per [SPEC.md § Discovery Contract](SPEC.md#discovery-contract)) | Duplicate property names invalidate the declaration | [SPEC.md § Property Descriptor](SPEC.md#property-descriptor) |
| 2 | Discovery | `{1O, 2}` (and `{3-consumer}` / `{3-both}` for the proxy's local bindable declaration exposed to core `bind()` — i.e. the wrapper's own `constructor.wcBindable`, per [SPEC.md § Discovery Contract](SPEC.md#discovery-contract)) | Malformed `inputs[].attribute` (non-string) invalidates the declaration | [SPEC.md § Input Descriptor](SPEC.md#input-descriptor) |
| 3 | Empty properties | `{1O, 2}` (and any 1O-claiming bind implementation) | `properties: []` → `bind()` succeeds, installs no listeners, returns a valid no-op cleanup | [SPEC.md § Property Descriptor](SPEC.md#property-descriptor) (empty-array case) |
| 4 | Initial sync | `{1O}` (any 1O-claiming bind implementation, including `{1O, 2}` and `{3-consumer}` proxies that expose `bind()`-equivalent semantics to local consumers) | A property whose current value is `undefined` is still delivered as `onUpdate(name, undefined)` on initial sync | [SPEC.md § Initial Value Synchronization](SPEC.md#initial-value-synchronization) |
| 5 | Remote sync | `{3-consumer}` and `{3-both}` | Before the `sync` response, `name in proxy === false` for declared `properties` names (the rule is properties-only; `inputs` / `commands` `in` behavior is implementation-defined — see the detail section) | [SPEC-extensions.md § Consumer-side proxy `has` trap contract](SPEC-extensions.md#consumer-side-proxy-has-trap-contract) |
| 6 | Remote undefined | `{3-consumer}` and `{3-both}` | An `update` envelope with no `value` key produces `onUpdate(name, undefined)` — **not** `null` | [SPEC-extensions.md § Update envelope value field](SPEC-extensions.md#update-envelope-value-field) + [§ CustomEvent `detail` and undefined preservation](SPEC-extensions.md#customevent-detail-and-undefined-preservation) |
| 7 | JsonValue | `{3-consumer}` and `{3-producer}` (and `{3-both}`) — every side that serializes payloads to the wire | Non-finite numbers, non-plain-prototype objects, `Array` subclass instances, sparse-hole arrays, accessor-property objects, non-enumerable objects, functions, `BigInt`, cyclic references, strings and object keys that contain an unpaired surrogate, and `undefined` at any position (top level, object property, array element) are rejected by `JsonValue` validation — for `set` / `setWithAck` values and for `invoke` arguments alike. Symbol-keyed objects are rejected **by default**; an implementation MAY accept them only by documenting the opt-out and silently dropping the symbol keys at serialization (see the detail section) | [SPEC-extensions.md § Design invariants → invariant 3](SPEC-extensions.md#extension-2--wire-format-remote-proxying) |
| 8 | Teardown | `{1O, 2}` (and any other 1O implementation that hands a cleanup function back to the caller) | If `addEventListener` throws on the Nth listener install, the previous N-1 listeners MUST be removed before the throw propagates | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) |
| 9 | setWithAck | `{3-both}` end-to-end; producer-side semantics tested on `{3-producer}`, consumer-side semantics tested on `{3-consumer}` | The returned `Promise` MUST NOT resolve before the JS-level assignment `target[name] = value` has executed on the producer side | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `setWithAck` row) + [§ setWithAck end-to-end](SPEC-extensions.md#setwithack-end-to-end) |
| 10 | Wire baseline: capabilities | `{3-consumer}` and `{3-both}` (the producer side participates only as a stub) | A `sync` response that does not advertise `capabilities.setAck`, `capabilities.undefinedProperties` and `capabilities.getterFailures`, each as `true`, MUST be handled as a malformed `sync`: every queued call rejects in caller order with `WC_BINDABLE_PROTOCOL_ERROR`, nothing but the `sync` request is ever sent, the proxy enters TerminalFailure and the transport is disposed. A response that carries the baseline is accepted, and a capability the consumer does not know is ignored | [SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline) + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| 11 | onUpdate validity | **`{2}` MUST**; `{1O without 2}` SHOULD (MAY defer to first invocation — see body) | **`{2}` (binding pass/fail):** `bind(target, "not-a-function")` (and other non-function `onUpdate` values) MUST throw a synchronous `TypeError` at `bind()` entry, **including** on an empty-`properties` target where deferred detection would never fire. **`{1O without 2}` (informational):** SHOULD throw synchronously; an implementation that defers MUST still surface the `TypeError` at the first attempted `onUpdate` invocation, so a non-empty-`properties` target produces the throw at initial-sync delivery time | [SPEC.md § onUpdate validity](SPEC.md#onupdate-validity) |
| 12 | Hostile discovery | `{1O, 2}` (any implementation exposing `getWcBindableDeclaration` / `isWcBindable`) | A target whose `constructor.wcBindable` access throws (Proxy `get` trap that raises, throwing accessor on a Schema field, null-prototype constructor) MUST result in `getWcBindableDeclaration() === undefined`, `isWcBindable() === false`, and `bind()` returning a non-bindable no-op cleanup — no error escapes the helpers | [SPEC.md § Discovery API](SPEC.md#discovery-api) (MUST NOT throw) |
| 13 | Deferred sync ordering | `{1O}` for general-purpose browser JS implementations targeting `HTMLElement` with `syncOn: "connect"`. MAY be skipped **only** under the spec-defined fallback conditions: non-browser runtime without DOM globals, non-`HTMLElement` / synthetic / already-connected target, or an explicitly scoped profile that documents non-support of browser DOM deferred-sync. A `{1O}` implementation **SHOULD NOT** skip this vector merely by ignoring `syncOn: "connect"` — see body | Under `syncOn: "connect"`, a setter-driven property mutation on the still-unconnected target (which dispatches the change event as a side effect) MUST surface the event to `onUpdate` first; the deferred initial sync runs afterward and delivers `target[prop.name]` as read at connection time | [SPEC.md § Initial Value Synchronization → Ordering vs subsequent events](SPEC.md#ordering-vs-subsequent-events) |
| 14 | Cleanup-throw containment | `{1O, 2}` (and any 1O implementation that hands a cleanup function back to the caller) | If the first listener removal in the cleanup chain throws (hostile `removeEventListener`), the remaining listeners and `MutationObserver`s registered by the same `bind()` call MUST still be torn down; the secondary cleanup-time error is swallowed | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) (the "MUST continue running the remaining cleanup callbacks" paragraph) |
| 15 | Reserved names | `{3-consumer}` and `{3-producer}` (and `{3-both}`) | A declaration containing a `properties` / `inputs` / `commands` `name` that begins with `@wc-bindable/` MUST cause the consumer-side proxy constructor and the producer-side shell constructor to throw synchronously with an `Error` whose `error.code === "WC_BINDABLE_RESERVED_NAME"`; no wire traffic MUST be sent for such a name even if validation is bypassed. The pinned code follows from the locally-synthesized-error MUST in [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) — the construction-time rejection is a known protocol condition and the `Error` is built by the proxy / shell itself | [SPEC-extensions.md § Reserved names](SPEC-extensions.md#reserved-names) (Normative minimum) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_RESERVED_NAME` row) |
| 16 | Queue not transactional | `{3-consumer}` and `{3-both}` | A queued `setWithAck` whose settlement rejects does NOT cancel a queued `invoke` issued after it. **FIFO ordering preserves order, not dependency** — a failed queued entry does not auto-cancel later entries; each settles per its own rules | [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) ("Queue ordering is not transactional") |
| 17 | `set` pre-sync queue | `{3-consumer}` and `{3-both}` | Pre-sync fire-and-forget `set` SHOULD queue with id-bearing calls so caller order is preserved across mixed traffic (default profile). A low-latency-profile implementation MAY send `set` immediately and MUST document the choice in its public API surface. Both profiles MUST throw synchronously from `set()` on declared-name / JsonValue validation failure | [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) (`set` row) |
| 18 | Late envelope drop | `{3-consumer}` and `{3-both}` | A `return` / `throw` envelope arriving for an `id` whose pending entry has already timed out or been aborted MUST be silently dropped (with SHOULD warn-log); the consumer `Promise` MUST NOT re-settle | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| 19 | Re-entrant getter dispatch | `{1O}` (any 1O-claiming bind implementation observing a non-conformant producer) | A producer-side property getter that synchronously dispatches its declared change event during initial sync produces a double `onUpdate` (dispatch-first, sync-second). The adapter MUST faithfully deliver both calls in that order; deduplication / detection / repair is NOT the adapter's job — the producer MUST NOT cause the re-entry | [SPEC.md § Event detail vs Property Read](SPEC.md#event-detail-vs-property-read) (producer-side rule) + [§ Producer Obligations](SPEC.md#producer-obligations) |
| 20 | Reserved prototype-pollution names | `{3-consumer}` and `{3-producer}` (and `{3-both}`) | A declaration containing a `properties` / `inputs` / `commands` `name` exactly equal to `"__proto__"`, `"constructor"`, or `"prototype"` MUST cause the consumer-side proxy constructor and the producer-side shell constructor to throw synchronously with an `Error` whose `error.code === "WC_BINDABLE_RESERVED_NAME"`; no wire traffic MUST be sent for such a name. The same rule as the `@wc-bindable/` prefix vector (#15) — including the same pinned `code` — applied to the second normative reserved-name rule. Sub-case, names on the wire: a reserved key in `sync.values` makes the response malformed (TerminalFailure, nothing written, `({}).polluted === undefined`); a `values` key or list entry the consumer does not declare — `toString` included — fires no event and is written nowhere; a `set` / `cmd` whose `name` is an inherited member such as `toString` is answered `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` | [SPEC-extensions.md § Reserved names](SPEC-extensions.md#reserved-names) (rule 2) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_RESERVED_NAME` row) + [§ Undefined enumeration](SPEC-extensions.md#undefined-enumeration) + [§ Order of producer-side checks](SPEC-extensions.md#order-of-producer-side-checks) |
| 21 | Duplicate pending `id` rejection | `{3-producer}` and `{3-both}` | If the producer receives a `cmd` or id-bearing `set` whose `id` matches a pending entry ([SPEC-extensions.md § Order of producer-side checks](SPEC-extensions.md#order-of-producer-side-checks), step 4), the producer MUST NOT execute the later message and **MUST NOT emit a `return` / `throw` envelope carrying the duplicate `id` as the response to the later message** (the wire `id` would be ambiguous and a conformant consumer would settle the original call against it). Two conformant producer responses, with different effects on the original pending entry: (a) **log + drop path** — keep the first pending entry untouched (MUST NOT cancel, reject, or otherwise settle it; the original call continues to its natural settlement); silently drop the later duplicate-`id` message. (b) **TerminalFailure path** — the producer-side shell becomes Disposed and releases its transport, logging the duplicate `id` (a local diagnostic MAY carry `WC_BINDABLE_DUPLICATE_ID`); commands still running, the original included, complete with no reply, and the consumer's calls settle by the transport's close. Neither path emits a wire `return` / `throw` carrying the duplicate `id` as the later message's reply | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id-constraints bullet) |
| 22 | Empty-string `id` rejection | `{3-producer}` and `{3-both}` | An inbound `cmd` or id-bearing `set` whose `id` is `""` (or any non-string) MUST be treated as malformed. The producer MUST log + drop (no `throw` reply is reachable, since no conformant consumer allocates `""` to await on) and MUST NOT touch the Core | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id-constraints bullet, first sub-bullet) |
| 23 | Malformed `sync` ⇒ terminal | `{3-consumer}` and `{3-both}` | A malformed `sync` response (missing `values`, type-mismatched fields, a name listed more than once across `values`, `undefinedProperties` and `getterFailures`, or the wire baseline missing — vectors 10 and 36) MUST cause the consumer-side proxy to settle every queued pending entry as Rejected in caller order with a `WC_BINDABLE_PROTOCOL_ERROR`-coded error, transition to TerminalFailure, and signal the transport to dispose. This is the one consumer-side path where a single malformed envelope escalates to teardown | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| 24 | Malformed `return`/`throw` ⇒ drop or per-entry reject | `{3-consumer}` and `{3-both}` | A malformed `return` or `throw` envelope MUST NOT close the transport. If the `id` field is well-formed AND matches a pending entry, the proxy MUST reject that entry with a `WC_BINDABLE_PROTOCOL_ERROR`-coded synthetic error built locally (NOT pass-through the malformed `error` object). Otherwise drop + warn-log | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| 25 | `update.value` absence via key-presence | `{3-consumer}` and `{3-both}` | The consumer-side proxy MUST distinguish "the `value` key is absent" from "the `value` key is present and holds `undefined`" via key-presence check (`Object.hasOwn(msg, "value")`), not via `msg.value === undefined`. The two are equivalent post-`JSON.parse` but the spec contract is key-presence, not value comparison — implementations that use `=== undefined` are non-conformant against non-`JSON.parse` boundaries (in-process test harnesses, hand-rolled envelopes) | [SPEC-extensions.md § Update envelope value field](SPEC-extensions.md#update-envelope-value-field) (hasOwn rule) |
| 26 | Transport at-most-once delivery | Any transport adapter packaged with `{3-consumer}` / `{3-producer}` / `{3-both}` | A conformant transport adapter MUST deliver each accepted `send(message)` to the peer's `onMessage` at most once. Adapters built on a medium that may duplicate frames MUST either de-duplicate at the adapter boundary (e.g. via a per-frame sequence number the adapter strips before invoking `onMessage`) or treat any observed duplication as a terminal transport failure (`onClose` fires; subsequent traffic dropped). Test by injecting a duplicate frame at the adapter's underlying medium and asserting one of the two behaviors; silent double-delivery to `onMessage` is non-conformant. **For transports whose underlying medium cannot duplicate frames under test** (a strict in-process mock, WebSocket-over-TCP with no proxy in front of it, single-`MessagePort` peer-to-peer), the duplicate-injection setup is not reachable and the vector MAY be satisfied by inspecting the adapter's `send` / `onMessage` paths and asserting it contains no retry / replay code path that can call `onMessage` twice for one accepted `send()` — i.e. the at-most-once property holds by construction rather than by runtime defense. Implementations SHOULD document which of the two satisfaction modes their adapter uses | [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) (invariant 7) |
| 27 | `dispose()` rejects pending in caller order; late envelopes dropped | `{3-consumer}` and `{3-both}` | `dispose()` MUST reject every pending `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` entry in **caller order** (FIFO across the pending table) before returning. Each rejection MUST carry `error.code === "WC_BINDABLE_DISPOSED"` per [§ Error envelope](SPEC-extensions.md#error-envelope) (the locally-synthesized-error MUST applies). Any subsequent inbound `return` / `throw` envelope referencing one of the already-rejected `id`s MUST be silently dropped (SHOULD warn-log) — the consumer `Promise` MUST NOT re-settle. `set()` after `dispose()` MUST throw synchronously with the same `WC_BINDABLE_DISPOSED` code on the thrown Error; `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` after `dispose()` MUST return an already-rejected `Promise` with the same code. `dispose()` itself MUST be idempotent (safely re-callable as a no-op) | [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods) + [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) + [§ AckOptions](SPEC-extensions.md#ackoptions) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_DISPOSED` row) |
| 28 | `reconnect()` after TerminalFailure: fresh `sync`; old pending NOT replayed | `{3-consumer}` and `{3-both}` that ship `reconnect()` (OPTIONAL per [§ Lifecycle methods](SPEC-extensions.md#lifecycle-methods); implementations that omit `reconnect` are conformant and this vector is N/A) | After the channel enters TerminalFailure, every pending entry MUST have been rejected (per vector 27's drain rule applied to TerminalFailure). On `reconnect(transport)` with a fresh transport, the proxy MUST send a new `{ "type": "sync" }` envelope and MUST NOT replay any of the previously-rejected pending messages on the new transport. `reconnect()` MUST throw synchronously when the proxy is already disposed OR when the existing transport is still active (re-attaching to a healthy connection is a programmer error) | [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods) (reconnect row) + [§ Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) (TerminalFailure → Reconnecting → PreSync) |
| 29 | Cache validity across TerminalFailure / Reconnecting | `{3-consumer}` and `{3-both}` | During TransientFailure, TerminalFailure, and Reconnecting (before the next `sync` response arrives), the per-property cache MUST be preserved as last-known-value: `proxy.<N>` reads the same value it returned before the lifecycle transition, and `N in proxy` stays `true` for `N` that was cached before the transition. The proxy MUST NOT zero / clear / mark-stale the cache merely because the transport state changed. The new `sync` response (after reconnect) re-applies the [§ Consumer-side sync-response handling](SPEC-extensions.md#consumer-side-sync-response-handling--reference-pseudocode) rules diff-style: `N` now present in `values` / `undefinedProperties` updates the cache and re-fires `onUpdate`; `N` now omitted from both (and not in `getterFailures`) removes the cache entry and flips `has` back to `false` without dispatching a synthetic removal event | [SPEC-extensions.md § Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle) |
| 30 | Locally-synthesized errors MUST carry `code` | `{3-consumer}` and `{3-both}` (consumer-side synthetic errors); `{3-producer}` and `{3-both}` (producer-side `throw` envelope emission for locally-synthesized failures); sub-case (h) end-to-end on `{3-both}` (consumer pass-through on `{3-consumer}`, producer code handling on `{3-producer}`) | Every locally-synthesized protocol error reaching the consumer's `catch` MUST carry `error.code` drawn from the registry in [SPEC-extensions.md § Error envelope → Machine-readable code field](SPEC-extensions.md#error-envelope). Concretely test: (a) `setWithAckOptions(name, value, { timeoutMs: 1 })` against an unresponsive producer rejects with `error.code === "WC_BINDABLE_TIMEOUT"`; (b) `invokeWithOptions(name, args, { signal })` aborted after send rejects with `error.code === "WC_BINDABLE_ABORTED"`; (c) `setWithAck(name, new Date())` (or any non-`JsonValue`) rejects with `error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`; (d) malformed inbound `sync` (per vector 23) drains pending with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`; (e) `proxy.dispose()` with one or more pending calls drains them with `error.code === "WC_BINDABLE_DISPOSED"` (per vector 27); (f) transport-induced TerminalFailure drains pending with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` (per vector 28); (g) `setWithAckOptions(name, value, { timeoutMs: -1 })` (or any negative / non-finite / non-numeric `timeoutMs`) rejects with `error.code === "WC_BINDABLE_INVALID_ACK_OPTIONS"` AND `error.name === "RangeError"` (the RangeError-shaped minimum requirement per [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions)). The spec additionally requires the returned Promise to be **synchronously** already-rejected (not microtask-deferred), but this vector's `try / await / catch` shape verifies the observable error shape only — synchrony timing is tracked as future-work, see "[Synchrony of `setWithAckOptions` / `invokeWithOptions` invalid-`timeoutMs` rejection](#what-this-list-does-not-cover)". Application throws from the producer's command / setter (canonical example: `target.fetch()` throws a `RangeError`) MAY omit `code` or carry `WC_BINDABLE_REMOTE_THROW` — application throws MUST NOT repurpose any other registered `WC_BINDABLE_*` code. (h) Application-error codes end to end: a `code` on an inbound `throw` reaches `err.code` unchanged; an application-supplied `WC_BINDABLE_*` code — on an `Error` or on a thrown plain object — never reaches the consumer as the protocol code it names (it arrives as `WC_BINDABLE_REMOTE_THROW`, or absent); a consumer-only code (`WC_BINDABLE_DISPOSED`, `WC_BINDABLE_TIMEOUT`, …) arriving in a `throw` envelope is surfaced as `WC_BINDABLE_REMOTE_THROW`; a non-`Error` throw rejects with an `Error` named `"NonErrorThrow"` | [SPEC-extensions.md § Error envelope → Code-emission rule for locally-synthesized errors](SPEC-extensions.md#error-envelope) (origin-conditional MUST / MAY, both emission sites) |
| 31 | `getterFailures` does NOT touch cache; subsequent `update` recovers | `{3-consumer}` and `{3-both}` | Setup: producer's first `sync` response includes `values: { v: 42 }`. After consumer caches `v === 42`, force a re-sync (close the transport and `reconnect()`; a second `sync` response on the same transport is dropped, vector 47) whose response carries `values: {}` and `getterFailures: ["v"]`. Expected: (a) `proxy.v === 42` is preserved (cache NOT reverted to `undefined`), and so is `"v" in proxy`; (b) no `onUpdate` event is dispatched for `v` as part of the failed-getter sync; (c) the consumer logger receives a warn-level message naming `v`; (d) a subsequent `{ type: "update", name: "v", value: 99 }` from the producer normally updates the cache to `99` and dispatches `onUpdate("v", 99)` — the getter failure does NOT permanently taint the property | [SPEC-extensions.md § `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics) + [§ Consumer-side sync-response handling](SPEC-extensions.md#consumer-side-sync-response-handling--reference-pseudocode) |
| 32 | Malformed `update` drops + warns; transport stays open; next valid `update` processed | `{3-consumer}` and `{3-both}` | Inject a malformed `update` envelope (missing `name`, non-string `name`, or present `value` that fails `JsonValue` deep validation). Expected: (a) the proxy does NOT throw, does NOT close the transport, and does NOT write the cache for the property whose `name` was malformed (if any); (b) the consumer's `bind()` callback receives NO event for the malformed envelope; (c) the proxy logger receives a warn-level entry naming the field that failed; (d) a subsequent well-formed `{ type: "update", name: "value", value: "ok" }` envelope is processed normally — the cache updates, `onUpdate("value", "ok")` fires. This is the asymmetry from vector 23: malformed `sync` escalates to TerminalFailure, malformed `update` degrades gracefully | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (malformed `update` row) |
| 33 | Deferred initial-sync throw — `unbind()` is a literal no-op afterward | `{1O}` for general-purpose browser JS implementations that support `syncOn: "connect"` (skip applies under the same conditions as vector 13) | A `syncOn: "connect"` bind where the deferred initial-sync throws (e.g. a property getter throws on read inside the `MutationObserver` microtask). Expected: (a) the adapter's installed cleanups (listeners + the `MutationObserver`) MUST be torn down before the throw escapes the microtask; (b) the throw surfaces as an uncaught error on the dispatching microtask (`window.onerror` / `reportError` / `process.on('uncaughtException')`), NOT as a synchronous throw from the original `bind()` call frame; (c) the `unbind` function the caller received at `bind()` time MUST still be safe to invoke after the throw — calling `unbind()` MUST be a literal no-op (the closure-level `disposed` re-entry guard was set by the cleanup-on-throw path); (d) the `unbind()` call MUST NOT re-walk the cleanup list, MUST NOT throw, MUST NOT trigger any further uncaught error | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) (the "If a deferred initial-sync (`syncOn: \"connect\"`) throws" paragraph) + [§ bind() state machine summary](SPEC.md#bind-state-machine-summary) (InitialSyncing → Disposed via deferred throw) |
| 34 | `set()` — sync throw on terminal (with `WC_BINDABLE_TERMINAL_FAILURE` code), no throw on transient outage | `{3-consumer}` and `{3-both}` — the line between terminal and transient is transport-implementation-defined per [SPEC-extensions.md § Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2); the canonical vector uses a controllable mock transport that lets the test force each state explicitly | Setup: a mock transport with explicit `setTerminal()` / `setTransient()` hooks. Bring the proxy to Active. Expected — terminal path: after `mockTransport.setTerminal()` (e.g. emit `onClose` and refuse to accept further `send()`), `proxy.set("x", 1)` MUST throw synchronously at the call site, and the thrown Error MUST carry `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` per the locally-synthesized-error MUST in [§ Error envelope](SPEC-extensions.md#error-envelope) (NOT `WC_BINDABLE_PROTOCOL_ERROR`, which is reserved for wire-protocol bugs; NOT `WC_BINDABLE_DISPOSED`, which is reserved for consumer-initiated teardown — keeping the three transport-side codes distinct is what lets the consumer pick the right recovery branch). Expected — transient path: after `mockTransport.setTransient()` (the transport's own reconnect/backoff layer is masking an outage; the proxy has NOT been notified of terminal failure), `proxy.set("x", 1)` MUST NOT throw — the message is either eventually delivered or silently lost (at-most-once contract). Verifying the silent-drop case: the test asserts only the absence of a synchronous throw and the absence of a wire frame on the underlying socket; whether the message lands on a later recovery is implementation-defined. The bifurcation is the canonical safety mechanism `setWithAck` is designed around | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `set` row) + [§ Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_TERMINAL_FAILURE` registry entry + locally-synthesized-error MUST) + [SPEC-extensions.md § Failure & recovery quick reference](SPEC-extensions.md#failure--recovery-quick-reference) (the `set` rows in both tables) |
| 35 | Fingerprint `protocol` mismatch ⇒ TerminalFailure (always, regardless of strict mode) | `{3-consumer}` and `{3-both}` | Setup: proxy constructed against a local declaration with `protocol: "wc-bindable"`; producer emits a `sync` whose `declarationFingerprint.protocol` is a different string (e.g. `"wc-bindable-2"`) and whose other fingerprint fields match. Expected: (a) every queued pending entry rejects in caller order with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"` (this is the code for the *trigger* — the wire-protocol disagreement that drove the transition); (b) the proxy transitions to TerminalFailure; (c) **after** the transition, subsequent `set` throws synchronously with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`, and subsequent `setWithAck` / `invoke` return already-rejected promises with the same `WC_BINDABLE_TERMINAL_FAILURE` code (this is the code for *new calls against an already-terminal proxy*, per vector 34's terminal-path rule — distinct from the drain code so the consumer's recovery branch can tell "wire-protocol disagreement caused teardown" apart from "I called set on an already-dead proxy"); (d) **no wire reply is emitted** for the offending `sync` (the new `protocol` identifier means the consumer can no longer prove its envelope shapes would be understood); (e) the transport is signaled to dispose. **Strict mode setting is irrelevant** — the `protocol`-mismatch terminal posture is a MUST regardless of `strictFingerprint` opt-in. This is the breaking-compatibility boundary defined in [SPEC.md § Versioning](SPEC.md#versioning); continuing past a `protocol` mismatch would let a v1 consumer silently process v2-shaped envelopes, the exact silent-corruption scenario [§ Wire format versioning](SPEC-extensions.md#wire-format-versioning) item 4 exists to prevent | [SPEC-extensions.md § Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) (`protocol differs` bullet) + [§ Wire format versioning](SPEC-extensions.md#wire-format-versioning) item 4 + [§ Error envelope](SPEC-extensions.md#error-envelope) (the three-way code split: `WC_BINDABLE_PROTOCOL_ERROR` for the trigger, `WC_BINDABLE_TERMINAL_FAILURE` for subsequent calls, `WC_BINDABLE_DISPOSED` for consumer-initiated teardown) |
| 36 | Wire baseline: fingerprint | `{3-consumer}` and `{3-both}` | A `sync` response without a `declarationFingerprint`, or with one that lacks any of its five fields — `protocol`, `version`, `properties`, `inputs`, `commands` — or has one of the wrong type, MUST be handled as a malformed `sync` (the Expected of vector 23). The fingerprint is how the consumer learns the producer's protocol identifier; without it the consumer cannot tell a producer of another protocol from one of its own. A fingerprint that carries `protocol` and matches is accepted with no log entry | [SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline) + [§ Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) |
| 37 | Non-`protocol` fingerprint mismatch — warn+continue (default mode), TerminalFailure (strict mode) | `{3-consumer}` and `{3-both}`. The strict-mode branch is conditional on implementations that ship a `strictFingerprint` (or equivalent) option; implementations that do not ship strict mode satisfy only the default-mode sub-case | Setup: proxy constructed with a local declaration that agrees with the producer on `protocol` but differs on at least one of `version` / `properties` / `inputs` / `commands` (e.g. local declares `commands: ["fetch"]`, producer's fingerprint carries `commands: ["fetch", "abort"]`). Two sub-cases: **Default mode** — (a) the proxy does NOT transition to TerminalFailure; (b) the consumer logger receives a warn-level entry identifying which field(s) differ; (c) pending queue entries are NOT rejected on the basis of the mismatch (subsequent per-message rejections — e.g. an `invoke("abort")` against a consumer that doesn't know `"abort"` — still fire per their own rules); (d) the proxy proceeds to Active. **Strict mode** (`strictFingerprint: true` or implementation-equivalent) — (a) every queued pending entry rejects in caller order with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"` (the trigger code); (b) the proxy transitions to TerminalFailure; (c) **after** the transition, subsequent `set` throws synchronously with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`, and subsequent `setWithAck` / `invoke` return already-rejected promises with the same `WC_BINDABLE_TERMINAL_FAILURE` code (per vector 34's terminal-path rule — distinct from the drain code, same separation as vector 35); (d) **no wire reply is emitted**; (e) the transport is signaled to dispose. The split — `protocol` always terminal (vector 35), non-`protocol` opt-in terminal — is the canonical asymmetry between the two compatibility tiers | [SPEC-extensions.md § Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) (`Non-protocol mismatch` bullet + `Strict-mode opt-in` paragraph) |
| 38 | Deferred discovery — a late `customElements.define()` completes the bind | `{1O}` for general-purpose browser JS implementations. MAY be skipped **only** under the spec-defined fallback conditions: a runtime without `customElements`, or an explicitly scoped profile documenting non-support of deferred discovery. Ignoring `syncOn: "define"` while claiming general-purpose `{1O}` is a documentation gap, not a skip reason — see body | Binding an un-upgraded custom element with `syncOn: "define"` installs nothing up front; once the tag is defined, the implementation upgrades the target, re-runs discovery, and registers on `syncOn: "call"` terms — delivering both the initial property read and every subsequent event. A cleanup invoked while the wait is pending registers nothing even after a later `define()` and MUST release the target rather than merely flagging the work dead; concurrent waits on the same element are independent and one waiter's throw does not stop its siblings; an `onUpdate` that calls its own `unbind()` during the deferred initial sync leaves no listener attached | [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition) |
| 39 | Deferred discovery — the non-deferral matrix | `{1O}`, same scope and skip conditions as vector 38 (the headless row is REQUIRED even for implementations that skip the rest) | Under `syncOn: "define"`: an already-readable declaration is indistinguishable from `syncOn: "call"` (same synchronous frame, `whenDefined()` never consulted); a dashless element, a non-element target, and a runtime without `customElements` do not wait at all; a tag that is defined but not wc-bindable registers nothing after the single re-run; a reserved hyphenated name (`font-face`, …) produces no unhandled rejection; and `"call"` / `"connect"` / unrecognized values keep the historical silent no-op for an un-upgraded element. Also covers the array form: `["define", "connect"]` gates discovery *and* the initial read independently, order is insignificant, `"call"` entries are inert, duplicates are idempotent, and every malformed shape falls back to `"call"` without throwing | [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition) + [§ Composing `syncOn` modes](SPEC.md#composing-syncon-modes) + [§ Teardown Contract](SPEC.md#teardown-contract) |
| 40 | `undefined` input | `{3-consumer}` and `{3-both}` | `set(name, undefined)` throws, and `setWithAck` / `setWithAckOptions(name, undefined)` return an already-rejected `Promise`, each with `error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`, before and after the `sync` response, and no frame is sent — not even when the pre-sync queue drains. An `undefined` `invoke` argument rejects the same way. Where the implementation exposes an assignable input facade, `proxy.x = undefined` throws the same error. Which code wins when more than one check fails is vector 46 | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (call-site `JsonValue` validation) + [§ Design invariants](SPEC-extensions.md#design-invariants) invariant 3 |
| 41 | Producer inbound validation | `{3-producer}` and `{3-both}` | Inbound `set.value` / `cmd.args[i]` that fail `JsonValue` are rejected before the Core is touched — for `cmd`, before the method is even looked up (an instrumented accessor for the command is never read): a `throw` coded `WC_BINDABLE_INVALID_JSON_VALUE` against a well-formed `id`, log + drop otherwise. A message whose `id` is `""` or not a string is dropped at entry. A `set` without `value` is malformed: a `throw` coded `WC_BINDABLE_PROTOCOL_ERROR` against a well-formed `id`, log + drop otherwise, and the setter does not run | [SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (producer-side client → server traffic) + [§ Message types — client → server](SPEC-extensions.md#message-types--client--server) |
| 42 | Producer-side applier: commands | `{3-producer}` and `{3-both}` (the `cmd.args` wire check is `{3-consumer}`) | The producer-side shell calls `core[name](...args)` with `this === core` and exactly the arguments carried in `cmd.args` — count and order kept, no wrapping, padding or truncation — whatever the method's declared parameter count. A thenable return value is adopted and any other value resolves; `undefined` and `null` returns stay distinct; the `async` hint changes nothing. A `Date` / `1n` / cyclic return value (directly, or as a thenable's resolution) produces a `throw` coded `WC_BINDABLE_INVALID_RETURN_VALUE`, never a timeout. A declared command the Core does not implement produces a `throw` coded `WC_BINDABLE_REMOTE_THROW` | [SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile) A3 + [§ `invoke` end-to-end](SPEC-extensions.md#invoke-end-to-end) + [§ Return envelope value field](SPEC-extensions.md#return-envelope-value-field) |
| 43 | Non-`JsonValue` property values | `{3-producer}` and `{3-both}` | A property value that fails `JsonValue` validation is dropped, never converted: on a change event no `update` is sent and a warn-log names the property; in a `sync` response the name is absent from `values` and `undefinedProperties` and listed in `getterFailures`. End to end, the consumer keeps its cached value, `name in proxy` does not change, and no `onUpdate` fires | [SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (producer-side server → client traffic) + [§ `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics) |
| 44 | Consumer-side `sync` response timeout | `{3-consumer}` and `{3-both}` | A proxy whose producer never answers the `sync` request MUST, once `syncTimeoutMs` (default 30 000 ms) elapses, reject every call made since the transport was attached — in caller order, and including calls issued with `timeoutMs: 0` — with `error.code === "WC_BINDABLE_SYNC_TIMEOUT"`, transition to TerminalFailure (subsequent `set` throws and `setWithAck` / `invoke` reject with `WC_BINDABLE_TERMINAL_FAILURE`), and signal the transport to dispose. A `sync` response that arrives in time cancels the deadline, and attaching a new transport starts a new one | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (Consumer-side `sync` response timeout) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_SYNC_TIMEOUT` row) |
| 45 | `requires` hint | `{1O, 2}` (and `{3-consumer}` / `{3-both}` for the proxy's local bindable declaration, as for vectors 1 and 2) | A `commands[].requires` that is an array of non-empty strings is accepted, an empty array included, and a name that is declared in neither `properties` nor `inputs` does **not** invalidate the declaration. A `requires` of any other type — a string, an array holding a non-string or an empty string, a sparse array — invalidates it. `bind()` behaves identically with and without the hint and never reads a member because the hint names it | [SPEC.md § Command Descriptor](SPEC.md#command-descriptor) + [SPEC-extensions.md § The `requires` hint](SPEC-extensions.md#the-requires-hint) |
| 46 | Order of call-site checks | `{3-consumer}` and `{3-both}` | When a call to `set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` fails more than one check, the failure reported is the first in the order: name → disposed → terminal → value → `AckOptions` → aborted signal → capacity. The same order for every method; `set` throws synchronously, the others return an already-rejected `Promise`, and nothing is sent | [SPEC-extensions.md § Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) |
| 47 | Messages outside their window | `{3-consumer}` and `{3-both}` | A `sync` response that answers no outstanding request (a second one on the same transport) is dropped with a warn-log: no `onUpdate`, no cache write, the channel untouched, whatever it contains. An `update` that arrives before the `sync` response is dropped without a log entry: the property stays absent, and the initial state is delivered once, by the response. An `update` that arrives while the response is processed is held, and applied after the snapshot and before the queue is replayed. A `return` / `throw` that arrives before the queue is replayed names no entry and is dropped with a warn-log | [SPEC-extensions.md § Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) ("What a consumer does with a message outside its window", and the SyncProcessing row) + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| 48 | `dispose()` and a transport close | `{3-consumer}` and `{3-both}` | Whichever comes first decides. `dispose()` first: pending and queued entries reject in caller order with `WC_BINDABLE_DISPOSED`, and a close reported afterwards, including from inside the transport's own `dispose()`, is ignored. Close first: they reject with `WC_BINDABLE_TERMINAL_FAILURE`, and a later `dispose()` settles nothing further. Each entry settles exactly once, and the transport is released exactly once. Either one while the `sync` response is processed stops the processing: no further initial-sync event, and no replay | [SPEC-extensions.md § Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) ("`dispose()` and a transport close", and the SyncProcessing row) |
| 49 | Producer-side shell lifecycle | `{3-producer}` and `{3-both}` | Active: `set` / `cmd` are served and changes forwarded before any `sync` request. BuildingSyncSnapshot: an `update` produced while a snapshot is built is sent after the `sync` response, in order, and not at all if the response could not be sent; no second snapshot is started inside the first. Disposed: an inbound message does nothing, no change is forwarded, a command still running sends no reply, and the transport is released once | [SPEC-extensions.md § Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle) |
| 50 | `timeoutMs` counts from the call | `{3-consumer}` and `{3-both}` | The deadline of `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` counts from the call, whether the call is then queued or sent. A call made with `timeoutMs: 100` before the `sync` response and sent 60 ms later rejects with `WC_BINDABLE_TIMEOUT` 100 ms after the call, not 160 ms after it, and a reply that arrives later is a late envelope. A call that reaches its deadline while queued is never sent. `timeoutMs: 0` means no deadline in both phases | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| 51 | Caller order across queued and directly sent calls | `{3-consumer}` and `{3-both}` | An entry that waited in the pre-sync queue keeps its place in caller order after it has been sent: when the pending table is drained by a transport close or by `dispose()`, it rejects before a call made after it and sent directly. A `send` that throws while the queue is being replayed rejects the entries already sent and the entries still queued together, in caller order, and nothing further is sent | [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) + [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) |
| 52 | A declared property the Core does not have | `{3-producer}` and `{3-both}` | A declared property for which `name in core` is `false` appears in none of `values`, `undefinedProperties` and `getterFailures` of a `sync` response, and is not logged as a failure. A later change event for it is forwarded as an `update`. A consumer therefore sees what a local `bind()` on the same Core sees. An `in` check that throws (a `has` trap) is a read failure: the name goes to `getterFailures` | [SPEC-extensions.md § Undefined enumeration](SPEC-extensions.md#undefined-enumeration) |
| 53 | Nothing is lost on the way to the consumer | Any transport adapter packaged with `{3-consumer}` / `{3-producer}` / `{3-both}` | For as long as a transport has not reported a close, every server → client message handed to `send()` reaches the consumer's `onMessage`, once and in order. A transport that cannot guarantee that across an outage does not mask the outage: it reports a close. The consumer then enters TerminalFailure, keeps its last value, and is brought up to date by the `sync` response on the next transport. A message on its way to the producer MAY be lost during a masked outage (the at-most-once gap of fire-and-forget `set`) | [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) invariant 8 |
| 54 | An `id` is at most 256 UTF-16 code units | `{3-consumer}` and `{3-both}` (allocation); `{3-producer}` and `{3-both}` (a longer one) | A consumer never puts an `id` longer than 256 UTF-16 code units on the wire. A producer that receives a longer one treats the `id` as malformed: the message is logged and dropped, the Core is not touched, nothing is sent back, and the `id` is not kept | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) |
| 55 | Pre-sync queue bound | `{3-consumer}` and `{3-both}` | The pre-sync queue holds at most the configured number of entries, 1 024 by default, and a fire-and-forget `set` counts as one. A call that would exceed the bound is refused with `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`: `set` throws synchronously, `setWithAck` / `invoke` return an already-rejected `Promise`, and nothing is sent for it. The entries already queued are not evicted: they stay pending and go out in caller order after the `sync` response. Once the queue has been replayed the bound no longer applies. Which code wins when the call also fails another check is vector 46 | [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) ("Pre-sync queue depth bound") + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_PRE_SYNC_QUEUE_FULL` row) |
| 56 | Undeclared name through the `Promise` | `{3-consumer}` and `{3-both}` | `setWithAck` / `setWithAckOptions` with a name that is not in `inputs`, and `invoke` / `invokeWithOptions` with a name that is not in `commands`, do not throw. Each returns an already-rejected `Promise` whose error carries `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND`, before and after the `sync` response, and nothing is queued or sent. A name declared in another list — an output property or a command given to `setWithAck`, an input given to `invoke` — is undeclared for that call | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `setWithAck` and `invoke` rows) + [§ Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) (step 1) |
| 57 | Call order across methods | `{3-consumer}` and `{3-both}` | Calls made one after another without awaiting, through `set`, `setWithAck`, `setWithAckOptions`, `invoke` and `invokeWithOptions`, are handed to the transport in the order they were made, one message per call. The order also holds across the `sync` response: the queued calls first, then a call made from a `bind()` callback while the response is processed, then a call made afterwards | [SPEC-extensions.md § Call-order preservation](SPEC-extensions.md#call-order-preservation) + [§ Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) |
| 58 | Pre-aborted signal | `{3-consumer}` and `{3-both}` | `setWithAckOptions` / `invokeWithOptions` called with a signal that is already aborted return an already-rejected `Promise` and send nothing. Before the `sync` response the call is not queued either. The rejection is an `Error` the proxy builds, with `code === "WC_BINDABLE_ABORTED"` and `name === "AbortError"`; it is never the signal's `reason`, which SHOULD be its `cause` | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| 59 | Unknown fields on an envelope | `{3-consumer}` and `{3-producer}` (and `{3-both}`) | An envelope that carries an unknown top-level field, or an unknown field inside `capabilities`, `declarationFingerprint` or `error`, is processed as if the field were absent. The receiver does not reject the envelope, does not act on the field and does not echo it: a `sync` response is accepted without a mismatch warning, an `update` is applied, a `return` / `throw` settles its call, and a `sync` request, a `set` and a `cmd` are served. A key inside a payload (`update.value`, `set.value`, `cmd.args[i]`) is data and arrives intact | [SPEC-extensions.md § Wire envelope unknown-fields rule](SPEC-extensions.md#wire-envelope-unknown-fields-rule) |
| 60 | Bounded frames | Any transport adapter packaged with `{3-consumer}` / `{3-producer}` / `{3-both}` | A transport refuses, before parsing, an inbound frame longer than its configured limit (1 MiB by default): a frame one byte over the limit never reaches `onMessage`, and a frame exactly at the limit does. The length is the UTF-8 length of the frame's text, after any transport-level decompression. A refused frame is dropped with a warn-log and settles nothing, and a later frame within the limit is delivered | [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) invariant 10 + [§ Wire framing and encoding](SPEC-extensions.md#wire-framing-and-encoding) rules 3 and 4 |
| 61 | Versioning | `{1O, 2}` (and `{3-consumer}` / `{3-both}` for the proxy's local bindable declaration, as for vectors 1 and 2; `{3-producer}` / `{3-both}` for the shell that exposes the target) | A declaration whose `version` is an integer greater than `1` (`2`, `2 ** 31`), or that carries root keys and descriptor keys this revision does not define — a key with `:`, a hint of another descriptor kind, a value of any type — is accepted: `getWcBindableDeclaration()` returns it, `isWcBindable()` is `true`, and `bind()` installs the same listeners and delivers the same calls as for the same declaration with `version: 1` and without those keys. A consumer-side proxy constructed with it, and a producer-side shell exposing it, accept it as well | [SPEC.md § Versioning](SPEC.md#versioning) + [§ Schema](SPEC.md#schema) + [§ Discovery API](SPEC.md#discovery-api) |

## Known divergences in the reference implementation

None at present: the table below is empty, and the reference implementation satisfies every vector that applies to it (the vectors that do not apply are listed, with the reason, in [conformance-exceptions.json](conformance-exceptions.json)).

A vector the reference implementation does not satisfy gets a row here and tests declared as expected failures. `scripts/check-conformance.mjs` fails when this table and those tests disagree, so a vector cannot start failing, or stop failing, without this table changing. Where the spec and the reference implementation differ, the spec is authoritative.

| Vector | Package | What the reference implementation does | Tracked in |
|---|---|---|---|

---

## Vectors

### 1. Discovery — duplicate property names invalidate the declaration

**Setup.** A target whose `static wcBindable.properties` contains two descriptors with the same `name`:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "t:value-a-changed" },
      { name: "value", event: "t:value-b-changed" },  // duplicate `name`
    ],
  };
}
const target = new T();
```

**Action.** Call `getWcBindableDeclaration(target)`, `isWcBindable(target)`, and `bind(target, () => {})`.

**Expected.**
- `getWcBindableDeclaration(target) === undefined`
- `isWcBindable(target) === false`
- `bind(target, () => {})` returns the non-bindable `() => {}` no-op cleanup; no listeners are installed
- The same vector holds for duplicate names within `inputs` and within `commands` (see [SPEC.md § Input Descriptor](SPEC.md#input-descriptor) / [§ Command Descriptor](SPEC.md#command-descriptor))

---

### 2. Discovery — malformed `inputs[].attribute` invalidates the declaration

**Setup.** A target whose `inputs[].attribute` is not a string:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "v", event: "t:v" }],
    inputs:     [{ name: "v", attribute: 42 }],  // non-string `attribute`
  };
}
```

**Action.** `isWcBindable(new T())`.

**Expected.** `false`. The declaration is invalid even though core does not interpret `attribute` at runtime — discovery validates the schema regardless. The same vector holds for malformed `commands[].async` (non-boolean), missing-or-empty `name`, and any other Schema-typed field outside its declared type.

---

### 3. Empty `properties: []` → `bind()` succeeds with no listeners

**Setup.** A command-only target:

```javascript
class CommandOnly extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands:   [{ name: "doThing" }],
  };
  doThing() { /* ... */ }
}
const target = new CommandOnly();
let callCount = 0;
const cleanup = bind(target, () => { callCount++; });
```

**Action.** Inspect listener registry; invoke `cleanup()`; assert `callCount === 0`.

**Expected.**
- `bind()` returns a callable cleanup function (not throws, not undefined)
- Zero listeners are installed against `target` (verify via instrumentation on `target.addEventListener`, or by dispatching arbitrary events and confirming `callCount` stays `0`)
- `cleanup()` is safe to call once and idempotent across repeat calls
- The cleanup may be `() => {}` literally or a closure whose internal cleanup list is empty; both shapes satisfy the contract — the observable behavior is the same (see [SPEC.md § Property Descriptor](SPEC.md#property-descriptor) empty-array paragraph). What is NOT acceptable: `bind()` returning `undefined`, throwing, or short-circuiting `isWcBindable` to `false` on the empty-properties case.

---

### 4. Initial sync — explicit `undefined` is delivered

**Setup.** A target whose declared property exists but currently holds `undefined`:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
  };
  // The public class field below creates `value` as an own instance
  // property at construction time (NOT on the prototype). `"value" in target`
  // returns true even though the current value is `undefined`, which is
  // exactly the case the in-operator gate must deliver — distinguishing
  // "the value is undefined" from "the property is not declared on target".
  value = undefined;
}
const target = new T();
const calls = [];
bind(target, (name, value) => { calls.push([name, value]); });
```

**Action.** Inspect `calls` immediately after `bind()` returns (synchronous `syncOn: "call"`).

**Expected.**
- `calls.length === 1`
- `calls[0][0] === "value"`
- `calls[0][1] === undefined` (strictly, not `null`, not a default-substituted value)

This is the rule that distinguishes the `in`-operator gate (mandatory, per spec) from the wrong `!== undefined` gate (silently drops the delivery) — see the design rationale note in [SPEC.md § Appendix](SPEC.md#appendix-design-rationale-notes).

---

### 5. Remote sync — pre-sync `in` returns `false`

**Setup.** Construct a remote proxy against a producer declaration that names `properties: [{ name: "value", ... }]`. Do **not** allow the `sync` response to arrive (e.g. instrument the transport to swallow it, or simply check synchronously before any incoming message has been processed):

```javascript
const proxy = createRemoteCoreProxy(declaration, transport);
// no sync response delivered yet
```

**Action.** Evaluate `"value" in proxy`.

**Expected.** `false`. The `has` trap MUST report the declared name as absent until `sync` arrives. After the producer's `sync` response is processed:
- If the producer sent `value` in its `values` object or `undefinedProperties` list → `"value" in proxy === true`
- If the producer omitted `value` from both → `"value" in proxy === false` (treat as "property not present on the producer", same gate as the local `in`-operator initial-sync rule)

A naive JS-`Proxy`-based implementation that lets `has` fall through to the underlying object will fire a spurious early initial-sync from `bind()` and then re-fire on `sync` arrival, breaking the "exactly one initial sync per property" guarantee. See [SPEC-extensions.md § Consumer-side proxy `has` trap contract](SPEC-extensions.md#consumer-side-proxy-has-trap-contract).

**Scope: properties only.** This vector tests the `has`-trap rule that core's `bind()` depends on, which is defined over declared `properties` names. The rule does NOT extend to declared `inputs` / `commands` names — for those, `N in proxy` is implementation-defined per the "Scope: inputs and commands" note in the linked spec section, and no `bind()`-observable behavior depends on the choice. Test vectors targeting an implementation's `in` behavior for input or command names should branch on the implementation's documented stance, not assume the property-side rule.

---

### 6. Remote undefined — absent `update.value` delivers `undefined`, not `null`

**Setup.** Establish a remote proxy + producer pair through Step 5; let `sync` complete with `value: 1` for `"value"`. Then have the producer send a post-sync transition into `undefined`:

```javascript
// On the wire, producer → consumer:
{ "type": "update", "name": "value" }   // NOTE: no "value" key
```

```javascript
// On the consumer side:
const calls = [];
bind(proxy, (name, value) => { calls.push([name, value]); });
// ... after the update envelope above is delivered to the proxy ...
```

**Action.** Inspect the last entry in `calls`.

**Expected.**
- `calls[calls.length - 1][0] === "value"`
- `calls[calls.length - 1][1] === undefined` — strictly `=== undefined`, NOT `=== null`
- `proxy.value === undefined` (cache and listener delivery agree)

The naive `this.dispatchEvent(new CustomEvent(eventName, { detail: undefined }))` path **fails this vector** because WebIDL coerces `CustomEventInit.detail`'s `undefined` to its declared default `null`. Conformant implementations preserve `undefined` via one of the mitigations in [SPEC-extensions.md § CustomEvent `detail` and undefined preservation](SPEC-extensions.md#customevent-detail-and-undefined-preservation) (sentinel + custom getter; direct listener invocation; or equivalent).

The same vector applies to the initial-sync path via `undefinedProperties` — a property listed in `undefinedProperties` MUST surface as `onUpdate(name, undefined)`, not `null`.

---

### 7. JsonValue — invalid JSON shapes are rejected; symbol-keyed objects are implementation-defined

**Setup.** Two buckets — `NEEDS_REJECT` is unconditional (every conformant implementation MUST reject these); `IMPLEMENTATION_DEFINED` is the symbol-keyed-object opt-out per [SPEC-extensions.md § Implementation-defined behavior](SPEC-extensions.md#implementation-defined-behavior-interop-variability-flag). Test each value with the producer's `isJsonValue(v)` predicate (or the equivalent the implementation exposes), with `proxy.setWithAck("name", v)` against any declared input named `"name"`, and with `proxy.invoke("name", v)` against a declared command of the same name (core permits one name in both `inputs` and `commands`):

```javascript
// Bucket 1 — always rejected, regardless of implementation choice.
const NEEDS_REJECT = [
  new Date(),                                                // Date carries a custom prototype
  NaN,                                                       // non-finite number
  Infinity,                                                  // non-finite number
  -Infinity,                                                 // non-finite number
  (() => { const a = [1, , 3]; return a; })(),               // sparse hole at index 1
  (() => {                                                   // accessor (getter) property
    return Object.defineProperty({}, "x", { get: () => 1, enumerable: true });
  })(),
  (() => {                                                   // non-enumerable own string key
    return Object.defineProperty({}, "hidden", { value: 1, enumerable: false });
  })(),
  Object.create({ inherited: 1 }),                           // prototype is neither Object.prototype nor null (the object itself is plain; the prototype object is too — what disqualifies it from JsonValue is that Object.getPrototypeOf(value) is not in { Object.prototype, null })
  new Map([["k", "v"]]),                                     // class instance
  new Set([1, 2]),                                           // class instance
  Symbol("x"),                                               // symbol primitive used as a value
  () => {},                                                  // function
  (() => { const o = {}; o.self = o; return o; })(),         // cyclic
  undefined,                                                 // top-level undefined (crosses the wire only out of band, server → client)
  { a: undefined },                                          // undefined as an object property value
  [undefined],                                               // undefined as an array element (a present element, not a hole)
  1n,                                                        // BigInt
  (() => { class MyArray extends Array {} return MyArray.from([1, 2]); })(), // Array subclass instance — prototype is not Array.prototype
  "\uD800",                                                  // a string with an unpaired high surrogate
  "a\uDC00",                                                 // a string with an unpaired low surrogate
  { "\uD83D": 1 },                                           // an object key with an unpaired surrogate
];

// Bucket 2 — symbol-keyed object: a plain object whose OWN keys include a symbol.
// Distinct from `Symbol("x")` above — that is a symbol PRIMITIVE used as a value.
// This case is the documented opt-out point.
const IMPLEMENTATION_DEFINED = [
  (() => {
    const meta = Symbol("meta");
    return { [meta]: "x", visible: true };                   // own symbol key + visible string key
  })(),
];
```

**Action.** For each value `v` in either bucket:
- `isJsonValue(v)` (or equivalent) is called
- `proxy.setWithAck("name", v)` is called (assuming `"name"` is in the declaration's `inputs`)
- `proxy.invoke("name", v)` is called (assuming `"name"` is also in the declaration's `commands`)

A string, or a key, that holds a surrogate pair (`"😀"`, `{ "😀": 1 }`) is a `JsonValue` and is accepted: only an unpaired surrogate is rejected ([SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants) invariant 3, "Numbers and strings").

**Expected — `NEEDS_REJECT`.** Every entry:
- `isJsonValue(v) === false`
- `proxy.setWithAck("name", v)` returns an already-rejected `Promise` with `error.code === "WC_BINDABLE_INVALID_JSON_VALUE"` (per [SPEC-extensions.md § Design invariants invariant 3](SPEC-extensions.md#extension-2--wire-format-remote-proxying)); no wire message is sent
- `proxy.invoke("name", v)` returns an already-rejected `Promise` with `error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`; no `cmd` frame is sent (every element of `cmd.args` must be a `JsonValue` — an `undefined` argument cannot be encoded as absent)
- `proxy.set("name", v)` (fire-and-forget) MUST throw synchronously **at the `set()` call site** (no silent drop, and crucially: even if the implementation is queueing fire-and-forget `set` calls before `sync` per [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine), validation MUST happen at the call site, not at send time — `set()` returns `void` and deferring validation past the call site removes the caller's only signal that anything went wrong)

**Expected — `IMPLEMENTATION_DEFINED`.** For each entry, the **default normative behavior is rejection** (the implementation behaves identically to a `NEEDS_REJECT` entry). An implementation MAY accept the value, but only if **all** of the following hold:
- The opt-out is **documented in the implementation's public API surface** (per [SPEC-extensions.md § Implementation-defined behavior](SPEC-extensions.md#implementation-defined-behavior-interop-variability-flag))
- The symbol keys are **silently ignored at serialization** — the wire frame for this entry MUST be observationally identical to one carrying just `{ visible: true }` (the symbol key contributes no wire bytes)
- The consumer-side proxy on the other end never observes the symbol key under any circumstance

For an opt-out implementation, the acceptance MUST be uniform across the call surface:
- `proxy.setWithAck("name", v)` MUST resolve normally (no `JsonValue`-validation rejection) and the on-wire `setWithAck` frame MUST omit the symbol key
- `proxy.set("name", v)` (fire-and-forget) MUST NOT throw and the on-wire fire-and-forget frame MUST likewise omit the symbol key
- `proxy.invoke("name", v)` MUST NOT reject on `JsonValue` grounds and the on-wire `cmd` frame MUST likewise omit the symbol key
- `isJsonValue(v)` MUST return `true` (otherwise the predicate disagrees with the call-surface behavior, which is itself non-conformant)

Cross-implementation tests targeting symbol-key handling MUST therefore branch on the implementation's documented stance: a strict-rejecting implementation (the default and the reference implementation's choice) treats `IMPLEMENTATION_DEFINED` exactly like `NEEDS_REJECT` on all four call sites; an opt-out implementation accepts on all four and verifies the symbol key did not cross the wire on any of the three frames.

A `try { JSON.stringify(v) }` based predicate fails this vector against `NaN`, `Infinity`, and any value containing them — `JSON.stringify` silently coerces them to `null` rather than throwing. See the "JSON.stringify is NOT sufficient validation" paragraph in invariant 3.

---

### 8. Teardown — Nth-listener install throw cleans up the first N-1

**Setup.** A target whose `addEventListener` throws on the Nth call (e.g. via a `Proxy` `get` trap on `addEventListener` that counts and throws), with a declaration whose `properties` has at least N entries:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "a", event: "t:a" },
      { name: "b", event: "t:b" },
      { name: "c", event: "t:c" },  // installation of this listener will throw
      { name: "d", event: "t:d" },
    ],
  };
}
const target = new T();

// Instrument: count installs; throw on the 3rd; track removals.
let installed = 0;
const installedEventNames = [];
const removedEventNames = [];
const realAdd = target.addEventListener.bind(target);
const realRemove = target.removeEventListener.bind(target);
target.addEventListener = (type, ...rest) => {
  installed++;
  if (installed === 3) throw new Error("simulated install failure");
  installedEventNames.push(type);
  realAdd(type, ...rest);
};
target.removeEventListener = (type, ...rest) => {
  removedEventNames.push(type);
  realRemove(type, ...rest);
};
```

**Action.** Call `bind(target, () => {})` and catch the rethrown error.

**Expected.**
- `bind()` rethrows the install-time error (the caller observes it)
- Every listener installed *before* the throw has been removed by the time the rethrow returns control to the caller — i.e. `removedEventNames` contains every entry from `installedEventNames`, in some order, with no leftovers
- The caller never receives a cleanup function from this failed `bind()` call, so the cleanup obligation rests entirely on `bind()` itself (the "MUST tear down every listener and observer it installed earlier in the same `bind()` call before letting the error propagate" rule)

The same vector applies analogously to install-time throws from the synchronous initial-sync step (a property getter that throws on read, an `in` trap that throws, an `onUpdate` callback that throws). See [SPEC.md § Teardown Contract](SPEC.md#teardown-contract).

---

### 9. setWithAck — Promise does NOT resolve before the assignment runs

**Setup.** Instrument the producer side so that the JS-level assignment `core[name] = value` is observable, and so that the `setWithAck` `return` wire envelope can be ordered against it. The simplest way is to have the Core's setter record a timestamp:

```javascript
// Producer side:
class Core extends EventTarget {
  static wcBindable = { ..., inputs: [{ name: "x" }] };
  set x(v) {
    this._x = v;
    this._lastAssignment = performance.now();
  }
  get x() { return this._x; }
}

// Consumer side:
const t0 = performance.now();
await proxy.setWithAck("x", 42);
const tResolve = performance.now();
// Then read `core._lastAssignment` over a side channel (test harness)
const tAssign = core._lastAssignment;
```

**Action.** Compare `tAssign` with `tResolve`.

**Expected.** `tAssign <= tResolve` (i.e. the assignment happens before — or at the same moment as — the consumer-side `await` resolves). Implementations MUST NOT resolve the `setWithAck` `Promise` optimistically (before the wire ack arrives), MUST NOT resolve it on `send()` completion, and MUST NOT resolve it before the producer-side shell has invoked the setter. See [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `setWithAck` row, "The promise MUST NOT resolve before the JS-level assignment …").

**Negative companion.** Have the producer-side setter throw synchronously. The consumer-side `Promise` MUST reject (not resolve, not hang), and the producer MUST emit a `throw` envelope referencing the same `id` (see [SPEC-extensions.md § setWithAck end-to-end](SPEC-extensions.md#setwithack-end-to-end)).

---

### 10. Wire baseline — a `sync` response without the baseline capabilities is refused

**Setup.** A consumer-side proxy with three calls made before the `sync` response, so that all three are queued, and a producer stub whose `sync` response is well-formed except for its capabilities:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

const p1 = proxy.setWithAck("url", "/api/a");   // queued
const p2 = proxy.invoke("fetch");                // queued
proxy.set("flag", true);                         // queued (fire-and-forget)

transport.emitInbound({
  type: "sync",
  values: { v: 1 },
  declarationFingerprint: fingerprintOf(declaration),
  capabilities: { setAck: true, getterFailures: true },   // `undefinedProperties` is missing
});
```

Run it once for each of these `capabilities`: omitted entirely; `{}`; each of the three baseline capabilities absent; each of them `false`; one of them truthy but not `true` (`1`).

**Action.** Observe the settlement of `p1` and `p2`, the messages the proxy sent, and what later calls do.

**Expected.** The Expected of vector 23, for every one of those responses:
- `p1` and `p2` reject, in caller order, each with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`. The code is not `WC_BINDABLE_SET_ACK_UNSUPPORTED`, which is retired.
- The proxy never sent anything but its `sync` request: none of the three queued calls reached the wire.
- The proxy is in TerminalFailure: a later `set` throws, and a later `setWithAck` / `invoke` rejects, with `WC_BINDABLE_TERMINAL_FAILURE`.
- The transport was disposed.
- The snapshot of the refused response was not applied: no `onUpdate` fired, and `"v" in proxy` is `false`.

**Companion — the baseline is a floor, not a closed list.**
- With `capabilities: { setAck: true, undefinedProperties: true, getterFailures: true }`, the response is accepted: the three queued calls go out in caller order and settle on their own replies.
- With an additional capability the consumer does not know (`somethingNewer: true`), the response is accepted the same way. Capabilities added after this baseline are additive.

> **Why refuse instead of degrade.** A producer without one of these capabilities predates the supported wire format, or does not implement it. The consumer used to keep working against such a producer with reduced semantics: `setWithAck` rejected locally, and a property omitted from `values` was guessed to be `undefined`. The guess was lossy, and the degradation was silent. Refusing at the handshake fails once, at a known point, with one code.

**Spec reference.** [SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline) + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (the malformed-`sync` row).

---

### 11. onUpdate validity — non-function `onUpdate` throws `TypeError` synchronously

> **Pass/fail bar — Level 2 only.** This vector is a hard pass/fail gate for `{2}` (the drop-in `@wc-bindable/core` JS API). A `{1O}` implementation that does not also claim `{2}` SHOULD pass it as written but MAY satisfy the underlying rule with a deferred-detection path that throws on the first `onUpdate` invocation instead — see the "Expected (Level 1O without a Level 2 claim)" section below for what that variant must still guarantee. Failing the Level 2 form against an implementation that claims `{2}` is a concrete conformance bug; the Level 1O-only form is informational and tracked separately.

**Setup.** A perfectly valid bindable target and an `onUpdate` value that is not a function:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
  };
}
const target = new T();

// A second target that is also valid but exposes the empty-properties shape —
// this is the one where a deferred "fail at first dispatch" implementation
// would never trip, and is what makes synchronous detection MUST at Level 2.
class CommandOnly extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands:   [{ name: "doThing" }],
  };
}
const commandOnly = new CommandOnly();
```

**Action.** For each of the targets above, call `bind(target, onUpdate)` with each of these `onUpdate` values:

```javascript
const BAD_ON_UPDATES = [undefined, null, "not a function", 42, {}, []];
```

**Expected (Level 2).** Every combination of `(target, onUpdate)` above MUST throw a synchronous `TypeError` at the `bind()` call site, **before any discovery, listener installation, or initial-sync read happens**. The recommended internal shape is a top-of-function `if (typeof onUpdate !== "function") throw new TypeError(...)`.

- The throw MUST happen even for `commandOnly` (the empty-`properties` target) — that is the whole point of the synchronous-throw rule, since a deferred "fail on first dispatch" implementation would silently accept this case forever.
- The throw MUST be observable on the `bind()` call frame (i.e. a `try { bind(...) } catch (e) { ... }` around the call MUST catch it).
- No listener may be left attached on `target` after the throw, and the caller MUST NOT receive a cleanup function.

**Expected (Level 1O without a Level 2 claim).** SHOULD throw synchronously; MAY defer to the first attempted invocation. An implementation that defers MUST still detect the bug at the first `onUpdate` invocation site (so that on a non-empty `properties` target, the initial-sync delivery surfaces the `TypeError`). Implementations that target the Level 2 drop-in API (every JS implementation that exposes itself as `@wc-bindable/core`) MUST use the synchronous form. See [SPEC.md § onUpdate validity](SPEC.md#onupdate-validity).

The hazard is structural: an empty-`properties` target is the only call shape where a deferred-detection implementation can ship for years without ever throwing, so the vector exercises both shapes together.

---

### 12. Hostile discovery — accessors that throw return `undefined`, never propagate

**Setup.** Three targets whose `constructor.wcBindable` walk fails in different places. Each is a separate sub-vector:

```javascript
// Sub-vector A — accessing `constructor.wcBindable` itself throws.
const ctorThatThrows = new Proxy(class {}, {
  get(target, prop) {
    if (prop === "wcBindable") throw new Error("hostile constructor");
    return Reflect.get(target, prop);
  },
});
const targetA = Object.assign(Object.create(EventTarget.prototype), {
  constructor: ctorThatThrows,
  addEventListener() {}, removeEventListener() {},
});

// Sub-vector B — `wcBindable` exists but reading its `protocol` field throws.
class HostileSchema extends EventTarget {
  static wcBindable = Object.defineProperty({
    version: 1,
    properties: [{ name: "v", event: "t:v" }],
  }, "protocol", { get() { throw new Error("hostile getter"); }, enumerable: true });
}
const targetB = new HostileSchema();

// Sub-vector C — null-prototype constructor (no `wcBindable` lookup possible).
const targetC = Object.assign(Object.create(null), {
  addEventListener() {}, removeEventListener() {},
});
```

**Action.** For each `target` in `[targetA, targetB, targetC]`, call `getWcBindableDeclaration(target)`, `isWcBindable(target)`, and `bind(target, () => {})`.

**Expected.** For every sub-vector:
- `getWcBindableDeclaration(target) === undefined` (no exception propagates)
- `isWcBindable(target) === false`
- `bind(target, () => {})` returns the non-bindable `() => {}` no-op cleanup; no listeners are installed (the hostile target never sees `addEventListener` called by the adapter)
- No error reaches the test harness from any of the three calls — the helpers internalize every throw

The discovery helper MUST wrap its entire validation body in a single `try / catch` (or equivalent guard) so that any access failure funnels to `return undefined`. Conformant implementations also snapshot each Schema-typed field into a local on first read within a validator function so the uniqueness gate cannot fall out of step with the type checks that share it — see [SPEC.md § Trust Boundaries](SPEC.md#trust-boundaries) → "Discovery itself touches the target." for the rationale and the explicit non-extension of that snapshotting across the validator → `bind()` pipeline.

---

### 13. Deferred initial sync — pre-connection events deliver before the deferred sync

**Setup.** A bindable custom element that has been constructed but **not** yet appended to a document. Use `syncOn: "connect"`.

> **Applicability of this vector.** A **general-purpose browser JS implementation claiming `{1O}` SHOULD NOT skip this vector merely by ignoring `syncOn: "connect"`.** SPEC.md § Conformance Levels explicitly lists "the `in`-operator initial-sync rule with its `syncOn` modes" as part of `{1O}`, so silently no-oping on `"connect"` while otherwise claiming `{1O}` is a documentation gap, not a skip reason.
>
> Skipping is appropriate only under the spec-defined fallback conditions in [SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection):
> - **Non-browser runtime** where `HTMLElement` / `document` / `MutationObserver` are undefined (the deferred path's `typeof` guard short-circuits to `"call"`).
> - **Non-`HTMLElement` target** — a headless `EventTarget` subclass, a synthetic proxy, an already-connected element. The vector specifically tests the not-yet-connected `HTMLElement` path.
> - **Explicitly scoped implementation profile** that documents non-support of browser DOM deferred-sync (e.g. "this is a server-only / Node-only consumer-side implementation; `syncOn: "connect"` is rejected with a clear error or ignored, and that scope is documented in the public API surface"). General-purpose `{1O}` implementations cannot use this carve-out.
>
> The unknown-`syncOn` fallback (an unrecognized string value collapsing to `"call"`) is **not** a valid skip reason — the caller here is passing the literal `"connect"`. A browser-runtime `{1O}` implementation that supports `syncOn: "connect"` against `HTMLElement` targets MUST pass this vector.

```javascript
class T extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
  };
  set value(v) {
    this._value = v;
    this.dispatchEvent(new CustomEvent("t:value-changed", { detail: v }));
  }
  get value() { return this._value; }
}

// Use a unique tag name per harness invocation. `customElements.define`
// is process-global and throws on a duplicate definition, so a watch-mode
// or repeated-run harness MUST NOT reuse a static tag literal.
//
// `crypto.randomUUID()` is the cleanest unique-id source on modern
// browsers and Node 19+, but is not universally available — JSDOM
// before v22, Node before 19, and some older browser versions lack it.
// A fallback that works everywhere with no dependencies:
//
//   const tag = `t-deferred-sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
//
// or use the harness's preferred unique-id source. The protocol does
// not care which one you pick — the only requirement is that the tag
// is unique within the lifetime of the test process.
const tag = `t-deferred-sync-${crypto.randomUUID()}`;
customElements.define(tag, T);
const target = document.createElement(tag);
target.value = "initial";  // setter records _value, but no listener is attached yet

const calls = [];
const unbind = bind(target, (name, value) => { calls.push([name, value]); }, { syncOn: "connect" });
```

**Action.** Mutate the property via its setter on the still-unconnected target (which both updates `_value` *and* dispatches the change event in the same call), then append it to the document, then let the `MutationObserver` microtask run:

```javascript
target.value = "between-bind-and-connect";
document.body.appendChild(target);
// Wait until the next macrotask so the MutationObserver callback has
// definitely fired. `MutationObserver` callbacks are microtasks, so a
// single `await Promise.resolve()` suffices in theory — but harnesses
// that re-queue microtasks during the callback (test runners, polyfills,
// some JSDOM versions) can need more than one turn. A macrotask wait is
// strictly later than any pending microtask queue and avoids the
// timing-sensitive flake that a microtask-only wait can produce on some
// environments.
//
// Often-sufficient two-microtask form: `await Promise.resolve();
// await Promise.resolve();`. This is not strictly equivalent — a polyfill
// or test runner that re-queues microtasks during the callback can still
// need more than two turns — but in practice it covers the common cases
// and has the advantage of working unchanged under fake timers.
//
// If the harness uses fake timers (Vitest `vi.useFakeTimers()`, Jest
// `jest.useFakeTimers()`, Sinon `useFakeTimers`), this `setTimeout` will
// not fire on its own — advance the clock by one macrotask after the
// `appendChild` (e.g. `await vi.advanceTimersByTimeAsync(0)` /
// `jest.advanceTimersByTime(0)`) or temporarily exit fake-timer mode
// for this wait. The two-microtask form above is a fake-timer-friendly
// alternative in many harnesses, with the strictness caveat noted there.
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected.**
- `calls.length === 2`
- `calls[0]` corresponds to the pre-connection event the setter dispatched: `["value", "between-bind-and-connect"]`
- `calls[1]` corresponds to the deferred initial sync, which reads `target.value` **at sync time**: `["value", "between-bind-and-connect"]` as well — the setter ran before connection, so the getter sees the post-mutation value when the deferred sync finally reads it
- The deferred initial sync runs **after** the pre-connection event, not before — implementations that fire the initial sync first violate the ordering rule

> **Why a property-setter mutation, not a bare `dispatchEvent`.** A bare `target.dispatchEvent(new CustomEvent("t:value-changed", { detail: X }))` would deliver `X` to `calls[0]` *but leave `_value` untouched*, so the deferred-sync read at `calls[1]` would observe the pre-bind `"initial"` instead of `X`. The vector exercises the spec's intended scenario where a producer-side state change is what raced ahead of connection, and the routing rule is "the event is delivered first; the deferred sync's later property-read wins for `calls[1]`". If you want to test the bare-`dispatchEvent` case explicitly, the expected `calls[1]` is `["value", "initial"]`, not `["value", X]` — the divergence between the event payload and the deferred read is precisely the inverse of `syncOn: "call"`'s "event payload is authoritative" rule.

The deferred-sync read winning over a (hypothetical) divergent pre-connection event payload is the **opposite** of the call-mode "event payload is authoritative" rule, and is intentional — see [SPEC.md § Initial Value Synchronization → Ordering vs subsequent events](SPEC.md#ordering-vs-subsequent-events). Producers that need event-payload-wins semantics on an unconnected target MUST use `syncOn: "call"` from a host lifecycle hook.

**Re-entrant teardown sub-case.** The caller holds the cleanup while the deferred initial sync runs, so an `onUpdate` can unbind in the middle of it. Use a class that declares two properties, `a` and `b`, both readable, and an `onUpdate` that calls its own `unbind()` when it receives `a`. Append the target and wait as above.

- The consumer receives `a` and nothing more. The initial sync ends at the unbind: `b` is neither read nor delivered.
- No listener is left: each listener the bind added has been removed, and an event dispatched afterwards is not delivered.
- With an `onUpdate` that calls `unbind()` and then throws, each listener is removed exactly once — not a second time by the throw path — and the throw is reported as in vector 33.

Spec reference: [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) ("Nothing is delivered after the cleanup has been called").

---

### 14. Teardown — a cleanup callback that throws does NOT abort the remaining cleanups

**Setup.** A bindable target with at least three declared properties; instrument `removeEventListener` so the **first** invocation throws but the rest succeed:

```javascript
class T extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "a", event: "t:a" },
      { name: "b", event: "t:b" },
      { name: "c", event: "t:c" },
    ],
  };
}
const target = new T();

// Track every successful removal.
let removedCount = 0;
const removedEventNames = [];
const realRemove = target.removeEventListener.bind(target);
let firstRemoveSeen = false;
target.removeEventListener = (type, ...rest) => {
  if (!firstRemoveSeen) {
    firstRemoveSeen = true;
    throw new Error("simulated cleanup failure on the first listener removed");
  }
  removedCount++;
  removedEventNames.push(type);
  realRemove(type, ...rest);
};

const unbind = bind(target, () => {});
```

**Action.** Call `unbind()` and observe both the thrown error (if any) and the removal tally.

**Expected.**
- `removedCount === 2` (the two listeners after the first one were all torn down despite the first removal throwing)
- The set `removedEventNames` covers the two events for which removal succeeded. Compare it as a set: the order in which the cleanups run is not specified, and an implementation may remove its listeners in registration order or in reverse
- The `unbind()` call MUST NOT propagate the cleanup-time error to the caller — secondary errors are swallowed per the "more confusing than useful" rule in [SPEC.md § Teardown Contract](SPEC.md#teardown-contract)
- A second `unbind()` call MUST be a safe no-op (the closure-level `disposed` re-entry guard is set on first invocation regardless of which individual cleanups threw)

> **The listener whose `removeEventListener` threw may remain attached on `target` after `unbind()` returns** — the adapter cannot force a hostile removal to succeed, and the spec does not require it to. The conformance requirement this vector tests is that **the failure does not abort the remaining cleanup callbacks** and does not propagate from `unbind()`; a leaked listener whose removal threw is acceptable collateral damage, not a vector failure. Test harnesses that assert "every listener is removed" against a hostile target are testing a stricter rule than the spec; the assertion to make instead is on `removedCount` for the *non-failing* removals plus the absence of a propagated throw.

The same shape applies to a throwing `MutationObserver.disconnect()` under `syncOn: "connect"` — the adapter MUST still tear down its event listeners.

---

### 15. Reserved names — `@wc-bindable/` prefix rejects at proxy / shell construction

**Setup.** Three declarations, each placing the reserved prefix on a different facet:

```javascript
const RESERVED_PROPERTIES = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "@wc-bindable/value", event: "t:value-changed" }],
};

const RESERVED_INPUTS = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "t:value-changed" }],
  inputs:     [{ name: "@wc-bindable/url" }],
};

const RESERVED_COMMANDS = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "t:value-changed" }],
  commands:   [{ name: "@wc-bindable/dispose" }],
};
```

**Action.** For each declaration, attempt both ends of the wire:
- **Consumer side.** Construct the implementation's consumer-side remote proxy with the declaration and a recording transport (a stub that records every outbound send).
- **Producer side.** Construct the implementation's producer-side remote shell with a core that exposes the declaration as `constructor.wcBindable` and the same kind of recording transport.

> The protocol pins the wire-level method names (`set`, `setWithAck`, `invoke`, the message `type` discriminator) as normative but does **not** pin the JavaScript factory names third-party implementations must use to construct the proxy / shell — see [SPEC-extensions.md § Extension 2](SPEC-extensions.md#extension-2--wire-format-remote-proxying). Third-party implementers should target the abstract construction step above; only the *behavior* (synchronous throw, zero outbound messages) is normative. For the reference implementation, these are `createRemoteCoreProxy(declaration, transport)` on the consumer side and `new RemoteShellProxy(coreWithDecl, transport)` on the producer side.

**Expected.** For every declaration and every side:
- Construction MUST throw synchronously with an `Error` whose `error.code === "WC_BINDABLE_RESERVED_NAME"` per [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) (locally-synthesized-error MUST). The `error.message` SHOULD additionally name the offending reserved string so operators can diagnose the rejection from log output alone, but the `code` is the testable signal — pattern-matching on `error.message` substrings is non-conformant for the same reason as vector 10. The call site sees the throw on its own frame
- No reference to the constructed proxy / shell is returned to the caller — the failure is total
- The transport stub MUST observe **zero** outbound messages — rejection happens at construction, before any `sync` request is sent
- If the consumer-side proxy somehow advances past construction (non-conformant), the producer's per-message reserved-name gate MUST still reject any wire frame whose `name` is reserved (with a `throw` envelope carrying `error.code === "WC_BINDABLE_RESERVED_NAME"` for id-bearing inbound messages); this is the defense-in-depth check called out in [SPEC-extensions.md § Reserved names](SPEC-extensions.md#reserved-names) and the producer-side dispatcher footnote

The cross-implementation normative minimum has **two** rules: the `@wc-bindable/` prefix tested here, and the exact-string prototype-pollution names (`"__proto__"`, `"constructor"`, `"prototype"`) tested separately in vector #20. Implementations MAY reserve additional declaration names beyond the normative minimum (vendor prefixes, debugging-tool names) and MUST document those additions in their public API. Cross-implementation vectors that target the implementation-specific extras MUST branch on the implementation's documented list; only the two normative-minimum rules are portable across every conformant implementation.

---

### 16. Pre-sync queue is FIFO but not transactional

**Setup.** A remote proxy in PreSync (before its initial `sync` response arrives) with a recording client transport, and a producer stub that answers the queued `setWithAck` with a `throw` (its setter failed) and the queued `invoke` with a `return`:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);
// proxy is now in PreSync; no setWithAck / invoke wire traffic has been
// sent yet (only the initial { type: "sync" } request).

// One reaction per promise, so that the order of the entries is the order
// in which the promises settled.
const settleOrder = [];
const setPromise = proxy.setWithAck("url", "/api/users").then(
  () => settleOrder.push("setWithAck:resolved"),
  () => settleOrder.push("setWithAck:rejected"),
);
const invokePromise = proxy.invoke("fetch").then(
  () => settleOrder.push("invoke:resolved"),
  () => settleOrder.push("invoke:rejected"),
);

// The sync response arrives; the proxy replays the queue in caller order.
transport.emitInbound({ type: "sync", values: {}, ...baseline });

// Flush queued microtasks AND one macrotask turn so the proxy's
// sync-response handler has completed and drained the queue before the
// outbound list is inspected, whatever number of microtask hops the
// implementation uses internally (the same defensive pattern as vector 13).
await new Promise((resolve) => setTimeout(resolve, 0));

// Producer stub: the setter throws on receipt; the command completes.
const [outboundSet, outboundCmd] = transport.outboundMessages().slice(1);
transport.emitInbound({
  type: "throw",
  id: outboundSet.id,
  error: { name: "RangeError", message: "url rejected by the setter", code: "WC_BINDABLE_REMOTE_THROW" },
});
transport.emitInbound({ type: "return", id: outboundCmd.id, value: null });

await Promise.allSettled([setPromise, invokePromise]);
```

**Action.** Inspect `settleOrder` and the recorded outbound message list.

**Expected.**
- The two queued calls went onto the wire in caller order: an id-bearing `set` for `"url"`, then a `cmd` for `"fetch"`
- `settleOrder[0] === "setWithAck:rejected"` — the `setWithAck` rejects with the producer's `throw`
- `settleOrder[1] === "invoke:resolved"` — the queued `invoke` is **NOT** auto-cancelled by the preceding rejection; it is sent on the wire after sync-response processing and resolves on the matching `return` envelope
- The recorded outbound list contains exactly ONE `cmd` envelope for `"fetch"`: the rejected entry before it neither stopped it nor made the proxy send it twice

**Variant — post-sync.** After the `sync` response has been processed, issue both calls without awaiting between them so they go onto the wire in caller order:

```javascript
const p1 = proxy.setWithAck("badInput", v); // producer setter throws on receipt
const p2 = proxy.invoke("fetch");
await Promise.allSettled([p1, p2]);
```

The `setWithAck` rejects via a `throw` envelope; the `invoke` STILL sends on the wire and STILL completes per its own rules. **The `await` MUST NOT be placed between the two calls** — awaiting `p1` first would let the rejection settle before the dependent call is even issued, which is the safe pattern the spec recommends consumers adopt for dependent calls (`await proxy.setWithAck(...); proxy.invoke(...)`) and is therefore not what this vector exercises. The point of this vector is to demonstrate that issuing the two calls back-to-back with no inter-call await still leaves the second call running even when the first rejects. The same FIFO-without-dependency rule applies post-sync — the pre-sync case is just the most visible place the distinction matters.

**Spec reference.** [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) → "Queue ordering is not transactional" paragraph (with the same `setWithAck("url"); invoke("fetch")` example) plus the section's final paragraph extending the rule symmetrically to the steady-state post-sync case.

---

### 17. Fire-and-forget `set` pre-sync queuing (default vs low-latency profile)

**Setup.** A remote proxy in PreSync with a recording client transport, plus a known-input / known-command declaration:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

proxy.setWithAck("url", "/api/users"); // call 1: id-bearing, queued
proxy.set("method", "GET");             // call 2: fire-and-forget
proxy.invoke("fetch");                   // call 3: id-bearing, queued

// Inspect outbound state BEFORE sync (the default vs low-latency choice
// is observable right here — see Expected below).
const preSyncOutbound = transport.outboundMessages()
  .filter((m) => m.type !== "sync");

// Trigger sync to let the queue drain.
transport.emitInbound({
  type: "sync",
  values: {},
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const postSyncOutbound = transport.outboundMessages()
  .filter((m) => m.type !== "sync");
```

> **`postSyncOutbound` is cumulative, not "messages emitted after sync arrival only".** Both `preSyncOutbound` and `postSyncOutbound` are snapshots of `transport.outboundMessages()` (everything the proxy has handed to the transport so far, minus the initial `{ "type": "sync" }`). So under the low-latency profile, the early-emitted `set("method", "GET")` appears in **both** snapshots — that is the intended observation, not a duplicate. The two snapshots together form a "before / after sync arrival" diff: anything present in `postSyncOutbound` but absent from `preSyncOutbound` was emitted as part of queue drain on sync arrival.

**Action.** Compare `preSyncOutbound` (what left the proxy before sync arrival) and `postSyncOutbound` (the full ordered outbound after queue drain).

**Expected (default profile — SHOULD-queue, what the reference implementation does).**
- `preSyncOutbound.length === 0` — all three calls (including the fire-and-forget `set`) are queued; nothing leaves the proxy until sync-response processing completes
- `postSyncOutbound` is exactly three messages in caller order: `[set("url", id: X), set("method", no id), cmd("fetch", id: Y)]`
- The relative order between `setWithAck("url")` and the fire-and-forget `set("method")` is preserved — the producer observes the inputs in exactly the order the consumer issued them

**Expected (low-latency profile — MAY-immediate, a documented alternative).**
- `preSyncOutbound` MAY contain the fire-and-forget `set("method", "GET")` — the implementation chose to send `set` immediately rather than queue. The id-bearing `setWithAck("url")` and `invoke("fetch")` MUST still queue (the immediate-send option is `set`-only).
- `postSyncOutbound` then contains `[set("method", no id), set("url", id: X), cmd("fetch", id: Y)]` — note the reordering: the fire-and-forget `set` lands first because it bypassed the queue.
- A low-latency-profile implementation MUST document this choice in its public API surface so consumers can audit before relying on caller-order-preserves-wire-order.

**Cross-profile invariant (BOTH profiles MUST satisfy).** Validation throws in `set()` are call-site synchronous regardless of profile. A `set("not-a-declared-input", X)` (undeclared name) and a `set("validInput", { date: new Date() })` (non-`JsonValue` value) MUST both throw synchronously from the `set()` call itself; no message is queued, no message is sent, and the consumer learns about the bug at the call site rather than via a silent drop.

**Spec reference.** [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) (`set` row in the per-call-site table) and the cross-profile validation-throw paragraph in the same table cell.

---

### 18. Late `return` after timeout MUST be dropped

**Setup.** A `setWithAckOptions` with a short timeout against a proxy that has already finished sync handshake (so the message goes on the wire directly), plus the ability to inject a late inbound `return` envelope after the timeout fires:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

// Bring the proxy to Active.
transport.emitInbound({
  type: "sync",
  values: {},
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const settleSequence = [];
const callPromise = proxy
  .setWithAckOptions("url", "/api/users", { timeoutMs: 50 })
  .then(() => settleSequence.push("resolved"))
  .catch((err) => settleSequence.push(["rejected", err?.name]));

// Capture the id the proxy assigned to this setWithAck on the wire.
const outboundSet = transport.outboundMessages()
  .find((m) => m.type === "set" && m.id !== undefined);
const id = outboundSet.id;

// Wait past the timeout — the proxy fires its local TimeoutError.
await new Promise((resolve) => setTimeout(resolve, 100));
// At this point settleSequence === [["rejected", "TimeoutError"]]

// Inject the LATE `return` envelope referencing the same id.
transport.emitInbound({ type: "return", id, value: null });
await new Promise((resolve) => setTimeout(resolve, 0));

// A subsequent normal call MUST still work — the late drop is per-id,
// not a connection-level failure. Inject the matching return explicitly
// so the vector is executable end-to-end against a recording transport.
// Capture the outbound count BEFORE issuing the follow-up so we match
// the follow-up's `cmd` rather than any pre-existing cmd("fetch") that
// a longer test scenario might have left in the recording transport.
const outboundBefore = transport.outboundMessages().length;
const followUpPromise = proxy.invoke("fetch");
const outboundCmd = transport.outboundMessages()
  .slice(outboundBefore)
  .find((m) => m.type === "cmd" && m.name === "fetch");
transport.emitInbound({ type: "return", id: outboundCmd.id, value: null });
const followUp = await followUpPromise;
```

**Action.** Inspect `settleSequence`, any warn-level logger output, and the follow-up call's outcome.

**Expected.**
- `settleSequence.length === 1` and `settleSequence[0] === ["rejected", "TimeoutError"]` — the late `return` MUST NOT re-settle the already-rejected `Promise`
- The proxy SHOULD log a warn-level message for the dropped late envelope so the unexpected late delivery is visible to diagnostics; the consumer's `Promise` MUST NOT throw or transition on the late delivery
- The transport MUST NOT be closed by the late drop — subsequent `setWithAck` / `invoke` calls on the same proxy continue to work normally

**Variant — `AbortSignal`-initiated cancellation.** The same shape applies when the caller's `AbortSignal` fires before the producer answers. The aborted call's pending entry is removed locally; a subsequent matching `return` / `throw` envelope MUST be silently dropped without re-settling the `Promise`. The cancellation is local-only — no wire-level cancellation is sent, so the producer keeps running the work and eventually emits an envelope that the late-drop rule then ignores.

**Spec reference.** [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) → "After timeout or abort settles the caller's promise, the proxy MUST NOT re-settle it if a late `return` / `throw` envelope arrives for the same `id`" and the surrounding paragraph on warn-logging.

---

### 19. Producer re-entrant getter dispatch is a producer violation

**Setup.** A producer whose declared-property getter synchronously dispatches the corresponding wc-bindable change event during the property read — exactly the case the producer MUST NOT cause per [SPEC.md § Event detail vs Property Read](SPEC.md#event-detail-vs-property-read) (producer-side rule blockquote) and the second-to-last bullet in [SPEC.md § Producer Obligations](SPEC.md#producer-obligations):

```javascript
class HostileProducer extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "h:value-changed" }],
  };

  // PRODUCER VIOLATION: synchronous re-entrant dispatch from the getter.
  get value() {
    this.dispatchEvent(
      new CustomEvent("h:value-changed", { detail: "from-getter" }),
    );
    return "from-read";
  }
}
const target = new HostileProducer();

const calls = [];
const unbind = bind(target, (name, value) => calls.push([name, value]));
unbind();
```

**Action.** Inspect `calls` (the consumer's observed `onUpdate` delivery sequence).

**Expected.**
- `calls.length === 2` — the consumer observes BOTH the re-entrant dispatch AND the initial-sync read. The adapter MUST faithfully deliver both; deduplication / detection / repair is **NOT** the adapter's job (the producer is responsible for not causing the re-entry).
- `calls[0]` is the listener-delivered event from the synchronous `dispatchEvent` inside the getter: `["value", "from-getter"]`.
- `calls[1]` is the initial-sync read's `onUpdate` call observing the property's return: `["value", "from-read"]`.
- The order is **dispatch-first, sync-second** because adapters MUST attach listeners *before* performing the initial-sync read (the registration-before-read rule, so no event is missed during the read), so the re-entrant dispatch fires the registered listener first and the initial-sync `onUpdate` runs after.

**Conformance interpretation.** This is a **negative test on the producer**, not on the adapter. An adapter that suppresses the duplicate `onUpdate`, reorders the two calls, or otherwise "repairs" the double delivery is non-conformant — it is masking a producer bug that the spec deliberately makes observable so producer authors can detect it during testing. The conformant adapter behavior is the literal sequence above; the conformant producer behavior is to NOT define such a getter (and, if a side effect like a sensor materialization is unavoidable, to perform it on construction / in a dedicated initializer instead of inside the getter — see the § Producer Obligations "side-effect-free with respect to wc-bindable change events" bullet).

**Spec reference.** [SPEC.md § Event detail vs Property Read](SPEC.md#event-detail-vs-property-read) (producer-side rule blockquote) + [SPEC.md § Producer Obligations](SPEC.md#producer-obligations) ("avoid synchronously dispatching" and "side-effect-free" bullets).

---

### 20. Reserved prototype-pollution names — `__proto__` / `constructor` / `prototype` reject at proxy / shell construction

**Setup.** Three declarations, one per reserved name, used to construct a consumer-side proxy and a producer-side shell. The reserved-name check MUST fire at construction time for both sides regardless of which descriptor list (`properties` / `inputs` / `commands`) the name lives in:

```javascript
const declProto = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "__proto__", event: "x:p-changed" }],
};

const declConstructor = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "v", event: "x:v-changed" }],
  inputs: [{ name: "constructor" }],
};

const declPrototype = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "v", event: "x:v-changed" }],
  commands: [{ name: "prototype" }],
};

class Producer extends EventTarget {}
Producer.wcBindable = declProto;  // (and the same shape for the other two)
```

**Action.** For each of the three declarations:
1. `createRemoteCoreProxy(decl, transport)` on the consumer side.
2. `new RemoteShellProxy(new Producer(), transport)` on the producer side.

Use a recording transport that asserts nothing was sent on the wire.

**Expected.**
- Both calls MUST throw synchronously with an `Error` whose `error.code === "WC_BINDABLE_RESERVED_NAME"`.
- Neither the consumer-side proxy nor the producer-side shell MUST emit any wire envelope (no `sync`, no `set`, no `cmd`) for the offending name — the check is at the construction-time gate, not at message-send time.
- The thrown Error's `message` SHOULD identify which name was rejected (so callers do not have to re-walk the declaration to find the culprit), but `error.code` is the load-bearing classifier.
- The same expectation holds whether the reserved name appears in `properties`, `inputs`, or `commands`; the gate is descriptor-list-agnostic.

**Sub-case — names on the wire.** The construction-time gate protects the names a declaration holds. Names a peer sends are tested by exact membership in the receiver's declaration, never by property access on an ordinary object ([SPEC-extensions.md § Reserved names](SPEC-extensions.md#reserved-names), rule 2). Setup:

```javascript
const decl = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "v", event: "x:v-changed" }],
  inputs: [{ name: "w" }],
  commands: [{ name: "run" }],
};
const baseline = {
  capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
  declarationFingerprint: { protocol: "wc-bindable", version: 1, properties: ["v"], inputs: ["w"], commands: ["run"] },
};
```

Action:
1. **A reserved key in `values`.** On a consumer-side proxy for `decl`, with a `bind()` recorder attached, deliver `{ type: "sync", values: JSON.parse('{"__proto__": {"polluted": 1}, "v": 1}'), ...baseline }`. `JSON.parse` makes `"__proto__"` an own key, as it is when it arrives on the wire.
2. **Names the consumer does not declare.** On a second proxy for `decl`, with a recorder attached, deliver `{ type: "sync", values: { v: 1, undeclared: 2, toString: 3 }, undefinedProperties: ["hasOwnProperty"], getterFailures: ["valueOf"], ...baseline }`.
3. **Names the producer does not declare.** To a producer-side shell over a Core that declares `decl`, deliver `{ type: "set", name: "toString", value: 1, id: "t1" }` and `{ type: "cmd", name: "hasOwnProperty", id: "t2", args: [] }`.

Expected:
- (1) The `sync` response is malformed (vector 23): the proxy enters TerminalFailure, and `proxy.set("w", 1)` then throws with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`. The recorder receives nothing, `proxy.v === undefined`, `"v" in proxy === false`, and `({}).polluted === undefined`.
- (2) The recorder receives exactly one call, `("v", 1)`. `proxy.v === 1`, `"undeclared" in proxy === false`, and `typeof proxy.toString`, `typeof proxy.hasOwnProperty` and `typeof proxy.valueOf` are still `"function"`. The proxy stays Active: `proxy.setWithAck("w", 1)` hands a `set` to the transport.
- (3) The shell answers `t1` with a `throw` whose `error.code === "WC_BINDABLE_UNDECLARED_INPUT"`, and `t2` with one whose `error.code === "WC_BINDABLE_UNDECLARED_COMMAND"`. The Core has no own `toString` property afterwards, and the shell sends nothing else.

**Implementation note.** This is the same rule as the `@wc-bindable/` prefix vector (#15), applied to the second normative reserved-name rule. Implementations that materialize per-property caches via plain `{}` (e.g. `cache[name] = value`) without this check would pollute the host object's prototype chain on a `__proto__` / `constructor` / `prototype` declaration — the construction-time rejection protects every name that comes from the declaration. It does not protect the names a peer sends, and the sub-case above tests that those are checked by exact membership. Implementations MAY *additionally* use null-prototype containers internally.

**Spec reference.** [SPEC-extensions.md § Reserved names](SPEC-extensions.md#reserved-names) (rule 2) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_RESERVED_NAME` row); for the sub-case, [§ Undefined enumeration](SPEC-extensions.md#undefined-enumeration) and [§ Order of producer-side checks](SPEC-extensions.md#order-of-producer-side-checks).

---

### 21. Duplicate pending `id` rejection (producer side)

**Setup.** A producer-side shell in Active state ([SPEC-extensions.md § Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle)). The consumer (or a test harness simulating one) sends two `cmd` envelopes carrying the **same `id`** before the first one has been settled (no `return` / `throw` emitted yet). The producer's command implementation is asynchronous so the first call is still pending when the second arrives:

```javascript
class SlowProducer extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands: [{ name: "slow", async: true }],
  };
  async slow() {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return "first-done";
  }
}

const transport = new RecordingTransport();
const shell = new RemoteShellProxy(new SlowProducer(), transport);

transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
transport.emitInbound({ type: "cmd", name: "slow", id: "dup-1", args: [] });
```

**Action.** Wait long enough for both the original `slow()` to complete and any duplicate-handling settlement to fire. Inspect `transport.sentMessages`.

**Expected.** Two conformant producer responses are defined; an implementation MUST follow exactly one of them:

**Path (a) — Log + drop (default; SHOULD prefer this for accidental-duplicate resilience):**
- The producer logs a warning naming the duplicate `id`.
- The duplicate (second) message MUST NOT execute — no second invocation of `target.slow()`.
- The original pending entry MUST NOT be canceled, rejected, or otherwise settled by the duplicate-handling code path — it continues to its natural settlement (`target.slow()` still runs and emits its `return`).
- Exactly one `{ type: "return", id: "dup-1", value: "first-done" }` envelope is sent on the wire (the original's natural reply).
- **No `return` or `throw` envelope is ever sent that carries the duplicate `id` as the response to the later message** — the response `id` would be ambiguous from the consumer's perspective (a conformant consumer would settle the *original* against it).

**Path (b) — TerminalFailure (MAY, for strict deployments treating duplicate-`id` as a protocol violation):**
- The producer-side shell becomes Disposed and releases its transport ([SPEC-extensions.md § Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle)); it logs the duplicate `id` as the reason, and MAY tag a local diagnostic with `WC_BINDABLE_DUPLICATE_ID`.
- The transport is signaled to dispose; `onClose` fires.
- The original `slow()` runs to completion on the Core, and the shell sends no reply when it settles; the consumer's calls settle on the consumer side, by the transport's close.
- The producer SHOULD NOT emit a final wire `throw` envelope carrying the duplicate `id` (or the original `id`) merely to surface the duplicate-detection reason — the local diagnostic plus the transport's close is the cleaner channel-failure signal.

**Both paths.** No double execution of `target.slow()`. No wire `return` / `throw` carrying the duplicate `id` as the later message's reply.

**Spec reference.** [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id-constraints bullet → "On the producer side, if an inbound `cmd` or id-bearing `set` carries an `id` that matches an entry the producer has not yet settled").

---

### 22. Empty-string `id` rejection (producer side)

**Setup.** A producer-side shell in Active state ([SPEC-extensions.md § Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle)). The harness emits malformed inbound messages whose `id` is `""` (or otherwise not a non-empty string):

```javascript
const transport = new RecordingTransport();
const shell = new RemoteShellProxy(new Producer(), transport);

transport.emitInbound({ type: "cmd", name: "doThing", id: "", args: [] });
transport.emitInbound({ type: "set", name: "x", value: 1, id: "" });
transport.emitInbound({ type: "cmd", name: "doThing", id: 42, args: [] });  // non-string
```

**Action.** Inspect `transport.sentMessages` and any logger output.

**Expected.**
- The producer MUST treat each as malformed and **log + drop**.
- **No `throw` reply is emitted** — a wire `throw` whose `id: ""` is unreachable for any conformant consumer (the consumer never allocates `""` to await on), so echoing it back has no recipient.
- The producer MUST NOT touch the Core: no `doThing()` invocation, no `target.x = 1` setter call.
- The transport MUST stay open — the malformed message does NOT escalate to TerminalFailure on its own (it is treated as a malformed-inbound message, not a wire-protocol disagreement).

**Conformance interpretation.** This is the carve-out from the "id-bearing malformed inbound" rule — the spec's "if any well-formed `id`-bearing message is reachable the producer MUST `throw`" requirement, which vector 41 exercises with a `set` that has an `id` and no `value`. Empty-string `id` does NOT count as "well-formed `id`-bearing" because the consumer cannot disambiguate the echoed reply, so the conformant action is silent drop with diagnostic logging — distinct from the `throw`-with-`WC_BINDABLE_PROTOCOL_ERROR` path that applies to malformed-but-id-bearing messages.

**Spec reference.** [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id-constraints bullet, first sub-bullet → "id MUST be a non-empty string ... An empty-string id does not count as 'well-formed id-bearing'").

---

### 23. Malformed `sync` ⇒ TerminalFailure (consumer side)

**Setup.** A consumer-side proxy with several queued pre-sync pending entries (one `setWithAck`, one `invoke`, plus a fire-and-forget `set`). A recording transport that delivers a malformed `sync` response (missing the required `values` field, or with `values` typed as a non-object):

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

const p1 = proxy.setWithAck("url", "/api/a");
const p2 = proxy.invoke("fetch");
proxy.set("flag", true);  // fire-and-forget

// Producer responds with a malformed sync — no `values` field.
transport.emitInbound({ type: "sync" });  // missing `values`
```

**Action.** Inspect the settlement of `p1` and `p2`, the proxy's lifecycle state, and whether the transport was disposed.

**Expected.**
- Everything below holds once the response has been processed: after `emitInbound` and one macrotask turn, with the clock nowhere near `syncTimeoutMs`. That deadline (vector 44) is for a response that never arrives; it is not a grace period for one that arrived malformed.
- Both `p1` and `p2` MUST reject **in caller order** (`p1` before `p2`).
- Each rejection's `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`.
- The proxy MUST transition to TerminalFailure.
- The transport's `dispose()` MUST be called (the proxy signals teardown).
- Any subsequent `set()` MUST throw synchronously with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` (NOT `WC_BINDABLE_PROTOCOL_ERROR` — the trigger code is distinct from the post-terminal-call code per vector 34's terminal-path rule).
- Any subsequent `setWithAck` / `invoke` MUST return an already-rejected `Promise` with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`.
- The same vector holds for any other malformed-`sync` shape: `values` present but a non-object (e.g. an array or string), `capabilities` present but non-object, `getterFailures` present but not an array of strings, `undefinedProperties` present but not an array of strings, a name that appears more than once across `values`, `undefinedProperties` and `getterFailures` (in two of them, or twice in one) — any wire-shape rule violation on the `sync` envelope follows this path. A `values` entry whose value fails `JsonValue` validation is not one: that entry is dropped and the property is treated as listed in `getterFailures`.

**Conformance interpretation.** Malformed `sync` is the **one consumer-side path** where a single malformed envelope escalates to TerminalFailure — distinct from malformed `update` (vector 32) which degrades gracefully, and distinct from malformed `return` / `throw` (vector 24) which is per-entry-recoverable. The asymmetry is deliberate: `sync` is the handshake, and continuing past a malformed handshake means the consumer cannot prove its envelope shapes will be understood by the peer (the same reasoning behind the protocol-mismatch terminal posture in vector 35).

**Spec reference.** [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (malformed `sync` row).

---

### 24. Malformed `return` / `throw` ⇒ drop or per-entry reject (consumer side)

**Setup.** A consumer-side proxy in Active state with one outstanding `setWithAck` pending entry. The harness delivers two malformed envelopes back-to-back: (a) one with a well-formed `id` matching the pending entry but a malformed body; (b) one whose `id` is non-string / missing (no pending entry could match):

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);
// (bring to Active via a valid sync response — omitted here for brevity)

const pending = proxy.setWithAck("name", "value");
const id = transport.lastSentId();  // the `id` the proxy allocated

// (a) malformed envelope whose id matches the pending entry
transport.emitInbound({ type: "return", id, value: { /* non-JsonValue */ n: NaN } });

// (b) malformed envelope with no usable id
transport.emitInbound({ type: "throw", id: 42, error: { code: "X" } });
```

**Action.** Inspect the settlement of `pending`, the proxy's lifecycle state, and any subsequent traffic.

**Expected.**
- The transport MUST NOT be closed by either malformed envelope — the proxy stays Active.
- **(a) id-matches path:** the proxy MUST reject the pending entry with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`. The rejection MUST be a **locally-synthesized synthetic error built by the consumer-side proxy** — the proxy MUST NOT pass-through the malformed `error` object (it has no protocol-defined shape).
- **(b) no-matching-id path:** the proxy MUST **drop the envelope + warn-log**. No pending entry is affected. The consumer `Promise` for any previously-issued call MUST NOT re-settle.
- A subsequent `setWithAck` / `invoke` issued after both malformed envelopes MUST behave normally (the channel stays usable; malformed `return` / `throw` is per-entry-recoverable, not channel-fatal).

**Conformance interpretation.** This is the asymmetry from vector 23 (malformed `sync` ⇒ terminal) and vector 32 (malformed `update` ⇒ drop). Malformed `return` / `throw` is **per-entry**: if the consumer can locate the pending entry via a well-formed `id`, it can synthesize a meaningful rejection (giving the caller a deterministic error.code) without escalating; if it cannot, dropping is the only safe action.

**Spec reference.** [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (malformed `return` / `throw` row).

---

### 25. `update.value` absence via key-presence check (consumer side)

**Setup.** A consumer-side proxy in Active state. Three `update` envelopes for the same property, hand-rolled to exercise the `value`-key-presence distinction:

```javascript
const observed = [];
const unbind = bind(proxy, (name, value) => observed.push([name, value]));

// 1. `value` key present, holds a defined value.
transport.emitInbound({ type: "update", name: "v", value: 42 });

// 2. `value` key present, holds `undefined`.
//    (Reachable in-process — JSON.parse would strip this. The spec
//    contract is key-presence, not value comparison.)
transport.emitInbound({ type: "update", name: "v", value: undefined });

// 3. `value` key entirely absent.
transport.emitInbound({ type: "update", name: "v" });
```

**Action.** Inspect `observed`.

**Expected.**
- After envelope 1: `observed` ends with `["v", 42]`; `proxy.v === 42`.
- After envelope 2: `observed` ends with `["v", undefined]`; the proxy's `value`-key-present envelope is treated as carrying the value, even when that value is `undefined`. The cache reflects `undefined`. The envelope is not malformed: a top-level `undefined` is what an absent key means, so it is applied although it is not a `JsonValue`. Vector 32 (c) is about every other value that fails validation, a nested `undefined` (`{ a: undefined }`, `[undefined]`) included.
- After envelope 3: `observed` ends with `["v", undefined]`; the proxy's missing-`value`-key envelope is treated as the "current value is `undefined`" wire signal per the out-of-band-undefined rule. The cache reflects `undefined`.
- The conformant detection MUST use `Object.hasOwn(msg, "value")` (or an equivalent own-key check) — **not** `msg.value === undefined`. Implementations that conflate the two are non-conformant against any non-`JSON.parse` boundary (in-process test harnesses, hand-rolled envelopes, structured-clone-capable transports that bypass JSON serialization).

**Conformance interpretation.** Post-`JSON.parse` the two cases (`value: undefined` and no `value` key) are equivalent — JSON drops own-properties whose value is `undefined` during stringify. But the spec contract is key-presence, not value comparison, because the proxy's deserializer MAY not be `JSON.parse` (a transport adapter could `JSON.parse` once and forward the parsed object, or a test could hand the proxy a synthesized envelope directly). Using `=== undefined` on the consumer side makes the proxy non-conformant on those boundaries even though it would pass against a pure WebSocket+JSON setup.

**Spec reference.** [SPEC-extensions.md § Update envelope value field](SPEC-extensions.md#update-envelope-value-field) (the `Object.hasOwn` rule).

---

### 26. Transport at-most-once delivery (transport adapter)

**Setup.** Two test modes for the transport adapter under test. The adapter wraps some underlying medium (WebSocket, MessagePort, custom pub/sub, …). The vector applies to **any** transport adapter packaged with a `{3-consumer}` / `{3-producer}` / `{3-both}` implementation:

**Mode A — duplicate-injectable medium.** The adapter's underlying medium can be coerced into duplicating frames (a controllable mock, an adapter wrapping a pub/sub bus, a transport whose retry layer can replay an accepted send):

```javascript
const peer = createRecordingPeer();
const adapter = new MyTransport(peer.underlying);
adapter.send({ type: "set", name: "x", value: 1 });

// Inject a duplicate at the underlying medium.
peer.duplicateLastFrame();
```

**Mode B — non-duplicating medium.** The adapter's underlying medium cannot duplicate frames under test (strict in-process mock, WebSocket-over-TCP with no proxy in front of it, single-`MessagePort` peer-to-peer). The duplicate-injection setup is unreachable.

**Which mode applies.** The medium the adapter is built for decides, not what a test double can be made to do. A mock socket can emit one frame twice; a WebSocket cannot. An adapter for a WebSocket is therefore a Mode B adapter: it carries no sequence number, it cannot tell a duplicated frame from an envelope the peer sent twice, and handing both to `onMessage` is correct. Mode A is for an adapter whose real medium can duplicate, and which for that reason has de-duplication or duplicate detection of its own to test.

**Action.**

- **Mode A:** record every `onMessage` invocation on the peer. Inject one duplicate at the underlying medium.
- **Mode B:** drive the adapter over a double of its medium that delivers each frame once, as the medium does, and count the frames it writes and the `onMessage` calls it makes.

**Expected.**

**Mode A — at-most-once via runtime defense.** The adapter MUST satisfy ONE of:
- **(i) De-duplication at the adapter boundary.** The peer's `onMessage` fires **exactly once** for the original frame; the duplicate is silently filtered before invoking `onMessage`. The adapter's de-duplication metadata (sequence number, nonce, etc.) MUST live outside the wc-bindable protocol envelope (typically on the adapter's own framing layer) and MUST be stripped before `onMessage` invocation — see the spec's "De-duplication metadata is transport-private" rule.
- **(ii) Terminal-failure on observed duplication.** The adapter detects the duplicate and treats it as a non-resumable transport failure: `onClose` fires, subsequent traffic is dropped, no further `onMessage` invocations occur.

Silent double-delivery (peer's `onMessage` fires twice for one accepted `send()`) is **non-conformant** under Mode A.

**Mode B — at-most-once by construction.** The underlying medium delivers each accepted frame exactly once, and the adapter is a pass-through with no retry or replay path that could call `onMessage` twice for one accepted `send()`. The inspection is run as a test:
- Every accepted `send()` writes exactly one frame to the medium, holding the envelope and nothing else, and no further frame follows as time passes.
- Messages the adapter buffers before the medium is open are written once when it opens.
- A `send()` the adapter refused (it threw) is never written later.
- Every frame from the medium calls `onMessage` exactly once, also after the handler has been replaced, and also when the medium offers more than one listener API.

Implementations SHOULD document which of the two satisfaction modes their adapter uses, so reviewers can locate the right test surface.

**Conformance interpretation.** Silent duplicate delivery is the most dangerous mode the spec defends against: fire-and-forget `set` (no `id`, at-most-once by design) has **no application-layer deduplication mechanism**, so a duplicated `set("count", n+1)` against a non-idempotent setter applies twice with no detectable signal at either end. The id-bearing call methods (`setWithAck` / `invoke`) are not safer: a duplicated `cmd` or id-bearing `set` is stopped only while the original is unanswered, by the producer's duplicate-`id` check (vector 21). Once the original has been answered the duplicate runs again, and the consumer drops its reply as a late envelope (vector 18). Duplicate delivery is therefore unsafe for every call method, and the adapter MUST NOT rely on the proxy or the shell to absorb it.

**Spec reference.** [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) invariant 7 (At-most-once delivery) + the "De-duplication metadata is transport-private" paragraph immediately below it.

---

### 27. `dispose()` — pending entries reject in caller order; late envelopes dropped

**Setup.** A remote proxy in Active state with three outstanding pending entries issued in caller order (`setWithAck`, `invoke`, `setWithAck`), plus a recording transport that can inject late inbound envelopes after `dispose()`:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

// Bring to Active.
transport.emitInbound({
  type: "sync",
  values: {},
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const settleOrder = [];
const p1 = proxy.setWithAck("url", "/api/users")
  .catch((e) => settleOrder.push(["p1", e?.code, e?.name]));
const p2 = proxy.invoke("fetch")
  .catch((e) => settleOrder.push(["p2", e?.code, e?.name]));
const p3 = proxy.setWithAck("method", "POST")
  .catch((e) => settleOrder.push(["p3", e?.code, e?.name]));

// Capture the on-wire ids before dispose so we can inject late envelopes.
const outbound = transport.outboundMessages();
const id1 = outbound.find((m) => m.type === "set" && m.name === "url").id;
const id2 = outbound.find((m) => m.type === "cmd" && m.name === "fetch").id;
const id3 = outbound.find((m) => m.type === "set" && m.name === "method").id;

// Action: dispose.
proxy.dispose();

await Promise.allSettled([p1, p2, p3]);
```

**Action.** Inspect `settleOrder`, then inject late envelopes for the disposed ids and verify they do not re-settle.

```javascript
// Inject late envelopes for already-rejected ids. `settleOrder` gets one entry
// each time a call's own Promise settles, so it must not grow.
const settledBefore = settleOrder.length;                     // 3
const outboundBefore = transport.outboundMessages().length;
transport.emitInbound({ type: "return", id: id1, value: "should be dropped" });
transport.emitInbound({ type: "throw",  id: id2, error: { name: "X", message: "should be dropped" } });
transport.emitInbound({ type: "return", id: id3, value: null });
await new Promise((resolve) => setTimeout(resolve, 0));

// Action 2: subsequent dispose() call is a safe no-op (idempotent).
proxy.dispose();
```

**Expected.**
- `settleOrder.length === 3` and the entries appear in **caller order** — `[["p1", "WC_BINDABLE_DISPOSED", ...], ["p2", "WC_BINDABLE_DISPOSED", ...], ["p3", "WC_BINDABLE_DISPOSED", ...]]` — regardless of `Map` iteration order in the proxy's internal `id → pending` table. Both the **caller-order** rule and the `error.code === "WC_BINDABLE_DISPOSED"` rule are load-bearing per [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) (the locally-synthesized-error MUST). Implementations MAY also carry a richer `error.name` / `error.message` for human diagnostics, but the `code` value MUST be `WC_BINDABLE_DISPOSED` (not `WC_BINDABLE_PROTOCOL_ERROR`, which is reserved for wire-protocol bugs per the registry).
- `settleOrder.length === settledBefore` and `transport.outboundMessages().length === outboundBefore` after the three late envelopes — no call settles a second time, and none of the envelopes is answered. Delivering them does not throw. The proxy SHOULD log a warn-level entry for each late envelope it drops, but MUST NOT throw, MUST NOT reopen the transport, and MUST NOT re-fire `onUpdate` for any property.
- The second `proxy.dispose()` call returns without throwing — `dispose()` is unconditionally idempotent.
- After `dispose()`: `proxy.set("x", 1)` MUST throw synchronously with the same `error.code === "WC_BINDABLE_DISPOSED"` on the thrown Error; `proxy.setWithAck("x", 1)` / `proxy.invoke("fetch")` MUST return an already-rejected `Promise` with the same code.

**Spec reference.** [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods) (`dispose` row), [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) ("the `id → pending` table is the integration point" note about FIFO drain order), [§ AckOptions](SPEC-extensions.md#ackoptions) (late-envelope drop rule).

---

### 28. `reconnect()` after TerminalFailure — fresh `sync`, no pending replay

> **Applicability.** This vector tests `reconnect()`, which is **OPTIONAL** per [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods). Implementations that omit `reconnect` from their public surface are conformant and this vector is N/A — the conformant equivalent for the consumer is `dispose()` followed by constructing a new proxy. Implementations that ship `reconnect()` MUST pass this vector.

**Setup.** A remote proxy that has been brought to Active, then driven to TerminalFailure (via `transport.simulateTerminalFailure()` or equivalent — explicit `onClose` firing followed by the transport refusing further `send()`). The proxy's pending-entry queue is drained by the TerminalFailure transition per vector 27's rule.

```javascript
const transport1 = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport1);

transport1.emitInbound({
  type: "sync",
  values: { url: "/api/old" },
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

// Issue a pending setWithAck that will get drained on TerminalFailure.
let drainCode;
const drainedPromise = proxy.setWithAck("url", "/api/users")
  .catch((e) => { drainCode = e?.code; });

// Drive to TerminalFailure.
transport1.simulateTerminalFailure();
await drainedPromise; // settle (rejected) per vector 27 — drainCode now set

// Action: reconnect with a fresh transport.
const transport2 = new RecordingTransport();
proxy.reconnect(transport2);
```

**Action.** Inspect what `transport2` observes, and verify `transport2` does NOT see any replay of the previously-rejected `setWithAck("url", "/api/users")` message.

**Expected.**
- `drainCode === "WC_BINDABLE_TERMINAL_FAILURE"` — the pending entry drained by the TerminalFailure transition MUST reject with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` per [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) (distinct from `WC_BINDABLE_DISPOSED` because the consumer did not call `dispose()`; the transport itself reached terminal state).
- `transport2.outboundMessages()` contains exactly ONE message immediately after `reconnect()`: a fresh `{ "type": "sync" }` envelope. The proxy MUST send a new sync request as part of reconnect — it MUST NOT assume the producer remembers any prior state.
- `transport2.outboundMessages()` MUST NOT contain a replayed `{ type: "set", name: "url", value: "/api/users", id: ... }` envelope — the previously-rejected pending entry has already been settled (Rejected) on the consumer's side, and the spec deliberately does NOT auto-replay drained entries against a new transport (the consumer cannot tell which entries already reached the producer over the dying transport — see [SPEC-extensions.md § Failure & recovery quick reference](SPEC-extensions.md#failure--recovery-quick-reference), "Terminal transport failure" row in the Retry guidance table).
- The proxy's cache MUST be preserved across the Reconnecting transition per vector 29 — `proxy.url === "/api/old"` immediately after `reconnect()` returns (still holding the pre-failure last-known value). The new value arrives once the fresh `sync` response lands on `transport2`.

**Negative companions (synchronous throws).**
- `proxy.dispose(); proxy.reconnect(transport3)` MUST throw synchronously — reconnect on a disposed proxy is a programmer error. `transport3` is not attached: it records no outbound message, not even a `sync` request.
- `proxy.reconnect(anotherTransport)` while the existing transport is still healthy (Active state) MUST throw synchronously — re-attaching to a live connection is a programmer error.

**Spec reference.** [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods) (`reconnect` row), [§ Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) (TerminalFailure → Reconnecting → PreSync transition), [§ Failure & recovery quick reference](SPEC-extensions.md#failure--recovery-quick-reference) (Retry guidance table, "Terminal transport failure" row).

---

### 29. Cache validity across TerminalFailure / Reconnecting

**Setup.** A remote proxy brought to Active with a non-trivial cache:

```javascript
const transport1 = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport1);

transport1.emitInbound({
  type: "sync",
  values: { value: 42, label: "hello" },
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

// Sanity: cache is populated.
console.assert(proxy.value === 42 && proxy.label === "hello");
console.assert("value" in proxy && "label" in proxy);
```

**Action.** Drive the proxy through TerminalFailure and Reconnecting, observing the cache at each step.

```javascript
// Step 1: TerminalFailure. Cache MUST be preserved.
transport1.simulateTerminalFailure();
const valueAfterTerminal  = proxy.value;
const labelAfterTerminal  = proxy.label;
const valueInAfterTerminal  = "value" in proxy;
const labelInAfterTerminal  = "label" in proxy;

// Step 2: Reconnect with a fresh transport. Cache MUST still be preserved
//          until the new sync response is processed.
const transport2 = new RecordingTransport();
proxy.reconnect(transport2);
const valueAfterReconnect = proxy.value;
const labelAfterReconnect = proxy.label;

// Step 3: New sync arrives. `value` updated to a new number; `label` no
//          longer in `values` or `undefinedProperties` (producer dropped it).
transport2.emitInbound({
  type: "sync",
  values: { value: 99 },
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const valueAfterResync = proxy.value;
const labelAfterResync = proxy.label;
const labelInAfterResync = "label" in proxy;
```

**Expected.**
- `valueAfterTerminal === 42` and `labelAfterTerminal === "hello"` — the cache is preserved through TerminalFailure. Reads MUST NOT return `undefined` merely because the transport is terminal.
- `valueInAfterTerminal === true` and `labelInAfterTerminal === true` — `name in proxy` stays `true` for cached names during TerminalFailure. The `has`-trap MUST NOT flip to `false` until a new `sync` response says so.
- `valueAfterReconnect === 42` and `labelAfterReconnect === "hello"` — Reconnecting before the new sync arrives is observationally identical to TerminalFailure for cache reads. The cache changes only as part of the new sync-response processing.
- After the new sync: `valueAfterResync === 99` (cache updated from the new snapshot, `onUpdate("value", 99)` re-fires per [§ Consumer-side sync-response handling](SPEC-extensions.md#consumer-side-sync-response-handling--reference-pseudocode)).
- After the new sync: `labelAfterResync === undefined` and `labelInAfterResync === false` — the producer dropped `label` from both `values` and `undefinedProperties`, so the cache entry MUST be removed and `has` MUST flip to `false`. NO synthetic removal event is dispatched (the protocol does not surface property removal as a `bind()` event — adapters that need to detect this should compare against their own snapshot, per the [§ Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle) diff rules).

**Variant — TransientFailure.** Same posture: simulate a transient outage (transport's own backoff layer is masking a network blip, the proxy has NOT been told the transport is terminal). The cache MUST behave identically to the TerminalFailure case above — preserved as-is, no entries cleared, no events re-fired on entering TransientFailure.

**Variant — a new sync that changes nothing.** Bring the proxy to Active with `values: { value: 42 }` and `undefinedProperties: ["label"]`, call `bind()`, then drive it through TerminalFailure and `reconnect()` as above and deliver the *same* `sync` response on the new transport. `onUpdate` MUST fire once for `"value"` (with `42`) and once for `"label"` (with `undefined`, per vector 6), although neither differs from the cache: a sync delivers the current state, not a delta, and the proxy MUST NOT suppress the unchanged values on the consumer's behalf.

**Spec reference.** [SPEC-extensions.md § Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle) (the per-state behavior table and the diff rule on new `sync` arrival).

---

### 30. Locally-synthesized errors MUST carry `code`

**Setup.** A remote proxy in Active state with a mock producer that lets the test force each of the canonical locally-synthesized failure modes (a)–(g); sub-case (h) adds the application-error code checks.

**Action.** Trigger each failure mode and inspect `error.code` on the rejection:

```javascript
// (a) Timeout — short-deadline call against an unresponsive producer.
async function testTimeout() {
  let err;
  try {
    await proxy.setWithAckOptions("x", 1, { timeoutMs: 1 });
  } catch (e) { err = e; }
  return err.code; // expected: "WC_BINDABLE_TIMEOUT"
}

// (b) Abort — abort after send.
async function testAbort() {
  const ac = new AbortController();
  const p = proxy.invokeWithOptions("fetch", [], { signal: ac.signal });
  ac.abort();
  let err;
  try { await p; } catch (e) { err = e; }
  return err.code; // expected: "WC_BINDABLE_ABORTED"
}

// (c) Invalid JsonValue — value carries a Date.
async function testInvalidJson() {
  let err;
  try {
    await proxy.setWithAck("x", new Date());
  } catch (e) { err = e; }
  return err.code; // expected: "WC_BINDABLE_INVALID_JSON_VALUE"
}

// (d) Malformed sync ⇒ TerminalFailure drain (per vector 23).
async function testMalformedSync() {
  const t = new RecordingTransport();
  const p = createRemoteCoreProxy(declaration, t);
  const pending = p.setWithAck("x", 1).catch((e) => e);
  // Producer sends a malformed sync (missing `values`).
  t.emitInbound({ type: "sync" });
  const err = await pending;
  return err.code; // expected: "WC_BINDABLE_PROTOCOL_ERROR"
}

// (e) dispose() drains pending (per vector 27).
async function testDisposed() {
  const t = new RecordingTransport();
  const p = createRemoteCoreProxy(declaration, t);
  t.emitInbound({ type: "sync", values: {}, ...baseline });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pending = p.setWithAck("x", 1).catch((e) => e);
  p.dispose();
  const err = await pending;
  return err.code; // expected: "WC_BINDABLE_DISPOSED"
}

// (f) Transport TerminalFailure drains pending (per vector 28).
async function testTerminalFailure() {
  const t = new RecordingTransport();
  const p = createRemoteCoreProxy(declaration, t);
  t.emitInbound({ type: "sync", values: {}, ...baseline });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pending = p.setWithAck("x", 1).catch((e) => e);
  t.simulateTerminalFailure();
  const err = await pending;
  return err.code; // expected: "WC_BINDABLE_TERMINAL_FAILURE"
}

// (g) Invalid AckOptions.timeoutMs (negative / non-finite / non-numeric).
async function testInvalidAckOptions() {
  const t = new RecordingTransport();
  const p = createRemoteCoreProxy(declaration, t);
  t.emitInbound({ type: "sync", values: {}, ...baseline });
  await new Promise((resolve) => setTimeout(resolve, 0));
  let err;
  try {
    await p.setWithAckOptions("x", 1, { timeoutMs: -1 });
  } catch (e) { err = e; }
  return { code: err.code, name: err.name };
  // expected: { code: "WC_BINDABLE_INVALID_ACK_OPTIONS", name: "RangeError" }
}

// (h) Application-error codes. Consumer half: a hand-built inbound `throw`
// carrying an application code.
async function testCodePassThrough() {
  const t = new RecordingTransport();
  const p = createRemoteCoreProxy(declaration, t);
  t.emitInbound({ type: "sync", values: {}, ...baseline });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pending = p.invoke("fetch").catch((e) => e);
  const { id } = t.sentMessages.at(-1);
  t.emitInbound({ type: "throw", id, error: { name: "Error", message: "denied", code: "MYAPP_DENIED" } });
  return (await pending).code; // expected: "MYAPP_DENIED"
}

// (h) End to end: a real producer-side shell and consumer-side proxy over an
// in-process transport pair, so the producer's handling of `code` is exercised.
class Thrower extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands: [{ name: "app" }, { name: "spoofError" }, { name: "spoofPlain" }, { name: "nonError" }],
  };
  app()        { throw Object.assign(new Error("app"), { code: "MYAPP_DENIED" }); }
  spoofError() { throw Object.assign(new Error("spoof"), { code: "WC_BINDABLE_DISPOSED" }); }
  spoofPlain() { throw { code: "WC_BINDABLE_TIMEOUT" }; }   // a plain object, not an Error
  nonError()   { throw "oops"; }
}
async function testApplicationCodes(proxy /* bound to a RemoteShellProxy over new Thrower() */) {
  const settle = (p) => p.then(() => null, (e) => e);
  return {
    app:        await settle(proxy.invoke("app")),
    spoofError: await settle(proxy.invoke("spoofError")),
    spoofPlain: await settle(proxy.invoke("spoofPlain")),
    nonError:   await settle(proxy.invoke("nonError")),
  };
}
```

**Expected.**
- `testTimeout()` resolves to `"WC_BINDABLE_TIMEOUT"`.
- `testAbort()` resolves to `"WC_BINDABLE_ABORTED"`.
- `testInvalidJson()` resolves to `"WC_BINDABLE_INVALID_JSON_VALUE"`.
- `testMalformedSync()` resolves to `"WC_BINDABLE_PROTOCOL_ERROR"`.
- `testDisposed()` resolves to `"WC_BINDABLE_DISPOSED"` (NOT `WC_BINDABLE_TERMINAL_FAILURE` and NOT `WC_BINDABLE_PROTOCOL_ERROR` — the dispose was consumer-initiated, not a transport outage or wire bug).
- `testTerminalFailure()` resolves to `"WC_BINDABLE_TERMINAL_FAILURE"` (NOT `WC_BINDABLE_DISPOSED` — the transport reached terminal state on its own; the consumer did not call `dispose()`).
- `testInvalidAckOptions()` resolves to `{ code: "WC_BINDABLE_INVALID_ACK_OPTIONS", name: "RangeError" }`. The `code` value MUST NOT be `WC_BINDABLE_PROTOCOL_ERROR` — nothing on the wire is malformed; this is a call-site argument validation failure, symmetric with `WC_BINDABLE_INVALID_JSON_VALUE` for the `value` / `args` validation gate. The `name` value MUST be exactly `"RangeError"` per the RangeError-shaped definition in [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) — the spec's minimum requirement is `error.name === "RangeError"` regardless of whether the implementation actually constructs the rejection with `new RangeError(...)` (cross-realm / non-JS implementations are not required to preserve `instanceof RangeError`, so the test asserts on `name` rather than prototype identity).

  > **Vector scope: error-shape only, not synchrony.** The spec ALSO requires the returned `Promise` to be **synchronously** already-rejected (not microtask-deferred) per [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions), but this vector's `try / await / catch` shape cannot distinguish the two — both produce identical observable behavior under `await`. The "did not throw synchronously" half of the spec rule IS exercised here (a synchronous throw would skip the `catch` branch and fail the test), but "the returned Promise was already in rejected state at function return" is not. Tightening that check requires a different observation pattern (`Promise.race` against a sentinel, inspecting Promise state via host introspection, etc.) and is tracked as future-work — see "[Synchrony of `setWithAckOptions` / `invokeWithOptions` invalid-`timeoutMs` rejection](#what-this-list-does-not-cover)". An implementation that passes vector 30 (g) is conformant on the error-shape rule; conformance on the synchrony rule rests on the spec text alone until the future-work vector lands.
- `testCodePassThrough()` resolves to `"MYAPP_DENIED"`: the consumer surfaces the producer's wire `code` faithfully and MUST NOT inject a code of its own for an application-origin throw (emission site B, pass-through row).
- Repeat `testCodePassThrough()` with `code: "WC_BINDABLE_DISPOSED"` (and with `"WC_BINDABLE_TIMEOUT"`, `"WC_BINDABLE_TERMINAL_FAILURE"`) in the hand-built `throw`: it resolves to `"WC_BINDABLE_REMOTE_THROW"`. These codes are reserved for consumer-side synthesis, so the pass-through row's exception applies — a producer never sends them, and surfacing one would let an application value impersonate a lifecycle state.
- `testApplicationCodes()`:
  - `app` is an `Error`. A producer that forwards application codes (the reference implementation does) delivers `code === "MYAPP_DENIED"`; one that does not delivers `"WC_BINDABLE_REMOTE_THROW"` or no `code`. All three are conformant.
  - `spoofError.code` is NOT `"WC_BINDABLE_DISPOSED"` and `spoofPlain.code` is NOT `"WC_BINDABLE_TIMEOUT"` — an application throw MUST NOT reach the consumer carrying a registered protocol code, whether it was thrown as an `Error` or as a plain object. A producer that forwards application codes replaces such a code with `"WC_BINDABLE_REMOTE_THROW"`; omitting `code` is also conformant. (The reference implementation replaces every top-level string `code` beginning with `WC_BINDABLE_` that its shell did not synthesize itself.) Without this rule an application could make a consumer's recovery branch treat a live proxy as disposed.
  - `nonError` is an `Error` instance (the consumer MUST reject with an `Error` regardless of what was thrown), and `nonError.name === "NonErrorThrow"`, `nonError.message === "oops"`. The producer MUST put `"NonErrorThrow"` on the wire ([SPEC-extensions.md § Canonical mapping for non-Error throws](SPEC-extensions.md#canonical-mapping-for-non-error-throws)); the consumer SHOULD preserve `name` and `message`.

**Why the three transport-side codes are distinct.** `WC_BINDABLE_DISPOSED` is a consumer-intentional teardown (the proxy is, by contract, never reusable; `reconnect()` MUST throw on it). `WC_BINDABLE_TERMINAL_FAILURE` is a transport-level outage (the proxy stays alive for `reconnect()` if the implementation supports it). `WC_BINDABLE_PROTOCOL_ERROR` is a wire bug (malformed envelope, unexpected wire state — investigate the producer / consumer / transport adapter version mismatch). Conflating any two of them into the same code prevents the consumer from making the right recovery decision (reconstruct vs reconnect vs file a bug).

**Application-throw companion.** Producer-side application throws (a setter or command implementation that throws a non-protocol error) MAY carry `code === "WC_BINDABLE_REMOTE_THROW"` or MAY omit `code` entirely, or MAY carry an application-namespaced code (e.g. `"MYAPP_VALIDATION_FAILED"`). The vector's strict rule is: an application throw MUST NOT carry any other `WC_BINDABLE_*` code from the registry — re-using e.g. `WC_BINDABLE_TIMEOUT` for an application throw is non-conformant because it would collide with the consumer's `code`-pattern-matching for the canonical timeout failure.

**Why the assertion is on `code` and not `name`.** `error.name` varies across runtimes (`"TimeoutError"` in some, `"AbortError"` in others, `"Error"` as a fallback). `error.message` is human-readable and may be localized. The `code` field exists specifically to survive both axes; tests that match on `name` or `message` instead are testing implementation drift rather than the protocol contract.

**Spec reference.** [SPEC-extensions.md § Error envelope → Producer-side code-emission rule](SPEC-extensions.md#error-envelope) (origin-conditional MUST / MAY) and the registry table immediately above it.

---

### 31. `getterFailures` does NOT touch cache; subsequent `update` recovers

**Setup.** A remote proxy that has cached a non-`undefined` value, then receives a re-sync — the `sync` response on a new transport, attached with `reconnect()` after the first one closed — whose response advertises `getterFailures` for that property.

```javascript
const transport1 = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport1);

// First sync: v == 42, capability bits asserted.
transport1.emitInbound({
  type: "sync",
  values: { v: 42 },
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const calls = [];
const warns = [];
bind(proxy, (name, value) => calls.push([name, value]));
const proxyLogger = { warn: (msg) => warns.push(msg) }; // implementation-specific injection

// Sanity: cache and bind initial sync.
console.assert(proxy.v === 42);
console.assert(calls.length === 1 && calls[0][0] === "v" && calls[0][1] === 42);
calls.length = 0; // reset call tracker for the next phase

// Action 1: force a re-sync whose response says `v` failed to read.
// A consumer sends one `sync` request per transport, and `reconnect()` throws
// while the transport is healthy (vector 28), so the first one is closed first.
transport1.simulateTerminalFailure();
const transport2 = new RecordingTransport();
proxy.reconnect(transport2);
transport2.emitInbound({
  type: "sync",
  values: {},                             // v intentionally omitted
  getterFailures: ["v"],                  // ... because the read threw on the producer
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected (re-sync arrival).**
- `proxy.v === 42` and `"v" in proxy === true` — the cache is **preserved**, NOT reverted to `undefined`, and the `has` trap answers from it ([SPEC-extensions.md § Consumer-side proxy `has` trap contract](SPEC-extensions.md#consumer-side-proxy-has-trap-contract)). A getter failure is a *property-level* failure assertion, not a state assertion (see [SPEC-extensions.md § `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics)).
- `calls.length === 0` — no `onUpdate` is dispatched for `v` as part of the failed-getter sync. A name in `getterFailures` is not a state assertion: the consumer neither reverts it to `undefined` nor removes it (see [§ Consumer-side sync-response handling](SPEC-extensions.md#consumer-side-sync-response-handling--reference-pseudocode)).
- `warns.length >= 1` and at least one entry mentions `v` — the consumer logs the producer-side getter failure for diagnostics.

**Action 2.** The producer recovers and emits a normal `update` for `v`:

```javascript
transport2.emitInbound({ type: "update", name: "v", value: 99 });
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected (recovery).**
- `proxy.v === 99` — the cache updates normally; the getter failure does NOT permanently taint the property.
- `calls.length === 1` and `calls[0] === ["v", 99]` — `onUpdate` fires for the recovered value.

**Spec reference.** [SPEC-extensions.md § `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics) + [§ Consumer-side sync-response handling](SPEC-extensions.md#consumer-side-sync-response-handling--reference-pseudocode) (the "`getterFailures` does NOT touch the cache" notice in step 3) + [§ Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle) (re-sync diff rule for `getterFailures`).

---

### 32. Malformed `update` drops + warns; transport stays open; next valid `update` processed

**Setup.** A remote proxy in Active state with a recording transport and a known cached value:

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

transport.emitInbound({
  type: "sync",
  values: { value: "initial" },
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));

const calls = [];
const warns = [];
bind(proxy, (name, value) => calls.push([name, value]));
calls.length = 0; // reset for the malformed-injection phase

// Pre-condition: transport is open.
console.assert(!transport.isClosed());
```

**Action.** Inject a malformed `update`, then a valid one:

```javascript
// (a) Missing `name`.
transport.emitInbound({ type: "update", value: "oops" });
// (b) Non-string `name`.
transport.emitInbound({ type: "update", name: 42, value: "oops" });
// (c) Present `value` that fails JsonValue validation.
transport.emitInbound({ type: "update", name: "value", value: { d: new Date() } });

await new Promise((resolve) => setTimeout(resolve, 0));

// After the three malformed injections:
const callsAfterBad = calls.slice();
const transportOpenAfterBad = !transport.isClosed();
const valueAfterBad = proxy.value;

// (d) Valid update lands normally.
transport.emitInbound({ type: "update", name: "value", value: "ok" });
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected.**
- `callsAfterBad.length === 0` — no `onUpdate` fires for the three malformed envelopes. The `bind()` consumer MUST NOT see any of them.
- `transportOpenAfterBad === true` — the malformed envelopes MUST NOT close the transport. Unlike malformed `sync` (vector 23), malformed `update` is per-message degradation, not connection-level failure.
- `valueAfterBad === "initial"` — the proxy's cache for `value` MUST NOT be touched by the malformed envelopes (the JsonValue-validation failure on case (c) MUST be detected *before* the cache write, not after). A present `value` that is `undefined` itself is not case (c): it is applied as a transition to `undefined` (vector 25).
- The proxy SHOULD log a warn-level entry naming the failing field for each malformed envelope (`name` missing, `name` non-string, `value` failed `JsonValue`).
- After (d) lands: `calls.length === 1`, `calls[0] === ["value", "ok"]`, and `proxy.value === "ok"` — the next valid `update` is processed normally. Subsequent `setWithAck` / `invoke` calls on the same proxy MUST continue to work.

**Spec reference.** [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (malformed `update` row — drop + warn + connection liveness preserved).

---

### 33. Deferred initial-sync throw — `unbind()` is a literal no-op afterward

> **Applicability.** Same scope as vector 13 — general-purpose browser JS implementations claiming `{1O}` that support `syncOn: "connect"` on `HTMLElement` targets. Skip applies under the spec-defined fallback conditions (non-browser runtime, non-`HTMLElement` target, explicitly scoped profile that documents non-support).

**Setup.** A bindable custom element whose property getter throws on read, used via `syncOn: "connect"` so the throw lands inside the deferred-sync `MutationObserver` microtask:

```javascript
class T extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
  };
  get value() { throw new Error("getter-throws-on-read"); }
}
const tag = `t-deferred-throw-${crypto.randomUUID()}`;
customElements.define(tag, T);
const target = document.createElement(tag);

// Track the two asynchronous error channels during the deferred-throw window,
// each in its own list: an uncaught error, and an unhandled promise rejection.
const uncaught = [];
const rejections = [];
const onError = (e) => { uncaught.push(e.error ?? e); e.preventDefault?.(); };
const onRejection = (e) => { rejections.push(e.reason ?? e); e.preventDefault?.(); };
window.addEventListener("error", onError);
window.addEventListener("unhandledrejection", onRejection);

// Track listener removals on `target` so we can assert cleanup ran.
const removedEvents = [];
const realRemove = target.removeEventListener.bind(target);
target.removeEventListener = (type, ...rest) => {
  removedEvents.push(type);
  realRemove(type, ...rest);
};

// bind() returns synchronously — the throw will land in the microtask.
const unbind = bind(target, () => {}, { syncOn: "connect" });
```

**Action.** Connect the target so the deferred sync runs (and throws), then call `unbind()` and assert it is a no-op:

```javascript
document.body.appendChild(target);
// Wait for the MutationObserver microtask + the deferred-sync throw to surface.
await new Promise((resolve) => setTimeout(resolve, 0));

// At this point: the getter throw fired inside the deferred-sync microtask,
// the adapter tore down its cleanups, the throw surfaced as an uncaught
// error on the microtask. Now call unbind:
let unbindThrew = false;
const removedCountBeforeUnbind = removedEvents.length;
try { unbind(); } catch { unbindThrew = true; }
const removedCountAfterUnbind = removedEvents.length;

// Second call must also be safe.
try { unbind(); } catch { unbindThrew = true; }

window.removeEventListener("error", onError);
window.removeEventListener("unhandledrejection", onRejection);
```

**Expected.**
- `uncaught.length >= 1` and at least one entry's message includes `"getter-throws-on-read"` — the deferred throw surfaces as an uncaught error on the microtask (`window.onerror` / `reportError`), NOT as a synchronous throw on the `bind()` call frame the caller was holding.
- `rejections.length === 0` — it is reported as an uncaught error and not as an unhandled promise rejection. The two channels are distinct and an implementation MUST NOT convert one into the other ([SPEC.md § Teardown Contract](SPEC.md#teardown-contract)); the rejection channel is where a deferred `syncOn: "define"` bind reports (vector 38).
- `removedCountBeforeUnbind === removedCountAfterUnbind` — `unbind()` MUST be a literal no-op. The cleanup-on-throw path already removed every listener and disconnected the `MutationObserver` before the throw escaped; the closure's `disposed` re-entry guard was set during that path, so `unbind()` returns immediately without re-walking the cleanup list (which would trigger a second `removeEventListener` per registered listener and corrupt counters / produce duplicate calls).
- `unbindThrew === false` — `unbind()` MUST NOT throw, even though the underlying state machine reached Disposed via the install-throw path rather than via consumer-initiated cleanup.
- The second `unbind()` call MUST also be a safe no-op (re-entry idempotency).

**Why this matters.** Without the closure-level re-entry guard, a deferred throw cleans up the listener set inside the catch path, but the caller's later `unbind()` call would re-walk the cleanup list — calling `removeEventListener` a second time per listener. On a friendly target the DOM swallows the second removal; on a hostile `Proxy`-wrapped target whose `removeEventListener` counts each call, the second walk corrupts state and may throw, and the `bind()` API contract degrades from "deterministic no-op" to "implementation-dependent".

**Spec reference.** [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) (the "If a *deferred* initial-sync (`syncOn: \"connect\"`) throws" paragraph — "calling it after the deferred throw is a literal no-op thanks to the re-entry guard mandated by the idempotency MUST"), [§ bind() state machine summary](SPEC.md#bind-state-machine-summary) (InitialSyncing → Disposed via deferred throw → terminal).

---

### 34. `set()` — sync throw on terminal, no throw on transient outage

> **Why a mock transport.** [SPEC-extensions.md § Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2) defines the terminal-vs-transient distinction in transport-implementation-defined terms (which signal each transport treats as terminal: `onClose`, `send`-throw, explicit `dispose()`). A canonical cross-implementation vector therefore uses a **mock transport with explicit `setTerminal()` / `setTransient()` hooks** so the test can force each state directly rather than depending on a real network's timing.

**Setup.** A mock transport with explicit state hooks, plus a proxy in Active state with at least one declared input.

```javascript
class MockTransport {
  constructor() {
    this.state = "active";            // "active" | "transient" | "terminal"
    this.sent = [];
    this.onMessageHandler = null;
    this.onCloseHandler = null;
  }
  send(msg) {
    if (this.state === "terminal") throw new Error("transport is terminal");
    if (this.state === "transient") { /* silently drop — masking the outage */ return; }
    this.sent.push(msg);
  }
  onMessage(h)  { this.onMessageHandler = h; }
  onClose(h)    { this.onCloseHandler = h; }
  emitInbound(m) { this.onMessageHandler?.(m); }
  setTransient() { this.state = "transient"; /* NO onClose fired */ }
  setTerminal()  { this.state = "terminal"; this.onCloseHandler?.(); }
}

const transport = new MockTransport();
const proxy = createRemoteCoreProxy(declaration, transport);

transport.emitInbound({
  type: "sync",
  values: {},
  ...baseline,
});
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Action — transient path.**

```javascript
transport.setTransient();

let threwOnTransient = false;
const sentCountBefore = transport.sent.length;
try { proxy.set("x", 1); } catch { threwOnTransient = true; }
const sentCountAfter = transport.sent.length;
```

**Expected — transient.**
- `threwOnTransient === false` — `set()` MUST NOT throw synchronously while the transport is transient. This is the gap `setWithAck` exists to make detectable; `set` is at-most-once by design and the silent-drop case is part of the contract.
- The proxy MAY queue the message internally for later delivery, OR MAY drop it silently — both are conformant. The observable rule is just "no synchronous throw".
- `sentCountAfter === sentCountBefore` — the mock's transient mode silently drops the call, so no message reaches the recorded `sent` list.

**Action — terminal path.**

```javascript
transport.setTerminal();

let threwOnTerminal = false;
let thrownError;
try { proxy.set("x", 2); } catch (e) { threwOnTerminal = true; thrownError = e; }
```

**Expected — terminal.**
- `threwOnTerminal === true` — `set()` MUST throw synchronously when the transport is in terminal state at call time.
- `thrownError.code === "WC_BINDABLE_TERMINAL_FAILURE"` — the locally-synthesized-error MUST in [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) applies to `set()`'s terminal throw (the consumer-side proxy builds the Error from a known protocol condition). Implementations MUST NOT use `WC_BINDABLE_PROTOCOL_ERROR` for this case (that code is reserved for wire-protocol bugs / version mismatches) and MUST NOT use `WC_BINDABLE_DISPOSED` (that code is reserved for consumer-initiated `dispose()`). Implementations MAY also carry a richer `thrownError.message` for human diagnostics, but the `code` value is the load-bearing assertion.
- After the throw: `proxy.setWithAck("x", 3)` MUST return an already-rejected `Promise` (with the same `code === "WC_BINDABLE_TERMINAL_FAILURE"`); `proxy.invoke("fetch")` MUST likewise reject.

**Cross-profile invariant.** `set()` still fails at the call site, synchronously, in every state. Which failure it reports follows [SPEC-extensions.md § Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) (vector 46):

- In a **transient** outage the proxy has not been told of anything, so validation is all there is: `proxy.set("not-a-declared-input", X)` and `proxy.set("validInput", { d: new Date() })` MUST throw their validation errors.
- In **TerminalFailure** the name is checked before the proxy's state, and the value after it: `proxy.set("not-a-declared-input", X)` MUST throw `WC_BINDABLE_UNDECLARED_INPUT`, and `proxy.set("validInput", { d: new Date() })` MUST throw `WC_BINDABLE_TERMINAL_FAILURE`.

This composes with vector 17's call-site-validation rule: whether a call is queued or sent, its checks run when it is made.

**Why the bifurcation matters.** The `set()` row of [SPEC-extensions.md § Failure & recovery quick reference](SPEC-extensions.md#failure--recovery-quick-reference) (both the failure-and-recovery table and the retry-guidance table) calls this out as the spec's most-confused surface. A consumer that uses `set(); invoke()` over a flaky link without realizing `set` is at-most-once on transient outages will see `invoke` run against producer state that never received the `set` update — a class of silent corruption that `setWithAck` exists to make detectable. This vector exists so an implementation cannot pass the surrounding test suite while collapsing the two paths (e.g. always throwing, or never throwing) — the bifurcation is the canonical safety mechanism the consumer relies on.

**Spec reference.** [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `set` row, "Fast path — unsafe by design" and "transient outages — automatic reconnect attempts in progress ... are NOT terminal"), [§ Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2), [§ Failure & recovery quick reference](SPEC-extensions.md#failure--recovery-quick-reference) (the `set` rows in both tables).

---

### 35. Fingerprint `protocol` mismatch ⇒ TerminalFailure (always)

> **Why this vector is load-bearing.** `protocol` is the single field on `declarationFingerprint` whose disagreement marks a **breaking-compatibility boundary** per [SPEC.md § Versioning](SPEC.md#versioning). An implementation that warn-logs and continues here (treating `protocol` like the other fingerprint fields) silently breaks the design that [SPEC-extensions.md § Wire format versioning](SPEC-extensions.md#wire-format-versioning) item 4 relies on: a v1 consumer would keep parsing v2-shaped envelopes as if they were v1, producing exactly the silent corruption the breaking-change identifier was meant to prevent. This vector exists because that failure mode looks correct under naive testing — happy-path envelopes from a v2 producer often resemble v1 envelopes structurally — and only manifests when a renamed or repurposed field carries an unintended meaning.

**Setup.** A consumer-side proxy constructed with a local declaration whose `protocol` is `"wc-bindable"`, a recording mock transport that exposes `dispose()` / `send` instrumentation, and at least one queued pending entry so the rejection-in-caller-order rule is observable. The producer emits a `sync` whose `declarationFingerprint.protocol` is `"wc-bindable-2"` (the other fingerprint fields match the consumer's local fingerprint to isolate the `protocol`-only mismatch):

```javascript
const localDeclaration = {
  protocol: "wc-bindable",
  version:  1,
  properties: [{ name: "v", event: "x:v-changed" }],
  inputs:     [{ name: "url" }],
  commands:   [{ name: "fetch", async: true }],
};

const transport = new RecordingTransport();   // captures send() + disposed flag
const proxy = createRemoteCoreProxy(localDeclaration, transport);

// Queue two pending entries before the sync response arrives, so the
// caller-order rejection contract is observable on a non-trivial queue.
const p1 = proxy.setWithAck("url", "/api/users");
const p2 = proxy.invoke("fetch");

transport.emitInbound({
  type:   "sync",
  values: {},
  capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
  declarationFingerprint: {
    protocol:   "wc-bindable-2",      // <— the only disagreement
    version:    1,
    properties: ["v"],
    inputs:     ["url"],
    commands:   ["fetch"],
  },
});
```

**Action.** `await Promise.allSettled([p1, p2])`; inspect each rejection's `error.code`, the proxy's lifecycle state, the recorded outbound traffic on `transport.send`, and the `transport.disposed` flag.

**Expected.**
- `p1` is rejected; `p1`'s error carries `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`.
- `p2` is rejected; `p2`'s error carries the same code.
- The two rejections settle **in caller order** (`p1` before `p2`), per the TerminalFailure-drain rule referenced from [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine).
- The proxy has transitioned to TerminalFailure: `proxy.set("url", "/x")` MUST throw synchronously with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`; `proxy.setWithAck("url", "/x")` and `proxy.invoke("fetch")` MUST return already-rejected promises with the same `WC_BINDABLE_TERMINAL_FAILURE` code per vector 34's terminal-path rule.
- `transport.sent.length === 0` for **any wire message emitted in response to the offending sync** — the consumer MUST NOT emit a reply (no `throw` envelope, no diagnostic frame). The new `protocol` identifier means the consumer can no longer prove its envelope shapes would be understood by the producer.
- `transport.disposed === true` — the proxy signaled the transport to dispose as part of TerminalFailure transition.

**Action — strict-mode invariance.** Re-run the entire scenario with `strictFingerprint: true` (or the implementation's equivalent option). The expected behavior MUST be **bit-identical** — every assertion above passes the same way.

**Expected — strict-mode invariance.** Same as above. Strict mode does NOT change the `protocol`-mismatch path; it only governs the **non-`protocol`** mismatch path (vector 37). An implementation that conditionally applies the terminal posture only under strict mode is non-conformant.

**Conformance interpretation.** This is the canonical breaking-change-detection vector. The `WC_BINDABLE_PROTOCOL_ERROR` code is the load-bearing assertion — it tells the consumer's application-level error handler that the failure is a wire-protocol disagreement (suggesting "upgrade one side or pin both") rather than a transport outage (suggesting "retry / reconnect") or a consumer-initiated teardown (suggesting "dispose was called somewhere"). Implementations MUST NOT substitute `WC_BINDABLE_TERMINAL_FAILURE` here — that code is reserved for transport failures and would obscure the actual root cause from operators following up on the failure.

**Spec reference.** [SPEC-extensions.md § Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) (`protocol differs` bullet) + [§ Wire format versioning](SPEC-extensions.md#wire-format-versioning) item 4 + [§ Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) (SyncProcessing → TerminalFailure transition) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_PROTOCOL_ERROR` registry entry).

---

### 36. Wire baseline — a `sync` response without a complete fingerprint is refused

> **Why this vector exists.** The fingerprint's `protocol` field is how a breaking change of the protocol identifier reaches a consumer (vector 35). A consumer that accepts a response without it has no way to notice that the producer speaks another protocol. No release of the reference implementation ever sent a fingerprint without `protocol`, and every release since 0.7.1 sends the fingerprint, so nothing inside the supported range relies on its absence.

**Setup.** The Setup of vector 10: three calls queued before the `sync` response. The response is well-formed, baseline capabilities included, except for its fingerprint:

```javascript
transport.emitInbound({
  type: "sync",
  values: {},
  capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
  declarationFingerprint: {
    // `protocol` is missing; the four other fields match the local declaration
    version:    1,
    properties: ["v"],
    inputs:     ["flag", "url"],
    commands:   ["fetch"],
  },
});
```

Run it for: no `declarationFingerprint` at all; a fingerprint without `protocol` (above); `protocol: 1`; `protocol: null`; and, with `protocol: "wc-bindable"` added, a fingerprint without `commands`, one with `version: "1"`, one with `properties: "v"`, and one with `inputs: [1]`. A fingerprint that lacks a field, or has one of the wrong type, cannot be compared field by field, so it is a response the consumer cannot check, whichever field it is.

**Action.** As in vector 10.

**Expected.** The Expected of vector 23, for every one of those responses: the queued calls reject in caller order with `WC_BINDABLE_PROTOCOL_ERROR`, nothing but the `sync` request was sent, the proxy is in TerminalFailure, and the transport was disposed.

**Companion.** With `protocol: "wc-bindable"` added to the fingerprint above, the response is accepted, and nothing is logged: no error, and no mismatch warning, since every field matches.

**Conformance interpretation.** A missing `protocol` is not "comparison unavailable"; it is a response the consumer cannot check. The two cases the consumer distinguishes are vector 35 (the identifiers differ: terminal, with a message that names both) and this one (the fingerprint cannot be compared — no identifier, or a field missing or of the wrong type: terminal, as a malformed `sync`).

**Spec reference.** [SPEC-extensions.md § Wire baseline](SPEC-extensions.md#wire-baseline) + [§ Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (the malformed-`sync` row).

---

### 37. Non-`protocol` fingerprint mismatch — warn+continue (default), TerminalFailure (strict mode)

> **Why two sub-cases.** This vector covers the **default-mode** path that every conformant `{3-consumer}` / `{3-both}` MUST satisfy, plus the **strict-mode** path that implementations shipping a strict-fingerprint option MUST also satisfy. Implementations that do not ship strict mode satisfy only the default-mode sub-case. The split is what makes "non-`protocol`" mismatches operationally distinct from the always-terminal `protocol` mismatch in vector 35.

**Setup.** A consumer-side proxy with a local declaration that matches the producer on `protocol` but disagrees on `commands` (the easiest mismatch to construct that does not trip another rule):

```javascript
const localDeclaration = {
  protocol: "wc-bindable",
  version:  1,
  properties: [{ name: "v", event: "x:v-changed" }],
  inputs:     [{ name: "url" }],
  commands:   [{ name: "fetch", async: true }],     // local knows only "fetch"
};

function emitMismatchingSync(transport) {
  transport.emitInbound({
    type:   "sync",
    values: {},
    capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
    declarationFingerprint: {
      protocol:   "wc-bindable",                    // matches
      version:    1,
      properties: ["v"],
      inputs:     ["url"],
      commands:   ["fetch", "abort"],               // producer additionally knows "abort"
    },
  });
}
```

**Action — default mode.**

```javascript
const transport = new RecordingTransport();
const proxy = createRemoteCoreProxy(localDeclaration, transport);
const logEntries = [];
proxy.setLogger?.({ warn: (...a) => logEntries.push(["warn", ...a]),
                    error:(...a) => logEntries.push(["error", ...a]) });

const p1 = proxy.setWithAck("url", "/api/users");
emitMismatchingSync(transport);
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected — default mode.**
- The proxy reaches **Active** (NOT TerminalFailure). `transport.disposed === false`.
- `logEntries` contains **exactly one** warn-level entry, and its text names the field that differs and the name that is on one side only: it contains `commands` and `abort`. The log shape is otherwise implementation-defined. Printing both fingerprints in full satisfies this; an implementation that shortens what it prints still has to name the differing field.
- `p1` settles per its own rules (the producer sees the `setWithAck` and replies normally on the recording transport, or the test asserts only that `p1` is still pending immediately after the sync, depending on whether the producer-stub is wired to reply). The mismatch does NOT reject `p1` on its own.
- A subsequent `proxy.invoke("abort")` follows the normal "undeclared command" path from the consumer-side proxy's `commands` membership check — that path is governed by [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) and is observable independently; the fingerprint warning surfaces the root cause of why that membership check fails.

**Action — strict mode.**

```javascript
const strictProxy = createRemoteCoreProxy(localDeclaration, transport, {
  strictFingerprint: true,                          // implementation-equivalent option name OK
});
const sp1 = strictProxy.setWithAck("url", "/api/users");
const sp2 = strictProxy.invoke("fetch");
emitMismatchingSync(transport);
const settled = await Promise.allSettled([sp1, sp2]);
```

**Expected — strict mode.**
- Both `sp1` and `sp2` are rejected, with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"` on each. Caller-order rule applies (`sp1` before `sp2`).
- `strictProxy` has transitioned to TerminalFailure: subsequent `set` throws synchronously with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"`; subsequent `setWithAck` / `invoke` return already-rejected promises with the same `TERMINAL_FAILURE` code per vector 34's terminal-path rule.
- `transport.sent` records **no outbound wire message** in response to the offending sync (no diagnostic frame, no `throw` envelope — the consumer's local synthesis is the conformant signal).
- `transport.disposed === true`.

**Skip rule for strict mode.** An implementation that does NOT ship a strict-fingerprint option is exempt from the strict-mode sub-case (the default-mode sub-case is still REQUIRED). Implementations claiming strict-mode support in their public API MUST pass the strict-mode sub-case; implementations that omit the option entirely MAY skip the strict-mode actions and assertions.

**Conformance interpretation.** The default-mode behavior reflects the operational reality of partial deploys: a `commands` superset on the producer (added a new command before the consumer was upgraded) is a deployment drift, not a wire-protocol bug, and tearing down the channel would refuse interop with every healthy upgrade window. Strict mode is the appropriate escalation **only** when consumer and producer ship from the same versioned bundle and any drift is by definition a deployment bug. The asymmetry with vector 35's `protocol`-mismatch path is intentional: `protocol` carries breaking-compatibility weight that the other fingerprint fields do not.

**Spec reference.** [SPEC-extensions.md § Declaration fingerprint](SPEC-extensions.md#declaration-fingerprint) (`Non-protocol mismatch` bullet + `Strict-mode opt-in` paragraph + the "Strict mode does NOT govern `protocol` mismatch" blockquote).

---

### 38. `syncOn: "define"` — a late definition delivers initial sync and events; cancelling while pending registers nothing

**Setup.** An element whose tag name is **not yet defined**, bound with `syncOn: "define"`.

> **Applicability.** `{1O}` for general-purpose browser JS implementations. Skipping is appropriate only under the spec-defined fallback conditions in [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition): a **non-browser runtime** without `customElements` (the `typeof` guard short-circuits to the synchronous path), or an **explicitly scoped implementation profile** that documents non-support of deferred discovery in its public API surface. As with vector 13, silently ignoring `"define"` while claiming general-purpose `{1O}` is a documentation gap, not a skip reason — and the unknown-`syncOn` fallback is not a skip reason either, since the caller is passing the literal `"define"`.
>
> **Harness note.** The reference test environment for this repository (`happy-dom` 20.x) does **not** implement custom element upgrade at all: after `customElements.define()`, an instance created beforehand keeps `constructor === HTMLElement`, and neither insertion nor `customElements.upgrade()` swaps its prototype. It additionally *replaces the node* for an element already in the document rather than upgrading it in place. This vector is written against real browser semantics. A harness on such an environment MUST either run it in a real browser or simulate the upgrade explicitly (swap the instance's prototype at `define()` time) — the deferred path depends only on the observable result of the upgrade, namely `target.constructor.wcBindable` becoming readable.
>
> The reference implementation does both: `packages/core/tests/index.test.ts` simulates the swap under vitest, and `packages/core/tests/integration/syncOnDefine.spec.ts` runs the same cases against a real browser under Playwright (`npm run test:integration --workspace @wc-bindable/core`). Simulation alone pins the consumer half of the contract; the platform half — in-place upgrade, node identity, and the `customElements.upgrade()` MUST for detached targets — needs the browser.

```javascript
// A unique, not-yet-defined tag. Same uniqueness requirement as vector 13:
// `customElements.define` is process-global and throws on redefinition.
const tag = `t-late-define-${crypto.randomUUID()}`;
const target = document.createElement(tag);   // un-upgraded: constructor is HTMLElement

const calls = [];
const unbind = bind(target, (name, value) => { calls.push([name, value]); }, { syncOn: "define" });
```

**Action.** Assert nothing has been delivered yet, then define the element and let the `whenDefined()` reaction run:

```javascript
// Nothing yet: discovery has not succeeded, so no listener is installed
// and no initial sync has run.
// calls === []

// The state is kept outside the instance: a simulated upgrade (see the harness
// note) does not run the constructor, so a class field or a private field
// would not exist on `target`.
const values = new WeakMap();
class T extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
  };
  get value() { return values.has(this) ? values.get(this) : "arrived"; }
  set value(v) {
    values.set(this, v);
    this.dispatchEvent(new CustomEvent("t:value-changed", { detail: v }));
  }
}
customElements.define(tag, T);

// Wait to the next macrotask, for the same reason vector 13 does: the
// registration runs in a promise reaction (a microtask), and harnesses
// that re-queue microtasks can need more than one turn.
await new Promise((r) => setTimeout(r, 0));

target.value = "next";
```

**Expected.**

```javascript
calls[0]  // ["value", "arrived"]   ← initial sync, run at definition time
calls[1]  // ["value", "next"]      ← the listener installed at definition time
calls.length === 2
```

- (a) Before `define()`, `calls` is empty: the deferral installs **nothing** — no listener, no initial sync, no observer.
- (b) After `define()` resolves, the implementation upgrades the target if needed, re-runs discovery, and registers on `syncOn: "call"` terms — the initial-sync read and the listener attach happen in the same reaction, so no event can interleave between them.
- (c) The value delivered by the initial sync is read **at definition time**, not at `bind()` time.
- (d) `unbind()` after the definition removes the listener exactly as an ordinary bind would.

**Cancellation sub-case.** Repeat the setup with a fresh tag, call `unbind()` **before** `customElements.define()`, then define:

```javascript
const unbind = bind(target, cb, { syncOn: "define" });
unbind();                       // cancels the pending wait
customElements.define(tag, T);  // arrives afterwards
await new Promise((r) => setTimeout(r, 0));
target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "x" }));
```

Expected: `cb` is never called — no initial sync and **no listener was ever installed**, so the post-definition event is not observed either. A second `unbind()` MUST be a safe no-op, per the idempotency rule in [SPEC.md § Teardown Contract](SPEC.md#teardown-contract).

**Independence sub-case.** Two `bind(..., { syncOn: "define" })` calls on the same un-upgraded element, one of which is cancelled before the definition arrives: the surviving bind MUST still register and deliver on definition. Each `bind()` owns its own disposal state.

**Failure-isolation sub-case.** Two `bind(..., { syncOn: "define" })` calls against the same not-yet-defined **tag**, where the first one's `onUpdate` throws on the initial sync:

```javascript
bind(first,  () => { throw new Error("boom"); }, { syncOn: "define" });
bind(second, cb,                                 { syncOn: "define" });
customElements.define(tag, T);
await new Promise((r) => setTimeout(r, 0));
```

Expected: `cb` still receives its initial sync — the first bind's throw MUST NOT prevent the second from registering — and the throw is still reported on the channel from [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) (an unhandled rejection, distinct from the uncaught error that `syncOn: "connect"` produces). This sub-case exists because implementations are expected to pool waits per tag name to satisfy the release rule below, and a shared reaction makes cross-bind failure coupling possible in a way that a reaction-per-bind implementation could not produce.

**Release-on-cancel requirement.** A cleanup invoked while the wait is pending MUST drop the target from whatever the pending wait retains, not merely flag the work as dead. `whenDefined()` cannot be cancelled and a promise reaction pins what it closes over until the promise settles, so a reaction-per-bind implementation retains every cancelled bind's target until the tag is defined — unboundedly, under mount/unmount churn against a tag that never arrives.

Retention is not directly assertable in a portable harness (it needs `WeakRef` + a forced GC, or a heap snapshot). Two observable proxies are:

- **One wait per tag.** Spy on `customElements.whenDefined` and assert that N deferred binds against the same not-yet-defined tag call it **once**, not N times.
- **Re-arm after drain.** Cancel every pending bind on a tag, then bind again on the same tag and define it: the later bind MUST still register. This pins the "keep the pool entry when its set drains" behavior — an implementation that deletes the entry re-arms a fresh reaction per churn cycle and is back to accumulating one per bind.

Pooling is one conformant strategy; an implementation that releases by other means satisfies the requirement and MAY fail the "one wait per tag" proxy, in which case it SHOULD document how release is achieved.

**Re-entrant teardown sub-case.** An `onUpdate` that calls its own `unbind()` during the deferred initial sync:

```javascript
let unbind;
const seen = [];
unbind = bind(target, (name, value) => { seen.push(value); unbind(); }, { syncOn: "define" });
customElements.define(tag, T);
await new Promise((r) => setTimeout(r, 0));

target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "after" }));
```

Expected: `seen` holds exactly the one initial-sync value; the post-teardown event is **not** delivered, i.e. the listener installed during that same reaction was actually removed. This case is unique to `"define"` — it is the first mode in which the caller holds the unbind function *before* the initial sync runs, so a naive implementation that records the inner cleanup only after registration completes re-enters its own teardown while the cleanup slot is still empty and leaks every listener it just installed. A second `unbind()` MUST remain a safe no-op.

With a class that declares two properties, `a` and `b`, both readable, `seen` holds the initial value of `a` only. The binding was disposed while its initial sync was in progress, and nothing is delivered after the cleanup has been called ([SPEC.md § Teardown Contract](SPEC.md#teardown-contract)), the rest of the initial sync included.

**Conformance interpretation.** This vector is what separates "this target is not wc-bindable" from "this custom element has not upgraded yet". Under every other `syncOn` value both cases produce the same silent no-op cleanup, which is correct but indistinguishable; `"define"` is the only mode in which a failed discovery is re-asked, and it is re-asked exactly once.

**Spec reference.** [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition) + [§ bind() state machine summary](SPEC.md#bind-state-machine-summary) (AwaitingDefinition → InstallingListeners / NonBindable / Disposed).

---

### 39. `syncOn: "define"` — the non-deferral matrix

**Setup.** Five targets that MUST NOT be deferred, each bound with `syncOn: "define"`.

> **Applicability.** Same as vector 38. The last row (no `customElements`) is the one a headless `{1O}` implementation MUST pass even when it skips the rest.

| Target | Expected |
|---|---|
| An element whose declaration is **already readable** | Indistinguishable from `syncOn: "call"`: the initial sync is delivered inside the same synchronous `bind()` frame, before `bind()` returns. The implementation MUST NOT consult `customElements.whenDefined()` at all |
| A **plain dashless** element (`document.createElement("div")`) | Immediate no-op cleanup; no wait is armed. A dashless tag can never be a custom element, so there is nothing to wait for |
| A **non-element** target (`null`, `{}`, a bare `EventTarget`, a synthetic proxy that failed validation) | Immediate no-op cleanup; no wait is armed |
| A hyphenated tag that is **defined but not wc-bindable** | Nothing is registered. The bind resolves one reaction later and takes the NonBindable path — discovery is re-run exactly once and its answer is final |
| A runtime **without `customElements`** (headless Node / Deno / Workers) | MUST NOT throw. Falls back to the synchronous `"call"` path: a valid declaration binds normally, an invalid one returns the no-op cleanup |

**Reserved-name sub-case.** A hyphenated name that is *not* a valid custom element name — `font-face`, `annotation-xml`, `missing-glyph`, and the rest of the reserved set — passes the `-` gate but causes `customElements.whenDefined()` to return a **rejected** promise (per the DOM standard; verified against happy-dom 20.x, which is spec-compliant here).

```javascript
const target = document.createElement("font-face");
const unbind = bind(target, cb, { syncOn: "define" });
await new Promise((r) => setTimeout(r, 0));
```

Expected: (a) `bind()` does not throw; (b) `cb` is never called; (c) **no unhandled promise rejection is produced** — the implementation absorbs `whenDefined()`'s own rejection; (d) absorbing it MUST NOT also absorb a throw from the registration path, which is why the conformant shape is a two-argument `.then(onFulfilled, onRejected)` rather than a trailing `.catch()`.

**Default-mode regression sub-case.** The same un-upgraded element bound with `syncOn: "call"`, with `syncOn: "connect"`, and with an unrecognized value (`"later"`) MUST all take the historical silent no-op path even after the tag is later defined. `"define"` changes behavior **only** for callers that opt into it; this sub-case is what pins the "no default behavior change" claim.

**Composition sub-case.** `syncOn: ["define", "connect"]` against an element that is **neither defined nor attached**:

```javascript
const unbind = bind(target, cb, { syncOn: ["define", "connect"] });

customElements.define(tag, T);
await new Promise((r) => setTimeout(r, 0));
// cb has NOT been called: defined, but still detached.

target.value = "at-connection";       // moves after definition
document.body.appendChild(target);
await new Promise((r) => setTimeout(r, 0));
```

`T` is the class of vector 38: its setter dispatches `t:value-changed`. Expected: `cb` has not been called when the definition has landed. It is then called exactly twice, both times with `("value", "at-connection")`: once for the setter's event, through the listener that was installed at definition time, and once for the initial sync, which runs at **connection** time and reads `target[name]` as of then — not the value the property held when the definition landed. With a class whose setter dispatches no event, `cb` is called exactly once, by the initial sync. The two deferrals apply independently: `"define"` gates discovery, `"connect"` then gates the initial read under its ordinary rules from vector 13.

Also required of the array form: **order is not significant** (`["connect", "define"]` behaves identically); `"call"` inside an array is **inert** (`["call", "connect"]` ≡ `["connect"]`); **duplicates are idempotent**; and an empty array, an array of only-unrecognized entries, a non-array non-string (`42`, `null`, `{}`), and a hostile array whose element reads throw all behave as `"call"` **without throwing**.

**Spec reference (composition).** [SPEC.md § Composing `syncOn` modes](SPEC.md#composing-syncon-modes).

**Spec reference.** [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition) (the `-` gate, the re-run-once rule, the headless fallback) + [§ Teardown Contract](SPEC.md#teardown-contract) (the `whenDefined()`-rejection callout) + [§ Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection) (the unknown-`syncOn` fallback).

---

### 40. `undefined` input — rejected at the call site like any other non-`JsonValue`; nothing is sent

**Setup.** A consumer-side proxy over a recording transport, with one declared input and one declared command:

```javascript
const declaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [],
  inputs: [{ name: "x" }],
  commands: [{ name: "run" }],
};
const t = new RecordingTransport();
const proxy = createRemoteCoreProxy(declaration, t);
// t.sentMessages holds only the initial { type: "sync" }.
```

**Action — before the `sync` response.**

```javascript
let thrown;
try { proxy.set("x", undefined); } catch (e) { thrown = e; }

const settled = [];
const pending = [
  proxy.setWithAck("x", undefined),
  proxy.setWithAckOptions("x", undefined, { timeoutMs: 0 }),
  proxy.invoke("run", undefined),
  proxy.invoke("run", 1, undefined),
].map((p, i) => p.catch((e) => { settled[i] = e; }));
await new Promise((resolve) => setTimeout(resolve, 0));   // still no sync response

const settledBeforeSync = settled.filter(Boolean).length;
t.emitInbound({ type: "sync", values: {}, ...baseline });
await Promise.all(pending);
```

**Expected — before the `sync` response.**
- `thrown.code === "WC_BINDABLE_INVALID_JSON_VALUE"`. `set()` throws at the call site even under a queueing profile, as for any other invalid value (vector 17).
- `settledBeforeSync === 4`, and every entry of `settled` carries `code === "WC_BINDABLE_INVALID_JSON_VALUE"`. The calls were rejected at the call site, not queued and rejected later at drain.
- After the drain, `t.sentMessages` still holds only the initial `{ type: "sync" }`: no `set` frame (with or without `value`) and no `cmd` frame.

**Action — after the `sync` response.** Repeat every call above on the now-Active proxy.

**Expected — after the `sync` response.** The same: `set` throws synchronously, the other calls return already-rejected `Promise`s, every error carries `code === "WC_BINDABLE_INVALID_JSON_VALUE"`, and no frame is sent.

**Control.** `proxy.set("x", null)` sends `{ type: "set", name: "x", value: null }`. `null` is an ordinary `JsonValue`, and it is how a remote input is reset ([SPEC-extensions.md § Producer guidance for inputs](SPEC-extensions.md#producer-guidance-for-inputs), P2).

**Facade sub-case (conditional).** Whether `proxy.x` exists for a declared input is implementation-defined ([SPEC-extensions.md § Consumer-side proxy `has` trap contract](SPEC-extensions.md#consumer-side-proxy-has-trap-contract), "Scope: inputs and commands"). An implementation whose input facade routes assignment to `set()` (the reference implementation does) therefore throws from the assignment expression: `proxy.x = undefined` throws `WC_BINDABLE_INVALID_JSON_VALUE` and sends nothing. Implementations without an assignable facade skip this sub-case.

**Precedence.** When more than one check fails at once, the order is normative ([SPEC-extensions.md § Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks); vector 46): `set("nope", undefined)` throws `WC_BINDABLE_UNDECLARED_INPUT`, `set("x", undefined)` on a disposed proxy throws `WC_BINDABLE_DISPOSED`, and on a terminally failed one `WC_BINDABLE_TERMINAL_FAILURE`. Each single failure still MUST carry its own registered code (vector 30).

**Spec reference.** [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the call-site `JsonValue` validation paragraph, the `set` / `invoke` rows) + [§ Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (the `undefined` paragraph, consumer-side client → server traffic) + [§ Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine).

---

### 41. Producer-side inbound validation runs before the Core is touched; a `set` without `value`

**Setup.** A producer-side shell over a recording transport that hands envelope objects to the shell **by reference** (no serialization), so the harness can inject values JSON could never carry. The Core records every setter call and every lookup of its command:

```javascript
const log = { setter: [], lookups: 0, calls: 0 };
class Core extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    inputs: [{ name: "x" }],
    commands: [{ name: "run" }],
  };
  set x(v) { log.setter.push(v); }
  get x() { return log.setter.at(-1); }
  get run() {                       // reading core.run IS the method lookup
    log.lookups++;
    return () => { log.calls++; };
  }
}
const t = new RecordingTransport();
const shell = new RemoteShellProxy(new Core(), t);
log.lookups = 0;                    // ignore any construction-time inspection
```

**Action — invalid values.**

```javascript
t.emitInbound({ type: "cmd", name: "run", id: "c1", args: [NaN] });
t.emitInbound({ type: "cmd", name: "run", id: "c2", args: [1, new Date()] });
t.emitInbound({ type: "set", name: "x", value: { a: undefined }, id: "s1" });
t.emitInbound({ type: "set", name: "x", value: 1n });           // fire-and-forget
```

**Expected — invalid values.**
- `t.sentMessages` contains a `throw` for each of `c1`, `c2` and `s1`, each with `error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`.
- The fire-and-forget `set` produces no envelope (it has no `id` to answer); the producer logs a warning and drops it.
- `log.lookups === 0`, `log.calls === 0` and `log.setter.length === 0`. Validation ran before the setter, and for `cmd` before the method was even looked up.

**Action — malformed `id`.**

```javascript
t.emitInbound({ type: "cmd", name: "run", id: "", args: [NaN] });
t.emitInbound({ type: "set", name: "x", value: NaN, id: 7 });
```

**Expected — malformed `id`.** No envelope at all — not even an `INVALID_JSON_VALUE` `throw` — and the Core is untouched. A message whose `id` is `""` or not a string is dropped at entry as malformed (vector 22), whatever its payload.

**Action — value-less `set`.**

```javascript
t.emitInbound({ type: "set", name: "x", id: "s2" });                   // no `value` key
t.emitInbound({ type: "set", name: "x" });                             // fire-and-forget, no `value` key
t.emitInbound({ type: "set", name: "x", value: undefined, id: "s3" }); // by reference: present and undefined
```

**Expected — value-less `set`.** The envelope is malformed: `value` is required.
- `t.sentMessages` gains a `throw` for `s2` and for `s3`, each with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`.
- The fire-and-forget message produces no envelope; the producer logs a warning and drops it.
- `log.setter` stays empty. The message is not applied as `undefined`, nor as `null`, `""` or a default.

On a serializing transport the `s3` shape cannot occur: JSON drops a key whose value is `undefined`, so it arrives as the `s2` shape. A conformant consumer-side proxy never sends either shape (vector 40). Consumers of the reference implementation older than 0.10 sent the `s2` shape for `set(name, undefined)`; they are outside the supported range.

**Spec reference.** [SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (producer-side client → server traffic; producer-side handling of malformed inbound messages) + [§ Message types — client → server](SPEC-extensions.md#message-types--client--server) (id constraints) + [§ Error envelope](SPEC-extensions.md#error-envelope) (emission site A).

---

### 42. The producer-side shell as a relaying applier — arguments pass through, completion propagates, return values are validated

**Setup.** A producer-side shell and a consumer-side proxy over an in-process transport pair that serializes at the boundary. The Core records how each command is called:

```javascript
const seen = [];
const RETURNS = {
  undef:    () => undefined,
  nul:      () => null,
  thenable: () => ({ then(resolve) { resolve(7); } }),    // a thenable that is not a Promise
  rejects:  () => Promise.reject(new Error("no")),
  throws:   () => { throw new Error("sync no"); },
  date:     () => new Date(),
  big:      () => 1n,
  cyclic:   () => { const o = {}; o.self = o; return o; },
  lateDate: () => Promise.resolve(new Date()),
};
class Core extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands: [
      { name: "none" },                  // declares no parameters
      { name: "three" },                 // declares three
      { name: "ret" },
      { name: "later", async: false },   // returns a Promise despite the hint
      { name: "now", async: true },      // returns a plain value despite the hint
      { name: "missing" },               // declared, not implemented
    ],
  };
  none()        { seen.push({ self: this, args: [...arguments] }); }
  three(a, b, c) { seen.push({ self: this, args: [...arguments] }); }
  ret(kind)     { return RETURNS[kind](); }
  later()       { return Promise.resolve("late"); }
  now()         { return "now"; }
}
const core = new Core();
// shell = new RemoteShellProxy(core, serverTransport);
// proxy = createRemoteCoreProxy(Core.wcBindable, clientTransport); await the sync response.
```

**Action and Expected — arguments.**

| Call | Expected at the Core |
|---|---|
| `proxy.invoke("none", 1, 2, 3)` | `self === core`; `args` deep-equals `[1, 2, 3]` — extra arguments are not truncated |
| `proxy.invoke("three", "a")` | `args` deep-equals `["a"]` (`arguments.length === 1`) — not padded with `undefined` |
| `proxy.invoke("three")` | `args` deep-equals `[]` — a call with no arguments |
| `proxy.invoke("none", { k: [1, 2] }, null)` | `args` deep-equals `[{ k: [1, 2] }, null]` — two positional arguments, not wrapped into one object; `null` stays `null` |

On the wire, each `cmd.args` deep-equals the arguments passed to `invoke`, in order. Object identity is not observable across Extension 2: "unchanged" means the values the shell reconstructs from `cmd.args`. AP3 covers identity for appliers without a wire.

**Action and Expected — completion.**

| Call | Expected |
|---|---|
| `proxy.invoke("ret", "undef")` | Resolves with `undefined`; the `return` frame has no `value` key |
| `proxy.invoke("ret", "nul")` | Resolves with `null`; the `return` frame carries `value: null` |
| `proxy.invoke("ret", "thenable")` | Resolves with `7` — a thenable that is not a `Promise` is still adopted |
| `proxy.invoke("ret", "rejects")` / `proxy.invoke("ret", "throws")` | Rejects; the producer emits a `throw` (an application error, so its `code` is `WC_BINDABLE_REMOTE_THROW` or absent) |
| `proxy.invoke("later")` | Resolves with `"late"` — the result is awaited although the descriptor says `async: false` |
| `proxy.invoke("now")` | Resolves with `"now"` — `async: true` does not require the method to return a `Promise` |

**Action and Expected — return-value validation.** For each of `"date"`, `"big"`, `"cyclic"` and `"lateDate"`, call `proxy.invokeWithOptions("ret", [kind], { timeoutMs: 2000 })`. Each MUST reject promptly with `error.code === "WC_BINDABLE_INVALID_RETURN_VALUE"`. It MUST NOT reject with `WC_BINDABLE_TIMEOUT` (the producer replies with a `throw`; it does not leave the call pending), and it MUST NOT resolve with a converted value such as an ISO date string or `{}`.

**Action and Expected — declared but not implemented.** `proxy.invoke("missing")` rejects with `error.code === "WC_BINDABLE_REMOTE_THROW"`, not `WC_BINDABLE_UNDECLARED_COMMAND` (the name is declared) and not `WC_BINDABLE_PROTOCOL_ERROR` (the envelope is well-formed).

**Spec reference.** [SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile) A3 + [§ `invoke` end-to-end](SPEC-extensions.md#invoke-end-to-end) + [§ Return envelope value field](SPEC-extensions.md#return-envelope-value-field) + [§ Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (producer-side server → client traffic; consumer-side `cmd.args`).

---

### 43. Non-`JsonValue` property values are dropped, never converted

**Setup.** A producer-side shell and a consumer-side proxy over an in-process transport pair that serializes at the boundary, with loggers captured on both sides and a recording tap on the server-side transport:

```javascript
class Core extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "when", event: "core:when" }],
  };
  #when = "2026-01-01";
  get when() { return this.#when; }
  setWhen(v) {
    this.#when = v;
    this.dispatchEvent(new CustomEvent("core:when", { detail: v }));
  }
}
const core = new Core();
// shell = new RemoteShellProxy(core, serverTransport);
// proxy = createRemoteCoreProxy(Core.wcBindable, clientTransport); await the sync response.
const calls = [];
bind(proxy, (name, value) => calls.push([name, value]));
calls.length = 0;   // discard the initial sync
```

**Action 1 — `update` path.** `core.setWhen(new Date())`.

**Expected 1.**
- The server-side transport sends no `update` for `when`, and the producer logs a warning naming `when`.
- `proxy.when === "2026-01-01"` and `calls.length === 0`: the consumer keeps its last value.
- A following `core.setWhen("2026-02-02")` is sent as a normal `update`, and `calls` receives `["when", "2026-02-02"]`. The failure does not taint the property.

**Action 2 — `sync` path.** Leave the Core holding a `Date` (`core.setWhen(new Date())`), then force a re-sync, for example by reconnecting the proxy over a fresh transport pair.

**Expected 2.**
- The `sync` response omits `when` from `values` and from `undefinedProperties`, lists it in `getterFailures`, and advertises `capabilities.getterFailures: true`.
- On the consumer, `proxy.when` still holds the last transmitted value, `"when" in proxy` is still `true`, no `onUpdate` fires for `when`, and the consumer logs a warning naming `when` (vector 31).

**First-sync sub-case.** A fresh proxy whose first `sync` response lists `when` in `getterFailures` reports `"when" in proxy === false` and delivers no initial `onUpdate` for it; the property has never been transmitted. A later valid `update` makes it present.

**Across all paths.** The value never arrives converted — not as an ISO date string, not as `{}`, not as `null`. Repeat with `NaN` and `new Map()` in place of the `Date`.

**Spec reference.** [SPEC-extensions.md § Design invariants](SPEC-extensions.md#design-invariants) invariant 3 (producer-side server → client traffic) + [§ `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics) + [§ Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle).

---

### 44. Consumer-side `sync` response timeout ⇒ TerminalFailure

> **Why this vector is load-bearing.** A proxy with no deadline on its `sync` request passes every test that uses a responsive producer. Against a producer that never answers, the only thing that ends the wait is each call's own `timeoutMs` — so a call that disables it (`timeoutMs: 0`, the usual choice for a long-running command) never settles, the proxy never reaches TerminalFailure, and reconnect logic keyed on that state never runs.

**Setup.** A consumer-side proxy on a recording transport whose peer never replies to anything, with a controllable clock:

```javascript
const transport = new RecordingTransport();   // captures send() + disposed flag; never replies
const proxy = createRemoteCoreProxy(declaration, transport);   // default syncTimeoutMs (30 000 ms)

const order = [];
const settled = (label, p) => p.then(
  () => { order.push(label + ":resolved"); },
  (e) => { order.push(label + ":rejected"); return e; },
);

// Issued before any `sync` response. Only the first has a timeout of its own.
const p1 = settled("p1", proxy.invoke("fetch"));                                   // default timeoutMs
const p2 = settled("p2", proxy.invokeWithOptions("fetch", [], { timeoutMs: 0 }));
const p3 = settled("p3", proxy.setWithAckOptions("url", "/api", { timeoutMs: 0 }));
```

**Action.** Advance the clock to just before the deadline and inspect; advance past it; `await Promise.all([p1, p2, p3])`; then issue new calls.

**Expected.**
- Just before the deadline, nothing has settled and `transport.disposed === false`.
- At the deadline all three reject, **in caller order** (`order` is `["p1:rejected", "p2:rejected", "p3:rejected"]`), each with `error.code === "WC_BINDABLE_SYNC_TIMEOUT"`. The calls were queued, as [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) requires, so none of them had been sent. `p1`'s own timeout is due at the same instant; it MUST NOT pre-empt the drain with `WC_BINDABLE_TIMEOUT` in an implementation whose default call timeout equals its `syncTimeoutMs`.
- `transport.disposed === true`.
- The proxy is in TerminalFailure: `proxy.set("url", "/x")` throws synchronously, and `proxy.setWithAck("url", "/x")` / `proxy.invoke("fetch")` return already-rejected promises, all with `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` (the three-way split of vector 35: the trigger code drains, the terminal code answers later calls). No wire message is sent for them.
- A `sync` response delivered after the deadline is ignored: no property event is dispatched and the proxy stays terminal.

**Action — in-time response.** Repeat, but deliver a well-formed `sync` response before the deadline, then advance the clock far past it.

**Expected — in-time response.** The deadline is cancelled: `transport.disposed === false`, and a call issued with `timeoutMs: 0` is still pending and resolves when its `return` arrives.

**Action — new transport.** After the timeout, attach a fresh transport (`reconnect()`, or the implementation's dispose-and-reconstruct equivalent) whose peer also never replies, and advance the clock by `syncTimeoutMs` again.

**Expected — new transport.** The deadline applies to the new transport's `sync` request as well: calls issued on it reject with `WC_BINDABLE_SYNC_TIMEOUT` and that transport is disposed.

**Conformance interpretation.** The assertion that separates a conformant proxy from a naive one is `p2` / `p3`: a call with no timeout of its own MUST still settle, with a registry `code`. An implementation that exposes `syncTimeoutMs` as configuration MUST NOT accept a value that disables the deadline; this vector's default-configuration run is what every implementation reproduces.

**Spec reference.** [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (Consumer-side `sync` response timeout) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_SYNC_TIMEOUT` registry entry) + [§ Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) (caller-order drain on terminal failure).

---

### 45. `requires` hint — type-checked by discovery, never interpreted

**Setup.** Targets that differ only in one command's `requires`:

```javascript
const declare = (requires) => class extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "connected", event: "t:connected-changed" }],
    inputs:     [{ name: "url" }],
    commands:   [{ name: "send", requires }],
  };
  connected = false;
};

const valid   = [["connected"], ["url"], ["connected", "url"], [], ["not-declared-anywhere"]];
const invalid = ["connected", [42], [""], ["connected", null], [, "connected"], { 0: "connected", length: 1 }];
```

**Action.** `isWcBindable(new (declare(r))())` for every `r`; then, for `["connected"]` and for a declaration without the field, `bind()` the target with a recording `onUpdate` and dispatch `t:connected-changed`.

**Expected.**
- `true` for every entry of `valid` — including `["not-declared-anywhere"]`. A name that resolves to no declared member is a declaration error for tooling to report, not a reason for discovery to fail.
- `false` for every entry of `invalid`. The field is Schema-typed, so a wrong type invalidates the whole declaration, exactly as a non-boolean `async` does (vector 2).
- The two `bind()` runs are indistinguishable: the same `onUpdate` calls, in the same order, and the same listeners installed. `bind()` reads `connected` once for the initial sync because it is a declared property — not because `requires` names it — and a target whose `requires` names only an input has that input read zero times.

**Conformance interpretation.** The vector pins both halves of "declaration only": core checks the type, so a consumer that does interpret the hint can trust its shape, and core does nothing else with it. An implementation that rejects the dangling name, or that reads the named members, fails this vector.

**Spec reference.** [SPEC.md § Command Descriptor](SPEC.md#command-descriptor) + [§ Discovery API](SPEC.md#discovery-api) + [SPEC-extensions.md § The `requires` hint](SPEC-extensions.md#the-requires-hint).

---

### 46. Order of call-site checks — the first failing check decides

**Setup.** A consumer-side proxy with one declared input `x` and one declared command `run`, over a mock transport that can be made terminal (as in vector 34). Three starting states are used: Active, TerminalFailure (`transport.setTerminal()`), and Disposed (`proxy.dispose()`).

```javascript
const aborted = () => { const c = new AbortController(); c.abort(); return c.signal; };
const codeOf = async (call) => {            // works for a throw and for a rejection
  try { await call(); return "no failure"; } catch (e) { return e.code; }
};
```

**Action.** Make calls that fail two checks at once, and record `error.code`. Every row applies to each method that has the parameters involved.

| State | Call | Fails | Expected code |
|---|---|---|---|
| Disposed | `set("nope", 1)` / `setWithAck("nope", 1)` / `invoke("nope")` | name, disposed | `WC_BINDABLE_UNDECLARED_INPUT` / `_COMMAND` |
| TerminalFailure | `set("nope", undefined)` / `invoke("nope", undefined)` | name, terminal, value | `WC_BINDABLE_UNDECLARED_INPUT` / `_COMMAND` |
| TerminalFailure, then `dispose()` | `set("x", 1)` / `setWithAck("x", 1)` / `invoke("run")` | disposed, terminal | `WC_BINDABLE_DISPOSED` |
| Disposed | `set("x", undefined)` / `invoke("run", undefined)` | disposed, value | `WC_BINDABLE_DISPOSED` |
| TerminalFailure | `set("x", new Date())` / `setWithAck("x", undefined)` / `invoke("run", undefined)` | terminal, value | `WC_BINDABLE_TERMINAL_FAILURE` |
| Active | `setWithAckOptions("x", undefined, { timeoutMs: -1, signal: aborted() })` / `invokeWithOptions("run", [undefined], { timeoutMs: -1, signal: aborted() })` | value, options, signal | `WC_BINDABLE_INVALID_JSON_VALUE` |
| Active, and before the `sync` response | `setWithAckOptions("x", 1, { timeoutMs: -1, signal: aborted() })` / `invokeWithOptions("run", [], { timeoutMs: NaN, signal: aborted() })` | options, signal | `WC_BINDABLE_INVALID_ACK_OPTIONS` |
| Before the `sync` response, pre-sync queue full | a call with a bad value / bad options / an aborted signal | that check, capacity | the code of that check, not `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` |
| Before the `sync` response, pre-sync queue full | a call with nothing else wrong | capacity | `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` |

**Expected.**
- Each call reports the code in the last column: the first failing check in the order name → disposed → terminal → value → `AckOptions` → aborted signal → capacity.
- The order is the same for `set`, `setWithAck`, `setWithAckOptions`, `invoke` and `invokeWithOptions`. In particular `invoke` checks the proxy's state before its arguments, as `set` does.
- `set` throws synchronously; the other methods return an already-rejected `Promise`.
- No call in the table sends a wire message.
- A call that fails all of them (`setWithAckOptions("nope", undefined, { timeoutMs: -1, signal: aborted() })` on a proxy disposed after a terminal failure) reports the name.

**Conformance interpretation.** The order decides which code wins; it does not excuse a check. A call that fails exactly one check carries that check's code (vector 30; vector 56 for the name, vector 58 for an aborted signal, vector 55 for the queue bound).

**Spec reference.** [SPEC-extensions.md § Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks).

---

### 47. A `sync` response that answers no request, and an `update` that precedes the response, are dropped

**Setup.** A consumer-side proxy with declared properties `value` and `other`, a recording transport, and a logger that records its entries.

**Action — a second `sync` response.**

```javascript
transport.emitInbound({ type: "sync", values: { value: 1, other: "kept" }, ...baseline });
const calls = [];
bind(proxy, (name, value) => calls.push([name, value]));
calls.length = 0;                                   // the bind-time reads are not the subject

transport.emitInbound({ type: "sync", values: { value: 2 }, undefinedProperties: ["other"], ...baseline });
```

**Expected — a second `sync` response.**
- `calls` is empty: no `onUpdate` fired.
- `proxy.value === 1`, `proxy.other === "kept"` and `"other" in proxy`: the cache was not touched.
- Exactly one warn-level log entry, and no error-level one.
- The transport was not disposed; a call pending at the time is still pending and settles on its own reply; a later `update` is applied.
- The same holds when the second response is malformed — no `values`, no wire baseline, a different `protocol` in its fingerprint. It answers no request, so it is not a handshake and cannot fail one.

**Action — an `update` before the `sync` response.**

```javascript
const calls = [];
bind(proxy, (name, value) => calls.push([name, value]));

transport.emitInbound({ type: "update", name: "value", value: "changed early" });
const before = { calls: calls.slice(), present: "value" in proxy };

transport.emitInbound({ type: "sync", values: { value: "changed early" }, ...baseline });
```

**Expected — an `update` before the `sync` response.**
- `before.calls` is empty and `before.present === false`: the update was not applied.
- Nothing was logged. A producer forwards a change that happens before it reads the `sync` request, and on an ordered channel that `update` arrives first; it is conforming.
- After the response, `calls` is `[["value", "changed early"]]`: the initial state is delivered once.

**Variant — after a reconnect.** With `value: "before"` cached, take the transport to its terminal state and `reconnect()`. An `update` on the new transport that precedes its `sync` response changes nothing and notifies nobody; `proxy.value` stays `"before"` until the new response is processed.

**Variant — an `update` while the response is processed.** Over a transport that delivers synchronously, a `bind()` callback for `value` makes the producer change `other`, and its `update` is delivered while the proxy is still processing a response that carries `value: 1` and `other: "from the snapshot"`. The update was sent after the snapshot.
- `calls` holds `["value", 1]` and `["other", "from the snapshot"]`, in the order in which the implementation dispatches the response's initial-sync events ([SPEC-extensions.md § Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle), "Order and timing within one response"), followed by `["other", "newer"]`, and `proxy.other === "newer"`: the update is applied after the snapshot, not overwritten by it.
- A call queued before the response is sent after the update has been applied.
- If the callback disposes the proxy after the update has been delivered, the update is dropped with the rest of the processing (vector 48).

**Control.** A `return` that arrives before the `sync` response names no entry: a consumer that queues its calls until the response has sent none. It is dropped with a warn-level log, and a call queued at the time is sent after the response and settles on its own reply.

**Why this vector exists.** Both cases were found by running the reference implementation, not by review: it processed a second response, and it applied an early update, which made a property present before the handshake and delivered the same initial value twice. The second case is reachable with conforming peers.

**Spec reference.** [SPEC-extensions.md § Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) ("What a consumer does with a message outside its window") + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (the late-or-duplicate-`sync` row and the early-`update` row).

---

### 48. `dispose()` and a transport close — whichever comes first decides

**Setup.** A consumer-side proxy in Active state with two pending calls issued in caller order, both with `timeoutMs: 0`, over a transport whose own `dispose()` reports the close synchronously:

```javascript
const transport = {
  disposeCalls: 0,
  send() {},
  onMessage(h) { this.message = h; },
  onClose(h)   { this.closed = h; },
  dispose()    { this.disposeCalls++; this.closed?.(); },   // reports its own close
};

const p1 = proxy.setWithAckOptions("x", 1, { timeoutMs: 0 });
const p2 = proxy.invokeWithOptions("run", [], { timeoutMs: 0 });
```

**Action and Expected — `dispose()` first.** Call `proxy.dispose()`.
- `p1` then `p2` reject, each with `error.code === "WC_BINDABLE_DISPOSED"`, and each settles exactly once. The close the transport reported from inside its `dispose()` did not turn the rejection into `WC_BINDABLE_TERMINAL_FAILURE`, and did not settle anything a second time.
- `transport.disposeCalls === 1`.
- The proxy is Disposed: a later `set` throws `WC_BINDABLE_DISPOSED`, and `reconnect()` throws.

**Action and Expected — close first.** Call `transport.closed()`, then `proxy.dispose()`.
- At the close, `p1` then `p2` reject with `WC_BINDABLE_TERMINAL_FAILURE`, and a `set` throws that code.
- `dispose()` settles nothing further: the two rejections keep their code and their count of one.
- `transport.disposeCalls === 1`: the proxy released the transport when it closed and does not release it again.
- After `dispose()`, a `set` throws `WC_BINDABLE_DISPOSED`.

**Action and Expected — a close after `dispose()`.** After `proxy.dispose()`, call `transport.closed()` and `proxy.dispose()` again: neither throws, nothing is settled, nothing is logged, and `transport.disposeCalls` is still `1`.

**Variant — queued calls.** The same with two calls made before the `sync` response: `dispose()` rejects both with `WC_BINDABLE_DISPOSED`, in caller order, and nothing but the `sync` request was ever sent.

**Variant — while the `sync` response is processed.** Declare three properties `a`, `b` and `c`, make two calls before the response, and bind with a callback that, when it receives `a`, either calls `proxy.dispose()` or makes the transport report its close. Deliver a response in which `a` is the first name and `b` follows — both in `values`, both in `undefinedProperties` — or in which `a` is the only name.
- No initial-sync event is dispatched after the one for `a`, and no cache entry is written after it. Which name is dispatched first, and when each value is committed, are implementation-defined ([SPEC-extensions.md § Cache validity across transport lifecycle](SPEC-extensions.md#cache-validity-across-transport-lifecycle), "Order and timing within one response"): in an implementation that dispatches in the order the response lists the names and commits each value just before its event, as the reference implementation does, the callback receives `a` and nothing more, and `"b" in proxy === false`.
- Nothing is replayed: the transport has been handed the `sync` request only.
- Both calls reject, in caller order, with `WC_BINDABLE_DISPOSED` after `dispose()` and with `WC_BINDABLE_TERMINAL_FAILURE` after the close; the proxy released the transport once.

**Spec reference.** [SPEC-extensions.md § Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle) ("`dispose()` and a transport close: whichever comes first decides", and the SyncProcessing row) + [§ Lifecycle methods](SPEC-extensions.md#lifecycle-methods).

---

### 49. The producer-side shell's lifecycle — Active, BuildingSyncSnapshot, Disposed

**Setup.** A producer-side shell over a recording transport, and a Core with a getter that has a side effect, which is how an `update` comes to be produced while a snapshot is being built:

```javascript
class Ledger extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "total", event: "ledger:total" },
      { name: "count", event: "ledger:count" },
    ],
    inputs: [{ name: "rate" }],
    commands: [{ name: "bump" }, { name: "slow", async: true }],
  };
  count = 0;
  get total() {                     // reading it recomputes `count` and announces it
    this.count++;
    this.dispatchEvent(new CustomEvent("ledger:count", { detail: this.count }));
    this.onRead?.();                // a hook the test uses to act during the build
    return 100;
  }
  bump() { /* count += 10, announce, return count */ }
  slow() { return new Promise((resolve) => { this.release = resolve; }); }
}
```

**Active.**
- Before any `sync` request, a `set` is applied and a `cmd` runs and is answered; the change the command causes is sent as an `update`. The producer has no counterpart to the consumer's PreSync.
- Two `sync` requests, one after the other, get two responses, each a fresh snapshot.

**BuildingSyncSnapshot.**
- One `sync` request produces, in this order: the `sync` response, then `{ type: "update", name: "count", value: 1 }`. The update was produced while the snapshot was read; it is sent after the response, not before it and not lost.
- With several updates produced during the build, they follow the response in the order they were produced.
- A `sync` request delivered from inside the build (`onRead`) does not start a second snapshot inside the first. A shell either answers it with the response being built, so that one response is sent in all (the reference implementation does this), or answers it afterwards with a complete second sequence. It never sends an `update` buffered for the first response ahead of that response.
- A `set` and a `cmd` delivered from inside the build are handled: the setter runs, and the `return` for the command is sent at once, ahead of the `sync` response. The `update` the command causes is buffered like any other.
- If the transport refuses the `sync` response, the updates buffered for it are not sent either. The shell is Active again, and the next `sync` request is answered in full.

**Disposed.**
- After `dispose()`: an inbound `sync`, `set` or `cmd` does nothing — the Core is not read, the setter and the command do not run, and nothing is sent, not even a `throw` for a message with an `id`. A change event from the Core is not forwarded.
- A command that was still running when the shell was disposed sends no reply when it settles.
- `dispose()` is idempotent, and the transport's `dispose` is called once.
- A transport that reports its close puts the shell in Disposed. When the transport reports the close from inside its own `dispose()`, the shell still releases it once.

**Spec reference.** [SPEC-extensions.md § Producer-side shell lifecycle](SPEC-extensions.md#producer-side-shell-lifecycle) + [§ Message types — client → server](SPEC-extensions.md#message-types--client--server) (the duplicate-id rule; conflation of `sync` requests).

---

### 50. `timeoutMs` counts from the call, whether the call is then queued or sent

**Setup.** A consumer-side proxy whose producer has not answered the `sync` request yet, under a clock the test controls:

```javascript
const p = proxy.setWithAckOptions("x", 1, { timeoutMs: 100 });   // t = 0: queued

advance(60);
transport.emitInbound({ type: "sync", values: {}, ...baseline });  // t = 60: the queue is replayed
```

**Action.** Let the clock run to `t = 99`, then to `t = 100`. The producer never answers the `set`.

**Expected.**
- At `t = 60` the id-bearing `set` is on the wire and `p` is pending.
- At `t = 99` `p` is still pending. At `t = 100` it rejects with `error.code === "WC_BINDABLE_TIMEOUT"`: 100 ms after the call, **not** 100 ms after the message was sent (`t = 160`).
- A `return` carrying the call's `id` that arrives afterwards is a late envelope: `p` keeps its rejection, and the drop is logged at warn level.

**Variant — `invoke` and the default timeout.** `proxy.invoke("run")` at `t = 0`, the `sync` response at `t = 29 000`: the call rejects with `WC_BINDABLE_TIMEOUT` at `t = 30 000` (the reference default), not at `t = 59 000`.

**Variant — the deadline falls while the call is queued.** With no `sync` response by `t = 100`, `p` rejects with `WC_BINDABLE_TIMEOUT` at `t = 100`. When the response arrives later, nothing is sent for the call: the transport has seen the `sync` request only.

**Variant — `timeoutMs: 0`.** A call made with `timeoutMs: 0` before the `sync` response has no deadline while queued and none after it is sent: an hour after the replay it is still pending, and a `return` then resolves it.

**Why this is a vector.** An implementation that arms one timer while the call is queued and a fresh one when it sends the call keeps the promise open for up to twice `timeoutMs`. Each timer looks correct on its own; only a call that crosses the `sync` response shows the difference.

**Spec reference.** [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) ("The time counts from the call") + [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) (TimedOut).

---

### 51. A call that waited in the pre-sync queue keeps its place in caller order

**Setup.** One call made before the `sync` response, one made after it:

```javascript
const order = [];
const queued = proxy.setWithAckOptions("x", 1, { timeoutMs: 0 });     // queued
queued.catch(() => order.push("queued"));

transport.emitInbound({ type: "sync", values: {}, ...baseline });      // replayed: now Sent

const direct = proxy.invokeWithOptions("run", [], { timeoutMs: 0 });  // sent directly
direct.catch(() => order.push("direct"));
```

**Action and Expected — a transport close.** The transport reports its close. Both calls reject with `WC_BINDABLE_TERMINAL_FAILURE`, and `order` is `["queued", "direct"]`: the call that was made first is the first the caller sees fail.

**Action and Expected — `dispose()`.** The same with `proxy.dispose()`: both reject with `WC_BINDABLE_DISPOSED`, in the same order.

**Variant — the transport fails during the replay.** Three calls and a fire-and-forget `set` are queued, in this order: `p1 = setWithAck`, `p2 = invoke`, `p3 = setWithAck`, `set`. The transport's `send` throws when it is handed `p2`'s message.
- `p1`, `p2` and `p3` reject with `WC_BINDABLE_TERMINAL_FAILURE`, in that order — `p1` although it had been sent, `p3` although it had not.
- The transport received the `sync` request and `p1`'s message, and nothing else: neither `p3` nor the fire-and-forget `set` was sent.
- The proxy is in TerminalFailure and released the transport once.

**Why this is a vector.** "In caller order" is easy to satisfy for entries of one kind and easy to break across two: an implementation that settles a replayed call through a second promise delivers its rejection one turn later than the rejection of a call it sent directly.

**Spec reference.** [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) ("An entry keeps its place in caller order after it has left the queue") + [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions).

---

### 52. A declared property the Core does not have is in none of the snapshot's lists

**Setup.** A Core that declares three properties and has two of them:

```javascript
class PartialCore extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable", version: 1,
    properties: [
      { name: "present", event: "present-changed" },
      { name: "unset",   event: "unset-changed" },
      { name: "absent",  event: "absent-changed" },
    ],
  };
  present = 1;
  unset = undefined;     // the member exists and holds undefined
                         // no member named "absent": "absent" in core === false
}
```

**Action.** Deliver `{ type: "sync" }` to the producer-side shell.

**Expected.**
- `values` is `{ present: 1 }`.
- `undefinedProperties` is `["unset"]`. It does **not** list `"absent"`: the producer cannot say that a member it does not have holds `undefined`.
- `getterFailures` is absent or empty, and nothing is logged for `"absent"`: a missing member is not a failed read.
- A later `absent-changed` event is forwarded as `{ type: "update", name: "absent", value: … }`.

**Variant — end to end.** A consumer-side proxy connected to that shell: after the handshake `"absent" in proxy` is `false`, and `bind(proxy, …)` delivers `["present", 1]` and `["unset", undefined]` and nothing for `"absent"` — exactly what `bind(core, …)` delivers locally. After the `absent-changed` event both receive `["absent", value]`.

**Variant — an `in` check that throws.** With a Core whose `has` trap throws for `"absent"`, the shell does not throw; `"absent"` is listed in `getterFailures` and the failure is logged, as for a getter that throws.

**Spec reference.** [SPEC-extensions.md § Undefined enumeration](SPEC-extensions.md#undefined-enumeration) + [§ `getterFailures` semantics](SPEC-extensions.md#getterfailures-semantics).

---

### 53. Nothing is lost on the way to the consumer — a transport delivers, or reports its close

**Setup.** A producer-side shell and a consumer-side proxy connected through the transport adapter under test, with a `bind()` subscriber on the proxy. The Core has one property, `count`, that it increments and announces:

```javascript
const seen = [];
bind(proxy, (name, value) => seen.push(value));   // after the handshake: [0]
```

**Action and Expected — while the transport is up.** The Core increments `count` 25 times.
- `seen` is `[0, 1, 2, …, 25]`: every `update` arrived, once and in order.
- `proxy.count === core.count`.

**Action and Expected — the connection goes away.** The Core increments `count` once more, and the connection is lost before that `update` is delivered.
- The transport reports a close. The proxy is in TerminalFailure: `set` throws `WC_BINDABLE_TERMINAL_FAILURE`.
- `proxy.count` is still the last value that arrived. The consumer is not left in Active with a value the producer no longer has.

**Action and Expected — the next transport.** `proxy.reconnect(transport2)`, with a shell for the same Core at the other end.
- After the `sync` response `proxy.count === core.count`, and `seen` ends with that value.
- An increment after that is delivered as before.

**What the vector forbids.** A transport that carries on over a new connection without reporting a close, having lost a server → client message in between. The consumer would stay Active, would not re-sync, and would read the old `count` until the Core changes it again. An adapter with a reconnect layer of its own satisfies the vector by replaying what was sent meanwhile, or by reporting the close.

**How the reference adapters satisfy it.** By construction: one `WebSocketClientTransport` wraps one socket, and has no reconnect layer. While the socket is open every frame is delivered; when it is gone the adapter reports the close.

**Not covered.** The other direction. A message on its way to the producer MAY be lost during an outage the transport masks; an acknowledged call that loses its message settles by its deadline.

**Spec reference.** [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) invariant 8.

### 54. An `id` is at most 256 UTF-16 code units

**Setup.** A consumer-side proxy on a recording transport, synchronized, for a declaration with one input `x` and one command `run`. Separately, a producer-side shell on a recording transport, for a Core that counts the calls of `run` and the assignments of `x`.

**Action and Expected — the consumer.** Make a number of acknowledged calls: `proxy.setWithAck("x", 1)`, `proxy.invoke("run")`, and both again after a `reconnect()`.
- Every `id` the proxy handed to the transport is a non-empty string of at most 256 UTF-16 code units.

**Action and Expected — the producer, an `id` at the limit.** Deliver `{ type: "cmd", id: "i".repeat(256), name: "run", args: [] }`.
- `run` was called once, and one `return` with that `id` was sent.

**Action and Expected — the producer, a longer `id`.** Deliver the same `cmd` with `id: "i".repeat(257)`, and `{ type: "set", id: "i".repeat(257), name: "x", value: 1 }`.
- Both are treated as carrying a malformed `id`: `run` is not called, `x` is not assigned, nothing is sent, and each is logged.

**What the vector forbids.** A consumer that derives an `id` from caller data without a bound. A producer that accepts a longer `id`: it would hold the `id` for as long as the call is pending, so the bound would not limit what one peer can make it hold.

**Spec reference.** [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server).

---

### 55. The pre-sync queue is bounded, and a full queue refuses the new call

**Setup.** A consumer-side proxy for a declaration with one input `x` and one command `run`, whose producer has not answered the `sync` request. The bound on the pre-sync queue is set to 2 (`maxPreSyncQueue: 2` in the reference implementation):

```javascript
const p1 = proxy.setWithAckOptions("x", 1, { timeoutMs: 0 });   // queued: 1 of 2
proxy.set("x", 2);                                               // queued: 2 of 2 — a fire-and-forget set counts

let thrown;
try { proxy.set("x", 3); } catch (e) { thrown = e; }             // refused
const p3 = proxy.setWithAck("x", 3);                             // refused
const p4 = proxy.invoke("run");                                  // refused
```

**Expected — at the bound.**
- `thrown.code === "WC_BINDABLE_PRE_SYNC_QUEUE_FULL"`: `set` throws synchronously.
- `p3` and `p4` are already rejected when they are returned, with the same code.
- `p1` is still pending. An entry that is in the queue is not evicted, and not rejected, to make room.
- The transport has seen the `sync` request and nothing else.

**Action and Expected — the `sync` response.** Deliver a well-formed response.
- After the `sync` request the transport holds two messages, in this order: the id-bearing `set` for `1` and the id-less `set` for `2`. Nothing was sent for the three refused calls.
- The bound is a bound on the queue. Once the queue has been replayed, `proxy.set("x", 4)` does not throw and is sent.

**Variant — the default.** A proxy created without a bound accepts 1 024 calls before the `sync` response and refuses the 1 025th with `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`. After the response the 1 024 are sent in caller order. An implementation that offers no option for the bound runs the main case with 1 024 in place of 2.

**Why this is a vector.** The bound keeps a producer that never answers from growing the consumer's memory. Two mistakes pass a test that only looks for the code: making room by dropping the oldest entry, which loses a call whose caller is told nothing, and counting only the calls that carry an `id`, which leaves `set` unbounded.

**Spec reference.** [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) ("Pre-sync queue depth bound (MUST)") + [§ Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) (step 7) + [§ Error envelope](SPEC-extensions.md#error-envelope) (`WC_BINDABLE_PRE_SYNC_QUEUE_FULL` row).

---

### 56. `setWithAck` / `invoke` on an undeclared name reject through the `Promise`; nothing is sent

**Setup.** A consumer-side proxy over a recording transport, for a declaration with one property `v`, one input `x` and one command `run`. Run the Action twice: before the `sync` response, and on the Active proxy.

```javascript
const calls = [
  () => proxy.setWithAck("nope", 1),
  () => proxy.setWithAckOptions("nope", 1, { timeoutMs: 0 }),
  () => proxy.invoke("nope"),
  () => proxy.invokeWithOptions("nope", [], { timeoutMs: 0 }),
  () => proxy.setWithAck("v", 1),     // an output: declared in `properties`, not in `inputs`
  () => proxy.setWithAck("run", 1),   // a command is not an input
  () => proxy.invoke("x"),            // an input is not a command
];
```

**Action.** Make each call inside a `try` block, and look at the `Promise` it returns one microtask later.

**Expected.**
- No call throws. Each returns a `Promise`.
- Each `Promise` is already rejected when it is returned, with an `Error` whose `code` is `WC_BINDABLE_UNDECLARED_INPUT` for the `setWithAck` / `setWithAckOptions` calls and `WC_BINDABLE_UNDECLARED_COMMAND` for the `invoke` / `invokeWithOptions` calls.
- Nothing is sent for any of them. Before the `sync` response they are not queued either: after the response the transport still holds the `sync` request only.

**Control.** `proxy.set("nope", 1)` throws synchronously with `WC_BINDABLE_UNDECLARED_INPUT` (vector 17). The same check, reported the way each method reports a call-site failure.

**Why this is a vector.** A proxy that leaves the check to the producer still ends in a rejection with the right code, so a test that only awaits the call passes. The difference is where the check runs: such a proxy puts a message on the wire for a name it knows is not declared, and before the `sync` response it keeps the caller waiting for the handshake to learn of a typo. Which code wins when the call also fails another check is vector 46.

**Spec reference.** [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (the `setWithAck` and `invoke` rows: a rejected `Promise`, not a synchronous throw) + [§ Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) (step 1) + [§ Error envelope](SPEC-extensions.md#error-envelope) (the `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` rows, emission site B).

---

### 57. Calls reach the transport in the order they were made, whichever method made them

**Setup.** A consumer-side proxy in Active state over a recording transport, for a declaration with one property `v`, inputs `a`, `b` and `c`, and one command `run`.

**Action.** Five calls through the five call methods, with no `await` between them:

```javascript
proxy.setWithAck("a", 1);
proxy.invoke("run", "first");
proxy.set("b", 2);
proxy.setWithAckOptions("c", 3, { timeoutMs: 0 });
proxy.invokeWithOptions("run", ["second"], { timeoutMs: 0 });
await new Promise((resolve) => setTimeout(resolve, 0));
```

**Expected.** After the `sync` request, `transport.outboundMessages()` holds exactly five messages, in this order:

1. `{ type: "set", name: "a", value: 1, id }`
2. `{ type: "cmd", name: "run", args: ["first"], id }`
3. `{ type: "set", name: "b", value: 2 }` — no `id`
4. `{ type: "set", name: "c", value: 3, id }`
5. `{ type: "cmd", name: "run", args: ["second"], id }`

One message per call. None is merged with another, and the messages are not grouped by method or by whether they carry an `id`.

**Variant — across the `sync` response.** On a proxy whose producer has not answered yet:

```javascript
proxy.setWithAck("a", 1);                     // before the response: queued
proxy.invoke("run", "queued");                // before the response: queued
bind(proxy, () => { proxy.setWithAck("b", 2); });   // called while the response is processed
transport.emitInbound({ type: "sync", values: { v: "initial" }, ...baseline });
proxy.setWithAck("c", 3);                     // after the response
```

After the `sync` request the transport holds, in this order: the `set` for `a`, the `cmd`, the `set` for `b`, the `set` for `c`, each with an `id`. The call made from the `bind()` callback goes out after the calls that were already queued, and before the call made after the response. (The variant uses acknowledged calls only: where a fire-and-forget `set` made before the response goes is the profile choice of vector 17.)

**Why this is a vector.** Vectors 16 and 17 show the order of two or three calls before the `sync` response, and vector 51 the order in which calls are rejected. An implementation that keeps one outbound path for acknowledged calls and another for `set`, or that leaves PreSync before it has replayed the queue, passes those and reorders here.

**Spec reference.** [SPEC-extensions.md § Call-order preservation](SPEC-extensions.md#call-order-preservation) + [§ Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) (the replay rule; "A call made while the queue is being replayed goes onto the wire after the entries still waiting").

---

### 58. A signal that is already aborted rejects the call at once; nothing is sent

**Setup.** A consumer-side proxy in Active state over a recording transport, for a declaration with one input `x` and one command `run`, and a signal that was aborted before the calls:

```javascript
const controller = new AbortController();
controller.abort();

const p1 = proxy.setWithAckOptions("x", 1, { signal: controller.signal });
const p2 = proxy.invokeWithOptions("run", [], { signal: controller.signal });
```

**Expected.**
- Neither call throws. `p1` and `p2` are already rejected when they are returned.
- Each rejection is an `Error` with `code === "WC_BINDABLE_ABORTED"` and `name === "AbortError"`. It is built by the proxy: it is not `controller.signal.reason`, which is a `DOMException` whose own numeric `code` is `20`.
- SHOULD: the rejection's `cause` is `controller.signal.reason`.
- Nothing was sent for either call.
- The proxy is unaffected: `proxy.setWithAck("x", 2)` is sent and settles on its reply.

**Variant — before the `sync` response.** The same two calls on a proxy whose producer has not answered, after a call made without the signal (`proxy.invokeWithOptions("run", [], { timeoutMs: 0 })`). The two calls are rejected at the call, with the same error, and are not queued. The call made without the signal stays pending. After the `sync` response the transport holds the `sync` request and that one `cmd`.

**Variant — a reason of the caller's own.** With `controller.abort(reason)`, where `reason` is an `Error` that carries `code: "MYAPP_NAVIGATION"`: the rejection is not `reason`, its `code` is `WC_BINDABLE_ABORTED`, and (SHOULD) its `cause` is `reason`.

**Why this is a vector.** Vector 18 covers a call aborted after it was sent. A signal that is aborted already never fires an `abort` event, so an implementation that only listens for the event sends the call and leaves it to its timeout. One that rejects with `signal.reason` hands the caller an error whose `code` is `20` or the caller's own.

**Spec reference.** [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) ("Pre-aborted signals"; "Abort and timeout rejections are built by the proxy, never passed through") + [§ Order of call-site checks](SPEC-extensions.md#order-of-call-site-checks) (step 6).

---

### 59. An unknown field on a wire envelope is ignored, and the envelope is processed

**Setup — consumer side.** A consumer-side proxy for a declaration with one property `v`, one input `x` and one command `run`, with a `bind()` subscriber and a logger that records its entries. `proxy.setWithAck("x", 1)` and `proxy.invoke("run")` are called before the `sync` response. Every envelope the producer stub sends carries a field this revision does not define:

```javascript
transport.emitInbound({
  type: "sync",
  values: { v: 1 },
  future: { any: "thing" },
  capabilities: { setAck: true, undefinedProperties: true, getterFailures: true, future: true },
  declarationFingerprint: { ...fingerprintOf(declaration), future: [] },
});
transport.emitInbound({ type: "update", name: "v", value: 2, future: 1 });
transport.emitInbound({ type: "return", id: idOfTheSet, future: 1 });
transport.emitInbound({
  type: "throw", id: idOfTheCmd, future: 1,
  error: { name: "RangeError", message: "boom", code: "WC_BINDABLE_REMOTE_THROW", severity: "high" },
});
```

**Expected — consumer side.**
- The `sync` response is accepted: `onUpdate("v", 1)` fires, the two queued calls are sent, and the transport is not disposed. The unknown field of the fingerprint is not a difference: no mismatch warning is logged.
- The `update` is applied: `onUpdate("v", 2)`.
- The `return` resolves the `setWithAck`.
- The `throw` rejects the `invoke` with an `Error` whose `name` is `"RangeError"`, whose `message` is `"boom"` and whose `code` is `"WC_BINDABLE_REMOTE_THROW"`.
- The proxy sent its `sync` request, the `set` and the `cmd`, and nothing else.

**Setup — producer side.** A producer-side shell for a Core that records the assignments of `x` and the calls of `run`:

```javascript
t.emitInbound({ type: "sync", future: 1 });
t.emitInbound({ type: "set", name: "x", value: 1, future: 1 });
t.emitInbound({ type: "set", name: "x", value: 2, id: "s1", future: 1 });
t.emitInbound({ type: "cmd", name: "run", id: "c1", args: [7], future: 1 });
```

**Expected — producer side.**
- The shell answers the `sync` request, assigns `1` and then `2` to `x`, and calls `run(7)` once.
- It sends a `sync` response, `{ type: "return", id: "s1" }` and a `return` for `c1`. No `throw`, and no envelope it sends carries `future`.

**Control — a payload is not an envelope.** `{ type: "update", name: "v", value: { future: 1, type: "sync" } }` delivers that object to `onUpdate` unchanged, and `{ type: "set", name: "x", value: { future: 1, id: "not-an-id" } }` assigns that object. Keys inside `update.value`, `return.value`, `set.value` and `cmd.args[i]` are the application's data.

**Why this is a vector.** The rule is what lets a later revision add an optional field without breaking a peer of this one, and it fails in two directions: a validator that accepts only the keys it knows refuses the envelope, and one that copies an envelope onward carries the field into a reply. A transport adapter that validates envelopes is part of the receiver: run the vector through it as well.

**Spec reference.** [SPEC-extensions.md § Wire envelope unknown-fields rule](SPEC-extensions.md#wire-envelope-unknown-fields-rule) + [§ Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) (the unknown-sibling-fields row) + [§ Error envelope](SPEC-extensions.md#error-envelope) (unknown sibling fields of `error`). Vector 10 covers an unknown capability on its own.

---

### 60. A transport refuses a frame over its limit before parsing it

**Setup.** The transport adapter under test, over a double of its medium that delivers each frame as the medium does, with its frame limit set to 64 bytes (`maxFrameBytes: 64` in the reference transports). A handler registered with `onMessage` records what it receives, a close handler records whether a close was reported, and a logger records its entries. The frames have a known length:

```javascript
// A well-formed envelope whose UTF-8 encoding is exactly `bytes` long.
// For a ServerTransport, build { type: "set", name: "x", value: … } the same way (empty: 36 bytes).
function frame(bytes) {
  const empty = JSON.stringify({ type: "update", name: "v", value: "" });   // 39 bytes
  return JSON.stringify({ type: "update", name: "v", value: "x".repeat(bytes - empty.length) });
}

// 52 UTF-16 code units, 65 bytes of UTF-8: within the limit counted in code units, over it counted in bytes.
// For a ServerTransport: { type: "set", name: "x", value: "é".repeat(15) } — 51 code units, 66 bytes.
const wide = JSON.stringify({ type: "update", name: "v", value: "é".repeat(13) });
```

**Action and Expected — at the limit.** Deliver `frame(64)`.
- `onMessage` is called once, with the parsed envelope.

**Action and Expected — one byte over.** Deliver `frame(65)`.
- `onMessage` is not called, and a warn-level entry is logged.
- The frame settles nothing: no close is reported.

**Action and Expected — counted in bytes.** Deliver `wide`.
- `onMessage` is not called. The length is the UTF-8 length of the text, not its number of code units.

**Action and Expected — the transport goes on.** Deliver `frame(64)` again.
- `onMessage` is called with it.

**Action and Expected — the default.** An adapter constructed without a limit.
- `frame(1_048_576)` reaches `onMessage`; `frame(1_048_577)` does not.

**Variant — binary messages.** An adapter that accepts binary messages ([SPEC-extensions.md § WebSocket binding](SPEC-extensions.md#websocket-binding)) counts a binary message by its bytes: the UTF-8 bytes of `frame(64)` are delivered, those of `frame(65)` are not.

**What the vector forbids.** A transport that hands every frame to its parser and leaves the limit to a proxy or a shell, which are only ever handed parsed messages. A transport that measures text in UTF-16 code units, which lets a frame of non-ASCII text through at up to three times the limit. A transport that refuses a frame exactly at the limit, on which a sender that keeps within the default relies.

**How the reference adapters satisfy it.** `WebSocketClientTransport` and `WebSocketServerTransport` take `maxFrameBytes`, 1 048 576 by default and a positive integer otherwise. Before `JSON.parse` they measure a text frame by its UTF-8 length and a binary one by its byte length, and drop a frame over the limit with a warning counted per connection. The `ws` library hands over a message after permessage-deflate decompression, so the decompressed length is what is measured. The client transport does not accept binary messages, so the variant is run on the server transport only.

**Spec reference.** [SPEC-extensions.md § Transport adapter contract](SPEC-extensions.md#transport-adapter-contract) invariant 10 + [§ Wire framing and encoding](SPEC-extensions.md#wire-framing-and-encoding) rules 3 and 4.

---

### 61. Versioning — a later `version`, and keys this revision does not define, are accepted

**Setup.** A declaration that uses only version-`1` fields, and variants of it:

```javascript
const base = () => ({
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "t:value-changed" }],
  inputs:     [{ name: "url", attribute: "url" }],
  commands:   [{ name: "fetch", async: true, requires: ["url"] }],
});

const laterVersion = (n) => (d) => ({ ...d, version: n });
const unknownRootKeys = (d) => ({
  ...d,
  description: "Fetches a URL",
  initial: { value: null },
  "myTool:docs": { en: "Fetches a URL" },
  future: null,
});
const unknownDescriptorKeys = (d) => ({
  ...d,
  properties: [{ ...d.properties[0], description: 42, attribute: 42, "myTool:unit": "ms" }],
  inputs:     [{ ...d.inputs[0], async: "not a boolean", requires: 7, initial: null }],
  commands:   [{ ...d.commands[0], attribute: 42, signature: ["string"] }],
});

const variants = {
  "version 2": laterVersion(2),
  "version 2 ** 31": laterVersion(2 ** 31),
  "unknown root keys": unknownRootKeys,
  "unknown descriptor keys": unknownDescriptorKeys,
  "all of them": (d) => unknownDescriptorKeys(unknownRootKeys(laterVersion(2)(d))),
};

const targetFor = (declaration) => {
  class T extends EventTarget {
    static wcBindable = declaration;
    value = "v0";
    url = "/a";
    fetch() {}
  }
  return new T();
};
```

**Action.** For `base()` and for each variant `v`, with `t = targetFor(v(base()))`: call `getWcBindableDeclaration(t)` and `isWcBindable(t)`; then `const unbind = bind(t, record)`, dispatch `new CustomEvent("t:value-changed", { detail: "v1" })`, call `unbind()`, and dispatch the event once more.

**Expected.**
- For every variant, `getWcBindableDeclaration(t)` returns `t.constructor.wcBindable` itself, with every key it was given, and `isWcBindable(t) === true`.
- `bind()` behaves exactly as it does for `base()`: one listener is installed, for `t:value-changed`; `record` receives `("value", "v0")` from the initial sync and `("value", "v1")` from the event, in that order, and nothing else; `unbind()` removes the listener, and the last event reaches nobody.
- No unknown key is type-checked. A `null`, a number where the name suggests a string, and a key that is a hint of another descriptor kind — `async` and `requires` on an input, `attribute` on a property or a command — leave the declaration valid.

**Expected — consumer-side proxy** (`{3-consumer}` / `{3-both}`). A proxy constructed with `v(base())` does not throw. Its own `constructor.wcBindable` passes discovery and carries the variant's `version` ([SPEC.md § Discovery Contract](SPEC.md#discovery-contract)). With a producer stub whose `sync` response carries the fingerprint of the same declaration, `bind(proxy, record)` receives the value the response carries, and no fingerprint mismatch is logged.

**Expected — producer-side shell** (`{3-producer}` / `{3-both}`). A shell constructed for `t` does not throw, answers a `sync` request, and the fingerprint in its response carries the variant's `version`.

**Control.** A `version` of `0`, `1.5`, `"1"` or `NaN` invalidates the same declaration (vector 2). This vector is about the other side of the rule: an implementation imposes no upper bound on `version` and refuses no key it does not know.

**Why this is a vector.** Every additive revision after 1.0 relies on this rule, and no other vector tests it: an implementation that refuses `version: 2`, or that validates every key it finds, passes every other vector and stops binding the first declaration written for a later revision.

**Spec reference.** [SPEC.md § Versioning](SPEC.md#versioning) + [§ Root](SPEC.md#root) (unknown top-level fields) + [§ Property Descriptor](SPEC.md#property-descriptor), [§ Input Descriptor](SPEC.md#input-descriptor) and [§ Command Descriptor](SPEC.md#command-descriptor) (unknown descriptor fields) + [§ Discovery API](SPEC.md#discovery-api) (each hint is checked on the descriptor kind that defines it).

---

## Extension 1 applier profile vectors

These vectors test the **applier profile** ([SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile)), claim shorthand `{applier}`. They are written as **procedures**, not as code against one API, because an applier can be a producer-side shell (driven by inbound `set` / `cmd` envelopes), an Extension 4 shell (driven by `shell[N] = v` / `shell[N](...)` or by `set` / `invoke`), an Extension-1 surface without a wire, or a binding applier (driven by changing the value of a bound source expression). "Apply `v`" below means "cause the applier, through its own surface, to apply `v` to the target's input"; "invoke with `a, b`" means the same for a command. Each claimant maps these steps onto its surface.

| Vector | Applies to |
|---|---|
| AP1 | Every `{applier}` claimant whose targets are DOM elements (A1 applies to DOM targets only) |
| AP2 | Relaying appliers: the relay row. Binding appliers that claim the profile: every row |
| AP3 | Every `{applier}` claimant that applies commands |

Relaying appliers do not opt in: a producer-side shell (`{3-producer}`), an Extension 4 T2 shell, and a T3 shell for a plain-local delegation kind run these procedures as part of their own conformance. Vectors 42 and C51–C53b are the wire-level and composite-level restatements.

### AP1. Inputs are applied through the property, never the hinted attribute

**Setup.** Two element classes that declare one input with an `attribute` hint:

```javascript
const declaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [],
  inputs: [{ name: "open", attribute: "open" }],
};

// (a) A target that does not reflect the property to the attribute.
class Plain extends HTMLElement {
  static wcBindable = declaration;
  received = [];
  set open(v) { this.received.push(v); }
  get open() { return this.received.at(-1); }
}

// (b) A target that reflects in its own encoding: "on" / "off".
class OnOff extends HTMLElement {
  static wcBindable = declaration;
  #open = false;
  set open(v) {
    this.#open = Boolean(v);
    this.setAttribute("open", this.#open ? "on" : "off");
  }
  get open() { return this.#open; }
}
```

**Procedure.** For each target, apply `false`, `true`, `{ a: 1 }` and `null` in turn, and read the `open` attribute after each step.

**Expected.**
- (a) `hasAttribute("open") === false` after every step, and `received` deep-equals the applied values in order: the applier went through the property.
- (a′) Repeat (a) on an element whose markup carries an authored attribute (`<x-plain open="authored">`). After every step `getAttribute("open") === "authored"`: the applier neither rewrote nor removed it.
- (b) After every step `getAttribute("open")` is `"on"` or `"off"` — the target's encoding — and never `"true"`, `"false"`, `""`, `"null"` or `"[object Object]"`.

**Sub-case (c) — an element that has not been upgraded.** Create an element for a tag that is not defined yet, apply `"x"`, then define the tag with a variant of `Plain` that follows P4 (it re-applies an own `open` property when it is upgraded), and let the element upgrade.
- The `open` attribute is never present, before or after the upgrade: the applier did not fall back to the hinted attribute.
- After the upgrade, `received` ends with `"x"`. Either the applier assigned the property before the upgrade and the target re-applied it (P4), or the applier deferred and applied after the upgrade. A deferring applier MUST NOT apply before the upgrade, and MAY additionally wait until the element is connected.
- **An applier that needs the declaration first.** An applier that reads `target.constructor.wcBindable` when it is attached to its target — a producer-side shell does — cannot be attached to an element that has not been upgraded: there is no declaration to read yet. It has nothing to apply in this sub-case. What it is checked for is that the attempt to attach fails, or waits for the upgrade, and leaves the element as it was: no `open` attribute and no own `open` property.

> **Harness note.** Sub-case (c) needs real custom element upgrade, which `happy-dom` 20.x does not implement (see the harness note in vector 38). Run it in a real browser — in this repository, a Playwright integration suite of the kind under `packages/core/tests/integration/`. Sub-cases (a), (a′) and (b) need no upgrade and run anywhere.

**Spec reference.** [SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile) A1 + [§ The `attribute` hint](SPEC-extensions.md#the-attribute-hint) + [§ Producer guidance for inputs](SPEC-extensions.md#producer-guidance-for-inputs) (P3, P4).

### AP2. `undefined` — relays pass it through; binding appliers decide from the previous evaluation

**Setup.** A target whose input setter records every value it receives:

```javascript
class Rec extends HTMLElement {          // or EventTarget, for appliers without DOM targets
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    inputs: [{ name: "v" }],
  };
  calls = [];
  set v(x) { this.calls.push(x); }
}
```

A relaying applier is handed `undefined` once. A binding applier binds input `v` to a source expression whose successive evaluations are given per row.

The relay row needs a relaying applier that can be handed `undefined`: a composed shell (assign `undefined` to its input member) or an Extension-1-capable surface applying calls without a wire. A producer-side shell cannot: a `set` without `value` is malformed (vector 41), so that applier is never handed `undefined` for an input.

**Procedure and Expected.** Assert only on setter calls that receive `undefined`, and on the absence of substitutes. A binding applier MAY skip assigning a non-`undefined` value the target already holds, so do not assert on those calls.

| Evaluations of the bound expression | Setter calls receiving `undefined` |
|---|---|
| Relaying applier handed `undefined` | Exactly one |
| `[undefined]` (first evaluation) | None |
| A source key that does not exist (first evaluation) | None — it evaluates to `undefined` |
| `[undefined, undefined]` | None |
| `["a", undefined]` | One, after the call receiving `"a"` |
| `["a", undefined, undefined]` | Exactly one |
| `"a"` taken over from server-rendered markup during hydration (not assigned), then `undefined` | One |
| `"a"` skipped because the target already held it, then `undefined` | One |
| `[null]` / `["a", null]` | None; the setter receives `null` as `null` |
| The binding is removed after `"a"` | One — SHOULD-level; record informationally |

Across all rows, the setter never receives `""`, `false`, `0`, `null`, a default value or the string `"undefined"` in place of an `undefined` evaluation. The hydration row applies only to appliers that hydrate.

**Spec reference.** [SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile) A2 + [§ Producer guidance for inputs](SPEC-extensions.md#producer-guidance-for-inputs) (P1).

### AP3. Commands — arguments pass through unchanged; completion is propagated

**Setup.** A target whose commands record how they were called:

```javascript
const passed = { k: 1 };
class Cmd extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    commands: [{ name: "f" }, { name: "g", async: true }],
  };
  f(a, b) { this.last = { self: this, args: [...arguments] }; return this.result?.(); }
  g()     { return "plain"; }       // declared async, returns a plain value
}
```

**Procedure and Expected — arguments (MUST).**

| Invoke `f` with | Expected at the method |
|---|---|
| No arguments | `last.args.length === 0` |
| `1` (the method declares two parameters) | `last.args` deep-equals `[1]` — not padded |
| `1, 2, 3` | `last.args` deep-equals `[1, 2, 3]` — not truncated |
| `passed, undefined` | `last.args.length === 2`, `last.args[0] === passed` (the same object — not cloned, wrapped or coerced), `last.args[1] === undefined` |
| Anything | `last.self === target` |

Across Extension 2, object identity and `undefined` arguments do not apply: arguments are the values reconstructed from `cmd.args`, and `cmd.args` cannot carry `undefined` (vectors 40 and 42).

**Procedure and Expected — completion (MUST).** Set `target.result` in turn to a function that throws, one that returns a rejected `Promise`, one that returns a non-`Promise` thenable resolving to `7`, and one that returns `"v"`.
- **Direct method-call applier** (an Extension 4 T2 shell): a synchronous throw reaches the caller as a synchronous throw; a rejected `Promise` reaches it as a rejected `Promise`, with no synchronous throw; other return values are returned.
- **Promise-returning surface** (`invoke` / `invokeWithOptions`, an Extension 4 T3 shell, a producer-side shell's `return` / `throw` envelope): the call rejects for the throw and the rejection, resolves with `7` for the thenable (adopted), and resolves with `"v"`.
- Invoking `g` yields `"plain"` on either kind of surface: the `async` hint does not decide whether a result is awaited, propagated or discarded.

**Return identity (SHOULD, informational).** For a direct method-call applier, set `target.result` to return a fixed `Promise` `p` and record whether the applier's return value `=== p`. Returning a wrapper is not a conformance failure.

**Spec reference.** [SPEC-extensions.md § Applier profile](SPEC-extensions.md#applier-profile) A3 + [Extension 4 § 12](SPEC-extensions.md#12-delegation-and-error-propagation).

---

## Extension 4 — Composition vectors

These vectors test the **Composition profile** ([SPEC-extensions.md § Extension 4 — Composition](SPEC-extensions.md#extension-4--composition)). C1–C50 map 1:1 to the list in [COMPOSITE.md § Original conformance vectors](COMPOSITE.md); C51–C53b were added with the Extension 1 applier profile, C54 with the `requires` hint, and C55 with the review before 1.0; they have no counterpart there. All are normative against Extension 4 (which is authoritative; where a vector below disagrees with Extension 4, the spec section wins).

**Composite-tier scoping.** The "Applies to" column uses the **composite profile tiers** (distinct from the SPEC.md `{1O/1P/2/3}` facets above), as read from the tier-claim object `Symbol.for("wc-bindable.composite.tiers")`:

| Composite tier | What it means |
|---|---|
| **`[T1]`** | Every composed shell (base observation surface). Run by all shells. |
| **`[T2]`** | Only when the shell claims the local-facade tier (`localFacade: true`). |
| **`[T3]`** | Only when the shell claims the Extension-1-capable tier (`extension1: true`). |
| **`[reader]`** | Code that reads a shell's tier-claim object and acts on it: a devtool, an automation runner, an adapter, a conformance runner. Not run by a shell. |

A shell claiming "T1 + T3 only" runs the `[T1]` and `[T3]` vectors and MAY skip `[T2]`-only ones. A `[reader]` vector states what the profile requires of code that reads the claim; an implementation that ships only shells has nothing to run it against. Some vectors carry an additional conditional gate (remote compatibility, cascading ownership, listener detach-on-reconnect) noted inline. Vectors are at starter-set (table-row) granularity, matching how they are defined in COMPOSITE.md; the test-case text plus the Extension 4 reference is the runnable target.

| # | Applies to | Test case | Extension 4 § |
|---|---|---|---|
| C1 | `[T1]` | Synthesized declaration is accepted by `getWcBindableDeclaration()` | [§ 2](SPEC-extensions.md#2-declaration-shape) |
| C2 | `[T1]` | `bind(shell, onUpdate)` delivers initial values for exposed properties | [§ 5](SPEC-extensions.md#5-initial-synchronization) |
| C3 | `[T1]` | A source event re-emits exactly one shell event for the mapped composed property | [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C4 | `[T1]` | A source custom getter is applied once, not copied and re-applied by the shell declaration | [§ 7](SPEC-extensions.md#7-getter-semantics) |
| C5 | `[T1]` | Two source properties sharing one source event become distinct shell property events, **both** dispatched; three-phase (extract→commit→dispatch): (a) a getter reading `shell["A"]` sees pre-event `A` (what the shell last committed for `A`; § 6 says what that is before the first commit); (b) a listener on `A` reading `shell["B"]` sees `B`'s committed value; (c) a property whose getter threw is neither committed nor dispatched while siblings are | [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C6 | `[T2]` | Input assignment on the shell delegates to the correct source property | [§ 8](SPEC-extensions.md#8-inputs) |
| C7 | `[T2]` | Command invocation on the shell delegates to the correct source method and preserves async return behavior | [§ 9](SPEC-extensions.md#9-commands) |
| C8 | `[T1]` | No list of the synthesized declaration holds a name twice. A configuration that would put two different source members under one composed name in one list — two members given the same name, or one source id given to two sources — is rejected at construction, never resolved by keeping one of them. A configuration that only repeats one mapping (the same member of the same source under the same name) is rejected or reduced to one entry | [§ 4](SPEC-extensions.md#4-collision-policy) |
| C9 | `[T1]` *(conditional — remote compatibility enabled)* | The full remote-reserved-name set is rejected (`@wc-bindable/` case-insensitive prefix **and** `__proto__` / `constructor` / `prototype`), referenced from the wire profile, not re-listed; a non-remote T1 shell skips | [§ 4](SPEC-extensions.md#4-collision-policy) + [§ Reserved names](SPEC-extensions.md#reserved-names) |
| C10 | `[T1]` | Final teardown removes every installed source listener; a shell that detaches on non-terminal disconnect does so only per its declared lifecycle, and a shell that keeps listeners across disconnect does not leak at end of life | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C11 | `[T1]` | A remote-proxy source reports `N in shell === false` before first sync, `true` after; `bind()` delivers no premature initial value | [§ 5](SPEC-extensions.md#5-initial-synchronization) |
| C12 | `[T1]` | A source getter yielding top-level `undefined` (or `null`) delivers that exact value — not replaced by `sourceEvent.detail`, not coerced to `null` by a `CustomEvent.detail` boundary | [§ 7](SPEC-extensions.md#7-getter-semantics) |
| C13 | `[T2]` | A name colliding across `properties` / `inputs` / `commands` is rejected at construction when the shell claims T2 | [§ 4](SPEC-extensions.md#4-collision-policy) |
| C14 | `[T1]` | The synthesized declaration is immutable for the target's lifetime; a source / expose-map change produces a new shell target rather than mutating the existing one | [§ 11](SPEC-extensions.md#11-dynamic-reconfiguration) |
| C15 | `[T1]` | The declarative API does not expose a shell instance until every source custom element is defined (undefined source tag is a construction error or awaited via `customElements.whenDefined()`) | [§ 11](SPEC-extensions.md#11-dynamic-reconfiguration) |
| C16 | `[T2]` / `[T3]` | Source failures propagate per surface: `[T2]` a throwing source **input setter** propagates synchronously; `[T2]` a throwing source **command** preserves its completion shape (sync throw stays sync, promise rejection stays rejection); `[T3]` the Extension-1 surface surfaces both as promise rejections carrying the error envelope | [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) |
| C17 | `[T3]` | A T3-only shell routes `set` / `invoke` to the correct source member **without** materializing `shell[name]` as an assignable/callable member, and a name shared between `inputs` and `commands` is accepted (the § 4 cross-surface rule does not apply to T3) | [§ 4](SPEC-extensions.md#4-collision-policy) + [§ 8](SPEC-extensions.md#8-inputs) |
| C18 | `[T2]` | A composed shell exposed through `@wc-bindable/remote` for writable inputs / invokable commands requires the local facade (T2): `RemoteShellProxy`-driven `set` / `cmd` reach the mapped source; a T1-metadata-only shell does not wire them | [§ Profile tiers](SPEC-extensions.md#profile-tiers) + [§ Remote interop](SPEC-extensions.md#remote-interop) |
| C19 | `[T1]` *(conditional — only if the shell detaches/reinstalls listeners across reconnect)* | Reconnect re-sync per the declared policy — **Unconditional** (every known/present property dispatches), **Changed-only** (only `Object.is`-different values dispatch; `NaN` unchanged, `+0`/`-0` changed), or **Documented silence** (no re-sync events). A shell that never detaches its listeners has no gap to re-sync, and this vector does not apply to it | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C20 | `[T1]` | When two properties share one source event and the **first**'s getter throws, the second is still dispatched, and the failure is reported through host error reporting — not swallowed, not suppressing the sibling | [§ 6](SPEC-extensions.md#6-event-rewriting) + [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) |
| C21 | `[T3]` | A T3 shell whose source is itself Extension-1-capable delegates `setWithAck` / `invoke` end-to-end (source ack/rejection propagates); over a plain local source it wraps assignment / method call in Extension-1 semantics | [§ 8](SPEC-extensions.md#8-inputs) + [§ 9](SPEC-extensions.md#9-commands) |
| C22 | `[T3]` | A T3 shell exposes the **full** Extension 1 surface incl. `setWithAckOptions` / `invokeWithOptions` and `dispose`; after `dispose()`, `set` throws synchronously while the acknowledged calls each reject | [§ Profile tiers](SPEC-extensions.md#profile-tiers) + [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C23 | `[T3]` | Source capability is classified per delegation kind in **auto** using a **positive marker**, not method names: full subset **and** supported marker → capable; none → plain-local; some-but-not-all → rejected; full method set but **no** marker → **ambiguous** and rejected (incl. the full-collision case where a local target has methods named `set`/`setWithAck`/`setWithAckOptions` or `invoke`/`invokeWithOptions`); input- and command-kinds classified independently | [§ 8](SPEC-extensions.md#8-inputs) |
| C24 | `[T3]` | The explicit override changes classification per kind: a local source whose method is literally named `invoke` / `setWithAck` is not rejected when its kind is pinned **local**, while another kind stays **extension1**; **extension1** opts in a genuine-but-unmarked source and rejects one missing the required subset; whole-source mode is a shorthand, per-kind value takes precedence | [§ 8](SPEC-extensions.md#8-inputs) |
| C25 | `[T3]` | `setWithAck` / `setWithAckOptions` against a plain local (synchronous) source reject on a pre-aborted signal and on invalid options before assigning, but a pending `timeoutMs` does NOT produce `WC_BINDABLE_TIMEOUT` for the synchronous assignment; `invoke()` awaiting a local thenable DOES honor `timeoutMs` | [§ 8](SPEC-extensions.md#8-inputs) + [§ 9](SPEC-extensions.md#9-commands) |
| C26 | `[T1]` | Source ownership — a source shared between two shells (or referenced after one shell's `dispose()`) is NOT torn down by that shell: it removes only its own listeners; the source remains usable | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C27 | `[T3]` | A late source settlement after `dispose()` is dropped (optionally logged); it does not re-settle or otherwise surface the shell-side promise | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C28 | `[T1]` *(conditional — only if cascading ownership is offered)* | Cascading dispose is resilient: when `ownsSources` is enabled, a source whose `dispose()` throws does not prevent disposing the rest; an implementation that does not offer the opt-in skips this vector | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C29 | `[T1]` | The tier claim is readable from `shell[Symbol.for("wc-bindable.composite.tiers")]` returning `{ protocol: "wc-bindable.composite", version: 1, localFacade, extension1 }` for the instance; reading does not throw; a tool MUST NOT render a declared input/command as assignable/invokable until the surface confirms the tier; consumer reads `version` first, ignores unknown fields; a validator does not reject for extra fields; a private field uses a namespaced/vendor key | [§ Tier-claim discovery surface](SPEC-extensions.md#tier-claim-discovery-surface) |
| C30 | `[T3]` | A T3 acknowledged call is backed by a shell-owned pending entry; `abort`/`timeout` ownership follows source kind (Extension-1-capable: forward `AckOptions` and **mirror** — no double handling; plain local: shell owns locally); `dispose()` is always the shell's terminal — rejects shell-owned pending in caller order with `WC_BINDABLE_DISPOSED`, drops later source settlement, never disposes/cancels the source, wins a same-turn race; each terminal single-settlement, first-wins | [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) |
| C31 | `[T3]` | A plain-local-source T3 call normalizes failures to the Extension 1 contract: a non-`Error` throw → `name === "NonErrorThrow"` with safely-stringified `message`; an application throw carries no invented protocol code (`WC_BINDABLE_REMOTE_THROW` or unset); shell-synthesized protocol errors carry their registered `WC_BINDABLE_*` code — whereas `[T2]` re-raises the raw synchronous throw unaltered | [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) |
| C32 | `[T1]` | A source event re-dispatches synchronously within the same call stack — not deferred to a microtask/task, not batched or de-duplicated; a `bind()` consumer sees the update on the same turn it would binding the source directly | [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C33 | `[T1]` | For each dispatched composed property, `shell[N]` and `N in shell` reflect the **new** value before the shell event fires (a listener reading `shell[N]` synchronously observes the new value) | [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C34 | `[T1]` | A non-T2 shell exposed through `@wc-bindable/remote` is given a **remote-facing target whose `constructor.wcBindable` omits `inputs` / `commands`** (generated isolated constructor / wrapper), so the consumer renders no set/invoke affordance while properties still sync; the original shell keeps its inputs/commands for local tooling; passing the original T1 shell directly to `RemoteShellProxy` is non-conformant | [§ Remote interop](SPEC-extensions.md#remote-interop) |
| C35 | `[T1]` | `remoteCompatible: true` means "this object's current declaration can be handed directly to `RemoteShellProxy`" and sits only on a directly-exposable object (a T2 shell or a remote-facing projection), never a non-T2 original; such an object satisfies the reserved-name set and `JsonValue` serializability; absent/`false` means "do not pass me directly" and a runner skips the remote-only vectors; "the implementation can produce a projection" is a separate out-of-band claim | [§ Discovering remote compatibility](SPEC-extensions.md#discovering-remote-compatibility) |
| C36 | `[T3]` | The Extension-1 marker is a versioned object, not a bare flag: `{ protocol: "wc-bindable.extension1", version: 1, inputs, commands }` honored per kinds; an unsupported `version` or unrecognized `protocol` is **failed closed** (not marker-capable → ambiguous under `auto`); the bare-boolean shorthand is optional; the marker follows the tier-claim access rules incl. **throwing read ⇒ unavailable** | [§ 8](SPEC-extensions.md#8-inputs) |
| C37 | `[T1]` *(conditional — only if the shell detaches/reinstalls listeners across reconnect)* | Such a shell exposes its `reconnectResync` policy (`"unconditional" \| "changed-only" \| "silent"`) on the tier-claim object; a shell that never detaches MAY omit it | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C38 | `[reader]` | Fail-closed on an unsupported claim: a consumer facing an unrecognized `protocol` or unsupported `version` on the tier-claim object treats the claim as **unavailable** — renders no execution affordance from `localFacade`/`extension1` and ignores optional fields except for diagnostics | [§ Tier-claim discovery surface](SPEC-extensions.md#tier-claim-discovery-surface) |
| C39 | `[T1]` / `[T3]` | A markerless current/legacy `RemoteCoreProxy` source: `[T1]` can still be **observed** without any override; `[T3]` delegating **inputs/commands** to it is ambiguous under `auto` and MUST require an explicit `extension1` override (never auto-delegated) | [§ 8](SPEC-extensions.md#8-inputs) + [§ Remote interop](SPEC-extensions.md#remote-interop) |
| C40 | `[T1]` *(conditional — remote compatibility enabled)* | A property whose value becomes non-`JsonValue` is **dropped at the wire boundary** (never forwarded as a `null`/`{}`-corrupted value) and the drop is **reported, not silently swallowed** by whichever layer performs it (the remote layer's existing producer-side warning/drop satisfies this; the composite reports only when it drops the value itself; not double-reported); local `bind()` consumers still observe the real JS value; inbound `set.value` / `cmd.args` and command return values surface `WC_BINDABLE_INVALID_JSON_VALUE` / `WC_BINDABLE_INVALID_RETURN_VALUE` from the producer gate | [§ Discovering remote compatibility](SPEC-extensions.md#discovering-remote-compatibility) |
| C41 | `[T3]` | Same-turn dispose race: `dispose()` synchronously marks every not-yet-settled shell-owned pending entry `Disposed`/`WC_BINDABLE_DISPOSED` at the call site, so a source promise that resolved but whose mirroring continuation was still queued is dropped (`dispose()` wins); an entry whose settlement callback already ran before `dispose()` stays terminal | [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) |
| C42 | `[T3]` | Default-timeout policy is uniform and documented, and **never drops the caller's `signal`**: a no-default-timeout call under **Normalize** is delegated as `source.setWithAckOptions(M, v, { ...opts, timeoutMs: shellDefault })` / `source.invokeWithOptions(...)` (merging, preserving `signal`); a `signal`-but-no-`timeoutMs` call stays abortable through the composite; under **Inherit-and-document** the timeout inherits the source default but `signal` is still forwarded; an explicit caller `timeoutMs` (incl. `0`) is forwarded unchanged | [§ 8](SPEC-extensions.md#8-inputs) + [§ 9](SPEC-extensions.md#9-commands) |
| C43 | `[T1]` | The tier-claim symbol resolves as an **own** property/getter (not prototype-chain only), every read yields the same logical claim, and the returned object is read-only (SHOULD be frozen) so two inspections never disagree | [§ Tier-claim discovery surface](SPEC-extensions.md#tier-claim-discovery-surface) |
| C44 | `[T3]` | Caller-order is scoped to a single source / logical channel: the shell begins delegation in call order; calls to the **same** source inherit that source's ordering; calls to **different** sources get **no** guaranteed producer-side relative order (cross-source sequencing is the caller's responsibility) | [§ 8](SPEC-extensions.md#8-inputs) |
| C45 | `[T1]` | A source event firing **reentrantly** from inside a shell-event listener is processed immediately and nested (its full extract→commit→dispatch cycle completes before the outer cycle's remaining listeners resume), not queued; the nested cycle sees the outer cycle's already-committed values; the cache is never rolled back | [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C46 | `[T1]` / `[T2]` / `[T3]` | Fixed-API collision rejected at construction: `[T1, all tiers]` `constructor`, `addEventListener` / `removeEventListener` (and `dispatchEvent` when exposed as a dispatchable source), `__proto__` / `prototype` (MUST when remote-compatible, SHOULD otherwise); `[T3]` `set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` / `dispose`; `[T2]` an own facade member it would overwrite; a T2+T3 shell applies the base set plus both per-tier sets | [§ 4](SPEC-extensions.md#4-collision-policy) |
| C47 | `[reader]` | `remoteCompatible: true` is a responsibility claim, not a static payload guarantee: a tool MUST NOT read it as "all emitted values are pre-guaranteed `JsonValue`", only as "directly `RemoteShellProxy`-able and bound by the wire profile's reserved-name + `JsonValue` failure semantics" | [§ Discovering remote compatibility](SPEC-extensions.md#discovering-remote-compatibility) |
| C48 | `[T1]` | Alias-transparent fan-out, and where it ends. (a) **Aliases — one cycle.** If one occurrence on one of the shell's own sources backs composed properties under several source ids or composed names, they behave as one § 6 three-phase cycle: a listener on `a.x` reading `shell["b.y"]` observes `b.y`'s newly committed value, not an implementation-defined interleaving. (b) **Nested shells — one cycle per occurrence the outer shell sees.** Source `S` drives `x` and `y` from one event; shell `A` exposes `S.x`, shell `B` exposes `S.y`, and `A` subscribed first; outer shell `O` composes `A` and `B`. After one event has been processed, a second event on `S` makes `O` run two cycles, synchronously and in that order, inside `S`'s `dispatchEvent(...)`: `a.x` is committed and dispatched, then `b.y`. A listener on `O`'s `a.x` event reads the new `a.x` and the `b.y` committed by the first event; a listener on `O`'s `b.y` event reads both new. `O` does not hold `a.x` back to merge the two | [§ 3](SPEC-extensions.md#3-name-mapping) + [§ 6](SPEC-extensions.md#6-event-rewriting) |
| C49 | `[T1]` | Source subscription ownership belongs to the shell, not downstream `bind(shell, …)` consumers: a shell with no current consumers continues its § 10 source-listener lifecycle, and a later consumer observes state derived from that shell-owned tracking rather than a fresh consumer-triggered subscription | [§ 10](SPEC-extensions.md#10-lifecycle-and-teardown) |
| C50 | `[T3]` | A composed shell that claims T3 and is used as a source for a parent composite SHOULD advertise a matching `Symbol.for("wc-bindable.extension1")` marker so the parent's `auto` classification accepts it without an explicit override; if both the marker and the tier claim are present, they agree on whether the child is Extension-1-capable | [§ 8](SPEC-extensions.md#8-inputs) |
| C51 | `[T2]` | The facade relays `undefined` and `null` unchanged: `shell["s.x"] = undefined` calls the source setter once with `undefined` (not skipped, not replaced by `null` or a default), and `shell["s.x"] = null` calls it with `null` — a T2 shell is a relaying applier | [§ 8](SPEC-extensions.md#8-inputs) + [§ Applier profile](SPEC-extensions.md#applier-profile) A2 |
| C52 | `[T1]` | The synthesized declaration carries no `attribute` hint on a composed input unless the shell itself maps that attribute, on its own element, to the composed input: a source input declared `{ name: "open", attribute: "open" }` and exposed without such a mapping appears in the shell's `inputs` without `attribute` | [§ 2](SPEC-extensions.md#2-declaration-shape) + [§ The `attribute` hint](SPEC-extensions.md#the-attribute-hint) |
| C53a | `[T2]` | Command pass-through on the facade: `shell["s.run"](a, b)` calls the source method with `this === source` and the same arguments — same count, same order, the same objects, no padding or truncation — and `shell["s.run"]()` passes none; the completion shape is preserved (MUST: a synchronous throw stays synchronous, a rejected `Promise` stays a rejection); returning the very value the source returned (the same `Promise` object) is SHOULD and is recorded informationally | [§ 9](SPEC-extensions.md#9-commands) + [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) + [§ Applier profile](SPEC-extensions.md#applier-profile) A3 |
| C53b | `[T3]` *(conditional — only for a command kind classified plain-local)* | `shell.invoke("s.run", a, b)` calls `source.run(a, b)` with `this === source` and the arguments unchanged; the returned `Promise` settles with the method's outcome — a thenable return value is adopted, any other value resolves — and a synchronous throw from the source method becomes a rejection, never a synchronous throw from `invoke` | [§ 9](SPEC-extensions.md#9-commands) + [§ 12](SPEC-extensions.md#12-delegation-and-error-propagation) + [§ Applier profile](SPEC-extensions.md#applier-profile) A3 |
| C54 | `[T1]` | A source command's `requires` hint is rewritten, never copied: each name becomes the composed name under which the shell exposes that same source member (the composed property when there is one, otherwise the composed input), a name whose member the shell does not expose is left out, and a hint left with no names is omitted. No source-member name appears in the synthesized hint unless it is also the composed name of that member, and a same-named member of a **different** source is never substituted | [§ 9](SPEC-extensions.md#9-commands) + [§ The `requires` hint](SPEC-extensions.md#the-requires-hint) |
| C55 | `[T1]` | A source accessor that throws is not swallowed. `shell[N]` throws the source's error. `bind(shell, onUpdate)` throws it after removing the listeners that call installed, having delivered the properties declared before `N` and nothing for `N` — what `bind(source, onUpdate)` does on the source. The shell keeps its own source listeners: a later source event for `N` is committed and dispatched as usual. A shell that reads its sources during its own setup removes its source listeners before the error leaves setup | [§ 5](SPEC-extensions.md#5-initial-synchronization) |

---

## What this list does NOT cover

These vectors are deliberately narrow — they target rules that are easy to violate in ways that pass naive smoke tests. They are **not** a complete conformance suite. Additional areas worth covering in a richer test corpus:

- **Shadow-DOM attach** under `syncOn: "connect"` (the documented "observer doesn't traverse shadow roots" limitation)
- **`MutationObserver` callback after host detach** under `syncOn: "connect"` (observer rechecks `isConnected`, stays armed)
- **Synchrony of `setWithAckOptions` / `invokeWithOptions` invalid-`timeoutMs` rejection.** Vector 30's `testInvalidAckOptions()` sub-case verifies the `code === "WC_BINDABLE_INVALID_ACK_OPTIONS"` rule, but its `try { await ... } catch` shape cannot distinguish "synchronously already-rejected Promise" (the normative requirement per [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions)) from "Promise rejected on the next microtask" — both produce identical observable behavior under `await`. A dedicated vector that asserts the synchrony explicitly (e.g. via `Promise.race([call, Promise.resolve("sync-marker")])` ordering, or by inspecting the returned Promise's state before any await) would catch the easy-to-miss implementation bug of returning a Promise that rejects on a microtask hop. Implementations following the spec text already get this right; the vector is a future hardening rather than a current correctness gap.

Implementations targeting full conformance should grow their own test suite to cover at minimum the items above; the in-tree tests under `packages/core/tests/` and `packages/remote/tests/` cover much of this space and can be used as a starting reference.

Contributions that expand this file with additional canonical vectors are welcome — the test-vector format above (Setup → Action → Expected → Spec reference) is the template.
