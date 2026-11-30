# wc-bindable-protocol Extensions

> **Authoritative scope of this document.** SPEC-extensions.md is the **authoritative source for the optional contracts layered on top of core**: Extension 1 (input/command invocation — `set` / `setWithAck` / `invoke` and their lifecycle surface), Extension 2 (the remote wire format — message shapes, JsonValue validation, capability bits, transport adapter contract, the consumer-side `has`-trap rule, `CustomEvent.detail` undefined preservation), and Extension 3 (informational `syncOn` guidance). Core rules (`bind()`, discovery, teardown, conformance levels, versioning) live in [SPEC.md](SPEC.md); runnable test vectors live in [CONFORMANCE.md](CONFORMANCE.md). Where README, packages-level docs, or CONFORMANCE vectors disagree with the rules below, this document is authoritative.

This document describes optional contracts that build on the core [SPEC.md](SPEC.md). The core protocol intentionally interprets only `properties` — the `inputs` and `commands` declarations, along with the `attribute`, `async` and `requires` hints, are purely declarative at the core level. Their *behavioral* meaning is layered on top by the extensions below.

> The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, **MAY**, **REQUIRED**, **RECOMMENDED**, and **OPTIONAL** carry the [BCP 14](https://www.rfc-editor.org/info/bcp14) / [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) / [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) meanings when they appear in all capitals. See [SPEC.md § Requirements language](SPEC.md#requirements-language).

Implementations MAY adopt one extension without adopting the others. A consumer that uses only `bind()` from `@wc-bindable/core` does not need any of this document.

---

## Stability at 1.0

What the 1.0 revision of this specification promises, part by part. The promise itself is [SPEC.md § Versioning](SPEC.md#versioning): within the `"wc-bindable"` protocol identifier a change is additive, and a breaking one needs a new identifier.

| Part | Status at 1.0 |
|---|---|
| [SPEC.md](SPEC.md) — the core protocol | **Stable** |
| Extension 1 — Input/Command Invocation, the applier profile included | **Stable** |
| Extension 2 — Wire Format (Remote Proxying) | **Stable** |
| Extension 3 — Initial-Sync Timing for HTMLElements | **Informational** |
| Extension 4 — Composition: tiers T1 and T2, the tier-claim surface, remote interop | **Stable** |
| Extension 4 — Composition: tier T3 (Extension-1-capable) | **Experimental** |
| The `attribute`, `async` and `requires` hints | **Stable** as declarations: discovery checks their type, and the core protocol attaches no behavior to them. What an extension does with a hint has the status of that extension |

- **Stable.** Covered by the promise. A requirement of a stable part changes only as [SPEC.md § Change classification](SPEC.md#change-classification) allows.
- **Informational.** Guidance. It states no requirement, so there is nothing to keep compatible, and it may be rewritten.
- **Experimental.** The text is normative for an implementation that claims the part today — a shell that claims T3 MUST satisfy the T3 rules — but the part is not covered by the promise yet. A later revision may change it in a way such an implementation has to follow, without a new protocol identifier. Every change of that kind is recorded in [SPEC-CHANGELOG.md](SPEC-CHANGELOG.md).

**Why T3 is experimental.** No implementation of T3 exists. The reference implementation `@wc-bindable/composite` claims T1 and T2, and the fifteen conformance vectors that apply to T3 alone have never been run. Rules that have been reviewed but not implemented have not earned a compatibility promise. T2 and T3 are siblings ([§ Profile tiers](#profile-tiers)), so nothing in the stable tiers depends on T3.

### Open questions

Questions this specification leaves unanswered, and whether answering them later fits under the promise.

| Question | Where | Can it be answered additively after 1.0? |
|---|---|---|
| May a binding applier hold a call until the members a command's `requires` names are truthy? | [§ The `requires` hint](#the-requires-hint) | Yes. The hint defines no applier behavior today. An answer adds an optional behavior for binding appliers; relaying appliers stay bound by A3 |
| Should the Extension-1 capability marker become part of Extension 1, so that a source advertises it without knowing about composition? | [§ Extension-1 capability marker](#extension-1-capability-marker-summary) | Yes. A source without the marker is treated as it is today |
| The forward-looking composition questions: default exposure, first-class aliases, sources in the light DOM, sources added or removed at run time, fan-out commands, an explicit `dispose()` on T1 / T2 element shells, richer tier discovery | [COMPOSITE.md § Open questions](COMPOSITE.md#open-questions) | Yes. Each is outside the profile as defined: it fixes the set of sources at construction and maps a command to one source. Any of them adds a capability a shell does not claim today |
| Everything in tier T3 | [Extension 4](#extension-4--composition) | Not a question of compatibility: T3 is experimental |

---

## Extension 1 — Input/Command Invocation

This extension defines what it means for a consumer to **set an input** or **invoke a command** on a target that conforms to wc-bindable. It is implemented by `@wc-bindable/remote` (across a transport) and is expected to be implemented by future tooling such as devtools and automation runners.

### Naming: factory vs class

The reference implementation `@wc-bindable/remote` exposes two shapes for the consumer-side proxy:

| Symbol | Kind | Purpose |
|---|---|---|
| `RemoteCoreProxy` | class | The underlying constructor. Subclassed internally per declaration to give each instance an isolated `constructor.wcBindable` (see [SPEC.md § Discovery Contract](SPEC.md#discovery-contract)). Most consumers do NOT construct it directly. |
| `createRemoteCoreProxy(declaration, transport, options?)` | factory function | Returns an instance of a per-declaration subclass of `RemoteCoreProxy`, additionally wrapped in a JavaScript `Proxy` so declared property names (e.g. `proxy.value`) resolve from the internal cache. **This is the recommended entry point.** |

`set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` / `reconnect` / `dispose` are **instance methods on the object returned by `createRemoteCoreProxy()`**. References elsewhere in this document of the form `RemoteCoreProxy.<method>` mean "invoked on a `RemoteCoreProxy` instance", not "a static on the class". These methods divide into two surfaces with different normative status:

- **Call methods** (`set`, `setWithAck`, `setWithAckOptions`, `invoke`, `invokeWithOptions`) — defined in § Methods. All are mandatory.
- **Lifecycle methods** (`dispose`, `reconnect`) — defined separately in § Lifecycle methods. `dispose` is mandatory; `reconnect` is OPTIONAL and MUST be omitted entirely when unsupported (rather than exposed as a stub that throws).

Third-party implementations of Extension 1 MAY use any factory name as long as the returned object exposes the mandatory call methods in § Methods and the lifecycle surface in § Lifecycle methods; only the *method* names are normative to the call-site interop (consistent with the discovery-helper naming rule in [SPEC.md § Conformance Levels](SPEC.md#conformance-levels)).

### Methods

> **`setWithAck` is an *assignment-execution* acknowledgement, not a *state-stability* acknowledgement.** The name is shorter than the contract: `setWithAck(name, value)` resolves once `target[name] = value` has executed on the producer side and **for no stronger reason**. It does NOT acknowledge that the resulting state is externally visible, durable, replicated, persisted, observed by downstream subscribers, or that any asynchronous side effect the setter scheduled has completed. A setter that internally `await`s a database write resolves the `setWithAck` promise *when the assignment ran*, not *when the write committed* — components that need to gate a later call on async post-set work MUST expose that work as a `command` so the caller can `await invoke(...)` instead. This precise contract is what the `setWithAck` row of the table below pins; the name is convenience shorthand for that contract, not a stronger guarantee.

A *consumer-side proxy* that adopts this extension MUST expose the following surface:

| Method | Signature | Semantics |
|---|---|---|
| `set` | `set(name: string, value: unknown): void` | **Fast path — unsafe by design.** Fire-and-forget assignment of an input property. **At-most-once delivery, NO acknowledgement, silent drop on transient transport failure.** Throws synchronously if `name` is not declared in `inputs` (`error.code === "WC_BINDABLE_UNDECLARED_INPUT"`), the transport is terminally failed (`error.code === "WC_BINDABLE_TERMINAL_FAILURE"` — see [§ Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2)), the proxy is disposed (`error.code === "WC_BINDABLE_DISPOSED"`), or — when [Extension 2](#extension-2--wire-format-remote-proxying) is adopted — `value` fails the consumer-side `JsonValue` validation (`error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`; `undefined` included — see the call-site validation paragraph below this table); but on a *transient* outage the message can simply not arrive and the caller will never know. The `code` MUST values follow the locally-synthesized-error rule in [§ Error envelope](#error-envelope) — `set`'s synchronous throws are built by the consumer-side proxy from known protocol conditions, so each falls under the consumer-side MUST. Use this only when (a) you can tolerate the message being lost and (b) no later `invoke` depends on this assignment having been applied. For anything else, use `setWithAck`. The faster latency (no round-trip) is the only reason to choose this row. |
| `setWithAck` | `setWithAck(name: string, value: unknown): Promise<void>` | Acknowledged assignment. **The promise MUST NOT resolve before the JS-level assignment `target[name] = value` has executed on the trusted side**; it MUST reject if `name` is not declared in `inputs` (`error.code === "WC_BINDABLE_UNDECLARED_INPUT"`), the assignment throws (application error from the producer-side setter, code per the application-error row of [§ Error envelope](#error-envelope) — typically `WC_BINDABLE_REMOTE_THROW` or omitted / application-namespaced), the remote rejects the message with a protocol-level reason (code from the relevant registry entry), the transport is terminally failed (`error.code === "WC_BINDABLE_TERMINAL_FAILURE"`), the call times out (`error.code === "WC_BINDABLE_TIMEOUT"` when the timer fires per § AckOptions), the proxy is disposed (`error.code === "WC_BINDABLE_DISPOSED"`), or — when [Extension 2](#extension-2--wire-format-remote-proxying) is adopted — `value` fails consumer-side `JsonValue` validation (`error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`). All `code` values MUST follow the locally-synthesized-error rule in [§ Error envelope](#error-envelope) for codes the consumer-side proxy builds itself; application throws from the producer side pass through faithfully per the same section. Like `invoke`, **all protocol-level failures MUST reach the caller as a `Promise` rejection**, not a synchronous throw; the only sync throws permitted are programmer errors outside the protocol surface. The proxy does NOT wait for asynchronous side effects of the setter (e.g. a setter that schedules background work) — components that need to gate `invoke` on async post-set work SHOULD expose a command instead so the caller can `await invoke()`. **At-least-once delivery is NOT promised** — on transport failure the proxy rejects rather than silently retrying, because re-sending could re-apply a non-idempotent input (an increment, a write to an append-only log) twice, which the proxy cannot detect. The conservative default is at-most-once and the caller is responsible for any retry. Implementations MAY layer exactly-once on top via per-call idempotency keys but MUST document the choice. |
| `setWithAckOptions` | `setWithAckOptions(name: string, value: unknown, options?: AckOptions): Promise<void>` | Same semantics and same `code` mapping as `setWithAck`, plus per-call lifecycle controls; see § AckOptions. Adds the `WC_BINDABLE_ABORTED` code path (caller's `AbortSignal` fired before settlement) and, for invalid `timeoutMs` (negative / non-finite / non-numeric), a synchronously already-rejected `Promise` carrying a `RangeError`-shaped error with `error.code === "WC_BINDABLE_INVALID_ACK_OPTIONS"` (per § AckOptions). |
| `invoke` | `invoke(name: string, ...args: unknown[]): Promise<unknown>` | Calls a declared command — on the producer side, `target[name](...args)` with the arguments passed through ([§ Applier profile](#applier-profile) A3). Resolves with the (serialized) return value, or rejects with a serialized form of the thrown error. **MUST return a rejected `Promise`** (not a synchronous throw) for every protocol-level failure: `name` is not declared in `commands` (`error.code === "WC_BINDABLE_UNDECLARED_COMMAND"`), the proxy is disposed (`error.code === "WC_BINDABLE_DISPOSED"`), the transport is terminally failed (`error.code === "WC_BINDABLE_TERMINAL_FAILURE"`), the call timed out (`error.code === "WC_BINDABLE_TIMEOUT"`), the call was aborted (`error.code === "WC_BINDABLE_ABORTED"`), or — when [Extension 2](#extension-2--wire-format-remote-proxying) is adopted — any of `args` fails consumer-side `JsonValue` validation (`error.code === "WC_BINDABLE_INVALID_JSON_VALUE"`; an `undefined` argument included) or the command's return value fails producer-side validation (`error.code === "WC_BINDABLE_INVALID_RETURN_VALUE"`). Application throws from the producer-side command implementation are surfaced with the application-error code policy from [§ Error envelope](#error-envelope) (typically `WC_BINDABLE_REMOTE_THROW`, MAY be omitted, MAY be application-namespaced). Implementations SHOULD NOT throw synchronously except for programmer errors outside the protocol surface (e.g. `name` is not a string, the proxy receiver is not bound). Routing all protocol-level failures through `Promise` rejection keeps `await invoke(...)` totalizing — `try / catch` around the await catches every failure mode. |
| `invokeWithOptions` | `invokeWithOptions(name: string, args: unknown[], options?: AckOptions): Promise<unknown>` | Same semantics and same `code` mapping as `invoke`, plus per-call lifecycle controls; see § AckOptions. Adds the `WC_BINDABLE_ABORTED` code path (caller's `AbortSignal` fired before settlement) and, for invalid `timeoutMs` (negative / non-finite / non-numeric), a synchronously already-rejected `Promise` carrying a `RangeError`-shaped error with `error.code === "WC_BINDABLE_INVALID_ACK_OPTIONS"` (per § AckOptions). Same always-reject rule applies. |

**Call-site `JsonValue` validation.** When [Extension 2](#extension-2--wire-format-remote-proxying) is adopted, the consumer-side proxy MUST validate, at the call site, every input value and every `invoke` argument as `JsonValue` ([§ Design invariants](#design-invariants) invariant 3). `undefined` is not a `JsonValue`: `set(name, undefined)` throws and `setWithAck(name, undefined)` rejects with `WC_BINDABLE_INVALID_JSON_VALUE` like any other invalid value, and no message is sent. An Extension-1 surface without a wire applies values as given ([§ Applier profile](#applier-profile) A2).

The set of declared inputs and commands MUST be the same as the declarations exposed in `target.constructor.wcBindable.inputs` / `.commands` so that local and remote behavior agree.

#### AckOptions

`setWithAckOptions` and `invokeWithOptions` accept an optional second/third argument:

```typescript
interface AckOptions {
  /**
   * Maximum milliseconds the proxy will keep the pending promise open before
   * rejecting with a TimeoutError-shaped error whose `code` is
   * "WC_BINDABLE_TIMEOUT". `0` disables the timeout for this call.
   * If omitted, the implementation's default applies; implementations MUST
   * document this default.
   */
  timeoutMs?: number;
  /**
   * If signalled before the pending promise settles, the promise rejects
   * with an AbortError-shaped error whose `code` is "WC_BINDABLE_ABORTED".
   * The signal's `reason`, when it has one, is that error's `cause` — it
   * is never the rejection value itself. Abort is a
   * **local** cancellation — the proxy removes the pending entry and
   * rejects the caller's promise; the wire message MAY have already left
   * the proxy. Any subsequent `return` / `throw` envelope from the
   * producer for the same `id` MUST NOT re-settle the (already-rejected)
   * promise and MUST be dropped by the consumer; the consumer SHOULD log
   * the drop at warn level so the unexpected late envelope is visible to
   * diagnostics. The protocol does NOT send a wire-level cancellation.
   */
  signal?: AbortSignal;
}
```

Implementations MUST honor:

- A default timeout. The reference implementation uses `30_000` ms. Other implementations MAY choose a different default but MUST document it. `timeoutMs: 0` disables the timeout; `timeoutMs: undefined` (or `options` omitted) applies the default.
- Invalid `timeoutMs` (negative, non-finite, non-numeric) is a **protocol-level failure** — the implementation MUST surface it via Promise rejection, never a synchronous throw, consistent with the same rule for all `setWithAck` / `invoke` protocol-level failures in § Methods. Concretely, `setWithAckOptions` / `invokeWithOptions` MUST **synchronously return an already-rejected Promise** carrying a `RangeError`-shaped error rather than throw synchronously or silently coerce / ignore the value. The rejected `Error` MUST carry `error.code === "WC_BINDABLE_INVALID_ACK_OPTIONS"` per the locally-synthesized-error MUST in [§ Error envelope](#error-envelope) — the proxy built the failure from a known protocol condition before any wire traffic was attempted, so the code is required. The phrase "synchronously reject" in this spec always means "synchronously return a rejected Promise", never "throw".

  > **"`RangeError`-shaped" definition.** "RangeError-shaped" means at minimum `error.name === "RangeError"`. Cross-realm callers (the `Error` was constructed in a different realm than the one running the consumer's `try / catch`, e.g. through an `iframe` or `Worker` boundary) and non-JavaScript implementations (e.g. a Python or Go reimplementation of the consumer-side proxy that exposes its surface via FFI) are NOT required to preserve `instanceof RangeError` — the constructor identity does not survive realm boundaries reliably and has no analogue outside JS. Implementations SHOULD construct the rejection with `new RangeError(...)` when running in a single JS realm so consumers that DO use `instanceof RangeError` as a secondary check get the expected behavior, but the normative test is `error.name`. This naming-over-prototype rule applies wherever this spec uses "X-shaped" for an Error type — `error.code` remains the load-bearing classifier per [§ Error envelope](#error-envelope), and the named shape (`RangeError`, `TypeError`, etc.) is auxiliary information for diagnostics and human reading.
- Pre-aborted signals (`signal.aborted === true` at call time) MUST cause the returned promise to reject immediately without sending any wire message.
- **Abort and timeout rejections are built by the proxy, never passed through.** An abort — pre-aborted, aborted while queued, or aborted after send — MUST reject with an `Error` the proxy constructs: `error.code === "WC_BINDABLE_ABORTED"` (the locally-synthesized-error MUST in [§ Error envelope](#error-envelope)) and `AbortError`-shaped (`error.name === "AbortError"`). The proxy MUST NOT reject with the signal's `reason` itself. A `reason` is whatever the caller passed to `abort()`, so it carries no registry `code`; and the reason a runtime supplies when `abort()` is called without one is a `DOMException` whose legacy numeric `code` (`20`) would occupy the very field consumers branch on. The proxy SHOULD expose the signal's `reason`, when it is not `undefined`, as the rejection's `cause`, so a caller that needs its own reason back reads `error.cause`. A timeout MUST reject with `error.code === "WC_BINDABLE_TIMEOUT"` and SHOULD be `TimeoutError`-shaped.
- **The time counts from the call.** `timeoutMs` bounds how long the promise the call returned stays open. A call that is queued before the `sync` response ([§ Pre-sync call state machine](#pre-sync-call-state-machine)) spends part of that time in the queue, and the proxy MUST NOT start the count again when it sends the call: a call made with `timeoutMs: 100` rejects with `WC_BINDABLE_TIMEOUT` 100 ms after it was made, whether or not it has been sent by then, and a call that reaches its deadline while queued is never sent. The default timeout counts the same way (CONFORMANCE.md vector 50).
- After timeout or abort settles the caller's promise, the proxy MUST NOT re-settle it if a late `return` / `throw` envelope arrives for the same `id`. The late envelope MUST be dropped, and the proxy SHOULD log the drop at warn level so the unexpected delivery is visible to diagnostics. (See § Transport lifecycle vocabulary for the terminal-vs-transient terminology that interacts with this.)

> **Producer-side cancellation requires an explicit command.** `AckOptions.signal` and `AckOptions.timeoutMs` are **local cancellations** — they settle the consumer-side `Promise` and drop the pending entry locally, but they do not send any wire-level cancellation to the producer (see § Pending-call lifecycle "Aborted and TimedOut are observationally equivalent from the producer's perspective"). If the message has already left the proxy, the producer continues processing the corresponding `set` / `cmd` to completion, eventually emitting a `return` / `throw` envelope that the consumer's late-envelope rule then silently drops. For short-running calls this is harmless (the producer's wasted work is bounded by the call's own runtime). For **long-running commands** — a network fetch, a CPU-bound computation, a streaming aggregation — the producer-side work continues to consume resources after the consumer has lost interest, with no protocol-level way to signal "stop". Component authors of long-running commands should therefore expose an explicit `abort` / `cancel` command in the `wcBindable.commands[]` declaration and document the convention that callers invoke it instead of (or in addition to) relying on `AckOptions.signal`. The `<my-fetch>` example in [SPEC.md § Web Component (HTMLElement)](SPEC.md#web-component-htmlelement) and [SPEC.md § Headless (EventTarget only)](SPEC.md#headless-eventtarget-only) — which declares both `fetch` and `abort` commands — is the canonical shape. This paragraph is non-normative guidance, with one exception: **`AckOptions.signal` MUST NOT be assumed by component authors to deliver producer-side cancellation** — that single MUST NOT is the only normative claim here. The lowercase "should expose" advisory in the preceding sentence is intentionally non-RFC-2119 because cancellation policy is component-specific.

#### Lifecycle methods

In addition to the call surface above, the consumer-side proxy exposes a small set of lifecycle methods. Their normative status differs from the call methods because their presence depends on whether the implementation supports reconnect, not on the protocol contract itself:

| Method | Signature | Required? | Semantics |
|---|---|---|---|
| `dispose` | `dispose(): void` | **MUST** be implemented on the consumer-side proxy. | Idempotently releases proxy and transport resources. After `dispose()`: `set` MUST throw, `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` MUST reject (returning an already-rejected Promise per § Methods). `dispose()` itself MUST be safely re-callable as a no-op. Implementations MUST NOT accept a new transport after `dispose()`. |
| `reconnect` | `reconnect(transport: ClientTransport): void` | **OPTIONAL** (MAY be implemented). | If implemented: attaches a fresh transport after the previous one closed, MUST send a fresh `sync`, MUST throw synchronously if the proxy is already disposed OR if the existing transport is still active (re-attaching to a healthy connection is a programmer error). Implementations that do not support reconnect MUST omit `reconnect` from their public surface entirely (rather than expose a stub that throws on every call); consumers can `dispose()` and construct a new proxy as the equivalent operation. |

The reference `@wc-bindable/remote` implementation provides both methods. Third-party implementations that omit `reconnect` should document the omission so consumers know to use the dispose-and-reconstruct path instead.

#### Order of call-site checks

A call can fail more than one check at once: an undeclared name on a disposed proxy, an invalid value with an aborted signal. Which failure is reported is normative, because recovery code branches on `error.code` and two implementations that answer the same call with different codes are the variance the code registry exists to remove.

**The failure reported is the first one in this order.** It applies to `set`, `setWithAck`, `setWithAckOptions`, `invoke` and `invokeWithOptions` alike; a method skips the steps it has no parameter for.

| # | Check | Code |
|---|---|---|
| 1 | The name is not declared | `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` |
| 2 | The proxy is Disposed | `WC_BINDABLE_DISPOSED` |
| 3 | The proxy is in TerminalFailure | `WC_BINDABLE_TERMINAL_FAILURE` |
| 4 | The value, or an argument, is not a `JsonValue` | `WC_BINDABLE_INVALID_JSON_VALUE` |
| 5 | `AckOptions` are invalid | `WC_BINDABLE_INVALID_ACK_OPTIONS` |
| 6 | The signal is already aborted | `WC_BINDABLE_ABORTED` |
| 7 | A capacity bound is reached | `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`, or the code of an implementation-defined admission limit |

The grouping behind the order: step 1 does not depend on any state; steps 2 and 3 are the proxy's own state, and a proxy that cannot act says so before it inspects a payload; steps 4 to 6 concern this one call; step 7 is a resource condition, and a call that would fail for a reason of its own is not reported as a full queue.

Three consequences worth stating:

- A proxy that was disposed after its transport had closed reports `WC_BINDABLE_DISPOSED`, not `WC_BINDABLE_TERMINAL_FAILURE`.
- On a proxy in TerminalFailure, a call with a value that is not a `JsonValue` reports `WC_BINDABLE_TERMINAL_FAILURE`. It still fails at the call site — `set` throws synchronously, the others return an already-rejected `Promise` — but the value is not what is reported.
- The order says which code wins. It does not make any check optional: a call that fails only one check carries that check's code.

The order is about checks made **at the call site**. A failure that arises later — a queued call rejected because the `sync` response was refused, a timeout, a `throw` from the producer — is outside it.


#### Call-order preservation

Implementations **MUST** preserve the caller's invocation order when serializing `set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` (and any other future `*WithOptions` variant) onto a single logical channel. That is, the proxy itself MUST NOT reorder calls — message N is handed to the transport strictly before message N+1, regardless of which entry point the caller used. The one exception is the low-latency profile of [§ Pre-sync call state machine](#pre-sync-call-state-machine): an implementation that documents it may send a fire-and-forget `set` made before the `sync` response ahead of the calls that are queued.

Wire-level ordering between two messages then depends on the transport's own delivery guarantees:

- Transports that preserve message order (e.g. WebSocket over TCP, in-process function calls) inherit this guarantee: a `set("url", X)` immediately followed by `invoke("fetch")` on the same proxy is observed by the remote side as `url ← X` then `fetch()`.
- Transports that do NOT preserve message order (hypothetical UDP-style or multi-channel transports) MUST document the gap, and consumers that need ordering across calls MUST sequence with `await setWithAck(...)` before issuing the dependent call.

The canonical `@wc-bindable/remote` WebSocket transport inherits TCP-level ordering, so the documented `set("url", "..."); await invoke("fetch")` pattern is safe **on a healthy ordered channel**: while the connection is up the producer observes the messages in caller order. For the at-most-once semantics of `set` and the recommendation to use `setWithAck` when `invoke` depends on the prior assignment having been applied, see the canonical statement in [§ Methods](#methods) (the `set` row, "Fast path — unsafe by design"). The same caveat is repeated alongside the README remote example for snippet-level discoverability; the Methods row is the authoritative source.

### Applier profile

On the producer side, Extension 1's calls take effect by being **applied** to a live target: `set` / `setWithAck` / `setWithAckOptions` become the property assignment `target[name] = value`, and `invoke` / `invokeWithOptions` become the method call `target[name](...args)`. Code that performs this step is an **applier**, and rules A1–A3 are the **applier profile** (claim shorthand: `{applier}`).

- A **relaying applier** applies a value or call it was handed: a producer-side shell applying inbound `set` / `cmd` ([Extension 2](#extension-2--wire-format-remote-proxying)); an Extension-1-capable surface applying calls to a local target without a wire (for example a devtools or automation harness); an Extension 4 composed shell delegating to a source (T2 for both kinds; T3 for a delegation kind classified plain-local, [Extension 4 § 8](#8-inputs)). Relaying appliers MUST satisfy the profile.
- A **binding applier** keeps *bindings* — associations between a source expression and one declared input of one target instance — and applies the source's value as it changes: an application binder, a template system, a framework integration. A binding applier MAY claim the profile; one that does not claim it is not bound by it.

The profile applies to live target instances only; code that serializes a component to markup without one (server-side rendering, static HTML) is not an applier. A1 applies to DOM targets only. For a non-JavaScript producer-side shell, "`this`", "thenable" and "`undefined`" in A2–A3 mean the host language's equivalents (no value / restore the initial state).

**A1 — Inputs are applied through the property, never the hinted attribute.** An applier MUST NOT write, rewrite or remove the attribute named by an input's `attribute` hint as a consequence of applying that input; it applies the input through the target's property (an Extension 4 shell: through the delegation [Extension 4 § 8](#8-inputs) defines). This includes a custom element that has not been upgraded yet: the applier MUST NOT fall back to the hinted attribute. It either assigns the property anyway — re-applying early own properties is the target's job ([§ Producer guidance for inputs](#producer-guidance-for-inputs), P4) — or defers; a deferring applier MUST NOT apply before the target has been upgraded, and MAY additionally wait until it is connected.

**A2 — `undefined`.** A relaying applier applies the value it was handed unchanged, `undefined` included. A binding applier evaluates each binding's source expression; when an evaluation yields `undefined`, it:

- MUST NOT apply it if the binding has no previous evaluation or the previous evaluation also yielded `undefined` — the input keeps its current state;
- MUST apply it unchanged if the previous evaluation yielded any other value — the value was removed, and the target restores its initial state (P1);
- MUST NOT substitute a value of its own (`null`, `""`, `false`, a default, the string `"undefined"`).

A previous evaluation counts whether or not the applier assigned it — for example a value taken over during hydration of server-rendered markup, or one skipped because the target already held it. A source key that does not exist evaluates to `undefined`. Removing a binding from a live target whose previous evaluation was not `undefined` SHOULD be treated as an evaluation that yields `undefined`. `null` is an ordinary value. A2 concerns inputs only; command arguments follow A3. A producer-side shell is never handed `undefined` for an input: a `set` without `value` is malformed ([§ Design invariants](#design-invariants) invariant 3).

**A3 — Commands are called with the given arguments, and their completion is propagated.** An applier MUST call the target's method with `this` set to the target and with the arguments it was asked to pass — the same number, in the same order, each value unchanged. It MUST NOT wrap the arguments into one object, clone, coerce, reorder, pad, truncate or skip them; an `undefined` argument is passed as `undefined`. `invoke(name, a, b)` results in `target[name](a, b)` whatever number of parameters the method declares, and `invoke(name)` in a call with no arguments. Across Extension 2, "unchanged" means the values the producer-side shell reconstructs from `cmd.args`.

An applier MUST propagate the method's completion to the caller and MUST NOT discard it, except where this specification settles the call another way: a timeout or abort ([§ AckOptions](#ackoptions); Extension 4 [§ 9](#9-commands), [§ 12](#12-delegation-and-error-propagation)); a `dispose()` ([§ Lifecycle methods](#lifecycle-methods); Extension 4 [§ 10](#10-lifecycle-and-teardown)); a settlement arriving after the producer-side shell was disposed; the channel reaching TerminalFailure or the producer-side shell's transport closing before the result could be sent (including the duplicate-`id` TerminalFailure path, [§ Message types — client → server](#message-types--client--server)); or a return value that fails Extension 2 validation, which becomes a `WC_BINDABLE_INVALID_RETURN_VALUE` `throw` ([§ Design invariants](#design-invariants) invariant 3). Propagation means:

- A direct method-call applier (an Extension 4 T2 shell) returns the method's return value and preserves its completion shape — a synchronous throw stays synchronous, a rejected Promise stays a rejection ([Extension 4 § 12](#12-delegation-and-error-propagation)). It SHOULD return the very value the method returned (a returned Promise as the same object) rather than a wrapper.
- A Promise-returning surface (`invoke` / `invokeWithOptions`, including an Extension 4 T3 shell, and the producer-side shell's `return` / `throw` envelope) settles with it: a thenable return value is adopted and the call settles with its outcome; any other return value resolves the call.

The `async` hint changes none of the above: an applier MUST NOT decide from `commands[].async` whether to await, propagate or discard a result. Neither does the `requires` hint: an applier MUST NOT skip or drop a call because a member it names is falsy ([§ The `requires` hint](#the-requires-hint)).

> **Why A2 decides from the previous evaluation (non-normative).** An `undefined` with no previous evaluation, or following one that also yielded `undefined`, means "no value yet". Applying it would overwrite the target's own initial state — its default, or a value the author wrote in markup — which is the failure A2 exists to prevent. An `undefined` that follows another value means "the value was removed"; applying it lets the target restore its initial state. React 19 makes exactly this decision for custom elements from the previously rendered props (it does not assign during hydration, but treats the hydrated value as the previous one), and Lit's `nothing` produces the same result. Because the decision depends only on the history of evaluations, binding appliers that claim the profile agree on which `undefined` evaluations they apply and which they skip.

### Producer guidance for inputs

These recommendations do not give a core-only producer Extension 1 semantics ([SPEC.md § Producer Obligations](SPEC.md#producer-obligations)); they describe how a producer target that declares `inputs` stays robust under appliers and under renderers outside the applier profile. Such a target SHOULD:

- **P1** treat an assignment of `undefined` to a declared input as "no value supplied" and restore the input's initial state — the value derived from authored markup if the element was initialized from it, otherwise the documented default — and SHOULD NOT reflect `undefined` to an attribute as the string `"undefined"`;
- **P2** document what an assignment of `null` does for each input — clearing it, resetting it, or a distinct meaning such as "indeterminate". A target whose inputs are set across Extension 2 (where `undefined` does not cross the wire, [§ Design invariants](#design-invariants) invariant 3) SHOULD accept `null` as its reset;
- **P3** when an input's attribute is part of the target's public surface (CSS selectors, `attributeChangedCallback` observers, DevTools), keep the attribute in sync with every change of the property — including changes the target makes itself — in the target's own encoding, because appliers will not write it (A1);
- **P4** re-apply own properties that were assigned before the element was upgraded or before its input surface was installed (the "lazy property" pattern; [SPEC.md § Deferring Discovery Until Definition](SPEC.md#deferring-discovery-until-definition)).

> **Renderers outside the profile (non-normative).** Generic renderers that do not read `wcBindable` are not bound by A1–A3. React 19 matches A2 for custom elements (it skips an `undefined` prop on mount and after hydration, and assigns `undefined` when a prop that had a value is removed). Lit's `nothing` matches A2 too; a literal `undefined` bound on the first render is assigned. Some renderers substitute values for `undefined` before a setter runs (`""`, `false` or `0`, depending on the current property type), and several fall back to writing attributes while a custom element is not yet upgraded. A target cannot undo a substitution; P1 and P4 are its defenses.

### The `async` hint

The optional `async: boolean` field on a command descriptor is a **declaration**: it tells tooling that the underlying method returns a `Promise` and the value-carrying frame is the eventual resolution, not the synchronous return. Implementations of this extension SHOULD treat `invoke` as always asynchronous (returning a `Promise`) regardless of `async`; the hint exists for documentation, code generation, and devtools rendering.

The core protocol does NOT inspect this field.

### The `requires` hint

The optional `requires: string[]` field on a command descriptor names members of the same declaration — entries of `properties`, of `inputs`, or of both — that the command depends on. It is a **declaration** for tooling, documentation and diagnostics. What it records is a pairing that otherwise exists only in a target's prose: *which* member gates *which* command — a socket can `send` only while it is `connected`, a store can `save` only once it has a `key`.

```javascript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "connected", event: "my-socket:connected-changed" },
    { name: "message", event: "my-socket:message" },
  ],
  inputs: [{ name: "url" }],
  commands: [
    { name: "connect", requires: ["url"] },
    { name: "send", requires: ["connected"] },
    { name: "close" },
  ],
};
```

**Meaning.** Each name states a *necessary* condition: the target cannot carry the command out while that member's value is falsy. The names are a conjunction. They are not a guarantee — a command whose named members are all truthy can still fail for reasons the declaration does not model. An absent field and an empty list declare nothing.

- **Truthiness is the whole predicate.** `requires` cannot say "has been assigned" for a member whose legitimate values include a falsy one (`0`, `""`, `false`). A target MUST NOT list such a member: the declaration would be false whenever that value is current.
- **A name declared in `properties`** refers to the property's current value — `target[name]`, or the last value `bind()` delivered for it.
- **A name declared only in `inputs`** refers to the value last assigned to that input. Nothing in this specification makes an input readable, and across [Extension 2](#extension-2--wire-format-remote-proxying) it is not: a consumer-side proxy holds values for `properties` only, so the input reads as `undefined` there whatever the producer holds. A reader MUST NOT conclude that an input is unset from failing to read it back. It evaluates the condition from what it knows was assigned — statically, whether anything supplies the input at all — and otherwise treats it as unknown. A target that names an input in `requires` SHOULD make that input readable, returning the value last assigned, or declare the same name in `properties` as well so that its state is observable through `bind()`.
- A name declared in both lists is one member, `target[name]`, and the `properties` reading applies.

**What the hint does not do.** It does not change what the target does when the command is called while a named member is falsy: the target settles that call as it documents — refuses it, ignores it, waits. It is also a point-in-time statement. A member can change between a reader's check and the call, so a reader that found every condition met has not been promised success.

**Validation.** The core protocol does NOT interpret this field: discovery and `bind()` never read the members it names. Core does validate the field's *type*, as it does for `async` and `attribute`: a `requires` that is not an array of non-empty strings makes the declaration invalid ([SPEC.md § Command Descriptor](SPEC.md#command-descriptor)).

A name declared in neither `properties` nor `inputs` is a **declaration error** that core deliberately does not check. The declaration stays valid and the target stays bindable, because turning a documentation defect into a silent failure to bind would be the worse outcome. Reporting it is the job of tooling — linters, devtools, documentation generators. A reader that evaluates the hint MUST treat a name it cannot resolve as unknown, never as a falsy member.

A reader that does not know the field ignores it, as [SPEC.md § Command Descriptor](SPEC.md#command-descriptor) requires for any unknown descriptor field. Adding the hint to a declaration therefore needs no `version` change.

**Appliers.** The hint defines no applier behavior. An applier that claims the [applier profile](#applier-profile) MUST NOT skip or drop a call because a named member is falsy: A3 obliges it to make the call and to propagate however the target settles it. Whether a binding applier may *hold* a call until the named members are truthy is left open by this revision. Holding needs answers this specification does not give yet — how long to wait, what a held call does when the target is disconnected or disposed, a bound on held calls and how exceeding it fails. An applier that holds calls does so as its own documented behavior, not as an effect of this hint.

**Across the other extensions.** Under Extension 2 the hint travels in the declaration each side holds. It is not part of the [declaration fingerprint](#declaration-fingerprint), which compares names only, so the two sides may differ in it without a mismatch; names resolve unchanged on the consumer side, subject to the input rule above. Under Extension 4 a composed shell rewrites the names or leaves them out ([Extension 4 § 9](#9-commands)).

### The `attribute` hint

The optional `attribute: string` field on an input descriptor names the HTML attribute that corresponds to the input property in markup — "when you write `<my-input value="x">`, that maps to the `value` input property". It is a declaration for tooling, documentation and markup authoring.

It is not an instruction to write that attribute. Appliers apply inputs through the property ([§ Applier profile](#applier-profile) A1). Whether, and in which encoding, a property is reflected to its attribute — presence for a boolean, an enumerated keyword such as `"true"` / `"false"` or `"on"` / `"off"`, JSON, … — is decided by the target ([§ Producer guidance for inputs](#producer-guidance-for-inputs), P3), because only the target knows how its attribute is read. Symmetrically, this extension prescribes no automatic attribute → property reflection; that is the target's own `observedAttributes` / `attributeChangedCallback` responsibility.

A markup generator (server-side rendering, static HTML) that emits the hinted attribute SHOULD use the attribute encoding the target documents.

The core protocol does NOT inspect this field.

### Error envelope

When `setWithAck` or `invoke` fails on the remote side, the consumer-side proxy **MUST reject the returned `Promise` with a JavaScript `Error` instance** regardless of the thrown shape on the producer side — the `Error` boundary at the proxy preserves `try { await invoke() } catch (e) { ... }` ergonomics without leaking the producer-side throw oddity into the consumer's catch. The Error instance **SHOULD** preserve the original `name`, `message`, and (when available and permitted by the producer's stack-transmission policy) `stack`; implementations MAY attach the raw serialized payload as `cause`. Implementations MUST NOT silently swallow remote throws.

#### Canonical mapping for non-Error throws

JavaScript allows throwing any value (`throw "oops"`, `throw null`, `throw { code: 42 }`, …), not only `Error` instances. The producer-side shell MUST canonicalize whatever was thrown into the `{ name, message, stack?, cause? }` envelope shape according to the following rules:

| Thrown value | `name` | `message` | `stack` |
|---|---|---|---|
| An `Error` instance (or subclass) | `error.name \|\| "Error"` | safely stringified `error.message` (empty string is permitted; see safe-stringification rule below) | `error.stack` if present, defensively read (see stack-read rule below), and the producer's trust-boundary policy permits transmission (see Security note on `stack` below) |
| Any other value (string / number / boolean / null / plain object / etc.) | `"NonErrorThrow"` | safely stringified `thrownValue` — typically the value's default coercion (`String(null)` → `"null"`, `String({a:1})` → `"[object Object]"`, etc.) (see safe-stringification rule below) | Omitted (no stack exists for a non-Error throw) |

**Safe-stringification rule.** Naive `String(v)` can itself throw — `String(Object.create(null))` raises because the null-prototype object has no `toString`, and hostile objects with throwing `toString` / `valueOf` / `Symbol.toPrimitive` traps can throw arbitrarily. The producer MUST shield the canonicalization step, **and the shield MUST cover the property read itself, not only the `String(...)` coercion**. A helper that accepts an already-read value does NOT protect against hostile getters: in `safeString(error.name)` the `error.name` read happens at the call site, before any try/catch inside the helper can run. The conformant pattern is to pass the read as a thunk:

```javascript
// Reference safe-stringification used by both rows of the table above.
// `read` is a thunk so the property access happens INSIDE the try/catch,
// shielding the canonicalization step against hostile getters that throw.
function safeStringFrom(read, fallback) {
  try {
    const s = String(read());
    return s || fallback;
  } catch {
    return fallback;
  }
}

const name    = safeStringFrom(() => error.name,    "Error");                       // Error row
const message = safeStringFrom(() => error.message, "");                            // Error row
const messageForNonError = safeStringFrom(() => thrownValue, "<unstringifiable thrown value>"); // non-Error row
```

The fallback strings shown above (`"Error"`, `""`, `"<unstringifiable thrown value>"`) match the rows of the table above; implementations MAY choose different non-empty sentinels for the unstringifiable case as long as the chosen string clearly identifies the safe-stringification fallback. Implementations that prefer an inline `try { ... } catch` over the helper MUST still keep the property read inside the catch — wrapping only the `String(...)` call is non-conformant.

**Stack-read rule.** `error.stack` is also a property access and a subclass MAY install a hostile getter that throws, so the same defensive-read posture applies. Because `stack` is OPTIONAL on the wire (the envelope schema types it `stack?: string`), the producer MUST simply **omit** `stack` from the envelope when reading or stringifying it throws — there is no need for a sentinel fallback because the consumer is already required to cope with an absent `stack` (per the Security note on `stack` below, producers routinely drop it on untrusted transports). Reference shape:

```javascript
// Best-effort, optional. Omit on any failure — never substitute a sentinel.
let stack;
try {
  const raw = error.stack;
  if (raw !== undefined) stack = String(raw);
} catch { /* leave `stack` undefined → omitted from the envelope */ }
// Producers MAY additionally redact / drop `stack` here per the security
// note's untrusted-transport rule; that policy layer composes on top of
// the defensive read, not in place of it.
```

The "omit on read-throw" behavior is also what makes the stack field's optionality robust under hostile inputs: the Security note on `stack` below already requires consumers to handle `stack === undefined`, so a producer that drops a throwing stack adds nothing the consumer has to learn.

The literal string `"NonErrorThrow"` is normative: consumers MAY pattern-match on it to distinguish thrown-non-Error from thrown-Error at the surface.

**Machine-readable `code` field.** The error envelope has an **optional `code: string` field at the wire-schema level** — it identifies the failure class in a form that survives `name` differences across runtimes (JS engines, ports to other languages) and message-text localization. **Whether it MUST be present depends on the error origin**, as defined by the "Code-emission rule for locally-synthesized errors" subsection immediately below the registry table: locally-synthesized protocol errors (both producer-emitted `throw` envelopes and consumer-side proxy-built `Error` instances) MUST carry `code`; producer-side application throws MAY omit it. The wire-schema-level optionality exists for the application-throw MAY case — but in the steady state, the emission rule below makes `code` present on the vast majority of `Error`s a consumer's `catch` block sees. The consumer-side rule is uniform regardless: consumers MUST cope with `code` being absent (older or non-conformant peers, application errors that opt out) and treat the `{ name, message }` pair as the canonical fallback. When emitted, `code` SHOULD be drawn from the following normatively-registered set so cross-implementation pattern-matching works uniformly:

| `code` value | Meaning |
|---|---|
| `WC_BINDABLE_UNDECLARED_INPUT` | The `set` / `setWithAck` `name` is not declared in `inputs` in the shared `wcBindable` declaration. Detected by the consumer-side proxy at the call site (emission site B: the first of the call-site checks, [§ Order of call-site checks](#order-of-call-site-checks); an already-rejected Promise for `setWithAck`, a synchronous throw for `set()`), and by the producer on receipt of a message that reaches it all the same (emission site A `throw` envelope) — the same code is used regardless of which side caught it, since the consumer-side and producer-side declarations are required to agree per [§ Methods](#methods) |
| `WC_BINDABLE_UNDECLARED_COMMAND` | The `invoke` `name` is not declared in `commands` in the shared `wcBindable` declaration. Detected by the consumer-side proxy at the call site (emission site B: the first of the call-site checks; an already-rejected Promise), and by the producer on receipt of a message that reaches it all the same (emission site A `throw` envelope) — the same code is used regardless of which side caught it |
| `WC_BINDABLE_RESERVED_NAME` | The `name` matches a reserved-namespace rule (see § Reserved names) — defense-in-depth signal when a non-conforming consumer bypasses construction-time validation |
| `WC_BINDABLE_DUPLICATE_ID` | Carried on a TerminalFailure-channel-close diagnostic (synthetic error built locally on either side; NOT emitted as a wire `throw` against the duplicate `id` — see the id-constraints bullet in § Message types — client → server for why the wire `throw` path is forbidden in this case) |
| `WC_BINDABLE_INVALID_JSON_VALUE` | `JsonValue` validation of `set.value` / `cmd.args[i]` failed — on the consumer side at the call site, before anything is sent (emission site B), or on the producer side on receipt, before the Core is touched (emission site A) |
| `WC_BINDABLE_INVALID_ACK_OPTIONS` | `AckOptions` validation failed at the consumer-side call site — e.g. `timeoutMs` is negative, non-finite, or non-numeric. Symmetric with `WC_BINDABLE_INVALID_JSON_VALUE`: both signal that the call-site argument failed a protocol-surface validation gate **before** any wire traffic was sent. The accompanying `Error` is `RangeError`-shaped per [§ AckOptions](#ackoptions) (returned as a synchronously already-rejected `Promise`, NOT a synchronous throw). Distinct from `WC_BINDABLE_PROTOCOL_ERROR` because nothing on the wire is malformed and the producer is uninvolved — this is purely a local-options validation failure |
| `WC_BINDABLE_INVALID_RETURN_VALUE` | The command's return value failed server-side `JsonValue` validation (so `return` could not be emitted; the `throw` carries this code instead) |
| `WC_BINDABLE_TIMEOUT` | The call exceeded its `AckOptions.timeoutMs` |
| `WC_BINDABLE_ABORTED` | The call was aborted via `AckOptions.signal` |
| `WC_BINDABLE_REMOTE_THROW` | The producer-side assignment / command implementation threw a non-protocol error (the original throw's `name` / `message` / `cause` carry the details) |
| `WC_BINDABLE_SET_ACK_UNSUPPORTED` | **Retired.** Earlier revisions used it when a consumer rejected `setWithAck` against a producer that did not advertise `capabilities.setAck`. Such a producer is now refused at the handshake ([§ Wire baseline](#wire-baseline)), so nothing emits this code. It stays reserved: an implementation MUST NOT emit it and MUST NOT reuse it with another meaning, because code written against an earlier revision may still branch on it |
| `WC_BINDABLE_TERMINAL_FAILURE` | The transport has reached the terminal state per [§ Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2) (e.g. `onClose` fired, `send` synchronously threw and the proxy disconnected); pending entries drained by this transition reject with this code. Distinct from `WC_BINDABLE_DISPOSED` (consumer-initiated) and from `WC_BINDABLE_PROTOCOL_ERROR` (wire bug) — this is a normal transport-level outage signal, not a protocol violation |
| `WC_BINDABLE_DISPOSED` | `dispose()` was called on the proxy; pending entries drained by this transition reject with this code, and subsequent `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` calls reject with the same code. `set()` after dispose throws synchronously and MUST carry the same code on the thrown Error (consistent with the locally-synthesized-error MUST in the code-emission rule below — `set()`'s post-dispose throw is built by the consumer-side proxy from a known protocol condition, identical in shape to `set()`'s terminal-failure throw which pins `WC_BINDABLE_TERMINAL_FAILURE`). Distinct from `WC_BINDABLE_TERMINAL_FAILURE` because it signals an *intentional* consumer-side teardown rather than a transport-level outage — adapters that recover from `TERMINAL_FAILURE` via reconnect MUST NOT auto-recover from `DISPOSED` (a disposed proxy is, by contract, never reusable) |
| `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` | The consumer-side proxy's pre-sync queue is full at the configured `maxPreSyncQueue` bound (default 1 024 entries; see [§ Pre-sync call state machine](#pre-sync-call-state-machine) "Pre-sync queue depth bound (MUST)"). The proxy MUST reject the new call (returning an already-rejected `Promise` for `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions`, or throw synchronously for fire-and-forget `set()`) with this code; in-queue entries MUST NOT be evicted to make room. Distinct from `WC_BINDABLE_TIMEOUT` (no AckOptions timer involved, no producer interaction at all) and from `WC_BINDABLE_TERMINAL_FAILURE` (the transport is still healthy — only the consumer-side admission control is full). Bounds the producer-controlled latency surface so an unresponsive producer cannot grow the consumer's queue without limit |
| `WC_BINDABLE_PROTOCOL_ERROR` | Any other normatively-defined wire-protocol failure not covered above (malformed envelope shape, unexpected wire state, etc.). Reserved for genuine wire-protocol bugs and version mismatches — not for normal transport outages (use `WC_BINDABLE_TERMINAL_FAILURE`) or consumer-initiated teardown (use `WC_BINDABLE_DISPOSED`). **Also used for `sync` response timeout** when the consumer-side proxy's `syncTimeoutMs` (default 30 000 ms per [§ Message types — client → server](#message-types--client--server)) elapses without a `sync` response — pending entries drain in caller order with this code as part of the TerminalFailure transition. Implementations MAY surface a more-specific implementation-private code for the sync-timeout sub-case alongside this one, but the `WC_BINDABLE_` prefix is reserved (see paragraph below) so any sync-timeout-specific code MUST be implementation-namespaced |

Implementations MAY define additional `code` values for failures outside this list, but SHOULD prefix them with an implementation-identifying namespace (e.g. `MYIMPL_…`) so cross-impl pattern matches on the standard codes above remain unambiguous. **The `WC_BINDABLE_` prefix is reserved by this specification for current and future protocol-defined codes**: implementations MUST NOT introduce custom `error.code` values starting with `WC_BINDABLE_` (case-insensitive) outside the registry above, because a future spec revision MAY add codes under the same prefix and a custom code colliding with a future protocol code would silently change observable consumer behavior. Implementation-specific codes MUST use a different prefix. The wire envelope unknown-fields rule (§ Wire envelope unknown-fields rule) covers any additional, non-`code` fields inside `error` for forward compatibility — consumers MUST ignore unknown sibling fields of `error` (e.g. a future `error.severity`) rather than rejecting.

**Code-emission rule for locally-synthesized errors (origin-conditional MUST / MAY).** The `code` field is no longer uniformly OPTIONAL — its required-ness depends on whether the error is **locally synthesized by the protocol** (the implementation already knows the failure class by construction) or **originated by application code on the producer** (the implementation cannot know the failure class without a guess). The rule **applies symmetrically to both emission sites** — producers building a `throw` wire envelope, and consumer-side proxies constructing a synthetic `Error` for a local failure (timeout, abort, validation, malformed inbound, dispose). The two tables below pin each origin separately so the consumer-side coverage cannot be mistakenly read as producer-only:

*Emission site A — producer-side `throw` wire envelope.*

| Error origin | Examples | `code` requirement on the emitted `throw.error.code` |
|---|---|---|
| **Locally synthesized protocol error** — the producer-side shell built the `throw` from a known protocol condition before reaching application code | `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` (name not in declaration), `WC_BINDABLE_RESERVED_NAME`, `WC_BINDABLE_INVALID_JSON_VALUE` (inbound `set.value` / `cmd.args[i]` failed `JsonValue`), `WC_BINDABLE_INVALID_RETURN_VALUE` (command's return value failed `JsonValue` on the producer side, so the `return` was converted into a `throw`), `WC_BINDABLE_PROTOCOL_ERROR` (malformed inbound envelope, unexpected wire state) | **MUST** carry `code`, drawn from the registry table above. The producer has the failure class on hand at envelope-construction time; omitting `code` here forces every consumer into `message`-string-pattern-matching, defeating the registry's whole point. |
| **Application error from the producer's command / setter** — `target[name] = value` or `target.command(...)` threw a non-protocol error that the shell forwards as a `throw` envelope | A user-defined validation error, a domain `RangeError`, a `fetch` failure inside a `fetch` command, anything thrown by application logic | `code` MAY be set to `WC_BINDABLE_REMOTE_THROW` (the safe default) or MAY be omitted; producers MAY also use an application-namespaced code (e.g. `MYAPP_VALIDATION_FAILED`) if they want a richer classification. **MUST NOT** repurpose any other `WC_BINDABLE_*` code from the registry, because that would collide with the consumer's `code`-pattern-matching for protocol failures. The `name` / `message` (and optional `cause`) pair remains the canonical fallback for the no-code case. |

*Emission site B — consumer-side local `Error` (no wire envelope, the proxy builds the Error itself before rejecting the caller's Promise or throwing from `set()`).*

| Error origin | Examples | `code` requirement on the constructed `Error.code` |
|---|---|---|
| **Locally synthesized protocol error** — the proxy built the `Error` itself from a known protocol condition without involving the producer | `WC_BINDABLE_TIMEOUT` (AckOptions timer fired before the producer's reply arrived), `WC_BINDABLE_ABORTED` (AckOptions signal fired), `WC_BINDABLE_INVALID_JSON_VALUE` (consumer-side outbound `set.value` / `cmd.args[i]` failed `JsonValue` before send), `WC_BINDABLE_INVALID_ACK_OPTIONS` (AckOptions validation failed at the consumer-side call site — e.g. negative / non-finite / non-numeric `timeoutMs`; surfaced as a synchronously already-rejected Promise per [§ AckOptions](#ackoptions)), `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND` (consumer-side membership check before send), `WC_BINDABLE_PROTOCOL_ERROR` (malformed inbound `sync` / `return` / `throw` per [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling)), `WC_BINDABLE_TERMINAL_FAILURE` (transport reached terminal state per [§ Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2); pending entries drained by this transition), `WC_BINDABLE_DISPOSED` (`dispose()` was called) | **MUST** carry `code`, drawn from the registry table above. Same rationale as emission site A: the proxy has the failure class on hand at Error-construction time. This explicitly covers `WC_BINDABLE_PROTOCOL_ERROR` synthetic errors built locally on a malformed inbound envelope — see [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) (the malformed-`sync` / `return` / `throw` rows that already say "MUST reject ... with a `WC_BINDABLE_PROTOCOL_ERROR`-coded synthetic error"). |
| **Producer-originated application error decoded from an inbound `throw` envelope** | The wire arrived with `throw.error.code === "WC_BINDABLE_REMOTE_THROW"` (or omitted, or an application-namespaced code) per emission site A's application-error row | Pass-through. The consumer-side proxy MUST surface the producer's `code` faithfully on the constructed `Error.code` (whatever it was, including absent) — the proxy MUST NOT inject a synthetic code for an application-origin throw, because doing so would shadow the producer's intent. **One exception:** a code this registry defines only for consumer-side synthesis — `WC_BINDABLE_TIMEOUT`, `WC_BINDABLE_ABORTED`, `WC_BINDABLE_DISPOSED`, `WC_BINDABLE_TERMINAL_FAILURE`, `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`, `WC_BINDABLE_INVALID_ACK_OPTIONS`, `WC_BINDABLE_SET_ACK_UNSUPPORTED` — can never legitimately arrive in a `throw` envelope (emission site A does not emit them), so one that does is an application value: the proxy MUST surface `WC_BINDABLE_REMOTE_THROW` in its place. Otherwise a thrown object reaching the wire through a non-conformant producer could impersonate a lifecycle state — for example `WC_BINDABLE_DISPOSED`, which adapters treat as "never reconnect". |

This split keeps consumer-side recovery logic robust: a `try { await invoke(...) } catch (e) { switch (e.code) { case "WC_BINDABLE_TIMEOUT": ...; case "WC_BINDABLE_TERMINAL_FAILURE": ...; case "WC_BINDABLE_DISPOSED": ... } }` block can rely on every `WC_BINDABLE_*` code being present whenever the failure class genuinely is one of those, without having to pattern-match `e.message` substrings or fall back to `e.name` heuristics that legitimate runtime variation can break.

> **`code` may still be absent.** Releases of `@wc-bindable/remote` before 0.11 omitted `code` on some locally-synthesized errors, and an application error legitimately carries none. A consumer MUST cope with a `throw` whose `code` is absent, per the uniform consumer rule at the top of this section. An implementation that omits `code` on a locally-synthesized error is non-conformant, but it does not break interop — the consumer falls back to `{ name, message }` matching. The rule exists so that the fallback is the exception path, not the steady-state path.

**`cause` field on the wire.** Producers MAY additionally attach the original thrown value as `cause` in the throw envelope's `error` object (see wire schema in § Message types — server → client) if it survives `JsonValue` validation (§ Design invariants invariant 3); non-JsonValue thrown values MUST be omitted from `cause` (the `name` + `message` pair is the canonical fallback). The validation runs *before* serialization, so a producer that violates JsonValue cannot leak silently. Consumers MAY surface a successfully-transmitted `cause` via JavaScript `Error.cause` on the proxy-side Error instance; the wire `cause` is OPTIONAL on both sides and consumers MUST cope with its absence.

(The "consumer MUST surface as a JavaScript `Error` instance" rule is the same one stated at the top of § Error envelope; it is repeated here only as a reminder when reading the canonical mapping table in isolation.)

> **Security note on `stack` and `cause`.** Both fields can leak sensitive producer-side information across the wire and are therefore conditional on the trust posture of the transport.
>
> **`stack`.** A producer-side stack trace typically includes internal file paths, function names, dependency-library entry points, and runtime version markers. The `stack` field is therefore conditional:
>
> - On **trusted development transports** (in-process, same-team WebSocket between vetted services, local debugging tools) producers MAY include the full `stack` to ease diagnostics.
> - On **untrusted network boundaries** (anything reachable from a user-controlled client, third-party integration, public API surface) producers **SHOULD** omit `stack` entirely **by default**, or redact it (strip absolute paths / function names / leave only the producer-side line count) before serializing the throw envelope. Implementations SHOULD make the default the omit-by-default posture and require an explicit opt-in (e.g. `includeStack: true` on the shell options) to send `stack` over a boundary classified as untrusted.
>
> **`cause`.** `cause` is typed `JsonValue`, but passing `isJsonValue` does NOT make a value safe to transmit — it only guarantees the wire shape is serializable. The original thrown `cause` may carry application-level diagnostics that include request bodies, downstream error payloads, partial credentials (token prefixes, account ids), business data that the caller's role is not entitled to see, or internal identifiers that aid pivoting. Therefore:
>
> - On **trusted development transports** producers MAY pass `cause` through unchanged.
> - On **untrusted network boundaries** producers **SHOULD** redact `cause` by default — either drop it entirely or replace it with a sanitized JsonValue that is known to contain only safe diagnostic fields (e.g. a producer-side error code and a constant string). Pass-through SHOULD require an explicit opt-in per command / per shell, and the redaction policy SHOULD live in the producer-side error mapper (not inline in each command implementation) so it is auditable in one place.
>
> Consumers MUST cope with both fields being absent — `stack?` and `cause?` are typed optional precisely so producers can drop them without breaking the schema. The "drop on read-throw" producer-side rule above (for `stack`) is what makes the absent case the common path; consumer-side handling of an absent `cause` is covered by the OPTIONAL-on-the-wire treatment in [§ Error envelope](#error-envelope). These rules are symmetric with the existing principle that "auth / authorization / rate limiting / *application-level* payload schema validation are the responsibility of the layer that owns the transport" — leaking internals via stack traces or unsanitized `cause` payloads is the same class of concern, just on the reverse direction.

### Transport lifecycle vocabulary *(shared by Extensions 1 and 2)*

These transport-state terms are referenced by both the Extension 1 method semantics above and the Extension 2 wire format below. They are defined here for proximity to the Extension 1 throw-vs-reject table; Extension 2 cross-references this section rather than redefining the vocabulary.

- **Terminally failed.** The transport instance is past the point where it can recover without external action **due to a transport-level outage that the consumer did not initiate**. Examples: the transport reported its `onClose` callback and the binding code has not reconnected; the underlying socket fired a non-resumable error (e.g. WebSocket close with policy-violation status, `MessagePort` close, Worker termination); the transport's `send` synchronously threw and the proxy decided to disconnect rather than buffer. **Transient outages — automatic reconnect attempts in progress, exponential-backoff retry windows, brief network blips that the transport is configured to mask — are NOT terminal.** A `set` call MUST throw synchronously when the transport is in the terminal state at call time, and the thrown Error MUST carry `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` per [§ Error envelope](#error-envelope) (the locally-synthesized-error MUST applies — `set`'s synchronous throw is built by the consumer-side proxy from a known protocol condition). `set` MUST NOT throw on a transient outage; in the transient case the message either lands eventually (at-most-once semantics) or is dropped silently, which is exactly the gap `setWithAck` exists to make detectable.
- **Disposed.** The proxy itself has had `dispose()` called. `set` MUST throw, `setWithAck` MUST reject, `invoke` MUST reject — and every such failure carries `error.code === "WC_BINDABLE_DISPOSED"` per [§ Error envelope](#error-envelope). The proxy MUST NOT accept a new transport after `dispose()`. **Disposed is observationally terminal for the call surface, but it is a distinct lifecycle state for recovery and error-code selection** — `WC_BINDABLE_DISPOSED` indicates consumer-intentional teardown (the proxy is, by contract, never reusable; `reconnect()` MUST throw on a disposed proxy), whereas `WC_BINDABLE_TERMINAL_FAILURE` indicates a transport-level outage from which `reconnect()` MAY recover if the implementation supports it. A consumer that conflates the two codes loses the recovery branch the registry was designed to enable. Note that calling `dispose()` does NOT transition the underlying transport into "Terminally failed" — Disposed is its own lifecycle state, and `dispose()` calls the transport's own `dispose()` (per the [§ Transport adapter contract](#transport-adapter-contract) invariant 4 idempotency rule) as its release path, not the `onClose` / `send`-throw signals listed under Terminally failed.

A transport implementation MUST document which observable signal (`onClose` firing, `send` throwing) it treats as terminal, so callers know when to expect synchronous throws from `set` with `WC_BINDABLE_TERMINAL_FAILURE`. Explicit consumer-initiated `dispose()` is governed by the Disposed bullet above, not by this documentation requirement.

### Trust boundary *(shared by Extensions 1 and 2)*

Both Extension 1 (the call surface) and Extension 2 (the wire format) operate across a trust boundary. The receiving side MUST treat all arguments as untrusted input. In particular:

- The remote side MUST validate that the message references a declared `inputs` / `commands` name before reaching the Core.
- The remote side MUST NOT transport `getter` functions as code — `getter` is applied on the trusted side, and only the extracted value crosses the wire.
- Authentication, authorization, rate limiting, and **application-level** payload schema validation are the responsibility of the layer that owns the transport, not of this extension. "Application-level" is load-bearing here: the wire-shape `JsonValue` validation defined in [§ Design invariants](#design-invariants) invariant 3 (typed predicate, deep traversal, prototype / accessor / symbol-key / cycle / resource-limit rules) is a protocol-layer **MUST** on both sides of the wire; what the transport owner adds on top of that is the *domain* schema for each `inputs[i].name` / `commands[i].name` (e.g. "this `url` MUST be an absolute HTTPS URL on a host the application allows"). The two layers compose — JsonValue validation guarantees the wire shape is well-formed; application schema validation guarantees the value is *meaningful and authorized for this command*.

The core protocol's trust-boundary contract is defined in [SPEC.md § Trust Boundaries](SPEC.md#trust-boundaries); the above is the network-specific specialization of that contract. The remote reference implementation's concrete guardrails (auth handshake placement, back-pressure caps, logger injection) live in [packages/remote/README.md § Security model](packages/remote/README.md#security-model--trust-boundary).

#### Threat model *(shared by Extensions 1 and 2)*

This section makes explicit which adversaries the protocol defends against, which it explicitly does not, and how the responsibility is split between the protocol layer and the deployment layer. Without this enumeration, several recurring review questions ("is downgrade attack in scope?", "does the spec defend against replay?") have to be answered case-by-case from the surrounding prose; the table below is the canonical answer the rest of this document indexes into.

**Threat actors considered.**

| Actor | Capability | In scope for the protocol layer? |
|---|---|---|
| **Hostile producer** | Trusted-side code attempts to corrupt the consumer's bind / observation surface (declaration with reserved names, prototype-pollution-shaped names, side-effecting getters / accessors, throwing accessors, malformed wire envelopes) | **Yes** — the consumer-side proxy and `getWcBindableDeclaration` defend against this class. See [§ Reserved names](#reserved-names), [SPEC.md § Discovery API](SPEC.md#discovery-api) (MUST NOT throw on hostile accessors), and the malformed-wire-envelope rows of [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) |
| **Hostile consumer** | Untrusted-side code attempts to corrupt the producer-side shell (envelopes referencing undeclared names, duplicate `id`s, malformed inbound shapes, unbounded `set` / `invoke` bursts, oversized payloads) | **Partially.** The protocol layer defends against *envelope-shape* attacks (membership checks, duplicate-`id` handling per [§ Message types — client → server](#message-types--client--server), at-most-once enforcement per [§ Transport adapter contract](#transport-adapter-contract) invariant 7, payload-byte-length MUST per [§ Wire framing and encoding](#wire-framing-and-encoding) rule 3). It does **NOT** defend against application-semantic attacks (an authorized peer driving a declared input to a malicious-but-`JsonValue`-shaped value) — those belong above the proxy, in the application's command implementation and the [§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks) deployment layer |
| **Hostile transport (network on-path attacker / MITM)** | Attacker who can read, modify, drop, reorder, or replay frames on the underlying transport | **No.** The wire format is **plaintext JSON** by design and the protocol assumes the transport is either trusted end-to-end or wrapped in a confidentiality / integrity layer (TLS / `wss://`, mTLS, an authenticated channel). A MITM that can rewrite frames can therefore drive any declared `input` to any `JsonValue`, invoke any declared `command`, and observe every property change. **Defense is the deployment's responsibility** — see the "Peer authentication" and surrounding bullets in [§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks). A conformant implementation MUST NOT be deployed across an untrusted network without a confidentiality / integrity layer underneath the transport |
| **Hostile transport adapter** | The transport implementation itself is malicious or buggy (delivers duplicates, rewrites fields, coalesces frames, splits frames) | **Bounded by the contract.** [§ Transport adapter contract](#transport-adapter-contract) invariants 1, 6, 7 (FIFO, no rewriting, at-most-once) pin the surface the proxy / shell rely on; an adapter that violates them is non-conformant. The proxy / shell are not required to defend against arbitrary adapter misbehavior beyond rejecting malformed envelopes per [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) and the producer-side counterpart in [§ Design invariants](#design-invariants) invariant 3 |

**Specific attack patterns and their protocol-layer disposition.**

- **Downgrade attack (capability bit tampering).** A MITM (or hostile producer) clears a baseline capability, for example `capabilities.setAck`, from a `sync` response. The consumer refuses a response that lacks the baseline ([§ Wire baseline](#wire-baseline)), so the tampering can deny service but cannot push the consumer onto weaker semantics. The wire format carries no integrity tag on `sync.capabilities`; the deployment-layer mitigation is the confidentiality / integrity layer assumed under "Hostile transport" above — TLS prevents in-flight rewriting of the bit.

- **Replay attack.** An attacker (MITM or compromised adapter) replays a previously-accepted `set` or `cmd` frame. **Out of scope at the protocol layer** for fire-and-forget `set` (no `id`, replay is observationally identical to the original send and there is no nonce on the envelope to detect duplication; the spec's at-most-once contract per [§ Transport adapter contract](#transport-adapter-contract) invariant 7 is about *adapter behavior*, not about cryptographic replay protection). For id-bearing `setWithAck` / `invoke`, replay collides with the consumer's `id` allocator constraint (per [§ Message types — client → server](#message-types--client--server) — "MUST allocate ids that do not collide with any pending entry"), so a replayed id-bearing frame either lands on a pending entry (and the producer's duplicate-`id` handling fires per vector 21) or lands after the original was settled, when the producer no longer holds the `id` and handles the frame as a new call: the command runs a second time, and the consumer drops the second reply as a late envelope (vector 18). Only a replay inside the pending window is stopped, and neither case is cryptographic replay protection across a TLS session boundary or a reconnect. **Deployment-layer mitigations:** (a) run the transport over a confidentiality / integrity layer that prevents in-flight capture, (b) for non-idempotent commands, pass an application-level idempotency token in `cmd.args` and dedupe on the producer side (the pattern documented in [packages/remote/README.md § Design decisions → `set()` is at-most-once](packages/remote/README.md#design-decisions)).

- **Amplification attack.** A small consumer-side request triggers a disproportionately large producer-side response — most concretely, `{ type: "sync" }` is a 16-byte request that causes the producer to read every declared property's getter and serialize the entire current state. A peer issuing many `sync` requests per second forces the producer through repeated full-snapshot builds. **Protocol-layer disposition:** the protocol bounds *concurrency* (at most one outstanding `sync` per channel, per [§ Message types — client → server](#message-types--client--server)) and the *byte size* of any single inbound envelope (per [§ Wire framing and encoding](#wire-framing-and-encoding) rule 3 — 1 MiB MUST default), which together prevent a single request from being arbitrarily expensive. **Out of scope at the protocol layer:** total `sync` *rate*, total `setWithAck` / `invoke` rate, and the cost of expensive getters under load. The deployment-layer mitigation is the per-peer rate limit and the "Maximum pending calls per connection" bullets in [§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks) — and, more generally, the assumption that the transport sits behind an upstream admission-control layer when peers are not part of the same trust domain.

- **Exhaustion via pre-sync queue.** A producer that never sends `sync` (deliberately or due to a bug) would otherwise let a consumer-side `setWithAck` / `invoke` burst grow without bound. **In scope at the protocol layer**: the `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` bound (default 1 024 entries) per [§ Pre-sync call state machine](#pre-sync-call-state-machine) and the `syncTimeoutMs` rule (default 30 s) per [§ Message types — client → server](#message-types--client--server) together bound the consumer's pre-sync memory and time exposure.

- **Hostile declaration delivery.** A producer ships a declaration whose `properties[].getter` runs malicious code in the consumer's JS context. **In scope at the protocol layer for remote**: Extension 2 invariant 2 forbids transporting `getter` as code — only extracted values cross the wire, and the consumer-side proxy MUST omit `getter` on its locally-constructed declaration. **Out of scope for local (same-realm) binding**: SPEC.md § Trust Boundaries documents that local bind targets are trusted code the consumer loaded, and a `getter` running in the consumer's realm is the consumer's responsibility to vet.

**Summary of responsibility split.**

| Layer | What it defends |
|---|---|
| Protocol (this document + SPEC.md) | Envelope shape, declared-name membership, at-most-once adapter contract, payload byte length, pre-sync queue and sync timeout, reserved names, `JsonValue` validation, duplicate-`id` handling, error-code registry. |
| Deployment ([§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks)) | Peer authentication, per-input / per-command authorization, rate limiting, confidentiality / integrity (TLS), pending-call quotas per peer, structured audit logging. |
| Application | Domain validation of `inputs[i]` values, command-level idempotency / dedupe, error sanitization in `throw` envelopes, business-logic authorization. |

**A conformant deployment is the composition of all three layers.** Protocol conformance verified against [CONFORMANCE.md](CONFORMANCE.md) is necessary but does not certify any of the deployment or application layers; those are per-deployment audits.

#### Remote Security Profile for untrusted networks

The bullet above ("authentication / authorization / rate limiting / *application-level* payload schema validation are the responsibility of the layer that owns the transport") is a correct statement of *whose job it is*, but it is also easy to read as a punt. This sub-section gives the operator-facing SHOULD-list that goes with that punt: when a `RemoteShellProxy` (or any conformant producer-side shell) is exposed across a network boundary, the transport owner MUST NOT expose it to unauthenticated peers, and the production transport SHOULD provide every guardrail enumerated below. (The wire-shape `JsonValue` validation defined in [§ Design invariants](#design-invariants) invariant 3 is the *protocol* layer's MUST and stays in this extension; the SHOULDs below are everything *above* that layer.)

> **Critical reading: declaration ≠ authorization.** A name appearing in `inputs` / `commands` advertises that *the protocol layer will route a `set` / `invoke` against that name to the Core*. It does NOT advertise that any particular peer is authorized to perform that `set` / `invoke`. The wire-level name check (per [§ Trust boundary](#trust-boundary-shared-by-extensions-1-and-2)) is a *protocol*-validity gate ("is this a known name?"), not an *authorization* gate ("may this peer drive this name?"). Per-peer authorization is the transport / application owner's job and MUST be evaluated **before the message is dispatched to the shell's message handler** — whether that gating sits in a `ServerTransport` wrapper, in an authenticating reverse proxy, or in an explicit filter inside a custom transport. Implementations that conflate the two are unsafe by construction.

Production transports exposing a `RemoteShellProxy` to an arbitrary peer SHOULD provide:

- **Peer authentication.** Reject unauthenticated peers **before any peer-controlled protocol message is handed to the shell** (session cookie / signed token / mTLS / origin check at the WebSocket `verifyClient` hook, an upstream reverse proxy, an authenticating `ServerTransport` wrapper that buffers messages until handshake completes, etc.). The ideal placement is *before constructing `RemoteShellProxy`* — that is the structurally simplest pattern and the one the reference implementation documents — but the conformant rule is the more abstract one: a peer-supplied envelope MUST NOT reach the shell's message handler before authentication has settled, regardless of whether that gating lives in the transport handshake, in a wrapper around `ServerTransport`, or in an explicit `defer-until-authenticated` queue inside a custom transport. An unauthenticated message reaching the shell is already inside the trust boundary.
- **Per-input / per-command authorization.** Wrap the `ServerTransport` (or filter at the application's message-router layer) so each inbound `{ type: "set", name }` / `{ type: "cmd", name }` is checked against the peer's identity / role *before* it is handed to the shell. An allow-list per role is the conformant minimum; deny-by-default is the conformant posture.
- **A `set` without `value` can still arrive.** It is malformed, and the producer does not apply it ([§ Design invariants](#design-invariants) invariant 3), but a hostile or outdated peer can send one. Transport-level filters and authorization run before the producer sees the envelope and MUST NOT assume `value` is present.
- **Rate limiting / quota per peer.** Bound `set` / `setWithAck` / `invoke` / `sync` rates per connection so a malicious or buggy peer cannot saturate the producer's event loop. Per-message-type rates SHOULD be configurable separately because `sync` rebuilds a full snapshot (expensive when getters are non-trivial) while `set` is comparatively cheap.
- **Maximum message size.** Reject inbound frames above a configured byte length at the transport-frame layer, *before* JSON parsing. The default in many WebSocket runtimes is permissive (Node `ws` defaults to ~100 MiB) — production deployments SHOULD lower this to match the application's largest legitimate payload (typical: 64 KiB – 1 MiB).
- **`JsonValue` resource limits.** Enforce the `JsonValue`-validation resource limits enumerated in [§ Design invariants](#design-invariants) invariant 3 (max depth, max array length, max object property count, max total node count) on every inbound `set.value` / `cmd.args[i]`. The byte-length limit above bounds CPU at the parser; these limits bound CPU and memory at the validator and beyond.
- **Maximum pending calls per connection.** Bound the size of the producer-side pending-`id` table (entries awaiting a `return` / `throw` emission from a long-running command implementation) so a peer that opens many concurrent `setWithAck` / `invoke` calls cannot exhaust producer-side memory. The reference implementation bounds both tables, each at 1 024 entries by default: `maxPendingCalls` on the producer-side shell, which answers a call beyond it at once with a `throw`, and `maxPendingInvocations` on the consumer-side proxy (see [packages/remote/README.md § Error handling](packages/remote/README.md#error-handling)). The bound on the length of `id` ([§ Message types — client → server](#message-types--client--server)) is what keeps one entry small.
- **Default `invoke` / `setWithAck` timeout.** Apply a producer-side wall-clock deadline to every acknowledged call, so a command implementation that hangs (deadlocked downstream, leaked Promise, etc.) does not keep the pending entry alive indefinitely. The reference implementation defaults to 30 s on the consumer side; the producer-side bound is what protects the *producer* from accumulating pending entries when the consumer's timeout is absent or higher.
- **Structured audit logging.** Inject a structured `Logger` (per [packages/remote/README.md § Logging](packages/remote/README.md#logging)) that records at least: connection-open / -close events (with the peer identity established at handshake), every rejected `set` / `cmd` (with the reason: undeclared name, authorization denial, resource-limit exceeded, validation failure), and every emitted `throw` envelope (with the `error.code`). The reference implementation's default logger writes to `console`; production deployments SHOULD replace it with the application's structured-logging pipeline.

**These are not protocol-conformance MUSTs**, because the minimal transport surface defined by [Extension 2 § Transport adapter contract](#transport-adapter-contract) cannot enforce them — a conformant `ServerTransport` is just `send` / `onMessage` / `onClose` / `dispose`, with no handle on peer identity, role, rate, or message size. **They are deployment requirements** for any production system exposing a `RemoteShellProxy` (or any conformant producer-side shell) to peers that are not part of the same trust domain. The split is deliberate:

| Layer | Status | Verification |
|---|---|---|
| Wire-format conformance ([Extension 2](#extension-2--wire-format-remote-proxying)) | Spec **MUST** | [CONFORMANCE.md](CONFORMANCE.md) vectors |
| Remote Security Profile (this section) | Spec **SHOULD** + deployment **MUST** for untrusted peers | Per-deployment audit; [packages/remote/README.md § Deployment checklist](packages/remote/README.md#deployment-checklist-for-untrusted-peers) |

A conformant `RemoteShellProxy` will work without any of these guardrails — it will also accept arbitrary `set` / `invoke` from any peer, with any `JsonValue`-shape payload, at any rate. The conformance contract is what makes interoperability possible; this profile is what makes *deploying* it safely possible. The two layers compose; neither replaces the other.

Implementations of a `ServerTransport` or transport adapter that target untrusted use SHOULD document which guardrails they enforce inline, which they expect the surrounding application to enforce, and which they cannot enforce from inside the transport boundary (per-command authorization, for example, typically lives in the Core's command implementation rather than the transport).

---

## Extension 2 — Wire Format (Remote Proxying)

This section is the **normative** wire-format specification for any implementation that transports wc-bindable across a network. Third-party implementations of the consumer-side proxy or the producer-side proxy MUST conform to this contract to interoperate with `@wc-bindable/remote` (the reference implementation). Concrete usage examples, error-handling tips, back-pressure controls, and framework-integration snippets live in [packages/remote/README.md](packages/remote/README.md); the contract itself is here.

> **⚠ This wire format is NOT an authorization protocol.** Extension 2 defines how wc-bindable observations and invocations travel across a network. It does **not** define authentication, authorization, rate limiting, application-level payload validation (beyond the wire-shape `JsonValue` check this extension *does* mandate — see [§ Design invariants](#design-invariants) invariant 3), or trust between the peers. A conformant producer-side shell connected to an untrusted peer will accept every `set` against any declared `input` and every `invoke` against any declared `command` with any `JsonValue`-shape payload — that is the contract, not a bug. **A conformant producer MUST be placed behind an application-owned security layer** (auth handshake at the transport, allow-list filter at the `ServerTransport` adapter, per-command authorization in the Core's command implementation, etc.) before being exposed to an arbitrary peer. Treat `RemoteShellProxy` and `RemoteCoreProxy` as a protocol layer, never as a trust boundary. The full treatment of what this extension does and does NOT provide lives in [§ Trust boundary](#trust-boundary-shared-by-extensions-1-and-2) and in [packages/remote/README.md § Security model / trust boundary](packages/remote/README.md#security-model--trust-boundary).

### Design invariants

1. **Property-centric, not event-centric.** Each `properties[i]` becomes its own per-property message stream identified by `name`. Multiple property descriptors MAY share the same `event` name on the producer side; the wire MUST discriminate by `name`.
2. **`getter` runs on the producer side only.** Functions are NEVER transported as code; only the extracted value crosses the wire. The consumer-side proxy MUST rewrite each `properties[i].event` to a unique synthetic per-property event name on the local declaration so `bind()` on the consumer can discriminate properties that originally shared an event name on the producer. Concretely, the consumer-side proxy:
   - constructs its `constructor.wcBindable.properties` with each entry's `event` replaced by a synthetic name (the reference implementation uses `"@wc-bindable/remote:" + name`),
   - **OMITS** `getter` on every consumer-side property descriptor — when a wire `update` arrives, the proxy dispatches a `CustomEvent` whose `detail` is the already-extracted value, so the default `e => e.detail` getter (from SPEC.md § Default Getter) reads the right value with no remote-side function reference involved. The **only documented exception** is the undefined-preservation carve-out in § CustomEvent `detail` and undefined preservation: a `getter` is permitted on the consumer-side declaration *solely* to round-trip `undefined` across the `CustomEvent` boundary, where WebIDL's `detail` default would otherwise coerce it to `null` — whether it unwraps a sentinel or consults a record kept outside the event. Any other use of a consumer-side getter is non-conformant,
   - keeps `inputs` and `commands` as-is (these are purely declarative, with no per-descriptor function reference to translate).

   A consumer-side declaration that erroneously copied the original `getter` from the producer would re-apply extraction to an already-extracted value and silently corrupt the consumer's observed state.
3. **JSON-shape payloads only.** The wire's value type is formally defined as:

   ```typescript
   type JsonValue =
     | null
     | boolean
     | string
     | number              // finite only — NaN and ±Infinity are NOT JsonValue
     | JsonValue[]
     | { [key: string]: JsonValue };  // own enumerable string keys only
   ```

   `undefined`, `Date`, `Map`, `Set`, `BigInt`, typed arrays, class instances, functions, symbols, cyclic references, and non-finite numbers are out of contract. Transports whose native channel could preserve richer values (e.g. `MessagePort` structured clone) MUST serialize at the boundary so every transport presents the same lossy view.

   `undefined` is not a `JsonValue` at any position. A top-level `undefined` crosses the wire only out of band and only server → client: a name in `sync.undefinedProperties`, an absent `update.value`, or an absent `return.value`. Client → server payloads never carry it; in particular every element of `cmd.args` must be a `JsonValue`.

   **`JSON.stringify` alone is NOT sufficient validation.** `JSON.stringify` silently coerces `NaN`/`Infinity` to `null`, silently drops object own-properties whose value is `undefined`, a function, or a symbol, and silently drops symbol-keyed properties. A value can therefore pass `JSON.stringify` without throwing while being silently mutated into a different shape on the wire. Producers MUST validate values as `JsonValue` via an explicit deep traversal **before** handing them to the transport — a typed predicate `isJsonValue(v)` is the conformant primitive. (Implementations MAY use `JSON.stringify` followed by a structural compare of the parsed result to the original; raw `try { JSON.stringify(v) }` is non-conformant.)

   **Object-shape requirements (deep validation algorithm).** When traversing an object, the validator MUST enforce all of the following per visited level; failing any of them makes the value non-conformant:

   - `Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null`. Plain objects only. Class instances, `Date`, `Map`, `Set`, `RegExp`, etc. carry custom prototypes and are out of contract — without this check they pass through as `{}` (no own enumerable keys) and the wire silently strips their semantics.
   - For every own enumerable string key, `Object.getOwnPropertyDescriptor(value, key)` MUST be a data descriptor (`"value" in desc`, neither `"get"` nor `"set"` in `desc`). Accessor properties are rejected outright. Beyond shape correctness, this also avoids invoking the getter during validation — a getter on an untrusted-source value could have side effects (information leak, state mutation) at exactly the trust boundary where the wire is meant to be defensive.
   - Symbol-keyed properties on an object are silently invisible to JSON and to `JSON.stringify`. The default normative rule is: if `Object.getOwnPropertySymbols(value).length > 0`, the value is non-conformant and MUST be rejected. This is the security-leaning choice — silently transmitting an object whose author meant to attach metadata via a symbol key would lose information across the wire without warning. Implementations MAY opt out of strict rejection for ecosystem compatibility (e.g. React adds `Symbol(react.element)` to JSX nodes; some immutable libraries tag values with private symbols), in which case they MUST: (a) document the opt-out explicitly in their public API surface, (b) ignore the symbol keys at serialization time without throwing, and (c) document that those keys are NEVER transmitted to the consumer. The reference implementation in `@wc-bindable/remote` chooses strict rejection.
   - Arrays: every element MUST itself satisfy `isJsonValue`. Sparse holes (positions where `i in arr === false`) MUST be **rejected**; the earlier "treat as `null`" alternative is removed because it introduces silent shape change between transports and defeats the validate-before-serialize principle. Callers that need to transmit "this index is unset" MUST encode it explicitly (`null`, or a sentinel they define). Arrays MUST also be **dense and surface-only** — that is, no own enumerable or non-enumerable string keys other than the dense indices `0..length-1`, no own symbol keys, no `length` mutated away from the actual element count. Code like `const arr = [1, 2]; arr.foo = "bar";` is **non-conformant** because `JSON.stringify` silently drops `foo` — the same silent-mutation failure mode that drove the symbol-key rule. Implementations **MUST NOT** opt out of this rule; the silent-loss surface is too easy to introduce by accident and the wire's interop guarantees depend on every conformant impl rejecting it. Arrays MUST have exactly the realm's `Array.prototype` as their prototype — an `Array` subclass instance is a class instance, and a substituted prototype could supply a `toJSON` that `JSON.stringify` would call.
   - Plain objects (after the prototype check above): MUST NOT have own **non-enumerable** string-keyed properties. `Object.defineProperty(obj, "hidden", { value: 123, enumerable: false })` is non-conformant for the same reason — `JSON.stringify` silently drops the key, the wire loses the field, and the consumer's value-cache diverges from the producer's intent without any error. Implementations **MUST NOT** opt out of this rule, for the same reason as above. (The symbol-key opt-out below is the only ecosystem-compatibility carve-out; it exists because `Symbol(react.element)`-style tagging is widespread enough that strict rejection breaks practical inputs. The array and non-enumerable cases have no comparable widespread idiom to accommodate.)
   - Cyclic references: traversal MUST detect a cycle (typically via a `WeakSet` of seen objects) and reject the value; otherwise the validator stack-overflows on adversarial input.

   **Resource limits during validation (DoS hardening).** Cycle detection prevents one specific adversarial input (a self-referential graph). It does NOT prevent a *non-cyclic* but pathologically large or deep `JsonValue` from consuming unbounded CPU and memory during traversal — a 50 MB JSON document, a 100k-deep nested object, or a million-element flat array are all valid `JsonValue` shapes by the type definition above, and a naive validator will faithfully walk every node. On an untrusted transport, that becomes a cheap CPU / memory DoS vector against the validator itself, before the value ever reaches the application. Implementations exposed across an untrusted trust boundary SHOULD enforce, **before or during** `JsonValue` validation, configurable upper bounds on at least:
   - **Maximum serialized byte length** of the inbound envelope (typical default: 1 MiB; enforced at the transport-frame level before parsing so the JSON parser itself is bounded).
   - **Maximum object / array nesting depth** (typical default: 64; checked as the traversal descends so a deep adversarial payload is rejected without walking to the leaf).
   - **Maximum array length** for any single array node (typical default: 10 000; sized to the application's largest legitimate array).
   - **Maximum own-property count** for any single object node (typical default: 1 000).
   - **Maximum total node count** across the whole value (typical default: 100 000; protects against wide-but-shallow shapes that pass each per-node limit individually).

   Each limit's exceeded case MUST be reported through the same path-aware error channel described under "Error reporting" below, so operators can distinguish "value was malformed" from "value exceeded resource limit". Trusted in-process or vetted-peer transports MAY raise the limits or disable them entirely; the SHOULD applies to the untrusted-boundary case. (The limits live at the validation layer, not at the protocol envelope layer, because the envelope shape itself — `set` / `cmd` / `update` / `sync` / `return` / `throw` — is bounded by construction; the unbounded surface is the `JsonValue` payload that those envelopes carry.) Of these, the reference implementation in `@wc-bindable/remote` enforces, by default, a nesting-depth limit (256) on the values it sends and on the values it receives, and reports the limit as a resource limit, distinct from a non-`JsonValue`. On the way out a deeper value risks exceeding the serializer's stack. On the way in it would hand the application a value that `JSON.stringify` and `structuredClone` refuse, which a peer could otherwise deliver at will. A received value past the limit is treated as any value that fails validation. The limit is not negotiated, and both sides default to the same number: what a default sender accepts, a default receiver accepts, and a deployment that raises the limit on one side raises it on the other. The other limits are not enforced by default, for backward compatibility with existing local-binding use; deployments crossing an untrusted boundary are expected to configure inbound limits at the transport adapter layer alongside the auth / rate-limit guardrails listed in [§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks).

   **Error reporting.** When `isJsonValue(v)` returns false, the validator SHOULD surface a **path-aware** error that names the failing sub-location, so the caller can diagnose the issue without re-walking the input by hand. The recommended format is a JSONPath-style expression rooted at `$`, with `.<key>` for object keys and `[<n>]` for array indices, plus the offending type. Examples:

   ```
   $.items[3].createdAt is Date, expected JsonValue
   $.config.timeout is NaN (non-finite numbers are not JsonValue)
   $ is cyclic at $.parent.child[0].parent
   $.payload[Symbol(meta)] is symbol-keyed (rejected; opt-in compatibility required)
   ```

   Implementations MAY use a different path syntax as long as the offending location can be located in the original input from the error message alone. Plain "value is not JsonValue" without a path is permitted but discouraged — it forces the caller into bisect-style debugging on large objects.

   **Handling of non-`JsonValue` values is normative — on both sides of the wire:**

   *Producer-side (server → client traffic):*

   - For an `update` / `sync` payload, the producer MUST emit a logger warning naming the affected property and MUST drop the value: an `update` is not sent, and in a `sync` response the name is omitted from `values` **and listed in `getterFailures`** ([§ `getterFailures` semantics](#getterfailures-semantics)), so the consumer keeps its last value ([§ Cache validity across transport lifecycle](#cache-validity-across-transport-lifecycle)).
   - For a `setWithAck` / `invoke` reply (`return` envelope), the producer MUST instead emit a `throw` envelope referencing the same `id`, so the pending consumer promise rejects with a typed error rather than hanging or resolving with corrupted data. The `throw` is sent in place of the `return`, never after it, so it is the one reply to that `id`. The duplicate-`id` rule ([§ Message types — client → server](#message-types--client--server)) is about a second inbound message that carries a pending `id`, and is not involved.
   - The producer MUST NOT substitute a sentinel like `null` for a failed serialization. Silent value mutation breaks the consumer's value-cache and the `bind()` `onUpdate` contract.

   *Consumer-side (client → server traffic):*

   - The consumer-side proxy MUST validate `set.value` and `cmd.args` against `JsonValue` **before** handing the message to the transport. The same deep-validation rule applies; `JSON.stringify`-and-catch alone is non-conformant for the reasons given above.
   - For `setWithAck` and `invoke`, a validation failure MUST cause the returned promise to reject locally with a typed error. No wire message is sent.
   - For fire-and-forget `set` (no `id`), a validation failure MUST cause `set()` to throw synchronously. The proxy MUST NOT silently drop a non-serializable input — the caller has no other channel to learn about it.
   - The consumer-side proxy MUST send `cmd.args` containing exactly the arguments passed to `invoke`, in order.

   *Producer-side (client → server traffic):*

   - The producer-side shell MUST validate inbound `set.value` and every element of `cmd.args` as `JsonValue` before touching the Core — for `cmd`, before looking up the method. A failure is a locally-synthesized `WC_BINDABLE_INVALID_JSON_VALUE` error ([§ Error envelope](#error-envelope)), reported like the malformed inbound messages below: a `throw` against a well-formed `id`; log and drop otherwise.
   - **A `set` without `value` is malformed.** `value` is required. A producer MUST NOT apply a `set` whose `value` is absent — or, on a transport that does not serialize, present and `undefined` — as an assignment of `undefined` or of anything else. It handles the envelope as malformed: a `WC_BINDABLE_PROTOCOL_ERROR` `throw` against a well-formed `id`; log and drop otherwise. A conformant consumer-side proxy never sends one.

   *Producer-side handling of malformed inbound messages:*

   - The producer MUST reject any inbound message that fails JSON-shape validation (`set` without a string `name`; `cmd` without a string `name`, without a string `id`, or with `args` that is not an array; type-mismatched required keys MUST be rejected). Unknown extra keys on the envelope are governed by the separate wire-envelope rule below (§ Wire envelope unknown-fields rule), not by core's declaration-level unknown-fields rule — the two rules live at different layers and MUST be reasoned about independently.
   - For an inbound `setWithAck` / `cmd` that has an `id` but is otherwise malformed, the producer MUST emit a `throw` envelope referencing that `id` whose `error.code === "WC_BINDABLE_PROTOCOL_ERROR"` (the wire-shape violation is a locally-synthesized protocol error per [§ Error envelope](#error-envelope) — `code` MUST per the emission-site-A rule), so the consumer's pending promise rejects with a coded protocol error rather than hanging.
   - For an inbound fire-and-forget `set` that is malformed (no `id`), the producer cannot reply. It MUST log a warning and drop the message. This is the documented gap of the fire-and-forget channel.
   - The producer MUST NOT touch the Core (no setter invocation, no command call) until validation succeeds. Validation is the first step on the producer side.
   - **Something that is not an envelope.** If a transport hands the producer a value that is not an object (`null`, a string, a number), the producer MUST drop it with a warn-log and MUST NOT throw out of its message handler. This is a transport defect — the boundary `JSON.parse` step yields an object for every defined message — and it is the counterpart of the consumer-side rule for a non-object in [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling).
   - **Unrecognized `type` discriminator.** A well-formed JSON envelope whose `type` value does not match any defined client → server message shape for this spec revision MUST be **dropped with a warn-log** naming the unrecognized `type`. The producer MUST NOT close the transport on this case and MUST NOT emit a `throw` envelope (the unknown shape does not carry a meaningful `id` to echo back even if one is present, because the receiver cannot prove the field has the same semantics under the unknown `type` it does under known types). This is the symmetric counterpart to the consumer-side rule in [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) (the "Envelope whose `type` discriminator is unrecognized" row) and is what keeps the addition of new envelope types a **forward-compatible additive** change across spec revisions rather than a breaking one — see [§ Wire format versioning](#wire-format-versioning).
4. **FIFO ordering on a single (consumer, producer) channel.** The transport MUST preserve the order in which the proxy called `send()`. WebSocket-per-connection and `MessagePort`-per-port satisfy this; `BroadcastChannel` and fan-in / fan-out transports do not in general.
5. **Per-channel single-shell semantics.** A given producer-side shell MUST serve exactly one consumer proxy at a time. Multiplexing N consumers onto one shell is out of scope; spawn N shells (one per channel) instead.

### Message types — client → server

```
{ "type": "sync" }
{ "type": "set", "name": string, "value": JsonValue }
{ "type": "set", "name": string, "value": JsonValue, "id": string }   // setWithAck
{ "type": "cmd", "name": string, "id": string, "args": JsonValue[] }  // invoke
```

- `set` without an `id` is fire-and-forget (Extension 1 `set`); with an `id` it requires an acknowledgement (Extension 1 `setWithAck`).
- `cmd.id` is a client-allocated identifier (e.g. UUID v4). The producer MUST echo it back in the `return` / `throw` envelope. The following constraints are normative:
  - `id` **MUST** be a non-empty string **of at most 256 UTF-16 code units**. A consumer MUST NOT allocate a longer one. A producer keeps the `id` of every call it has not answered, so an `id` without a bound is memory without a bound for each of them; a producer MAY therefore treat a longer `id` as malformed, and the reference producer does. An empty string, a non-string, or any other falsy value is malformed and the producer MUST treat it as it would any other malformed inbound message (see § Design invariants invariant 3 → "Producer-side handling of malformed inbound messages"): if any well-formed `id`-bearing message is reachable from the malformed input the producer MUST `throw` against it, otherwise log + drop. **An empty-string `id` does not count as "well-formed `id`-bearing" — the producer cannot rely on echoing it back to disambiguate** (a `return`/`throw` with `id: ""` from a conformant producer is unreachable for any conformant consumer, since the consumer never allocates `""`), so the conformant action against `id: ""` is log + drop.
  - The consumer-side proxy **MUST** allocate `id`s that do not collide with any pending entry in its `id → pending` table at allocation time. UUID v4 satisfies this trivially; hand-rolled allocators (counters, hash-of-args) MUST check the table before assigning. On a local collision the proxy MUST regenerate (or reject the call as a programmer error) — sending two `cmd` / `set` messages with the same `id` is non-conformant.
  - On the producer side, if an inbound `cmd` or id-bearing `set` carries an `id` that matches an entry the producer has not yet settled (return/throw not yet emitted), the producer **MUST NOT execute the later message** (no setter invocation, no command call). Because the response `id` would be ambiguous — a `return` / `throw` carrying that `id` is, on the wire, indistinguishable from the reply to the first pending entry, and a conformant consumer would settle the *original* call against it — the producer **MUST NOT emit a `return` or `throw` envelope carrying the duplicate `id` as the response to the later message**. Two conformant responses are defined, and the constraint on the original pending entry differs by route:

    - **Log + drop path (default; SHOULD prefer this for accidental-duplicate resilience).** The producer logs a warning naming the duplicate `id` and drops the later message. The original pending entry **MUST NOT** be canceled, rejected, or otherwise settled by this code path — it continues to its natural settlement (the producer-side handler still runs the original `cmd` / `set` to completion and emits its `return` / `throw` when done). The consumer's late-arrived duplicate-`id` call has no producer-side reply and will eventually settle via its consumer-side AckOptions timeout / abort.
    - **TerminalFailure path (MAY, for strict deployments treating duplicate-`id` as a protocol violation).** The producer transitions the channel to TerminalFailure with a synthetic `WC_BINDABLE_DUPLICATE_ID`-coded reason and tears down the transport. As part of standard channel teardown the producer MAY reject every outstanding pending entry — including the original entry whose `id` was duplicated — typically by surfacing a local synthetic error to producer-side observers; this is part of teardown, not a per-duplicate response. The producer **SHOULD NOT** emit a final wire `throw` envelope carrying the duplicate `id` (or the original `id`) merely to surface the duplicate-detection reason — local synthetic rejection plus the transport `onClose` is the cleaner channel-failure signal, and a final wire `throw` settles the consumer-side pending against an `id` whose semantic owner is now ambiguous. A producer that genuinely wants to surface the diagnostic over the wire MAY emit a final `throw` against the *original* pending `id` *only if* it explicitly accepts that this intentionally settles the original pending call as part of TerminalFailure; in every other case the local-synthetic + `onClose` path is preferred.

    A duplicate `id` after the first one has been settled (i.e. `return`/`throw` already emitted for that `id`) is governed by the consumer-side late-envelope rules in § AckOptions, not by this producer-side check — by the time the duplicate arrives, the producer's `id → pending` table no longer carries the original entry, so the duplicate just looks like a normal new call.
  - Lifetime scope: the constraints above protect the *pending window*. Once a `return`/`throw` has been emitted and the consumer's pending entry is settled, an implementation MAY reuse the `id` for a fresh call (UUID v4 makes this moot in practice; hand-rolled counter-style allocators rely on it for bounded-memory operation). Reuse before the producer's reply has been observed is the case the rules above forbid.
- `{ type: "sync" }` carries no `id`. **At most one `sync` request MAY be outstanding per channel at a time.** The consumer-side proxy MUST NOT issue a new `sync` until the previous one has either received its `sync` response or the channel has been torn down. The producer MAY conflate back-to-back `sync` requests it has not yet answered into a single response. If a future revision needs concurrent `sync` requests (e.g. cross-shell snapshots on a multiplexed transport), introduce a new message type with an explicit `id` rather than overloading this one. **Consumer-side `sync` response timeout.** A consumer-side proxy MUST apply a wall-clock deadline to the outstanding `sync` request — if the producer's `sync` response has not arrived within `syncTimeoutMs` (**30 000 ms** unless the deployment configures another value) the proxy MUST treat the situation as a wire-protocol failure: every queued pending entry MUST reject in caller order with `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`, the proxy MUST transition to TerminalFailure, and the transport MUST be signaled to dispose. Without this rule a producer that never answers leaves the consumer in PreSync indefinitely with no `error.code`-bearing settlement reachable. For the same reason the deadline cannot be configured away: an implementation that exposes `syncTimeoutMs` MUST reject a value that is not a positive finite number (`0`, a negative number, `NaN`, `Infinity`, a non-number) when the proxy is constructed, rather than read it as "no deadline" — unlike `AckOptions.timeoutMs`, where `0` disables a per-call timeout that this deadline still backs up. The deadline is per `sync` request: it starts when the request is issued on a transport, including one attached by `reconnect()`, and is cancelled by the `sync` response, by `dispose()`, and by a terminal transport failure. Implementations MAY surface a more-specific sync-timeout code **alongside** `WC_BINDABLE_PROTOCOL_ERROR` for diagnostic purposes, but per the [§ Error envelope](#error-envelope) `WC_BINDABLE_` reservation rule the additional code MUST be implementation-namespaced (e.g. `MYIMPL_SYNC_TIMEOUT`); the protocol-registry code that consumers pattern-match against remains `WC_BINDABLE_PROTOCOL_ERROR`.

#### Wire framing and encoding

The wire format is JSON-only ([§ Design invariants](#design-invariants) invariant 3) but two layers below the JSON document — character encoding and frame boundary — were left implicit in earlier revisions and are now pinned normatively so two independent implementations agree on the byte-level view of the same envelope.

1. **Character encoding — UTF-8, no BOM.** Every wire envelope MUST be encoded as UTF-8 ([RFC 8259 § 8.1](https://datatracker.ietf.org/doc/html/rfc8259#section-8.1) is the JSON inheritance; this rule pins it explicitly for this protocol). UTF-16 and UTF-32 representations of the JSON document are non-conformant on this wire, even though RFC 8259 permits them at the JSON layer — the wc-bindable wire format constrains the JSON family to UTF-8 only so transport adapters do not have to negotiate encoding per frame. A producer or consumer MUST NOT emit a byte-order mark (BOM, `U+FEFF` encoded as `EF BB BF` in UTF-8) at the start of an envelope. A receiver MUST reject any envelope whose first bytes are `EF BB BF` as malformed (per the same path as any other JSON-parse failure on the envelope — log + drop for `update`, terminal for `sync`, per-entry reject for `return` / `throw`). Receivers SHOULD treat the BOM check as part of the boundary `JSON.parse` step (invariant 2 of [§ Transport adapter contract](#transport-adapter-contract)).

2. **Frame boundary — one envelope per logical delivery.** Every accepted `transport.send(message)` MUST result in **exactly one** wire-level delivery unit on the peer's `onMessage` (Transport adapter contract invariant 6's "1:1 mapping between `send()` and `onMessage`" is the consequence; this rule pins the underlying wire constraint). A conformant transport MUST NOT concatenate two envelopes into a single delivery unit (no `\n`-delimited JSON, no length-prefix multiplexing of multiple envelopes per frame) and MUST NOT split a single envelope across two delivery units (no chunked-JSON streaming where the receiver has to reassemble). WebSocket text frames and `MessagePort.postMessage` satisfy this natively (one frame / message = one envelope). Transports built on a stream-oriented medium (raw TCP, a custom byte channel) MUST add their own framing layer (length prefix, delimiter, etc.) so each delivered unit holds exactly one envelope; that framing is **transport-private metadata** in the same sense as the de-duplication metadata covered by [§ Transport adapter contract](#transport-adapter-contract) invariant 7 — it MUST live outside the wc-bindable protocol envelope and MUST be stripped before invoking `onMessage`.

3. **Maximum envelope byte length — MUST default 1 MiB.** Every conformant proxy / shell MUST enforce a maximum **decoded envelope byte length** of **1 048 576 bytes (1 MiB)** by default at the transport-frame layer before JSON parsing. Inbound envelopes exceeding the configured limit MUST be rejected as malformed via the same path as any other JSON-parse failure (terminal for `sync`, log + drop for `update`, per-entry reject for `return` / `throw`, log + drop for fire-and-forget `set`). The limit is **configurable per implementation** — a deployment MAY raise it (`maxFrameBytes: 4 * 1024 * 1024`) for a legitimate large-payload application, or lower it (`maxFrameBytes: 64 * 1024`) for tighter untrusted-peer hardening — but the implementation MUST expose the configuration and document the default. The previous SHOULD-with-parenthetical-default formulation in [§ Remote Security Profile for untrusted networks](#remote-security-profile-for-untrusted-networks) and [§ Design invariants](#design-invariants) invariant 3 → "Resource limits during validation" is upgraded to a MUST here so a third-party producer can confidently size its inbound buffer to 1 MiB without coordinating with the deployment. A producer / shell MAY refuse to start serving a transport that cannot enforce the limit at the frame layer (e.g. a custom transport that hands the proxy the parsed object directly with no byte-length signal) and is conformant in doing so; documenting the refusal in the public surface is recommended.

   The DoS-hardening limits beyond byte length — `maxDepth`, `maxArrayLength`, `maxObjectProperties`, `maxTotalNodes` — remain SHOULD-level guidance at [§ Design invariants](#design-invariants) invariant 3, because their right values depend on application payload shape more than on protocol shape; only the byte-length limit is promoted to MUST because it bounds the JSON parser itself before any application-shape consideration applies.

#### Wire envelope unknown-fields rule

Wire envelopes (client → server **and** server → client) MAY contain unknown top-level fields. Receivers MUST ignore unknown fields after validating `type` and all required fields for the matched message shape. Unknown fields MUST NOT change the semantics of the known fields. This rule:

- is **wire-format-scoped** — it does not depend on, and is not the same as, core's "ignore unknown fields" rule on the `wcBindable` declaration schema (SPEC.md § Schema). The two rules govern different layers (network envelope vs. JavaScript declaration object) and may evolve independently in future spec revisions;
- applies uniformly to every envelope shape defined in § Message types — client → server / server → client (`sync`, `set`, `cmd`, `update`, `return`, `throw`), as well as to **schema-owned nested metadata objects** inside them (`error`, `capabilities`, `declarationFingerprint`). This rule does **NOT** apply to application payload objects carried in `values`, `update.value`, `return.value`, `set.value`, or `cmd.args[i]` — those are `JsonValue` payloads owned by application code, and their keys are user data, not envelope fields. A validator that strips "unknown" keys from a payload object would corrupt the application's data; payload-shape constraints live under § Design invariants invariant 3 (`JsonValue` validation), not under this rule;
- is the forward-compatibility hinge that lets a future spec revision add an optional field (e.g. a new capability bit, a new diagnostic key) without breaking older peers — they keep parsing the known fields and silently drop the new one.

A receiver that rejects on unknown fields (or, equivalently, fails validation when an unknown key is present) is non-conformant. A receiver that *processes* an unknown field — assigning it semantic meaning, mutating state based on it, echoing it back into a different envelope — is also non-conformant: ignore means ignore.

#### Wire format versioning

The wire format does NOT carry its own `wireProtocol` / `wireVersion` discriminator. Three existing mechanisms together provide the same forward- and backward-compatibility guarantees a dedicated wire-version field would, without adding a new field every conformant envelope has to carry:

1. **Additive wire changes** (a new optional capability bit, a new optional metadata field on `sync` / `update` / `return` / `throw`, a new optional sibling on `error`) — covered by § Wire envelope unknown-fields rule above. A current consumer ignores the new field; a future producer sends it. No version negotiation is required.
2. **Capability bits** in `sync.capabilities` (`setAck`, `undefinedProperties`, `getterFailures`, and any successor) — the canonical way for a producer to advertise that it understands a specific extension. New optional behaviors that need consumer-side branching get a new capability bit rather than a version bump. The three bits listed here are no longer optional: they form the wire baseline ([§ Wire baseline](#wire-baseline)), and a consumer refuses a `sync` response without them. A bit added later is optional, and its absence means the producer does not implement that behavior.
3. **New envelope `type` values** (e.g. a future `{ "type": "ping" }`, `{ "type": "capabilityRequest" }`) — **safely additive** when both peers honor the symmetric "drop + warn-log on unrecognized `type`" rules: the consumer-side rule lives in [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) (the "Envelope whose `type` discriminator is unrecognized" row) and the producer-side rule is the "Unrecognized `type` discriminator" bullet in [§ Design invariants](#design-invariants) invariant 3 → producer-side handling. Because conformant receivers MUST silently drop a `type` they do not recognize, a future spec revision MAY introduce a new top-level `type` without breaking older peers. A new `type` whose semantics REQUIRE the receiver to take some specific action (i.e. silently dropping it would visibly change the sender's state machine, or leave the conversation in an unrecoverable state) is by that very property NOT eligible for this path and is breaking — see item 4. New types whose effect is opt-in (the sender only emits them after observing a paired capability bit, per item 2) keep both peers safe by construction.
4. **Breaking wire changes** — handled by allocating a new top-level core `protocol` identifier per [SPEC.md § Versioning](SPEC.md#versioning). A wire-format break (e.g. changing an existing `type` discriminator's meaning, changing the semantics of `id`-bearing messages, dropping a previously-required field, or — per item 3 above — introducing a new `type` whose absence-of-handling on the receiver is itself a contract violation) is necessarily a breaking change to the core protocol the wire serializes — a consumer parsing a v1 declaration but receiving v2-shaped envelopes has no path back to consistency. The producer therefore advertises the new format by declaring a different `protocol` identifier (e.g. `"wc-bindable-2"`); a v1 consumer's discovery / fingerprint comparison rejects the producer at handshake time before the wire-format mismatch can cause silent corruption. The declaration's `protocol` field is propagated onto the wire indirectly via `declarationFingerprint` (the consumer compares its locally-computed fingerprint against the producer's), so the breaking-change signal reaches both sides on the first `sync` response.

Implementations MUST NOT introduce a wire-version field of their own (`wireProtocol`, `wireVersion`, `schemaVersion`, etc.) inside conformant envelopes — doing so would silently shadow this rule and let two implementations disagree on which discriminator is authoritative. Future spec revisions MAY add such a field if a breaking wire change ever needs it to coexist with the protocol-identifier mechanism above; until then, the absence of the field is the spec contract.

> **Why no `wireVersion` today?** A common review observation is that the wire envelope "lacks a wire version" and that adding one would harden against breaking wire changes. The reasoning above is why this spec deliberately does not. The `protocol` identifier already pins the meaning of every envelope shape — a future wire break gets a new identifier, not a version bump on the same one. Layering a second versioning axis on top of the existing one would create the ambiguity it is trying to prevent: which axis wins when they disagree?

#### Wire baseline

The wire carries no version of its own (see above), so the oldest peer an implementation supports is stated here, in terms of what that peer puts on the wire.

**Baseline.** A conforming producer's `sync` response MUST carry:

- `capabilities.setAck`, `capabilities.undefinedProperties` and `capabilities.getterFailures`, each `true`; and
- a `declarationFingerprint` with all five of its fields ([§ Declaration fingerprint](#declaration-fingerprint)).

A conforming consumer's `set` MUST carry `value`.

**A consumer MUST refuse a `sync` response that lacks the baseline.** Such a response is a malformed `sync` ([§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling)): every queued entry rejects in caller order with `WC_BINDABLE_PROTOCOL_ERROR`, the proxy enters TerminalFailure, and the transport is disposed. A consumer MUST NOT keep working against such a producer with reduced semantics — rejecting only `setWithAck`, or guessing that a property omitted from `values` is `undefined`. The reduction is silent and the guess is lossy; refusing fails once, at the handshake, with one code. **A producer MUST treat a `set` without `value` as malformed** ([§ Design invariants](#design-invariants) invariant 3).

**The baseline is a floor, not a closed list.** A capability or a field that a later revision adds is optional and additive under the [unknown-fields rule](#wire-envelope-unknown-fields-rule). A consumer MUST ignore a capability it does not know, and MUST NOT require one this section does not list.

> **Compatibility of the reference implementation (informative).** From 0.12, `@wc-bindable/remote` interoperates with peers on **0.10.0 or later**. 0.10 is the first release whose peers need no special handling, and 0.11 did not change the wire.
>
> | Peer | What happens |
> |---|---|
> | Producer or consumer on 0.10 or later | Full interoperation. |
> | Producer on 0.7.1 to 0.9 | The handshake succeeds, since these releases send the baseline, but the producer is outside the guarantee: it sends a thrown non-`Error` value as it was, which a current consumer rejects as a malformed `throw`. |
> | Producer on 0.4.0 to 0.7.0 | Refused at the handshake. These releases send neither the fingerprint nor the `undefinedProperties` and `getterFailures` capabilities. |
> | Consumer on 0.9 or older | Outside the guarantee: it sends a `set` without `value` for `set(name, undefined)`, which a current producer treats as malformed. Everything else it sends is well-formed. |
>
> The wire has no version, so a producer on 0.7.1 to 0.9 cannot be told apart from one on 0.10 at the handshake, and a producer cannot tell which release a consumer is on at all.


#### Vendor-private extensions

The wire-envelope unknown-fields rule (§ Wire envelope unknown-fields rule) reserves the unknown-field space and any future unrecognized `type` value for **future spec revisions**, not for vendor-private or implementation-specific metadata. A receiver that silently ignores a vendor-private top-level field (e.g. `x-myimpl-trace-id`, `__private`, `vendor.metadata`) today is correct by the rule; but a future spec revision that defines the same field name with a normative meaning would then quietly collide with the vendor's interpretation, with no spec-level signal that the collision happened. Both peers would suddenly mean different things by the same key.

Conformant implementations therefore MUST NOT carry vendor-private or implementation-specific data inside conformant envelopes (neither as unknown sibling fields nor as squatted new `type` values). The places such data MAY live are:

1. **Below the protocol — transport-private framing.** WebSocket subprotocol names, HTTP headers on the upgrade request, custom-transport metadata fields that wrap the conformant envelope from the outside. The conformant envelope sits inside this framing untouched. The transport adapter (§ Transport adapter contract) is the conformant boundary; anything outside it is private to the deployment.
2. **Inside the application payload — namespaced fields in `JsonValue` payloads.** `set.value`, `cmd.args[i]`, `update.value`, `return.value`, and entries of `sync.values` are application-owned `JsonValue` payloads, and the unknown-fields rule does NOT apply to them (see § Wire envelope unknown-fields rule, second bullet). Vendor namespaces inside those payloads are entirely the application's choice; the protocol layer carries them opaquely.
3. **Standardize the field.** Propose it for inclusion in a future spec revision (typically as a new optional sibling on `sync` / `update` / `return` / `throw`, or as a new capability bit per item 2 of § Wire format versioning above). Once normatively defined, the field is no longer vendor-private and lives in the same forward-compat regime as every other spec-defined field.

Implementations that need de-duplication / tracing / observability metadata SHOULD use option 1 or 2; reserved-namespace squatting on conformant envelopes (option 0 — what this rule forbids) creates the collision risk this section exists to call out.

### Message types — server → client

```
// Initial sync response. `values` is { [name: string]: JsonValue }.
// `undefinedProperties` enumerates names whose current value is `undefined` —
// these are omitted from `values` because JSON cannot represent undefined.
// See "Undefined enumeration" below.
//
// `declarationFingerprint` lets the consumer detect a stale or mismatched
// local declaration before the mismatch surfaces as a per-message rejection.
// See "Declaration fingerprint" below.
{
  "type": "sync",
  "values": { [name: string]: JsonValue },
  "undefinedProperties"?: string[],
  "capabilities": {                    // the wire baseline; see "Wire baseline"
    "setAck": true,
    "undefinedProperties": true,
    "getterFailures": true
  },
  "getterFailures"?: string[],
  "declarationFingerprint": {          // the wire baseline; see "Wire baseline"
    "protocol": string,       // producer's protocol identifier (e.g. "wc-bindable")
    "version":  number,
    "properties": string[],   // sorted, deduplicated property names
    "inputs":     string[],   // sorted, deduplicated input names
    "commands":   string[]    // sorted, deduplicated command names
  }
}

// Subsequent per-property change forwarded by the shell.
// `value` is OPTIONAL by the same JSON-no-undefined rule as the return
// envelope: an absent `value` key represents a transition to `undefined`
// on the producer side. See "Update envelope value field" below.
{ "type": "update", "name": string, "value"?: JsonValue }

// Reply to a setWithAck or invoke with matching id.
// `value` is OPTIONAL. Its absence and its concrete shape have different
// meanings depending on which client message the `id` came from — see the
// "Return envelope value field" subsection below.
{ "type": "return", "id": string, "value"?: JsonValue }
{ "type": "throw",  "id": string, "error": { "name": string, "message": string, "code"?: string, "stack"?: string, "cause"?: JsonValue } }
```

- `update` is dispatched for every change event the producer-side shell observes, after applying the producer-side `getter`. The `name` MUST be one declared in the producer's `properties`: a shell observes the change events of the properties it declares and nothing else, so it has no other name to send. (§ Undeclared-name update handling below is for a name the producer declares and the consumer's local declaration lacks. It does not permit a producer to send a name it does not declare.)
- `return` / `throw` MUST reference an `id` issued by a prior client message. The producer MUST NOT emit more than one envelope, a `return` or a `throw`, for any given `id`. Implementations SHOULD reject unknown `id`s with a logger warning rather than throwing — late replies after an abort are normal.
- `capabilities` says what the producer implements. Its three capabilities are part of the wire baseline ([§ Wire baseline](#wire-baseline)): a producer MUST advertise each as `true`, and a consumer refuses a `sync` response that does not.
  - `setAck` — the producer honors `setWithAck` (an `id`-bearing `set`): the reply is sent only after the JS-level assignment has executed. `setWithAck` is a safety mechanism (it keeps a silent drop on a transient outage from corrupting a later `invoke`), so a producer without it leaves a documented hazard unguarded.
  - `undefinedProperties` — the producer lists in the `undefinedProperties` field every declared property whose value is `undefined` ([§ Undefined enumeration](#undefined-enumeration)), and sends an `update` without `value` for a later transition to `undefined` ([§ Update envelope value field](#update-envelope-value-field)). A producer MAY omit the field when the list would be empty; the capability stays `true`.
  - `getterFailures` — the producer lists in the `getterFailures` field every declared property it could not read or transmit when it built the snapshot ([§ `getterFailures` semantics](#getterfailures-semantics)). A producer MAY omit the field when the list would be empty.

  The three together let a consumer account for every declared property from one `sync` response: it is in `values`, in `undefinedProperties`, in `getterFailures`, or the producer does not have it. Without them a consumer could only guess, which is why they are not optional.

##### Pre-sync call state machine

The behavior of `setWithAck` / `setWithAckOptions` calls issued **between proxy construction and the arrival of the first `sync` response** is normative, because optimistic-send vs. queue-then-replay vs. immediate-reject produce wildly different interop bugs in the field. The contract is:

| Call site | Pre-sync behavior (before first `sync` response) |
|---|---|
| `setWithAck` / `setWithAckOptions` | **MUST queue.** Do NOT send the wire message yet — the producer's `sync` response has not been checked against the wire baseline, and nothing may be sent to a producer the consumer goes on to refuse. The returned `Promise` stays pending. |
| `invoke` / `invokeWithOptions` | MUST queue on the same queue, so per-caller FIFO is preserved across mixed `setWithAck` + `invoke` traffic. |
| `set` (fire-and-forget) | **SHOULD queue.** Per-caller FIFO across mixed `set` / `setWithAck` / `invoke` traffic is the default behavior — queueing keeps the wire-arrival order consistent with the caller's invocation order, so a later `invoke` can rely on every earlier `set` having reached the producer first. Implementations MAY send immediately as a documented **low-latency profile** — appropriate only when (a) the consumer never sequences a `setWithAck` / `invoke` after a `set` whose effect the dependent call relies on, and (b) the implementation accepts the resulting "queued `setWithAck` lands after immediate `set`" reorder window in exchange for lower latency on isolated `set` calls. A low-latency-profile implementation MUST document the choice in its public API surface so consumers can audit. The reference implementation queues (the default-conformant choice). The queue/no-queue choice is purely about ordering relative to other queued calls. **Both kinds of synchronous-throw validation listed for `set` in § Methods (the `set` row) MUST happen at the `set()` call site regardless of whether the message is then queued or sent immediately** — that is, both (a) `name ∈ inputs` membership and (b) JsonValue validation of `value`. The reason is symmetric: `set()` returns `void`, so the caller has no other channel to learn about a validation failure; if either check fails, `set()` MUST throw synchronously and the message MUST NOT be queued. Deferring either check to send time would silently swallow a programmer error a queueing implementation would otherwise reliably surface. |

On `sync` response arrival, the proxy MUST replay the queue **in caller order** (FIFO across all queued call sites — `setWithAck`, `setWithAckOptions`, `invoke`, `invokeWithOptions`, and `set` if it was queued):

- Each queued `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions`, and each queued fire-and-forget `set`, is serialized onto the wire in that order after `sync`-response processing completes.
- A `sync` response the consumer refuses — malformed, or lacking the wire baseline — replays nothing. Every queued entry rejects in caller order with `WC_BINDABLE_PROTOCOL_ERROR`, and no wire message is sent for any of them ([§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling)).
- The proxy MUST NOT issue any of the deferred wire messages until the `sync` response has been fully processed (wire baseline checked, fingerprint compared, initial-sync events dispatched). Doing so earlier risks the producer seeing an `invoke` whose semantics depend on an input the queued `setWithAck` was supposed to apply first, except inverted relative to the consumer's intended order.

On transport-terminal-failure (no `sync` response will ever arrive — `onClose` fired, send threw, etc.) before the queue drains: every pending entry on the queue MUST reject with the terminal-failure error, in caller order. Queue order is the only order observable to the caller, so settling out of order would corrupt user-level error-handling logic that expects "the first failed call is the first one I made".

**An entry keeps its place in caller order after it has left the queue.** The order above is not limited to entries that are still queued. When the `id → pending` table is drained later — by a terminal transport failure or by `dispose()` — an entry that was replayed from the queue rejects before every call made after it, including one that was sent directly. If the transport fails while the queue is being replayed (a `send` throws), the entries already sent and the entries still queued reject together, in caller order, and nothing further is sent, a queued fire-and-forget `set` included (CONFORMANCE.md vector 51). A call made while the queue is being replayed goes onto the wire after the entries still waiting.

The consumer-side proxy SHOULD expose its queue depth as a diagnostic; large pre-sync bursts on a slow handshake are a common cause of memory growth that is invisible from outside the proxy.

**Pre-sync queue depth bound (MUST).** Every conformant consumer-side proxy MUST enforce a configurable upper bound on the pre-sync queue depth — the count of `set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` entries waiting for the `sync` response. The bound is **1 024 entries** unless the deployment configures another. When a call would push the queue past the bound, the proxy MUST reject the new call (or, for fire-and-forget `set`, throw synchronously) with `error.code === "WC_BINDABLE_PRE_SYNC_QUEUE_FULL"`; the in-queue entries MUST NOT be evicted. The bound is necessary because the pre-sync queue is a producer-controlled latency surface — a producer that never sends `sync` would let an unbounded `setWithAck` burst keep growing until the consumer process exhausts memory. The bound MAY be raised (`maxPreSyncQueue: 65_536`) by deployments that legitimately need deep optimistic queues; it MAY be lowered (`maxPreSyncQueue: 64`) for tighter untrusted-peer hardening. Implementations MUST register the `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` rejection in their public surface alongside `WC_BINDABLE_TIMEOUT` / `WC_BINDABLE_DISPOSED` so caller recovery branches can pattern-match the queue-full condition.

**Queue ordering is not transactional.** The FIFO replay rule above preserves *order*, not *dependency*. Concretely: if a queued `setWithAck` later rejects (because the assignment threw on the producer side, or timed out), every subsequent queued `invoke` / `setWithAck` / `set` MUST still be processed per its own rules — the queue's failure of one entry does NOT cancel later entries automatically. A pattern like:

```javascript
proxy.setWithAck("url", "/api/users");  // queued
proxy.invoke("fetch");                   // also queued, will run regardless of how the setWithAck settles
```

is unsafe if the `invoke` semantically depends on the `setWithAck` having been applied. The conformant pattern when an `invoke` depends on a prior input assignment is to `await` the assignment first:

```javascript
await proxy.setWithAck("url", "/api/users");  // throws if the assignment fails for any reason
const result = await proxy.invoke("fetch");   // only reached if the assignment succeeded
```

This rule applies symmetrically to the steady-state (post-sync) case — the pre-sync queue is just the most visible place the distinction matters, because that is where a single sync response can convert a queue of optimistic calls into a mixture of rejections and successes in one step. The protocol does NOT model transactional batches; consumers that need all-or-nothing semantics across multiple proxy calls MUST build that on top.

#### Proxy and pending-call lifecycle (state machine summary)

The observable transition rules in §§ [Methods](#methods), [Lifecycle methods](#lifecycle-methods), [AckOptions](#ackoptions), [Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2), and [Pre-sync call state machine](#pre-sync-call-state-machine) are **normative** — those linked sections are authoritative for what a conformant proxy must obey. The two tables below are a **non-normative index** of those rules: they collect the transitions into a single place so third-party implementers can cross-check "which state is my proxy / my pending entry in, and which transitions are legal." The state names here are descriptive only, not normatively pinned, so an implementation that uses different internal names is still conformant as long as the observable transitions match.

##### Remote proxy lifecycle

| State | Entry condition | Behavior in state | Permitted exits |
|---|---|---|---|
| **Constructed** | `createRemoteCoreProxy()` returned (or `RemoteCoreProxy` instance built); transport attached | Has not yet sent the initial `{ "type": "sync" }`; call methods accept input and apply the [Pre-sync call state machine](#pre-sync-call-state-machine) rules | → PreSync (proxy hands the initial `{ "type": "sync" }` to the transport) <br> → Disposed (consumer calls `dispose()`) |
| **PreSync** | Initial `{ "type": "sync" }` handed to transport | `setWithAck` / `invoke` MUST queue; `set` SHOULD queue (default profile per § Pre-sync call state machine — low-latency-profile implementations MAY send immediately); the producer's `sync` response has not been checked against the wire baseline yet; an inbound `update` is dropped (see "What a consumer does with a message outside its window" below) | → SyncProcessing (`sync` response received) <br> → TerminalFailure (transport terminal before the `sync` response, or no `sync` response within `syncTimeoutMs` — every pending entry rejects in caller order per § Pre-sync call state machine) <br> → Disposed (consumer calls `dispose()`) |
| **SyncProcessing** | `sync` response arrived | Applying `values` / `undefinedProperties` / `getterFailures` per the [consumer-side sync-response handler](#consumer-side-sync-response-handling--reference-pseudocode); dispatching initial-sync events; comparing fingerprint; NOT YET draining the queue (the replay rule REQUIRES sync-response processing to complete first); a call made now, from a `bind()` callback, is queued behind the entries already waiting | → Active (sync processed; queue replay begins and completes) <br> → TerminalFailure (the response is refused: malformed, without the wire baseline, or a `protocol` mismatch — every queued entry rejects in caller order with `WC_BINDABLE_PROTOCOL_ERROR`) <br> → Disposed |
| **Active** | Sync processed; queued calls (if any) drained in caller order | Steady state; new calls hit the wire directly; per-channel FIFO preserved by the transport contract | → TransientFailure (transient transport outage that the transport masks via its own reconnect / backoff) <br> → TerminalFailure (`onClose` fires, `send` synchronously throws, or any non-resumable transport error) <br> → Disposed |
| **TransientFailure** | Transport observed a recoverable outage masked by its own reconnect/backoff layer | `set` MUST NOT throw synchronously (this is the gap `setWithAck` exists to make detectable); `setWithAck` / `invoke` either remain pending until transport recovery OR eventually reject via their AckOptions timeout — both are conformant; the transport may lose a frame on its way to the producer, never one on its way to the consumer ([§ Transport adapter contract](#transport-adapter-contract) invariant 8) | → Active (transport recovers transparently) <br> → TerminalFailure (transport gives up; recovery deadline elapsed; explicit `onClose`) <br> → Disposed |
| **TerminalFailure** | Transport in terminal state per [§ Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2) | `set` MUST throw synchronously; `setWithAck` / `invoke` MUST reject with terminal-failure error; no further wire traffic is sent; every pending entry is settled | → Reconnecting (ONLY if `reconnect()` is implemented AND proxy not yet disposed AND existing transport is past-active) <br> → Disposed |
| **Reconnecting** | `reconnect(transport)` called with a fresh transport while proxy not disposed and previous transport had reached terminal | Fresh transport attached; proxy MUST send a new `{ "type": "sync" }`; pending-entry queue is empty (terminal-failure already drained it); a call made before the request has gone out is queued, as in Constructed | → PreSync (new initial sync issued) <br> → Disposed |
| **Disposed** | `dispose()` called from any non-Disposed state | `dispose()` is idempotent (safely re-callable as a no-op); `set` MUST throw, `setWithAck` / `invoke` MUST reject; **proxy MUST NOT accept a new transport** per [§ Lifecycle methods](#lifecycle-methods) | (terminal — the consumer must construct a new proxy to interact again) |

Notes:

- **Disposed is the only terminal state visible to the consumer.** TerminalFailure is potentially recoverable via `reconnect()` if the implementation supports it; implementations that omit `reconnect()` leave TerminalFailure → Disposed as the only exit.
- **Reconnecting is NOT reachable from Disposed** — `reconnect()` MUST throw synchronously if the proxy is already disposed.
- **Reconnecting is NOT reachable from Active or PreSync or SyncProcessing or TransientFailure when the transport is still healthy** — `reconnect()` MUST throw synchronously if the existing transport is still active. Re-attaching to a healthy connection is a programmer error per [§ Lifecycle methods](#lifecycle-methods).
- **Implementations MAY omit `reconnect()` entirely.** In that case Reconnecting is unreachable for that implementation, and the conformant equivalent for the consumer is `dispose()` followed by constructing a new proxy.
- **Three states last no longer than one step in the reference implementation.** `RemoteCoreProxy` sends the `sync` request from its constructor and from `reconnect()`, and processes a `sync` response synchronously. Nothing can therefore interleave with Constructed or Reconnecting, and only a call made from a `bind()` callback can interleave with SyncProcessing. An implementation that attaches a transport or processes a response asynchronously stays in these states for longer; the rows above say what holds then, and [formal/](formal/README.md) checks them as states of their own.

**What a consumer does with a message outside its window.** Two inbound messages are meaningful only in part of the lifecycle. Outside it they are dropped, and the channel, the cache and every pending entry are left as they were:

| Message | Dropped when | Log | Why |
|---|---|---|---|
| `sync` response | It answers no outstanding `sync` request: the consumer has already processed, or refused, the response to the request it sent on this transport | Warn | A consumer sends one `sync` request per transport. Reprocessing a second response would re-fire an initial-sync event for every property and replace a cache the consumer has committed. What the second response contains does not matter, so a malformed one is dropped too and does not end the channel. |
| `update` | It arrives before the `sync` response on this transport has been processed (the proxy is in PreSync) | None — it is not an error | A producer forwards a change that happens before it has read the `sync` request, and on an ordered channel that `update` arrives first. The snapshot is built afterwards and already carries the value. Applying the update would make the property present before the `sync` response (against the [`has` trap contract](#consumer-side-proxy-has-trap-contract)) and deliver the initial state twice; after a reconnect it would change the cache before the new snapshot does (against [§ Cache validity across transport lifecycle](#cache-validity-across-transport-lifecycle)). |

A `return` or `throw` is not in this table: it settles the pending entry its `id` names whenever it arrives, including before the `sync` response.

**`dispose()` and a transport close: whichever comes first decides.** Either can be the first to happen, and a transport may report its close from inside its own `dispose()`.

- If `dispose()` starts first, the proxy becomes Disposed: every pending and queued entry rejects in caller order with `WC_BINDABLE_DISPOSED`. A close reported afterwards — including one the transport reports while the proxy is disposing it — MUST be ignored.
- If the close comes first, the proxy enters TerminalFailure: every pending and queued entry rejects in caller order with `WC_BINDABLE_TERMINAL_FAILURE`. A later `dispose()` moves it to Disposed and settles nothing further.
- In both orders each entry settles exactly once, and the proxy releases the transport (calls its `dispose`, where it has one) exactly once.

##### Pending-call lifecycle (`setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions`)

A "pending entry" is the in-memory record corresponding to one acknowledged call awaiting settlement. Fire-and-forget `set` does NOT appear here because it has no acknowledgement and no pending entry — its only normative settle path is synchronous throw at the call site per § Methods.

| State | Entry condition | Behavior in state | Permitted exits |
|---|---|---|---|
| **Created** | Consumer invoked `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` | The call-site checks, in the order [§ Order of call-site checks](#order-of-call-site-checks) fixes: name, disposed, terminal, `JsonValue`, `AckOptions`, pre-aborted signal, capacity | → Queued (proxy is Constructed, Reconnecting, PreSync or SyncProcessing) <br> → Sent (proxy is Active or TransientFailure) <br> → Rejected (a call-site check failed) |
| **Queued** | Created AND proxy is Constructed / Reconnecting / PreSync / SyncProcessing | Holding caller's `Promise` pending; entry sits in the pre-sync queue; FIFO across all queued call sites per § Pre-sync call state machine | → Sent (the `sync` response arrived and was accepted; the entry keeps the deadline and the abort listener it was created with) <br> → Rejected (the `sync` response was refused as malformed or as lacking the wire baseline; OR the transport became terminal before the response; OR the proxy was disposed) <br> → Aborted (caller's `AbortSignal` fired before send) <br> → TimedOut (`timeoutMs` elapsed before send) |
| **Sent** | Message handed to `transport.send()` (either directly from Created in Active, or via queue replay) | Entry recorded in proxy's `id → pending` table; awaiting matching `return` / `throw` envelope | → Resolved (`return` envelope with matching `id` received) <br> → Rejected (`throw` envelope with matching `id`; transport terminal; inbound JsonValue validation failure) <br> → Aborted (caller's `AbortSignal` fired) <br> → TimedOut (`timeoutMs` elapsed) |
| **Resolved** | `return` envelope received | Consumer `Promise` resolved with the deserialized value (or `undefined` for `setWithAck`); entry removed from `id → pending` table | (terminal) |
| **Rejected** | `throw` envelope received, OR transport terminal, OR a call-site check failed, OR the `sync` response was refused, OR the proxy was disposed | Consumer `Promise` rejected with a JavaScript `Error` instance per [§ Error envelope](#error-envelope); entry removed from `id → pending` table | (terminal) |
| **Aborted** | `AbortSignal` fired before settlement (Queued or Sent) | Consumer `Promise` rejected with an `AbortError`-shaped error carrying `WC_BINDABLE_ABORTED`, the signal's `reason` (if any) as its `cause` — see [§ AckOptions](#ackoptions); entry removed; **no wire-level cancellation is sent** (abort is local-only per § AckOptions); if the message had already left the proxy, the producer continues processing it | (terminal) |
| **TimedOut** | `timeoutMs` elapsed since the call, before settlement (Queued or Sent) | Consumer `Promise` rejected with a `TimeoutError`-shaped error carrying `WC_BINDABLE_TIMEOUT`; entry removed; same wire posture as Aborted (no cancellation sent) | (terminal) |

Notes:

- **"Rejected" in this table is a `Promise`-rejection state, NOT a synchronous throw.** Per [§ Methods](#methods), `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` MUST surface every protocol-level failure (validation, terminal failure, a refused `sync` response, timeout, abort, inbound JsonValue failure) as a rejected `Promise` — synchronously detected failures return an *already-rejected* `Promise` per [§ AckOptions](#ackoptions), they do NOT throw. Reading this table as "Rejected → caller sees a synchronous throw" is incorrect for the four ack-bearing call methods. Fire-and-forget `set` does not appear in this lifecycle precisely because it has no `Promise` and uses synchronous throws for the analogous failures (see § Methods, the `set` row).
- **"Late envelope drop" is NOT a pending-call state.** A `return` / `throw` envelope arriving for an `id` whose pending entry has already reached a terminal state (Rejected / Aborted / TimedOut — Resolved cannot apply because the producer MUST emit only one of `return` / `throw` per `id`, so a second envelope for an already-resolved `id` is a producer bug) is a behavior of the proxy's `id → pending` table, not a state of the entry. The proxy MUST drop the envelope without re-settling the consumer `Promise` and SHOULD log at warn level. See [§ AckOptions](#ackoptions) for the timeout / abort late-envelope rule.
- **Aborted and TimedOut are observationally equivalent from the producer's perspective.** Both terminate the consumer-side `Promise` and drop the pending entry locally; neither emits a wire-level cancellation. The producer continues running the corresponding command or setter to completion and eventually emits a `return` / `throw` envelope that the consumer's late-envelope rule then silently drops.
- **Queue ordering is not transactional** (per § Pre-sync call state machine "Queue ordering is not transactional"). A queued entry transitioning to Rejected does NOT cancel later queued entries — each transitions per its own rules. The pending-call lifecycle of entry N is independent of entry N-1's terminal state, even when N depends on N-1 semantically.
- **The `id → pending` table is the integration point between the two state machines above.** Proxy lifecycle TerminalFailure / Disposed transitions drain the table by settling every entry as Rejected; pending-entry terminal transitions (Resolved / Rejected / Aborted / TimedOut) remove themselves from the table. An implementation MUST keep the two consistent — for example, draining the table on TerminalFailure MUST settle each entry in caller order, not in arbitrary `Map` iteration order, so the consumer's error-handling sees the same FIFO it issued.

##### Producer-side shell lifecycle

The producer-side shell has three states. It has no counterpart to the consumer's PreSync: it serves `set` and `cmd`, and forwards changes, from the moment it is constructed, whether or not a `sync` request has arrived.

| State | Entry condition | Inbound `sync` | Inbound `set` / `cmd` | A change event from the Core | Permitted exits |
|---|---|---|---|---|---|
| **Active** | The shell is constructed: subscribed to the Core's declared events, listening on the transport | Start building a snapshot → BuildingSyncSnapshot. Every request gets its own response; each response is a fresh snapshot | Validate, then apply (§ Design invariants invariant 3; the id rules of [§ Message types — client → server](#message-types--client--server)) | Send an `update` | → BuildingSyncSnapshot <br> → Disposed |
| **BuildingSyncSnapshot** | A `sync` request is being answered: the shell is reading the declared properties | MAY be answered by the response being built, since back-to-back `sync` requests may be conflated (§ Message types — client → server); the reference implementation does this. A shell that answers it separately MUST first finish the current response and its buffered updates | As in Active. A `return` / `throw` it produces is sent at once; it is not held back | **Buffer** the `update`. A getter with a side effect is what produces one here | → Active, once the response has been handed to the transport and the buffered updates sent after it, in the order they were produced <br> → Disposed |
| **Disposed** | `dispose()` was called, or the transport reported its close | Ignored | Ignored: the Core is not touched, and nothing is sent, not even a `throw` | Not observed: the shell has unsubscribed | (terminal) |

Rules that go with the table:

- **One snapshot at a time.** A shell MUST NOT start building a second snapshot inside the first. Doing so would end the buffering of the outer one early and put an `update` on the wire ahead of the `sync` response it belongs after.
- **Buffered updates follow the snapshot.** A consumer applies an `update` only after it has processed the `sync` response, and the snapshot is the baseline the update is relative to. So the shell MUST send the `sync` response before any `update` produced while it was building it, and MUST keep those updates in order. If the response cannot be handed to the transport, the shell MUST NOT send the buffered updates either; it returns to Active, and the next `sync` request is answered in full.
- **The table of unanswered ids** (§ Message types — client → server, the duplicate-id rule) is consulted in Active and BuildingSyncSnapshot. An id enters it when a command starts and leaves it when the reply is handed to the transport. In Disposed nothing consults it: an inbound message is ignored before its id is looked at.
- **A command that is still running when the shell is disposed** runs to completion on the Core, and the shell sends no reply when it settles. The consumer's entry for it is settled on the consumer side, by the transport's close or by a timeout.
- **`dispose()` is idempotent, and so is the transition.** The shell releases the transport (calls its `dispose`, where it has one) exactly once. A transport that reports its close from inside its own `dispose()` does not make the shell dispose twice.
- **Buffering is bounded in practice, not by this table.** A getter that keeps producing updates while the snapshot is built makes the buffer grow; an implementation SHOULD log when it passes a configurable threshold.

The reference `RemoteShellProxy` builds a snapshot synchronously, so BuildingSyncSnapshot can only be observed from inside a Core getter. An implementation that reads properties asynchronously stays in the state for longer, and the same rules apply.


#### Return envelope value field

`value` is OPTIONAL on a `return` envelope. Because the wire is JSON-only (no `undefined` representation, see § Design invariants), the producer cannot transmit a literal `undefined` as the value; the producer MUST encode the absence-of-value case by omitting the `value` key entirely. The interpretation differs by which client message the `id` came from:

- **`setWithAck` ack.** The `Promise` resolves with `void`, so there is no return value to transmit. The producer MUST omit the `value` field. Consumers MUST ignore any `value` that does appear on a setWithAck `return` (treat as a producer bug worth logging) and MUST resolve the pending promise with `undefined`. This rule is about a well-formed envelope. A `value` that fails `JsonValue` validation makes the `return` malformed whichever call it answers, and [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) applies instead: the pending entry is rejected, not resolved (CONFORMANCE.md vector 24).
- **`invoke` return.** The producer represents the method's return value as follows:
  - Synchronous or eventual return of `undefined` → omit `value`. Consumers MUST resolve the pending promise with `undefined`.
  - Synchronous or eventual return of `null` → set `value: null`. Consumers MUST resolve the pending promise with `null`. **`null` and `undefined` are wire-distinguishable** via key presence (omitted vs. present-with-`null`).
  - Any other JsonValue → set `value: <that JsonValue>`. Consumers MUST resolve the pending promise with the deserialized value.

The earlier "value: undefined" pseudocode in the end-to-end diagrams was a JS-level shorthand; on the wire it always serialized as a missing key (because `JSON.stringify` drops own properties whose value is `undefined`), and that omission is now the normative encoding.

#### Update envelope value field

The exact same key-presence rule applies to the `update` envelope: `value` is OPTIONAL, and an absent `value` represents the producer-side state transition to `undefined`. This is how a producer signals a **post-sync transition into `undefined`** — sync-time `undefined` lives in the snapshot's `undefinedProperties` list (because it concerns multiple properties at once), but per-property transitions during normal operation use the update envelope, and JSON's inability to carry `undefined` would otherwise leave producers no way to express the transition at all.

- The producer-side shell observes a change event for `name` and reads (or recomputes) the current value:
  - If the value is `undefined` → emit `{ "type": "update", "name": <name> }` (omit `value`).
  - If the value is `null` → emit `{ "type": "update", "name": <name>, "value": null }`. Like the return envelope, `null` and `undefined` are wire-distinguishable by key presence.
  - Otherwise → emit `{ "type": "update", "name": <name>, "value": <JsonValue> }` after `JsonValue` validation.
- The consumer-side proxy treats absent `value` as `undefined`: it updates its local cache to `undefined` and MUST surface the transition to `bind()` consumers as `onUpdate(name, undefined)` — **NOT** as `onUpdate(name, null)`. See § CustomEvent detail and undefined preservation below for why the obvious `new CustomEvent(eventName, { detail: undefined })` path does not satisfy this and what conformant mitigations look like.
- **Implementations MUST distinguish "the `value` key is absent" from "the `value` key is present and holds `undefined`" by checking key presence**, not by `msg.value === undefined`. The conformant primitive is `Object.hasOwn(msg, "value")` (or `Object.prototype.hasOwnProperty.call(msg, "value")` on older runtimes), applied to the parsed envelope object. The two checks are equivalent in practice on a wire that has just round-tripped through `JSON.parse` (JSON cannot emit `{"value": undefined}`, so `=== undefined` only fires on absence), but the equivalence is a property of the transport boundary's serialization step (§ Transport adapter contract invariant 2 — `JSON.stringify` on send, `JSON.parse` on receive), not of the wire shape itself. A future transport profile, an in-process test harness that hand-rolls envelopes, or a debugger that injects messages can all violate the equivalence; a `hasOwn`-based check stays correct regardless. The same rule applies symmetrically to the `return` envelope's `value` field (§ Return envelope value field).
- **An own `value` key that holds `undefined` carries the value `undefined`.** JSON cannot produce such an envelope; a hand-built one can. The key is present, so the consumer reads the value, and applies it as a transition to `undefined`, as it applies an absent key. It is not a malformed envelope (CONFORMANCE.md vector 25): the "present `value` that fails `JsonValue` validation" rows of [§ Consumer-side malformed message handling](#consumer-side-malformed-message-handling) are about a present value other than `undefined`. The same holds for a `return`: an own `value` that holds `undefined` resolves the call with `undefined`.
- The `undefinedProperties` capability, which every producer advertises ([§ Wire baseline](#wire-baseline)), covers this rule as well as the sync-time enumeration: a producer that sets it emits post-sync `undefined` transitions this way.

#### CustomEvent `detail` and undefined preservation

WebIDL coerces `undefined` to a dictionary member's default value, and the `CustomEventInit.detail` member defaults to `null`. As a consequence, in every conformant runtime (browsers, Node, Deno, Workers):

```javascript
new CustomEvent("x", { detail: undefined }).detail === null  // true, NOT undefined
```

This breaks the obvious "the proxy dispatches a per-property `CustomEvent` whose `detail` is the undefined value, and the default `e => e.detail` getter (Design invariants invariant 2) reads the right value" path: the dispatched event's `detail` is `null`, the default getter returns `null`, and the `bind()` consumer observes `onUpdate(name, null)` while the proxy's internal cache (read via `proxy.<name>`) reads `undefined`. The wire faithfully encoded the producer's `undefined` via key omission, but the last hop — the consumer-side `CustomEvent` boundary — silently re-coerced it to `null`, producing a cache-vs-listener divergence that the consumer has no way to repair.

**Normative consumer-side rule.** A consumer-side proxy MUST surface every undefined transition (both initial-sync via `undefinedProperties` per § Undefined enumeration and post-sync via the absent-`value` `update` rule above) to `bind()` callbacks as `value === undefined`. The proxy MUST NOT rely on `CustomEvent.detail` round-tripping `undefined`. Conformant mitigation choices include, but are not limited to:

- **Sentinel + custom getter.** Place a per-proxy private sentinel on `detail` for the undefined-bearing transition, and include a `getter` on the consumer-side property descriptor that unwraps the sentinel back to `undefined` (returning `e.detail` otherwise). This is the **only documented exception** to Design invariants invariant 2's "OMITS `getter` on every consumer-side property descriptor" rule — the carve-out exists solely to preserve `undefined` across the `CustomEvent` boundary; consumer-side getters MUST NOT be used for any other purpose. A variant keeps `detail` untouched and records, outside the event and keyed by the event object, that it carries `undefined`; the getter consults that record. A listener that reads `detail` directly then still sees `null`, as it would for any `CustomEvent`.
- **Direct listener invocation.** Bypass `CustomEvent` dispatch entirely for the undefined case and invoke the registered listener callbacks directly (the proxy already owns the listener registry through its own `addEventListener` implementation).
- **Any equivalent mechanism** that delivers `undefined` (not `null`) to the consumer-observed `onUpdate` for both the initial-sync and the post-sync transition paths, *and* keeps the proxy's internal cache and the listener-delivered value in agreement.

> **Reference implementation (informative).** `@wc-bindable/remote` uses the getter with an out-of-band record: every property descriptor of the proxy's declaration carries the same `getter`, which returns `undefined` for an event the proxy dispatched for an undefined transition and `event.detail` otherwise. `bind()` callbacks therefore receive `undefined` on all three paths — an `update` without `value`, a name in `undefinedProperties`, and the legacy revert of an omitted name — while a listener attached to the synthetic event directly reads `detail === null` for those events. Releases up to 0.11 dispatched the event without a getter, and `bind()` callbacks received `null`.

#### Consumer-side proxy `has` trap contract

Core's initial-sync rule (SPEC.md § Initial Value Synchronization) gates per-property delivery on `prop.name in target`. For a remote proxy the producer's value is not present locally until the `sync` response lands, so the consumer's `bind()` MUST skip initial sync on first call and receive the value via the post-`sync` dispatch path instead. This depends on the proxy returning `false` from the `in` check for un-synced names — a requirement that becomes load-bearing the moment the consumer-side proxy is built on a JS `Proxy` (the obvious implementation, since the reference impl uses it to resolve `proxy.<name>` reads from the internal cache).

**Normative rule.** A consumer-side proxy MUST satisfy the following `has`-trap contract **for every declared `properties` name `N`** (the rule does NOT extend to `inputs` / `commands` names — see the "Scope" note below):

- **Before the `sync` response has been processed:** `N in proxy === false`.
- **After the `sync` response has been processed:** `N in proxy === true` for `N` that appeared in `values` or `undefinedProperties`; `N in proxy === false` for `N` that the producer omitted from both (per § Undefined enumeration, this means "property not present on the producer" and core's `in`-operator gate MUST continue to skip it).
- **For names NOT in the declaration's `properties` at all:** behavior is unspecified by this contract — the proxy MAY return `true` (e.g. for inherited `EventTarget` method names) or `false`. Core's `bind()` only consults `in` for declared property names, so this does not affect initial-sync correctness.
- **After a re-sync** (e.g. on reconnect): the same rules re-apply with respect to the new `sync` response.

**Scope: inputs and commands.** The `has`-trap contract applies to declared `properties` only. `inputs` and `commands` are not part of the initial-value synchronization gate — core's `bind()` never consults `N in proxy` for them, and `values` / `undefinedProperties` in the `sync` response are property-side snapshots that do not carry input/command names. For declared `inputs` / `commands` names, `N in proxy` is **implementation-defined**: an implementation MAY expose `proxy.<inputName>` / `proxy.<commandName>` facades (returning the current input value, or the callable command method) and report `true`, MAY hide them and report `false`, or MAY do anything in between, as long as the consequence does not leak into a `bind()`-observed behavior change. Callers wanting to know whether an `inputName` or `commandName` is declared should read `proxy.constructor.wcBindable` and inspect the declaration directly, not probe with `in`.

Without this rule, a JS-Proxy-based consumer that lets `has` fall through to the underlying object would let `bind()` fire a spurious *early* `onUpdate(name, value)` reading whatever the pre-sync state happens to be (typically `undefined`), and then fire *again* when the per-property `CustomEvent` arrives after `sync` — producing two initial deliveries for the same property and breaking the "exactly one initial sync per property at bind time" guarantee that the rest of the spec rests on.

The reference `RemoteCoreProxy` implementation satisfies this by tracking a per-property "has been synced" flag in its cache and returning `false` from its `has` trap until the flag is set; third-party implementations MAY choose any equivalent mechanism (separate `Set` of known names, sentinel values, etc.) as long as the observable `in` behavior matches the rule above.

#### Cache validity across transport lifecycle

The `has`-trap contract above governs the **steady-state** answer to "is `N` synced?" but does not on its own pin what happens to the proxy's per-property value cache (the storage behind both `proxy.<name>` reads and the `has`-trap "true" answer) as the proxy moves between the Active / TransientFailure / TerminalFailure / Reconnecting / Disposed states defined in § Remote proxy lifecycle. Without this rule, two conformant implementations could legitimately disagree on whether `proxy.value` reads `"old-known-value"` or `undefined` during a network blip — and adapter authors building UI on top would diverge on "show last-known value across reconnect" vs "show stale-state indicator", which is an ecosystem-level interop hazard the spec should not leave open.

**Normative rule.** A consumer-side proxy MUST treat the per-property cache as **last-known-value across the transport lifecycle**, with the per-state behavior pinned below. The rule applies to **declared `properties` names only** (consistent with § Consumer-side proxy `has` trap contract's "Scope: inputs and commands" exclusion):

| Proxy state | Cache contents | `N in proxy` for cached `N` | `proxy.<N>` read for cached `N` | `bind()` re-notification on entering state |
|---|---|---|---|---|
| **Active** (after first `sync`) | Per § Consumer-side sync-response handling: filled from `values` / `undefinedProperties`; updated by subsequent `update` envelopes | `true` for `N` in `values` or `undefinedProperties`; `false` for omitted `N` | The most recent value the producer has sent (or `undefined` for explicit-undefined names) | n/a (entry state) |
| **TransientFailure** (transport masking an outage via its own reconnect/backoff layer) | **Preserved as-is** — MUST NOT be cleared, reset, or marked stale at the protocol level | **Preserved as-is** — MUST NOT flip to `false` | **Preserved as-is** — returns the last-known value | None — entering TransientFailure does NOT re-fire `onUpdate` for any property |
| **TerminalFailure** (transport in terminal state per § Transport lifecycle vocabulary) | **Preserved as-is** until the proxy exits via Reconnecting or Disposed. The proxy MUST NOT clear or zero the cache on TerminalFailure entry — the cache is the consumer's only record of last-known producer state, and clearing it would force every adapter to re-render to an empty initial state on every connection blip | **Preserved as-is** | **Preserved as-is** — returns the last-known value | None |
| **Reconnecting** (`reconnect(transport)` called with a fresh transport) | **Still preserved** until the new `sync` response arrives. The proxy MUST NOT clear the cache *just because* a reconnect was initiated — clearing only happens as part of processing the new `sync` response per the rules below | **Preserved as-is** | **Preserved as-is** — returns the last-known value | None until `sync` arrives |
| **SyncProcessing** (new `sync` response received after Reconnecting) | **Diffed against the new snapshot**, per the rules in the next paragraph | Per the resulting cache | Per the resulting cache | Per the resulting cache (see "Re-sync re-notification" below) |
| **Disposed** | The proxy MUST release the cache as part of `dispose()` teardown; reading `proxy.<N>` after dispose is implementation-defined (typical: `undefined`), and `set` / `setWithAck` / `invoke` MUST throw / reject per § Lifecycle methods | Implementation-defined (typical: `false`) | Implementation-defined (typical: `undefined`) | n/a (terminal) |

**Diff rule on new `sync` arrival after reconnect.** The reference behavior is to treat the new `sync` snapshot as the new authoritative state, exactly as if this were the first sync — the new `values` / `undefinedProperties` / `getterFailures` replace the cache entry-by-entry per § Consumer-side sync-response handling. Specifically, for each declared property name `N`:

- `N` present in the new snapshot's `values[N]` → cache MUST be updated to that value; dispatch an initial-sync event regardless of whether the cached value was equal (no deduplication — see § Repeated Events for the Same Property in SPEC.md).
- `N` present in the new snapshot's `undefinedProperties` → cache MUST be updated to `undefined`; dispatch an initial-sync event surfacing `value === undefined` per § CustomEvent `detail` and undefined preservation.
- `N` absent from the new snapshot's `values` AND `undefinedProperties` AND `getterFailures` → the producer no longer surfaces this property at all. The cache entry for `N` MUST be removed; the `has`-trap MUST flip back to `false`. The proxy SHOULD NOT dispatch any synthetic event for the removal (no `undefined` ghost-event, no removal notification). The protocol does not surface property *removal* as a `bind()` event because there is no producer-side change event to bridge from — synthesizing an `onUpdate(name, undefined)` would be observationally indistinguishable from a real `undefined` transition that the producer DID surface via `undefinedProperties`, breaking the consumer-side `undefined` cache state that legitimate transitions rely on. See the adapter-side guidance immediately below for the conformant detection pattern.
- `N` present in the new snapshot's `getterFailures` → cache MUST be preserved per § `getterFailures` semantics (a getter failure is *property-level*, not a state assertion); the warning is logged but no event is dispatched and the cache is NOT touched.

**Re-sync re-notification.** A successful re-sync delivers the *current* state, not a delta. Every name in the new `values` / `undefinedProperties` MUST fire an `onUpdate` event regardless of whether the value equals what the cache already held — `bind()` consumers receive a fresh "snapshot lap" of every observable property, which is the symmetry that lets them re-derive any framework-side observers (subscriptions, computed values, render outputs) without special-casing "first vs. subsequent" sync events. Consumers that need to suppress no-op re-renders SHOULD do so on their side per the existing § Repeated Events for the Same Property rule; the proxy MUST NOT do this on their behalf.

> **Adapter guidance — detecting removals across a re-sync.** This block is mostly informative guidance, with **one normative prohibition**: adapters **MUST NOT** treat `onUpdate(name, undefined)` as a removal signal. That prohibition follows from [§ Undefined enumeration](#undefined-enumeration) and [§ Update envelope value field](#update-envelope-value-field) — the protocol reserves the `onUpdate(name, undefined)` signal exclusively for legitimate `undefined` transitions the producer DID surface, so an adapter that pattern-matches on it for removal detection conflates two distinct producer-side states and loses information either way. The rest of this block is implementation guidance with RFC 2119 keywords intentionally lowercased (the "diff the has-sets" recipe below is a recommended pattern, not a normative requirement).
>
> Because the proxy deliberately does not dispatch a synthetic event when a previously-cached property is dropped from the producer's new sync snapshot, an adapter that needs to surface the removal (e.g. a devtools panel, an inspector, or a UI that lists "currently observable properties") has to detect it on its own. The conformant pattern is to snapshot the **`has`-set** (the set of declared property names for which `N in proxy === true`) immediately before processing each re-sync trigger and diff against the post-re-sync `has`-set:
>
> ```javascript
> // Before reconnect() (or before any expected re-sync arrival):
> const previousHas = new Set(
>   proxy.constructor.wcBindable.properties
>     .map((p) => p.name)
>     .filter((name) => name in proxy),
> );
>
> // ... reconnect or wait for the re-sync to land ...
>
> // After the new sync response has been processed (use the proxy's
> // implementation-specific "sync arrived" signal, or simply re-snapshot
> // after `setWithAck("__sync-marker__", ...)` resolves — any marker that
> // the adapter knows lands after sync-processing completes):
> const currentHas = new Set(
>   proxy.constructor.wcBindable.properties
>     .map((p) => p.name)
>     .filter((name) => name in proxy),
> );
> const removed = [...previousHas].filter((n) => !currentHas.has(n));
> const added   = [...currentHas].filter((n) => !previousHas.has(n));
> ```
>
> Equivalent forms (a `WeakMap` of has-sets keyed by sync generation, snapshotting the proxy's internal `_synced` set if the implementation exposes one, etc.) all satisfy the pattern — the load-bearing recommendation is **diff the has-sets across the re-sync boundary**. The MUST NOT against repurposing `onUpdate(name, undefined)` as a removal signal stated in the opening paragraph above is the normative rule that makes this recipe necessary in the first place.
>
> **UI-pattern guidance (informative).** Adapter authors get two distinct signals from the rules above. RFC 2119 keywords are intentionally lowercased in this guidance so the bullets cannot be misread as creating independent requirements — where a normative rule applies (the proxy's cache-preservation contract), it lives in [§ Cache validity across transport lifecycle](#cache-validity-across-transport-lifecycle), and the wording below restates it in advisory form only.
>
> - **"Show last-known value across reconnect" pattern.** This is the *default* — `proxy.<N>` keeps returning the last known value through TransientFailure / TerminalFailure / Reconnecting, so `useWcBindable` / `WcBindableController` / etc. naturally surface a frozen-but-non-empty view to the UI during outages. The proxy's lifecycle state itself is the orthogonal signal the adapter can read (or be notified of) to layer a "stale" indicator on top — e.g. tinting the value, showing a small "(reconnecting)" badge, or disabling controls that would invoke producer-side commands. The protocol does not prescribe how the adapter surfaces lifecycle to the framework; it just promises (per the normative cache-preservation rule cross-referenced above) that the cached value will not silently change underneath.
> - **"Treat connection drop as stale-state" pattern.** Adapters that prefer to surface the outage as a value reset (e.g. dropping placeholders into the UI, clearing optimistic state, etc.) should do so by reading the proxy's lifecycle state and applying their own override on top of `proxy.<N>` — the proxy itself must not clear the cache (this latter is the normative rule from [§ Cache validity across transport lifecycle](#cache-validity-across-transport-lifecycle)). Otherwise the default-behavior adapters above would lose their last-known value too, and there is no upstream signal to recover it.
>
> Both patterns are conformant; they differ only in what the adapter does *with* the lifecycle state, not in what the proxy stores. The reference framework adapters in this repository follow the first pattern (last-known across reconnect) because that is what most React / Vue / Lit components want by default; consumers that need the second pattern build it explicitly.

#### Undeclared-name update handling

If the consumer-side proxy receives an `update` whose `name` is not in its local `properties` declaration (typically caused by a declaration-fingerprint mismatch where the producer exposes a property the consumer's local declaration does not know about), the consumer:

- MUST NOT throw or close the transport. The wire stays well-formed at the protocol level even if the application-level shape disagrees.
- MUST drop the `update` silently with respect to state — no event is dispatched to `bind()` consumers, no entry is written to the proxy's value cache.
- SHOULD log the drop at warn level naming the rejected `name`, so operators following up on a fingerprint-mismatch warning have a per-message trail.

This "liberal drop with warn" stance lets a partial-deploy or version-drift scenario continue working for the names both sides do agree on, while making the disagreement visible in logs. The reference `RemoteCoreProxy` implementation follows exactly this contract.

#### Consumer-side malformed message handling

The producer-side rules for malformed inbound messages live in § Design invariants invariant 3 → "Producer-side handling of malformed inbound messages". This subsection is the symmetric normative table for the consumer side — *what the consumer-side proxy MUST do when an inbound server-to-client envelope is well-typed-JSON but fails the required-key or required-shape rules for its `type` discriminator.* "Malformed" here means the envelope already parsed as JSON (otherwise the transport adapter's `JSON.parse` step in § Transport adapter contract invariant 2 would have raised and the proxy never sees the message) but is missing a required field, has a type-mismatched required field, or carries a payload that fails consumer-side `JsonValue` validation. Unknown sibling fields on a well-formed envelope are NOT malformed — they are governed by § Wire envelope unknown-fields rule and MUST be ignored.

The split between **"drop the message + warn"** and **"close the transport"** is deliberately narrow: only situations where the consumer can no longer reason about its own state machine reach the close path. Everything else degrades to per-message drop so a single garbled envelope does not knock out an otherwise-healthy connection.

| Inbound envelope shape | Trigger | Required consumer action |
|---|---|---|
| Malformed `sync` response (missing `values`, `values` is not a plain object, `undefinedProperties` is present but not a string array, `getterFailures` ditto, `capabilities` ditto, `declarationFingerprint` ditto; or the wire baseline missing — a baseline capability that is not `true`, no `declarationFingerprint`, or a fingerprint whose `protocol` is not a string, see [§ Wire baseline](#wire-baseline)) | Producer bug, transport corruption, non-conforming peer, or a peer older than the supported wire format | **Reject queued pending entries + close transport.** Without a valid `sync` response the proxy cannot leave PreSync (per § Remote proxy lifecycle), so the queue cannot drain. The proxy MUST settle every queued `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` entry as Rejected (in caller order, per § Pre-sync call state machine) with a `WC_BINDABLE_PROTOCOL_ERROR`-coded synthetic error, MUST transition to TerminalFailure, and MUST signal the transport to dispose. It does this when it receives the response, not when `syncTimeoutMs` elapses: that deadline is for a response that cannot reach the proxy as an envelope at all (no response, a frame that is not JSON, a frame past the size limit). A transport adapter that validates envelopes SHOULD therefore hand a malformed `sync` on to the proxy instead of dropping it, as the reference adapter does. SHOULD log the malformed shape at error level. This is the **one** consumer-side path where a single malformed message escalates to connection teardown — the alternative ("warn + wait for the next sync") never converges, because the producer is the only side that can send another sync. |
| Late or duplicate `sync` response: one that answers no outstanding `sync` request, because the proxy has already processed or refused the response on this transport (it is in SyncProcessing / Active / TransientFailure), or because it comes from a transport the proxy no longer uses | Producer bug — the spec mandates "at most one sync response outstanding per channel" (§ Message types — client → server) | **Drop silently, log at warn level.** Do NOT reprocess the snapshot, do NOT re-fire initial-sync events, do NOT touch the cache. Reprocessing would re-fire spurious "initial-sync" events for every declared property and corrupt downstream `bind()` consumer state. The reference contract is that the cache reflects the most recent committed sync — a late sync is simply not committed. |
| Malformed `update` (missing `name`, non-string `name`, present `value` other than `undefined` that fails `JsonValue` validation) | Producer bug or transport corruption | **Drop the message + warn-log naming the field that failed.** Do NOT throw, do NOT close the transport, do NOT touch the cache. The consumer continues observing the last successfully-transmitted value (same posture as § Undeclared-name update handling). Connection liveness is independent of any single property's value-arrival. **Scope of the `JsonValue`-fail trigger.** "Fails `JsonValue` validation" here means **transport-shape validation** per [§ Design invariants invariant 3](#extension-2--wire-format-remote-proxying) — `Date`, `Map`, non-finite numbers, accessor properties, sparse holes, cycles, etc. — NOT application-level schema validation. Whether the payload's *meaning* matches an application-defined schema (e.g. "url MUST be an https URL", "count MUST be a non-negative integer") is **explicitly out of scope** for this rule and for the wire format generally (see the README "Non-goals" section, "Application-level schema enforcement"); an application-validated value that fails the consumer's domain rules is NOT a malformed envelope and MUST NOT be dropped here. Application-level validation happens at a layer above the proxy, on the value the consumer reads from `proxy.<name>` or receives via `bind()`. |
| `update` received before the `sync` response on that transport has been processed | Not a bug: a producer forwards a change that happens before it reads the `sync` request | **Drop, without a log entry.** The snapshot is built after the change and already carries the value. See "What a consumer does with a message outside its window" in [§ Remote proxy lifecycle](#remote-proxy-lifecycle). |
| `update` with a `name` not in the consumer's local `properties` declaration | Fingerprint mismatch (producer ships a property the consumer doesn't know about) | Already specified — see § Undeclared-name update handling. Drop + warn-log. |
| Malformed `return` (missing `id`, non-string `id`, present `value` other than `undefined` that fails `JsonValue` validation) | Producer bug | If `id` is well-formed AND matches a pending entry: **reject the pending entry** with a `WC_BINDABLE_PROTOCOL_ERROR`-coded synthetic error, remove from `id → pending`, warn-log. If `id` is missing / malformed OR matches no pending entry: **drop + warn-log** (late-envelope drop per § AckOptions). Do NOT close the transport — `return` is per-call; the rest of the connection is unaffected. |
| Malformed `throw` (missing `id`, non-string `id`, missing `error`, `error` is not an object, `error.name` or `error.message` is not a string) | Producer bug — non-conforming canonicalization | Same routing as malformed `return`: if `id` matches a pending entry, **reject it** with a `WC_BINDABLE_PROTOCOL_ERROR`-coded synthetic error built locally (the consumer cannot trust the partial `error` object to be safely surfaced); otherwise drop + warn-log. The synthesized local error SHOULD carry whatever portions of `error.name` / `error.message` / `error.code` were well-formed in the inbound payload (best-effort diagnostics), but the proxy MUST NOT pass through a partially-valid `error` object as-is — the `Error`-instance contract from § Error envelope rests on `name` / `message` being strings. |
| `throw` whose `error` is structurally well-formed but whose `error.cause` fails `JsonValue` validation | Producer-side `cause` canonicalization bug | **Reject the pending entry** with the rest of the `error` (`name` / `message` / `code` / `stack` if valid) plus a warn-log noting that `cause` was dropped. Do NOT close the transport. `error.cause` is OPTIONAL on the wire (see § Error envelope), so dropping it preserves a valid Error-instance for the caller. |
| Envelope whose `type` discriminator is unrecognized | Forward-compatible additive change in a future spec revision (NOT in this one), OR producer bug | **Drop + warn-log.** This is *not* covered by the unknown-fields rule (which governs sibling fields, not new envelope shapes), but the same forward-compatibility posture applies — a future spec revision may add a new `type`, and a current consumer that closes the transport on it would refuse to interoperate with conforming future producers. |
| Inbound envelope with unknown sibling fields on the envelope or on a schema-owned nested metadata object (`error`, `capabilities`, `declarationFingerprint`) | Forward-compatible additive change | Already specified — see § Wire envelope unknown-fields rule. MUST ignore the unknown fields after validating the known ones; this is NOT malformed. |
| Inbound envelope where the underlying transport adapter delivered a non-JSON-parseable payload (string that fails `JSON.parse`, binary frame, etc.) | Transport adapter bug — the boundary `JSON.parse` step (§ Transport adapter contract invariant 2) MUST run *before* the proxy sees the message | The transport's `JSON.parse` failure raises before reaching the proxy. If a transport implementation hands the proxy a non-object (e.g. a raw string, `null`, an array): proxy MUST treat it as malformed-envelope, drop + warn-log naming the transport-side bug; if such breakage is observed repeatedly the proxy MAY transition to TerminalFailure with a `WC_BINDABLE_PROTOCOL_ERROR` reason, but is not required to. The "MAY" exists because some transport adapters deliberately interleave non-protocol frames (debug/heartbeat) that they should have filtered themselves; rejecting on the first occurrence is too aggressive. |

**The "close transport" path is reserved.** Outside the malformed-`sync` row above, no single malformed inbound envelope causes the consumer-side proxy to tear down the connection. The model: the wire is well-formed at the JSON level (the transport's `JSON.parse` is the protocol-level circuit breaker for that), and any further malformed envelope is application-level garbage that the proxy degrades gracefully against. This minimizes blast radius — a single buggy `update` does not orphan every pending `setWithAck`.

**Warn-log content.** The recommended log shape for every drop-and-warn row above is `proxy received malformed <type> envelope: <reason>` plus the offending `id` / `name` if available. Implementations MAY use any equivalent format. Suppressing or rate-limiting the logs is permitted only when the implementation documents its policy in its public API surface (typical pattern: log the first N occurrences per envelope-shape-per-transport-lifetime, then summarize).

### Undefined enumeration

This rule mirrors core's `in`-operator initial-sync semantics across the wire. The producer-side shell computes the initial sync snapshot as follows for each declared property `name`:

- If `name in core` is `false` → omit from `values`, do NOT list in `undefinedProperties`. The consumer MUST treat this as "property not present" and MUST NOT dispatch an initial-sync event for it. (Subsequent `update` messages still apply normally.) A consumer then sees what a local `bind()` on the same target sees (CONFORMANCE.md vector 52).
- If `name in core` is `true` AND `core[name] !== undefined` → emit `values[name] = core[name]`.
- If `name in core` is `true` AND `core[name] === undefined` → omit from `values` (JSON cannot represent `undefined`), AND list the `name` in `undefinedProperties`. The consumer MUST surface an initial-sync event with `value === undefined` for every `name` in `undefinedProperties` — see § CustomEvent `detail` and undefined preservation for why a plain `new CustomEvent(name, { detail: undefined })` dispatch does not satisfy this rule and what conformant mitigations look like.

Producers MAY omit the `undefinedProperties` field entirely when no declared property is currently `undefined`. Consumers MUST treat a missing field as an empty list.

#### `getterFailures` semantics

`getterFailures?: string[]` on the sync response enumerates declared property names for which the producer attempted the sync-time read (`getter` invocation, raw property access, or whatever the producer uses to materialize the value) and could not read the value — the attempt **threw** — **or could not transmit it** — the value failed `JsonValue` validation ([§ Design invariants](#design-invariants) invariant 3). These properties:

- MUST be omitted from `values` (the producer has no value to send for them).
- MUST be omitted from `undefinedProperties` (the producer cannot assert that the current value is `undefined`; it failed to read or transmit it).
- Are NOT a protocol-level error. The wire stays well-formed; only the affected properties are skipped.

Consumer-side rules:

- The consumer MUST log a warning naming each property in `getterFailures` (the producer-side `Logger` will already have a matching entry, but the consumer should surface it too so app-level diagnostics see both sides).
- The consumer MUST NOT dispatch any initial-sync event for properties in `getterFailures`. Specifically: if such a property was previously cached at a non-`undefined` value, the consumer MUST NOT revert the cache to `undefined` on the basis of this sync (that revert is reserved for properties in `undefinedProperties`). A getter failure is property-level and not a state assertion; it lasts only until the producer can read and transmit the value again (see the next bullet).
- Subsequent `update` messages for the same `name` (after the getter recovers) MUST be applied normally — the failure does NOT taint the property permanently.

Producers MAY omit `getterFailures` when no read failed. Consumers MUST treat a missing field as an empty list.

#### Consumer-side sync-response handling — reference pseudocode

The prose above gives the normative rules for `values` / `undefinedProperties` / `getterFailures`; the pseudocode below shows how those rules compose into a single sync-response handler so implementations do not have to re-derive the branching from the running text. It is **non-normative** — the prose is authoritative — but mirrors what `@wc-bindable/remote`'s consumer-side proxy does on every `sync` arrival.

```javascript
// Consumer-side proxy: process one inbound `sync` response.
// `prev` is the per-property cache snapshot before this sync.
function processSync(msg, prev, logger) {
  // 0) Refuse a response that is malformed or lacks the wire baseline
  //    (§ Wire baseline): reject the queue, go terminal, dispose the
  //    transport. Nothing below runs.
  if (isMalformedSync(msg)) return refuse(msg);

  // 1) Compare the producer's declarationFingerprint with the local
  //    fingerprint per § Declaration fingerprint:
  //    - protocol mismatch     -> MUST TerminalFailure (always); stop here
  //    - non-protocol mismatch -> warn-then-continue by default,
  //                               TerminalFailure under strict mode
  //    - all equal             -> no-op
  if (compareFingerprint(msg.declarationFingerprint, localFingerprint, logger) === "terminal") return;

  const declaredNames = new Set(declaration.properties.map(p => p.name));
  const values             = msg.values;
  const undefinedProps     = msg.undefinedProperties ?? [];
  const getterFailures     = msg.getterFailures      ?? [];

  // 2) Apply explicit values. Each entry produces an initial-sync event.
  for (const [name, value] of Object.entries(values)) {
    if (!declaredNames.has(name)) continue;       // not in local declaration — warn and drop
    cache.set(name, value);
    dispatchInitialSync(name, value);             // observed via bind() onUpdate
  }

  // 3) Apply explicit-undefined enumeration. MUST preserve `undefined`
  //    (not `null`) at the bind() boundary — see § CustomEvent `detail`
  //    and undefined preservation.
  for (const name of undefinedProps) {
    if (!declaredNames.has(name)) continue;
    cache.set(name, undefined);
    dispatchInitialSyncUndefined(name);           // getter-or-bypass path
  }

  // 4) Apply getterFailures. Property-level, non-fatal, NO state assertion.
  //    Do NOT touch the cache or dispatch — log only.
  for (const name of getterFailures) {
    if (!declaredNames.has(name)) continue;
    logger.warn(`producer getter failed during sync: ${name}`);
    // intentionally: no cache write, no dispatch
  }

  // 5) A previously-cached name in none of the three lists is one the
  //    producer no longer has. Remove the entry (the `has` trap flips back
  //    to `false`) and dispatch nothing — see § Cache validity across
  //    transport lifecycle, the diff rule.
  for (const name of declaredNames) {
    if (!prev.has(name)) continue;
    // Object.hasOwn, not `name in values`: inherited keys like "toString"
    // must not count as "appeared in values".
    if (Object.hasOwn(values, name)) continue;
    if (undefinedProps.includes(name) || getterFailures.includes(name)) continue;
    cache.delete(name);                           // intentionally: no dispatch
  }
}
```

Three things to notice:

1. **The three lists account for every declared property.** A name is in `values`, in `undefinedProperties`, in `getterFailures`, or the producer does not have it. The wire baseline is what makes that reading safe: a producer that could not send one of the lists is refused in step 0, so the consumer never has to guess why a name is missing.
2. **`getterFailures` does NOT touch the cache.** It is a *property-level* failure assertion, not a state assertion; previously-cached non-`undefined` values stay cached, and a subsequent successful `update` for the same name will replace them normally.
3. **Removal is silent.** Step 5 dispatches nothing. An `undefined` event there could not be told apart from a real transition the producer reported in `undefinedProperties`.

#### Declaration fingerprint

The `declarationFingerprint` field on a sync response carries a canonical structural summary of the producer's `wcBindable`:

- `protocol` — the producer's `protocol` identifier string (e.g. `"wc-bindable"`). Included so a breaking-change protocol-identifier swap (e.g. a producer that ships `"wc-bindable-2"` while the consumer is still constructed against `"wc-bindable"`) is visible in the first sync response and participates in fingerprint comparison. Without this field, the breaking-change signal described in [§ Wire format versioning](#wire-format-versioning) item 4 (which relies on fingerprint comparison to surface the mismatch at handshake time) cannot reach the consumer over the wire — two declarations that differ only in `protocol` would hash-equal and the v1 consumer would silently process v2-shaped envelopes.
- `version` — the integer version of the producer's declaration.
- `properties`, `inputs`, `commands` — the **sorted, deduplicated** lists of declared `name`s on each surface. Event names are NOT included: the consumer-side proxy rewrites them to synthetic per-property identifiers (see § Design invariants invariant 2), so cross-the-wire event-name comparison would always report differences and defeat the purpose. (Dedup is a no-op for valid declarations — name uniqueness within each list is already required by [SPEC.md § Property / Input / Command Descriptor](SPEC.md#property-descriptor); the dedup step here is defense-in-depth against a malformed or hostile producer that bypasses construction-time validation, not a feature of the canonical algorithm.)

Producers MUST include the field on every sync response; it is part of the wire baseline ([§ Wire baseline](#wire-baseline)). The cost is `O(N)` in declaration size and a few hundred bytes of wire payload; the benefit is that a different protocol identifier, and a structural mismatch, are detected before the first `set` / `invoke` reaches the producer.

Consumers MUST compute the same fingerprint from their **local** declaration (the one passed to `createRemoteCoreProxy` or its equivalent) at construction time, and on every received `sync` response MUST compare the local fingerprint to the remote one. The comparison rule **splits by which field disagrees**, because `protocol` and the other fingerprint fields carry different compatibility weights: `protocol` is the breaking-compatibility boundary defined in [SPEC.md § Versioning](SPEC.md#versioning), so a peer that advertises a different identifier is by definition not speaking the same wire contract; `version` / `properties` / `inputs` / `commands` differences indicate operational drift on the same wire contract and degrade gracefully under the per-message rules.

- **All fields equal** → do nothing.
- **`protocol` differs** (the values are not string-equal) → the consumer MUST treat this as a **terminal protocol mismatch**: transition the proxy to TerminalFailure (per § Remote proxy lifecycle) with a locally-constructed `WC_BINDABLE_PROTOCOL_ERROR`-coded error, reject every pending entry with that error (in caller order, per the TerminalFailure-drain rules in [§ Pre-sync call state machine](#pre-sync-call-state-machine)), and signal the transport to dispose. **No wire message is emitted** (the new `protocol` identifier means the consumer can no longer prove its envelope shapes would be understood). Continuing past a `protocol` mismatch is non-conformant — silently doing so would let a v1 consumer process v2-shaped envelopes, which is the exact silent-corruption scenario that [§ Wire format versioning](#wire-format-versioning) item 4 exists to prevent. **This rule applies regardless of strict-mode opt-in.**
- **The fingerprint is absent, or its `protocol` is absent or not a string** → the response lacks the wire baseline and is refused as a malformed `sync` ([§ Wire baseline](#wire-baseline)). There is no identifier to compare, so the consumer cannot rule out a producer of another protocol.
- **Non-`protocol` mismatch** (`version` / `properties` / `inputs` / `commands` differ while `protocol` is equal) → the consumer MUST log a warning identifying which fields differ and SHOULD continue accepting the sync. Subsequent per-message rejections (an undeclared input name, an undeclared command name) will still fire normally; the fingerprint warning surfaces the root cause at handshake time so operators do not have to chase those rejections back to a version drift.

Consumers MAY suppress the warning after the first non-`protocol` mismatch on a given transport to avoid log spam on re-sync; the warning state SHOULD reset on reconnect so a real fingerprint change after reconnect is reported again.

**Strict-mode opt-in.** Implementations MAY offer a strict fingerprint mode (typical surface: a `strictFingerprint: true` option on `createRemoteCoreProxy`) that **escalates non-`protocol` mismatches** (`version` / `properties` / `inputs` / `commands` differing while `protocol` is equal) from warn-log into the same terminal-protocol-mismatch posture defined for `protocol` mismatch above: TerminalFailure transition, `WC_BINDABLE_PROTOCOL_ERROR`-coded local rejection of every pending entry (no wire message emitted), and transport dispose. This is appropriate for deployments where consumer and producer ship from the same versioned package and any non-`protocol` drift is a deployment bug rather than expected partial-deploy state. Strict mode MUST be documented in the implementation's public API surface and MUST NOT be the default for non-`protocol` mismatches — a default-strict implementation would refuse to interoperate across a rolling deploy, in which the two sides briefly declare different surfaces.

> **Strict mode does NOT govern `protocol` mismatch.** The terminal posture for `protocol` mismatch above is a MUST, not an opt-in — strict mode only changes the *default* path for the lighter-weight non-`protocol` mismatches. A `protocol` mismatch is always terminal; a non-`protocol` mismatch is warn-then-continue by default and terminal under strict mode.

**What the fingerprint does NOT cover.** Two declarations whose names match but whose event-name space, getter semantics, or runtime types differ will hash-equal. The fingerprint is a structural-surface check, not a semantic-equivalence check. Use it to catch the common operational case (consumer and producer on different `@my-app/core` package versions); pair it with version-pinning in your dependency lockfile for stronger guarantees.

#### Update-time getter failure

The same property-level, non-fatal treatment applies when a `getter` throws during the producer-side handling of a *subsequent* change event (i.e. when building an `update` message, not during initial sync):

- The producer MUST emit a logger warning naming the property whose getter threw.
- The producer MUST drop the affected `update` — no message is sent. The consumer continues observing the last successfully-transmitted value.
- This is NOT a protocol-level error. The wire stays well-formed, the connection stays open, and the producer keeps processing every other property's event stream normally.
- A subsequent successful event for the same property — whether on a different change or after the getter recovers — MUST be applied normally as an `update`. A previous failure does NOT taint the property permanently.

There is no in-band signal for update-time getter failures (no `updateGetterFailures` field), because change events are property-scoped and re-emit naturally; the next successful event carries the consumer back to a fresh value. If a getter is *permanently* broken, the consumer simply never observes a new `update` for that property — diagnostics live in the producer-side logger.

### `setWithAck` end-to-end

```
client                                producer
  │── { type: "set", name, value,    │
  │     id: "abc" }               ──►│  validate name ∈ inputs
  │                                   │  isReservedRemoteName(name)? throw  (†)
  │                                   │  try: core[name] = value
  │                                   │     (Extension 1: MUST execute before ack)
  │   ◄── { type: "return",       ── │  ack with no value key (Promise<void>)
  │         id: "abc" }               │     ↑ "value" field is omitted per
  │                                   │       § Return envelope value field
```

> **(†) Defense-in-depth.** Per § Reserved names, reserved-name declarations MUST be rejected at proxy construction time, so a conforming consumer-side proxy will never send a `set` whose `name` is reserved. The producer-side check here exists to handle non-conforming or hostile consumers that bypass construction-time validation (e.g. by hand-rolling the wire frame). Producers MUST keep this check in place even though conforming consumers should make it unreachable.

If the assignment throws synchronously, the producer MUST send a `throw` with the same `id`. If `name` is not declared as an input, the producer MUST send a `throw` with `id` (NOT a silent drop), so the client's pending `Promise` rejects with a useful error.

### `invoke` end-to-end

```
client                                producer
  │── { type: "cmd", name, id,       │
  │     args: [...] }              ─►│  validate name ∈ commands
  │                                   │  result = core[name](...args)
  │                                   │  if result is thenable: adopt
  │                                   │  validate result — else throw
  │                                   │    WC_BINDABLE_INVALID_RETURN_VALUE
  │   ◄── { type: "return",       ── │  resolve with serialized return value
  │         id, value: result }       │
  │   ◄── { type: "throw",        ── │  or with serialized thrown error
  │         id, error: { ... } }      │
```

The producer's return value (sync or eventual resolution of an adopted thenable) MUST be a `JsonValue`, or `undefined`, which is encoded as an absent `value` ([§ Return envelope value field](#return-envelope-value-field)). A value that fails validation is not converted: the producer emits a `throw` coded `WC_BINDABLE_INVALID_RETURN_VALUE` instead ([§ Design invariants](#design-invariants) invariant 3). Producers MAY choose to wrap thrown values in an explicit serializable shape; consumers MUST surface them as JavaScript `Error` instances at the proxy boundary (see Extension 1 § Error envelope).

A declared command that the Core does not implement as a method is an application defect, not a protocol error: the producer MUST reply with a `throw` against the `id` coded `WC_BINDABLE_REMOTE_THROW` — not `WC_BINDABLE_UNDECLARED_COMMAND` or `WC_BINDABLE_PROTOCOL_ERROR`, since the name is declared and the envelope is well-formed. Calling the missing method directly would likewise have thrown inside the Core (a `TypeError`).

### Reserved names

**Normative minimum.** The following names are reserved by this specification. Every conformant Extension 2 implementation MUST reject any declared `properties` / `inputs` / `commands` `name` that matches any rule below, at proxy construction time (consumer-side) and at shell construction time (producer-side), and MUST NOT generate wire traffic for such a name. This is the cross-implementation portion of the reserved-name rule — pinning the list makes a single conformance vector test for it across every implementation, regardless of which other names that implementation also reserves.

1. **Wire-namespace prefix.** Any `name` whose first 13 characters, compared **case-insensitively** (so `@WC-BINDABLE/`, `@Wc-Bindable/`, and every other case variant trigger the rule equally), match the literal string `@wc-bindable/`. This prefix is used by the synthetic per-property event names the consumer-side proxy generates, the wire envelope `type` discriminator, and other internal identifiers; allowing a declared name to shadow them — including via a case-folded variant a JS identifier comparison would treat as distinct but a human reader would conflate — would silently corrupt wire-level dispatch.
2. **Prototype-pollution-prone names.** The exact strings `"__proto__"`, `"constructor"`, and `"prototype"`, compared **case-sensitively**: `"Constructor"` and `"__PROTO__"` are ordinary names. (Rule 1 folds case because a case variant of the prefix reads as the same namespace. Here only the exact strings name a member of every JavaScript object, and property keys are case-sensitive.) These are reserved at the same construction-time gate because the consumer-side proxy materializes per-property caches and rewrites declared property names onto its `proxy.<name>` surface — any implementation that uses `Object.assign`, spread, or naive `cache[name] = value` writes against an ordinary `{}` will pollute the host object's prototype chain if a producer-declared property's name matches one of these. Rejecting the three names at construction time gives every conformant implementation the same defense without forcing every cache-write site to remember to use `Object.create(null)` or a `Map`. Implementations MAY *additionally* use null-prototype containers internally; the reservation is the simpler, single-checkpoint mitigation that interop tests can verify uniformly.

**Scope of the prototype-pollution reservation.** Rule 2 above governs **declaration names** (entries of `properties` / `inputs` / `commands`) and, by extension, the keys of name-keyed *protocol* maps whose keys correspond to declared names — most importantly `sync.values` (whose own enumerable keys are exactly the declared `properties` names that survived rule 2 at construction time). It does **NOT** govern arbitrary application payload objects carried inside `update.value`, `return.value`, `set.value`, or `cmd.args[i]`. Those payloads are `JsonValue`-shape user data per § Design invariants invariant 3, and the existing object-shape requirements there (plain-object prototype check, data-descriptor check, dense-array rule, etc.) are the complete validator; they do NOT add a per-key reserved-name filter, by design. A user-supplied JSON value of the form `{ "constructor": "ChevroletImpala" }` inside an `update.value` payload is a perfectly conformant `JsonValue` and MUST be transmitted faithfully. Implementations that materialize such payloads into host objects MUST do so via null-prototype objects (`Object.create(null)`), `Map`, or another container that does not interpret the key as a prototype chain access — pushing the safety responsibility into the implementation's cache-write site rather than the wire-format namespace.

The Wire envelope unknown-fields rule already draws this same envelope-vs-payload boundary (see [§ Wire envelope unknown-fields rule](#wire-envelope-unknown-fields-rule) — "This rule does **NOT** apply to application payload objects carried in `values`, `update.value`, …"). The prototype-pollution reservation lines up on the same boundary for the same reason: protocol-owned name spaces (declaration, fingerprint, envelope discriminator, name-keyed protocol maps) are spec-pinned; application payload key spaces are not.

**Implementation-defined extensions.** Implementations MAY reserve additional declaration names beyond the normative minimum (vendor-prefixed namespaces, debugging-tool names, etc.). Such additions MUST be documented in the implementation's public API surface so consumers know which extra names are forbidden in their declarations. The reference implementation `@wc-bindable/remote` reserves the normative minimum on both sides — the `@wc-bindable/` prefix and the exact strings `"__proto__"`, `"constructor"`, and `"prototype"` — and makes one such addition on the consumer side: `createRemoteCoreProxy()` also rejects a declared name that would shadow a member of the proxy object itself (`set`, `invoke`, `dispose`, …), as its README documents.

The reservation is a safety net so a typo or hostile declaration cannot silently shadow protocol-level messages or pollute the consumer-side proxy's host object. Reserved-name rejection happens at construction time, never at message-send time, so a passing-construction declaration is guaranteed to be reservation-clean for the lifetime of the proxy / shell.

### Transport adapter contract

A custom transport — anything other than the reference WebSocket transport bundled with `@wc-bindable/remote` — MUST implement two narrow interfaces, one per side of the wire:

```typescript
interface ClientTransport {
  /** Hand a single client message to the wire. MAY throw synchronously
   *  for a terminal failure; transient outages MUST be masked. */
  send(message: ClientMessage): void;

  /** Register the single handler that receives inbound server messages.
   *  Called once during proxy construction. Multiple registrations are
   *  out of contract. */
  onMessage(handler: (message: ServerMessage) => void): void;

  /** Optional. If implemented, called when the transport observes a
   *  terminal close. MUST fire at most once per connection lifetime.
   *  Subsequent transport events MUST be ignored after onClose. */
  onClose?(handler: () => void): void;

  /** Optional. MUST be idempotent. Releases transport resources; the
   *  proxy calls this on dispose() and on `_handleSendFailure`. */
  dispose?(): void;
}

interface ServerTransport {
  /** Symmetric to ClientTransport.send. */
  send(message: ServerMessage): void;
  /** Symmetric to ClientTransport.onMessage. */
  onMessage(handler: (message: ClientMessage) => void): void;
  /** Symmetric to ClientTransport.onClose. */
  onClose?(handler: () => void): void;
  /** Symmetric to ClientTransport.dispose. */
  dispose?(): void;
}
```

A transport implementation conforms when **all** of the following hold:

1. **FIFO delivery on a single channel.** Messages handed to `send()` are observed by the peer's `onMessage` in the same order. The fingerprint, sync-time `update` buffering, and `setWithAck` / `invoke` matching rules all depend on this. Per-connection WebSocket and per-port `MessagePort` satisfy it natively. `BroadcastChannel` and any fan-in / fan-out transport that does not collapse to a single ordered stream **do not** satisfy this in the general case and are non-conformant **by themselves**. A `BroadcastChannel`-based adapter is conformant **only if** it wraps the channel to provide single-producer / single-consumer / FIFO / no-fanout semantics (typically by negotiating a per-connection sub-channel identifier and filtering on it); the wrapper, not the raw channel, is the conformant transport.
2. **JSON-shape payload at the boundary — validate, then serialize.** The transport adapter MUST enforce that every value crossing the boundary matches `JsonValue` in two steps:
   1. **Validate** the value as `JsonValue` via explicit deep traversal (see § Design invariants invariant 3 for the full algorithm: plain-object prototype check, accessor rejection, symbol-key rule, finite-number rule, sparse-hole rejection, array dense-and-surface-only rule, non-enumerable string-key rejection on plain objects, cycle detection). Raw `try { JSON.stringify(v) }` is **non-conformant** as the validation step because `JSON.stringify` silently coerces `NaN` / `Infinity` to `null`, silently drops object own-properties whose value is `undefined` / a function / a symbol, silently drops symbol-keyed properties, silently drops non-enumerable string-keyed properties, and silently drops own properties of arrays whose keys are not dense indices.
   2. **Then** serialize — `JSON.stringify` on send and `JSON.parse` on receive, or an equivalent that round-trips JsonValue faithfully. Even on transports whose native channel could carry structured-clone values (`MessagePort`, `Worker.postMessage`), serialization at the boundary is mandatory so every transport presents the same lossy view to the proxy/shell and a payload that survives one transport does not silently change shape on another.

   Doing only step 2 (skipping step 1) lets a `Date`, a `Map`, or an object containing `NaN` reach the wire and silently lose its semantics. Doing only step 1 (skipping step 2) lets a structured-clone-capable transport leak richer values to the consumer side that other transports cannot represent. Both steps are required.
3. **`onClose` is at-most-once.** Reconnect is modeled as constructing a fresh transport instance and passing it to `reconnect()` on the proxy (an instance method on the object returned by `createRemoteCoreProxy()` — see [§ Naming: factory vs class](#naming-factory-vs-class)), not as re-firing `onClose` on the same instance.
4. **`dispose()` is idempotent.** The proxy / shell call `dispose()` on terminal failure AND on its own teardown; double-invocation is normal traffic, not an error condition.
5. **Single-handler `onMessage`.** Exactly one handler is registered per transport lifetime; multiple registrations are out of contract.
6. **No silent message manipulation.** The transport MUST NOT rewrite message fields, coalesce frames, or insert synthetic messages. The proxy/shell rely on every delivered message being one that was sent, unchanged, and on each `send()` leading to at most one `onMessage` invocation (invariant 7). Toward the consumer the mapping is 1:1 for as long as the transport is up (invariant 8); toward the producer a message may be missing after an outage the transport masked.
7. **At-most-once delivery (no duplicate frames).** Each accepted `send(message)` MUST be delivered to the peer's `onMessage` **at most once**. WebSocket and `MessagePort` satisfy this natively (each `WebSocket.send` / `port.postMessage` produces exactly one frame on the wire, and the receiver fires `message` exactly once per frame). Transports whose underlying medium MAY duplicate frames (some pub/sub buses, hypothetical UDP-style transports, transports that retry idempotently at a lower layer) are **not conformant by themselves**; an adapter built on such a medium MUST either (a) de-duplicate frames at the adapter boundary before invoking `onMessage`, or (b) treat any observed duplication as a terminal transport failure (fire `onClose` and stop accepting traffic). Silent duplicate delivery is the most dangerous mode the spec defends against: fire-and-forget `set` (no `id`, at-most-once by design — see § Methods) has no application-layer deduplication mechanism, so a duplicated `set("count", n+1)` against a non-idempotent setter applies twice with no detectable signal at either end. The id-bearing call methods (`setWithAck` / `invoke`) tolerate adapter-level duplication only when the proxy's `id → pending` table happens to settle the duplicate as a late-envelope drop (§ AckOptions) — that is incidental, not a design guarantee, and the adapter MUST NOT rely on it.

   **De-duplication metadata is transport-private.** Any sequence number, nonce, or other token the adapter uses for de-duplication path (a) **MUST live outside the wc-bindable protocol envelope** — typically as a sibling field on the adapter's own framing layer, or as an opaque header the underlying medium carries separately from the JSON payload. The adapter **MUST strip such metadata before invoking `onMessage`**, so the proxy / shell receives exactly the protocol envelope produced by the peer's `send()` (per invariant 6's "1:1 mapping between `send()` and `onMessage`" rule and the "transport MUST NOT rewrite message fields" rule). Embedding a sequence number as an extra top-level key on the wc-bindable envelope itself is non-conformant: it would survive into `onMessage`, the unknown-fields rule (§ Wire envelope unknown-fields rule) would oblige the peer to ignore it for envelope-semantics purposes, but the field would still occupy the same namespace future spec revisions reserve for additive envelope changes — a future spec field could accidentally collide with an in-use adapter-private key. Keeping the de-dup metadata in a layer the adapter owns end-to-end avoids the collision and keeps invariant 6's surface clean.
8. **Nothing is lost on the way to the consumer.** For as long as a transport has not reported a close, every message the producer side hands to `send()` MUST reach the consumer's `onMessage`, once and in order. A transport that masks an outage ([§ Transport lifecycle vocabulary](#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2)) and cannot deliver, once it has recovered, every server → client message that was sent meanwhile MUST NOT mask that outage: it reports a close. The consumer then enters TerminalFailure, and the `sync` response on the next transport brings it up to date.

   The reason is the `update` stream. A consumer applies each `update` to its cache and cannot notice a gap, so one lost `update` leaves `proxy.<name>`, and every `bind()` subscriber, at a value the producer no longer has — until that property happens to change again. Nothing in the protocol repairs this; a re-sync does. (A lost `return` / `throw` is at least bounded by the call's deadline, and a lost `sync` response by `syncTimeoutMs`.) The model in [formal/](formal/README.md) shows the divergence nine steps into a run when this rule is taken out, and that a consumer at rest holds what the producer holds when it is in force.

   The other direction is different. A message on its way to the **producer** MAY be lost during an outage the transport masks: that is the at-most-once gap [§ Methods](#methods) documents for fire-and-forget `set`. An acknowledged call whose message is lost settles by its deadline; one made with `timeoutMs: 0` does not settle until the transport closes or the proxy is disposed, which is what a caller who disables the deadline accepts.

   A message the consumer side **drops by rule** is not lost in this sense: a malformed frame, an oversized one ([§ Wire framing and encoding](#wire-framing-and-encoding)), an `update` that arrives before the `sync` response. Each of those is specified, and logged where the spec says so.

Transport-specific concerns *outside* the normative contract — back-pressure caps, logger injection, framework-integration examples, the concrete WebSocket / `BroadcastChannel` / `MessagePort` / `Worker` implementations bundled with `@wc-bindable/remote` — are documented in [packages/remote/README.md](packages/remote/README.md). That document is operational guidance, not normative; this section is the spec a third-party transport must satisfy to interoperate with any conformant proxy/shell.

### Failure & recovery quick reference

The failure-handling rules in this spec are individually authoritative in the sections they live in, but they span both core (SPEC.md) and extensions (this document), and a frequent review observation is that "what is the right recovery for failure X" requires reading four or five separate sections. The two tables below are a **non-normative cross-cutting summary** — the linked sections are authoritative — so implementers and consumers can locate the right answer in one place. Use the first table to find the failure surface; use the second table to decide whether and how to retry.

> **This table intentionally repeats normative keywords (MUST / SHOULD / MUST NOT) from the referenced sections for searchability; it does NOT create independent requirements.** Each row is an *index entry* pointing into the authoritative section in the rightmost column — if a future spec revision changes a rule, the change happens in that section and this table is updated to match, never the other way around. When a row's wording and the linked section diverge (a documentation bug), the linked section wins, and the row should be filed as a discrepancy against this document rather than read as a parallel normative source. This applies to both the failure-and-recovery table immediately below and the retry-guidance table further down.

The `set` row of both tables is the most-confused surface in the spec, because `set()` mixes synchronous-throw paths (programmer errors, validation failures, terminal transport) with silent-drop paths (transient outages) under one method name. Both tables call this out explicitly so the misuse pattern (`set(); invoke();` over a flaky link, expecting the caller to learn about the dropped `set`) is visible at-a-glance.

#### Failure-and-recovery table

For every protocol-level failure mode this spec defines, the table lists where it surfaces, what shape it takes (sync throw, Promise rejection, silent drop, uncaught error on the event loop), and what the consumer's recovery path is. Authoritative sections are linked in the rightmost column.

| Surface | Failure mode | How it manifests | Recovery path | Authoritative section |
|---|---|---|---|---|
| `getWcBindableDeclaration(target)` | Target not bindable (null, schema-invalid, hostile accessor) | Returns `undefined`. Never throws. | Caller treats `undefined` as no-op (no bind possible). | [SPEC.md § Discovery API](SPEC.md#discovery-api) |
| `bind()` install-time throw | `addEventListener` throws on Nth iteration, getter throws during initial sync, `onUpdate` throws during initial sync, MutationObserver setup throws | Synchronous throw. **All installed cleanups are run before the rethrow** (caller never receives the unbind, but listener set does not leak). | Caller catches in the same frame as the `bind()` call. | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) |
| `bind()` deferred initial sync (`syncOn: "connect"`) throw | A getter throws or `onUpdate` throws inside the MutationObserver microtask | Uncaught error on the dispatching microtask (browsers: `window.onerror` / `reportError`; Node: `process.on('uncaughtException')`). Installed cleanups run; the unbind the caller already received is a no-op thereafter. | **Cannot be caught synchronously.** Consumers needing structured error handling MUST use `syncOn: "call"` from inside a lifecycle hook. | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract), [§ Deferring](SPEC.md#deferring-the-initial-sync-until-connection) |
| `bind()` `onUpdate` throw on a post-initial-sync event | Consumer-side bug surfaces during a normal change event | Error propagates via the standard DOM event-dispatch path (uncaught on the event-loop turn). **Listener stays attached; subsequent events keep firing.** | Consumer that wants fail-fast teardown calls `unbind()` from a `try/catch` inside its own `onUpdate`. | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) |
| `bind()` cleanup callback throw (consumer-invoked unbind) | A hostile `Proxy` target's `removeEventListener` or `observer.disconnect()` throws | Adapter swallows the secondary error and continues with remaining cleanups. The first secondary error is NOT surfaced (teardown is best-effort, not error-reporting). | None at the consumer side — secondary errors are deliberately discarded. | [SPEC.md § Teardown Contract](SPEC.md#teardown-contract) |
| `set(name, value)` — undeclared input | `name` not in `inputs` on the consumer-side declaration | **Synchronous throw** at the `set()` call site. | Caller fixes the declaration mismatch (no retry path). | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (set row) |
| `set(name, value)` — invalid `JsonValue` | `value` fails consumer-side `JsonValue` deep validation | **Synchronous throw** at the `set()` call site. **Both this and the undeclared-input check MUST happen at the call site even when the queueing profile is in use** — `set()` returns `void`, so a deferred validation would silently swallow the bug. | Caller encodes the value as `JsonValue` (no retry path). | [SPEC-extensions.md § Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) (final set bullet) |
| `set(name, value)` — proxy disposed or transport terminal | `dispose()` already called OR transport in TerminalFailure at call time | **Synchronous throw** at the `set()` call site. `error.code === "WC_BINDABLE_DISPOSED"` for the consumer-initiated dispose case, `error.code === "WC_BINDABLE_TERMINAL_FAILURE"` for the transport-outage case. The two are kept distinct so the caller can branch on recovery strategy. | Caller stops calling on this proxy; constructs a new one (or `reconnect()` if implemented, the case is `WC_BINDABLE_TERMINAL_FAILURE`, and the proxy is not yet disposed). | [SPEC-extensions.md § Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2), [§ Error envelope](SPEC-extensions.md#error-envelope) |
| `set(name, value)` — transient transport outage | Transport's own reconnect/backoff layer is masking a blip; transport is NOT in TerminalFailure | **Silent drop possible** — the message either lands eventually (at-most-once) or is silently lost; `set()` does NOT throw. **This is the gap `setWithAck` exists to make detectable.** | Caller MUST use `setWithAck` instead if the `set` is a precondition for a later call. `set` is appropriate only for telemetry / UI hints / best-effort updates whose loss is tolerable. | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) (set row), [§ Transport lifecycle vocabulary](SPEC-extensions.md#transport-lifecycle-vocabulary-shared-by-extensions-1-and-2) |
| `setWithAck` / `invoke` — programmer error | `name` is not a string, proxy receiver is not bound | Synchronous throw permitted (rare; outside the protocol surface). | Fix call site. | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) |
| `setWithAck` / `invoke` — undeclared name | `name` not in `inputs` / `commands` on the consumer-side declaration | **Returned `Promise` rejects** with `WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND`. | Caller fixes declaration mismatch (no retry path). | [SPEC-extensions.md § Methods](SPEC-extensions.md#methods) |
| `setWithAck` / `invoke` — invalid `JsonValue` | `value` / any of `args` fails consumer-side validation | **Returned `Promise` rejects locally** (no wire message sent) with `WC_BINDABLE_INVALID_JSON_VALUE`. | Caller encodes the value as `JsonValue` (no retry path). | [SPEC-extensions.md § Design invariants invariant 3](SPEC-extensions.md#extension-2--wire-format-remote-proxying) (consumer-side validation) |
| `setWithAck` / `invoke` — pre-aborted signal | `AckOptions.signal.aborted === true` at call time | Returned `Promise` rejects immediately with `WC_BINDABLE_ABORTED`. **No wire message is sent.** | Caller decides whether to re-issue with a fresh signal. | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| `setWithAckOptions` / `invokeWithOptions` — invalid `timeoutMs` | `timeoutMs` is negative, non-finite, or non-numeric | Returned `Promise` is **synchronously already-rejected** with a `RangeError`-shaped error coded `WC_BINDABLE_INVALID_ACK_OPTIONS`. **No wire message is sent.** Symmetric with the consumer-side `JsonValue`-validation rejection — both are call-site argument-validation failures. | Caller fixes the call site (no retry path). | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| `setWithAck` / `invoke` — timeout | `AckOptions.timeoutMs` elapses before the producer's `return` / `throw` arrives | Returned `Promise` rejects with `WC_BINDABLE_TIMEOUT`. **No wire-level cancellation is sent**; producer keeps running and a late `return` / `throw` for the same `id` is dropped. | See retry table below — execution status is unknown. | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| `setWithAck` / `invoke` — local abort | `AckOptions.signal` fires after send | Returned `Promise` rejects with `WC_BINDABLE_ABORTED` (the signal's `reason`, if any, is the error's `cause`). Same wire posture as timeout — producer continues, late envelope dropped. | See retry table below. | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions) |
| `setWithAck` / `invoke` — terminal transport failure | Transport in TerminalFailure (or transitions there while pending) | Returned `Promise` rejects with a terminal-failure error coded `WC_BINDABLE_TERMINAL_FAILURE`. Every pending entry drains in caller order. | Application reconnects (if `reconnect()` is implemented and proxy not disposed) or constructs a new proxy; re-issues are application-level decisions, NOT automatic. | [SPEC-extensions.md § Remote proxy lifecycle](SPEC-extensions.md#remote-proxy-lifecycle), [§ Pre-sync call state machine](SPEC-extensions.md#pre-sync-call-state-machine) |
| `setWithAck` / `invoke` / `set` — proxy disposed | `dispose()` called (or pending entry alive when `dispose()` runs) | `setWithAck` / `invoke` reject with `WC_BINDABLE_DISPOSED`; `set()` throws synchronously with the same code. Pending entries drain in caller order. | Construct a new proxy. A disposed proxy is, by contract, never reusable — `reconnect()` MUST throw if the proxy is disposed. | [SPEC-extensions.md § Lifecycle methods](SPEC-extensions.md#lifecycle-methods), [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) |
| `setWithAck` — duplicate pending `id` allocated by the proxy | Hand-rolled allocator collision in the consumer-side proxy's `id → pending` table | Proxy MUST regenerate (or treat as programmer error). UUID v4 trivially satisfies the constraint. | Fix allocator; switch to UUID v4. | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id constraints) |
| `setWithAck` — duplicate pending `id` observed by producer | A consumer mis-sends two messages with the same `id` before the first settles | Producer logs + drops the later message OR transitions to TerminalFailure with `WC_BINDABLE_DUPLICATE_ID`; the later consumer-side call eventually settles via its AckOptions timeout. | Fix consumer-side `id` allocator. | [SPEC-extensions.md § Message types — client → server](SPEC-extensions.md#message-types--client--server) (id duplicate constraint) |
| `invoke` — producer throws an application error | `target[command](...)` throws inside the producer's command implementation | Consumer's `Promise` rejects with a JS `Error` instance carrying the producer's `name` / `message` / (optional) `code` / `stack` / `cause`. Code is typically `WC_BINDABLE_REMOTE_THROW` or an application-namespaced code. | Application decides per its own error policy. | [SPEC-extensions.md § Error envelope](SPEC-extensions.md#error-envelope) |
| Consumer receives a malformed `sync`, or one that lacks the wire baseline | Producer bug, transport corruption, non-conforming peer, or a peer older than the supported wire format | Proxy rejects every queued pending entry with `WC_BINDABLE_PROTOCOL_ERROR` (in caller order), transitions to TerminalFailure, signals the transport to dispose. **This is the only consumer-side single-message-causes-teardown path.** | Reconnect or reconstruct. | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| Consumer receives malformed `update` | Missing `name`, present `value` fails `JsonValue`, etc. | **Drop the message + warn-log.** Connection liveness unaffected. The consumer continues observing the last successfully-transmitted value. | None required; wait for the next valid `update`. | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| Consumer receives late / duplicate `sync` after Active | Producer bug (spec mandates at-most-one outstanding sync per channel) | **Drop silently + warn-log.** Do NOT reprocess; cache reflects the most recent committed sync only. | None required. | [SPEC-extensions.md § Consumer-side malformed message handling](SPEC-extensions.md#consumer-side-malformed-message-handling) |
| Consumer receives `return` / `throw` for unknown `id` | Late envelope arriving after the consumer-side pending entry already terminated (timeout / abort / transport terminal); producer bug; consumer bug | **Drop silently + warn-log.** Consumer `Promise` was already settled; re-settling would corrupt user-level error-handling logic. | None required. | [SPEC-extensions.md § AckOptions](SPEC-extensions.md#ackoptions), [§ Pending-call lifecycle](SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions) |
| Consumer receives `update` for undeclared `name` | Declaration-fingerprint mismatch — producer exposes a property the consumer's local declaration doesn't know about | **Drop the message + warn-log.** Do NOT throw, do NOT close transport, do NOT write the cache. | Fix declaration drift if it persists; the bind for properties both sides agree on continues working. | [SPEC-extensions.md § Undeclared-name update handling](SPEC-extensions.md#undeclared-name-update-handling) |

The `set` row's bifurcation between **sync throw** (declared-but-validation-fails / terminal) and **silent drop** (transient) is the surface the spec defends against most carefully — it is why every other place in the spec recommends `setWithAck` whenever a later `invoke` depends on the prior assignment.

#### Retry guidance

Retry is **caller responsibility** in this protocol — the proxy never retries on its own, because re-sending could re-apply a non-idempotent input or command without the consumer's knowledge. This table classifies whether each failure mode is *retry-safe* and why; like the table above, it is non-normative and exists to keep the recovery decision in one place.

| Failure | Retry safe? | Why / how |
|---|---|---|
| Undeclared `name` (`WC_BINDABLE_UNDECLARED_INPUT` / `WC_BINDABLE_UNDECLARED_COMMAND`) | **No.** | The declaration mismatch will not heal on its own. Fix the consumer-side declaration (typically by reconstructing the proxy against a fresh `wcBindable` snapshot) or the producer-side declaration. |
| Reserved name (`WC_BINDABLE_RESERVED_NAME`) | **No.** | Construction-time validation should have caught this; if it didn't, the consumer or producer is non-conforming. Fix the offending side. |
| Invalid `JsonValue` (`WC_BINDABLE_INVALID_JSON_VALUE` / `WC_BINDABLE_INVALID_RETURN_VALUE`) | **No.** | Re-sending the same payload reproduces the failure. Encode `Date` / `Map` / `Set` / `BigInt` / class instances / cycles into a JSON-shape representation at the application boundary before retrying. |
| Invalid `AckOptions` (`WC_BINDABLE_INVALID_ACK_OPTIONS`) | **No.** | Re-issuing the same call with the same invalid `timeoutMs` reproduces the failure. Fix the call-site value (typical cause: a derived numeric expression that produced `NaN` / `Infinity` / a negative number). |
| Timeout (`WC_BINDABLE_TIMEOUT`) | **Conditional — execution status is unknown.** | The producer MAY have completed (and the reply was lost), MAY still be running, or MAY have failed before observing the message. A blind retry can therefore double-apply a non-idempotent input or command. Safe to retry only when (a) the call is naturally idempotent, OR (b) the application provides an idempotency key the producer respects and de-duplicates against. Without one of those, prefer to surface the timeout to the user / upstream caller rather than retry. |
| Local abort (`WC_BINDABLE_ABORTED`) | **Conditional — same reason as timeout.** | The local cancellation does NOT cancel the producer; the producer continues processing the corresponding call. Re-issuing is the same idempotency-key question as timeout. |
| Terminal transport failure (`WC_BINDABLE_TERMINAL_FAILURE` from TerminalFailure drain) | **At the call layer: no automatic retry.** | Once the transport is terminal, the consumer-side proxy rejects every pending entry. Recovery is **application-level**: reconnect (via `reconnect()` if implemented, otherwise construct a new proxy) and decide per-call whether re-issuing is safe (same idempotency question as timeout above). The spec deliberately does NOT auto-replay the pending queue against a new transport, because the consumer cannot tell which entries already reached the producer over the dying transport. |
| Proxy disposed (`WC_BINDABLE_DISPOSED`) | **No — the proxy is not reusable.** | `dispose()` is the consumer's intentional teardown signal. Pending entries reject in caller order with `WC_BINDABLE_DISPOSED`; subsequent calls reject (or throw, for `set()`) with the same code. The only conformant recovery is to construct a new proxy — `reconnect()` MUST throw on a disposed proxy. Differs from terminal-failure recovery, which keeps the proxy alive for `reconnect()` if the implementation supports it. |
| Malformed `sync` ⇒ TerminalFailure (drain code: `WC_BINDABLE_PROTOCOL_ERROR` on the per-pending rejection; transport then goes terminal) | **Same as terminal transport failure.** | Application reconstructs / reconnects. The per-pending code stays `WC_BINDABLE_PROTOCOL_ERROR` (because the trigger was a wire-shape violation, not a normal outage), but the lifecycle exit is the same TerminalFailure → Reconnecting / Disposed path. |
| Producer application throw (`WC_BINDABLE_REMOTE_THROW` or no `code`) | **Treat as application error.** | The producer's command / setter failed for application reasons (validation, business logic, downstream failure). Whether to retry is an application policy decision — the protocol layer expresses no opinion. Inspect `error.code` / `error.message` / `error.cause` to decide. |
| Other `WC_BINDABLE_PROTOCOL_ERROR` (not from TerminalFailure drain) | **No.** | Protocol-level wire bugs (malformed envelopes, unexpected wire state) indicate a producer / consumer / transport version mismatch or implementation bug. Retrying reproduces the failure. Investigate the implementation, declaration fingerprint, or transport adapter. |
| Fire-and-forget `set` silent drop on transient outage | **No, not at this layer.** | `set` has no signal that the message was dropped — the consumer has nothing to retry against. The contract is at-most-once. Consumers that need the message to survive a transient outage MUST use `setWithAck`, which DOES surface the failure and lets the caller make an informed retry decision (subject to the same idempotency rules above). |

> **Idempotency key pattern.** The protocol does not define an idempotency-key convention because it is application-specific. The canonical shape is: the caller generates a unique per-logical-request token (UUID, monotonic counter scoped to the input), passes it as part of the input payload or command argument, and the producer-side handler de-duplicates by checking the token against a persistent or in-memory recent-token set before applying the side effect. This composes with `setWithAck` / `invoke` retries without protocol changes; the spec's role is to be transparent about *when* a retry could double-apply (the table above), not to prescribe the de-duplication mechanism.

### Conformance summary

A wire-format implementation conforms to this extension when:

> Half of these rules have runnable starter vectors in [CONFORMANCE.md](CONFORMANCE.md). At minimum, an Extension 2 implementation should pass vectors **5, 6, 7, 9, 10, 15, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 31, 32, 34, 35, 36, 37, 40, 41, 42, 43, 44, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, and 59** (the `has`-trap pre-sync rule, the `update`-with-no-`value` undefined preservation, `JsonValue` validation, `setWithAck` ordering, the wire baseline's capabilities, the `@wc-bindable/` reserved-prefix rule, the prototype-pollution reserved-names rule, duplicate-pending-`id` rejection, empty-string-`id` rejection, the malformed-`sync` ⇒ terminal rule, malformed-`return` / `throw` per-entry handling, `update.value` absence via key-presence, transport at-most-once delivery, **`dispose()` pending-drain in caller order with `WC_BINDABLE_DISPOSED`**, **cache validity across TerminalFailure / Reconnecting**, **locally-synthesized errors MUST carry `code`**, **`set()` terminal vs transient throw behavior**, **fingerprint `protocol` mismatch ⇒ TerminalFailure (always)**, **the wire baseline's fingerprint**, **non-`protocol` fingerprint mismatch — warn+continue default, TerminalFailure under strict mode**, **consumer-side rejection of `undefined` inputs**, **producer-side inbound validation before touching the Core, with a `set` without `value`**, **the producer-side shell as a relaying applier — command pass-through and return-value validation**, **non-`JsonValue` property values dropped, never converted**, **the order of call-site checks**, **a `sync` response that answers no request and an `update` that precedes the response are dropped**, **`dispose()` and a transport close settle each entry once**, **the producer-side shell's lifecycle**, **`timeoutMs` counted from the call**, **caller order across queued and directly sent calls**, **a declared property the Core does not have**, **nothing lost on the way to the consumer**, **the bound on the length of an `id`**, **the bound on the pre-sync queue**, **undeclared names rejected through the `Promise`**, **call order across methods**, **a signal that is already aborted**, and **unknown envelope fields ignored**), plus any core vectors that apply to the local bind surface it exposes — see CONFORMANCE.md's "Applies to" column for the per-vector scoping. The four entries 27 / 29 / 30 / 34 are core safety vectors — `dispose` semantics, last-known-value cache across reconnect, the code-MUST contract that consumer recovery branches rely on, and the `set()` bifurcation that the entire fast-path-vs-acknowledged-path design rests on. The three entries 35 / 36 / 37 cover the breaking-vs-additive boundary on the `declarationFingerprint` axis: **35 is load-bearing for protocol-identifier breaking changes** (a v1 consumer that warn-logs and continues past a `"wc-bindable-2"` producer silently processes v2 envelopes — the silent-corruption scenario [§ Wire format versioning](#wire-format-versioning) item 4 exists to prevent), 36 makes the consumer refuse a `sync` response it cannot check for a protocol identifier, and 37 pins the default vs strict-mode split for the lighter-weight mismatches. An implementation that passes 5–26 but skips 27 / 29 / 30 / 34 / 35 / 36 / 37 is missing the failure / recovery surface and the versioning-boundary surface the recent spec revisions formalized, so the minimum bar now includes them. The four entries 40 / 41 / 42 / 43 pin the `JsonValue` gate in both directions and the producer-side shell's applier-profile obligations (item 6 below). Pass the applicable subset before claiming Extension 2 conformance; the file is necessary, not sufficient.

1. Every client message and server message matches one of the shapes above.
2. The five design invariants (property-centric, getter-on-producer, JSON shape, FIFO, single-shell) hold.
3. **Producers MUST send the wire baseline and MUST honor `setWithAck`** (the promise resolves only after the JS-level assignment has executed; see Extension 1 § Methods). The baseline is the three capabilities and the declaration fingerprint ([§ Wire baseline](#wire-baseline)); a consumer refuses a `sync` response without it.
4. The undefined-enumeration rule mirrors core's `in`-operator semantics.
5. Reserved names are rejected at proxy construction.
6. The producer-side shell satisfies the applier profile as a relaying applier ([§ Applier profile](#applier-profile)).

#### Implementation-defined behavior (interop variability flag)

The wire format is *almost* fully prescriptive, but a small number of validation behaviors are left to the implementation by design. Each is documented here so cross-implementation testing can target the spot where two conformant implementations might still differ:

- **Symbol-keyed property handling on `JsonValue` validation.** Default normative rule is "reject any object with own symbol keys" (see § Design invariants invariant 3). Implementations MAY opt out for ecosystem compatibility (React's `Symbol(react.element)`, tagged-immutable libraries) by ignoring symbol keys and documenting that they are never transmitted. Two conformant implementations MAY therefore disagree on whether a particular input is `JsonValue`-valid when symbol keys are present; cross-impl consumers SHOULD avoid relying on symbol-keyed values surviving across the wire under any implementation.

All other validation rules — finite-number gate, plain-object prototype check, accessor rejection, sparse-hole rejection, array dense-and-surface-only rule, non-enumerable string-key rejection on plain objects, cycle detection — are fully prescriptive and admit no implementation-defined variation. A `JsonValue` predicate that rejects on one of them in implementation A but accepts in implementation B is non-conformant.

`@wc-bindable/remote` is the **current implementation** and the basis for this specification, but it is **not a conformance oracle**: any normative rule it does not satisfy is listed in [CONFORMANCE.md § Known divergences in the reference implementation](CONFORMANCE.md#known-divergences-in-the-reference-implementation), a list CI checks against the test suite. Where this spec and the package diverge, **the spec is authoritative**. [packages/remote/README.md](packages/remote/README.md) documents its operational specifics (back-pressure caps, logger injection, transport adapter contract for `BroadcastChannel` / `MessagePort` / `Worker`).

---

### Minimal implementation checklist

A minimal conformant Extension 2 implementation should implement the following in roughly this order; each step depends on the ones above it. This list mirrors the normative content above as a build order, not as a substitute for it — every step links back to the spec section that defines it.

1. **Discover and validate the source declaration.** Read `target.constructor.wcBindable` through the core's `getWcBindableDeclaration()` (see [SPEC.md § Discovery API](SPEC.md#discovery-api)). Reject anything that fails the core's schema validation; do not try to repair invalid declarations.
2. **Reject reserved names** at proxy construction (§ Reserved names). A consumer-side proxy MUST NOT be constructible against a declaration whose properties / inputs / commands names collide with the wire's reserved namespace.
3. **Build an observation-equivalent consumer-side declaration** (see [SPEC.md § Discovery Contract](SPEC.md#discovery-contract) → wrapper bullet). Same property / input / command names; synthetic per-property event names; `getter` omitted (the wire delivers already-extracted values).
4. **Synthesize a per-instance subclass** carrying the consumer-side declaration as its `static wcBindable`, so each proxy instance has an isolated `constructor.wcBindable` discoverable by `bind()`.
5. **Implement the `has`-trap contract** for declared `properties` names (§ Consumer-side proxy `has` trap contract). Before the `sync` response has been processed, `name in proxy` MUST be `false` for every declared property name; after `sync`, it MUST be `true` for property names the producer sent in `values` or `undefinedProperties` and `false` for property names the producer omitted from both. `inputs` / `commands` names are **implementation-defined** for `in` — they are not part of this checklist step (see the linked spec section's "Scope: inputs and commands" note). Skipping this step lets core's initial-sync gate fire twice — once early against the empty pre-sync state and once on `sync` arrival — for every property on every bind.
6. **Send `{ type: "sync" }`** on the transport at construction (§ Wire format — client → server).
7. **Process the `sync` response.** Apply the values, dispatch initial-value events (preserving `undefined` per § CustomEvent `detail` and undefined preservation — a plain `new CustomEvent(name, { detail: undefined })` is non-conformant because WebIDL coerces the `detail` to `null`), honor `undefinedProperties` and `getterFailures` (§ Undefined enumeration, § `getterFailures` semantics). Before any of that, refuse a response that lacks the wire baseline (§ Wire baseline), and compare the producer's `declarationFingerprint` to your local fingerprint: a different `protocol` ends the channel, any other difference is a warning (§ Declaration fingerprint).
8. **Validate every outbound `set` / `cmd` payload as `JsonValue`** before handing it to the transport (§ Design invariants invariant 3, consumer-side validation). Reject locally — synchronous throw for fire-and-forget `set`, rejected `Promise` for `setWithAck` / `invoke`.
9. **Serialize at the transport boundary.** `JSON.stringify` on send, `JSON.parse` on receive, even when the underlying channel could carry richer values (§ Transport adapter contract invariant 2). Validation comes first; serialization is step 2.
10. **Preserve FIFO** on the single logical channel between proxy and shell (§ Transport adapter contract invariant 1).
11. **Maintain an `id → pending` table** for `setWithAck` and `invoke`. Match incoming `return` / `throw` envelopes by `id`; drop late envelopes after timeout or abort settles the caller's promise (§ AckOptions).
12. **Send and check the wire baseline.** As a producer, advertise the three capabilities, send the declaration fingerprint, and implement `setWithAck` end-to-end. As a consumer, refuse a `sync` response that lacks the baseline, and send `value` on every `set` (§ Wire baseline).
13. **Make `dispose()` idempotent**, and treat `onClose` as at-most-once (§ Transport adapter contract invariants 3 + 4). If the implementation supports reconnect (it is OPTIONAL per § Lifecycle methods), reconnect by attaching a fresh transport via `reconnect()` on the proxy instance (see § Naming: factory vs class); otherwise consumers `dispose()` the proxy and construct a new one as the equivalent operation.

A producer-side implementation has a symmetric checklist: validate inbound payloads, dispatch declared property events to the connected shell, advertise the capabilities it supports, apply incoming `set` synchronously before acking, route command return values / throws through the wire envelope, and emit the declaration fingerprint on every sync response.

---

## Extension 3 — Initial-Sync Timing for HTMLElements (informational)

The core protocol's `bind(target, onUpdate, { syncOn: "connect" })` option (see [SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection)) handles the common case where the consumer calls `bind()` before the element is attached to the document. The right default depends on **how** the binder gets hold of the target, not just on whether the target is a DOM element:

This section is **non-normative guidance**, not a conformance requirement. Capitalized RFC 2119 keywords are intentionally avoided in the bullets below so a reader scanning for normative claims is not misled — the only normative obligations on `syncOn` choice live in [SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection) and the consumer-side fallback in the core reference implementation. The bullets below describe the recommended *default* an adapter author picks for their published wrapper API.

- **Framework / lifecycle adapters** that call `bind()` from a mounted-element lifecycle hook (React `useEffect`, Vue `onMounted`, Solid `onMount`, Preact `useEffect`, Stencil `componentDidLoad`, Angular `AfterViewInit`, Lit `ReactiveController.hostConnected`, Marko `<lifecycle onMount>`, Mithril `oncreate`, Qwik `useVisibleTask$`, Riot `onMounted`, the element's own `connectedCallback`, …) are best served by the default `syncOn: "call"`. The host already guarantees the element is attached before the hook runs, so deferring is unnecessary and the shadow-DOM limitation on `MutationObserver` does not apply to this path.
- **Imperative binders** that hand the consumer an `el` reference and let the consumer decide when to append it — typical of the VanJS, MobX, RxJS, and Signals adapters in this repository — can default to `syncOn: "connect"` so that callers do not have to sequence `appendChild()` and `binder.bind(el)` manually. The shadow-DOM limitation still applies; consumers who plan to mount into a shadow tree are better served by `syncOn: "call"` from inside the shadow-root host's `connectedCallback`.
- **Headless / non-DOM adapters** (Node, Deno, Workers; or DOM environments where `target` may be a plain `EventTarget` subclass) effectively get `"call"` behavior whatever `syncOn` value they pass — the core implementation falls back to immediate sync when `HTMLElement` / `document` / `MutationObserver` are unavailable. See the "Synthetic / proxy targets fall back to `\"call\"` automatically" blockquote under [SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection). Binders therefore do not need to special-case headless targets.

These are recommendations; adapter authors who pick a different default for a good reason are not out of conformance — they are just deviating from the convention the in-tree adapters follow.

---

## Extension 4 — Composition

This extension defines the **Composition profile**: the interoperability invariants a target MUST preserve in order to expose **multiple wc-bindable source targets as one wc-bindable shell target**, so that existing consumers keep using the same `bind()` / framework-adapter / remote-proxy surfaces unchanged. Where Extension 1 adds invocation semantics on top of a single target and Extension 2 proxies a single target across a transport, Extension 4 exposes **many targets as one target**.

> **Status — normative; authoritative home of the profile.** This section is the authoritative definition of the composition profile. Its tiers T1 and T2 are stable at 1.0; tier T3 is experimental ([§ Stability at 1.0](#stability-at-10)). The companion design document [COMPOSITE.md](COMPOSITE.md) retains the extended rationale, worked examples, candidate package APIs, and open questions; where COMPOSITE.md and this section disagree on a requirement, **this section is authoritative**. Conformance vectors live in [CONFORMANCE.md § Extension 4 — Composition vectors](CONFORMANCE.md). Section numbers in this extension (`§ 1`–`§ 12`) are local to Extension 4.

> **Language / runtime scope.** Unlike SPEC.md's Level 1 protocol contract, this is a **JavaScript single-realm interoperability profile**. The discovery and execution surfaces it pins — `Symbol.for(...)`, `EventTarget`, own properties / getters, `Object.is`, `Object.freeze`, and same-turn / microtask ordering — are JavaScript runtime mechanisms. A non-JS implementation MAY mirror the model, but it cannot claim conformance to this profile unless it exposes an equivalent JS boundary for those pinned surfaces.

> **Relationship to Extensions 1 and 2.** Composition reuses Extension 1's "declaration ≠ execution capability" model: a declared `inputs` / `commands` entry signals only that a name exists, never that it is assignable / invokable. The execution tiers (T2 / T3, below) are defined in terms of Extension 1's call surface; a composed shell that crosses the wire is additionally bound by Extension 2 (reserved names, `JsonValue` payloads). Composition is **not** a security boundary — auth, authorization, rate limiting, and application-payload validation remain upstream concerns exactly as for remote proxying (see [§ Trust boundary](#trust-boundary-shared-by-extensions-1-and-2)).

> **Reading rule for callout blocks.** As in COMPOSITE.md, a blockquote containing RFC 2119 keywords in this extension is **normative** unless it is explicitly introduced as non-normative guidance ("Implementation guidance", "Reference-implementation choice", "Security note"). The `>` formatting is editorial emphasis, not a downgrade of the requirement level.

### Terminology

| Term | Meaning |
|---|---|
| **Source target** | A wc-bindable target included in a composition. |
| **Composed shell** | The target exposed to consumers after composition. |
| **Source id** | A stable local name for a source, such as `s3` or `ai`. |
| **Source name** | A property / input / command name inside one source declaration. |
| **Composed name** | The public name exposed by the shell, commonly `<sourceId>.<sourceName>`. |
| **Event rewriting** | Re-emitting source updates as shell-owned events. |

### Profile tiers

Composition spans distinct capability surfaces that MUST NOT be conflated. The profile defines a base tier plus **two optional, independently-claimable** execution tiers. An implementation states which tiers a given shell **instance** claims (see § Tier-claim discovery surface).

| Tier | Surface | Adds (on top of T1) |
|---|---|---|
| **T1 — Observation-only** | Property observation | Base. §§ 1–7, 10, 11, and the T1 rules of § 12 (discovery, declaration shape, name mapping, collision policy, initial sync, event rewriting, getter semantics, lifecycle, immutability). |
| **T2 — Local facade** | `shell[N] = v` / `shell[N](...)` | § 8 (input assignment delegation), § 9 (command method delegation), the cross-surface collision rule in § 4 (T2 materializes names as members of one object), and the Extension 1 applier profile A1–A3 as a relaying applier ([§ Applier profile](#applier-profile)). |
| **T3 — Extension-1-capable** | The full Extension 1 consumer-side call surface: `set` / `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` (plus the mandatory `dispose`) | The Extension-1 routing rules in §§ 8–9 (resolve the composed-name argument to the same source member), the T3 rules of § 12, and — for a delegation kind classified plain-local (§ 8) — the applier profile A1–A3 as a relaying applier ([§ Applier profile](#applier-profile)). NOT subject to the § 4 cross-surface collision rule (its names are string arguments, not materialized members). |

- T2 and T3 are **siblings, not a stack**: an implementation MAY claim **T1 only**, **T1 + T2**, **T1 + T3**, or **T1 + T2 + T3**.
- A **T3** claim is a claim of **full Extension 1 conformance**. A shell exposing only some of those methods is **not** T3; it MUST expose such a smaller surface under its own name. See [§ Methods](#methods) for the authoritative Extension 1 surface.
- A **T1** shell MAY still *declare* `inputs` / `commands`, but for tooling / docs / codegen only — the metadata alone installs no delegation. A T1 shell therefore **cannot** serve writable inputs / invokable commands over the wire; it can be exposed remotely for **observation** only (see § Remote interop).
- The MUSTs in §§ 8–9 apply **only** to the tier each rule names.

> **T3 (consumer-facing) vs. remote-producer capability.** `@wc-bindable/remote`'s `RemoteShellProxy` drives a producer only through the **local facade (T2)** — an inbound `set` becomes a property assignment (`core[name] = value`) and an inbound `cmd` becomes a method call (`core[name](...)`). T3's own `set` / `invoke` methods are a *consumer-facing* surface that `RemoteShellProxy` never calls. Therefore: writable / invokable remote exposure requires **T2**; a T3-only shell does **not** satisfy it; observation-only remote exposure needs no execution tier.

### Tier-claim discovery surface

A composed shell's tier claim is **not** derivable from `constructor.wcBindable` (the core declaration carries no composition metadata, and a declared `inputs` / `commands` entry signals only that a name exists). A T1 shell and a T2/T3 shell can present byte-identical declarations. The profile therefore pins **one standard discovery surface** every composed shell MUST support.

> **Standard tier-claim surface (MUST).** A composed shell MUST expose a property keyed by the well-known symbol `Symbol.for("wc-bindable.composite.tiers")` whose value is an object carrying **at least** these four required fields, describing **this instance's** claim:
>
> - `protocol: "wc-bindable.composite"` — identifies the discovery object.
> - `version: number` — an **integer `>= 1`** naming the **composite profile** version this object conforms to (this profile is `1`). A consumer MUST read `version` before relying on any other field. **Unlike core's "accept every integer `>= 1`" rule ([SPEC.md § Versioning](SPEC.md#versioning)), this field is a fail-closed compatibility gate**: consumers MUST NOT apply that rule here.
>   - **Fail-closed on unsupported `version` (MUST).** A consumer that does not support the advertised `version` MUST treat the tier claim as **unavailable**: it MUST NOT render execution affordances on the basis of `localFacade` / `extension1` (falling back to "treat as observation-only until confirmed"), and MUST ignore the optional fields except for diagnostics. `protocol !== "wc-bindable.composite"` is treated the same way.
> - `localFacade: boolean` — `true` ⇒ this instance claims T2.
> - `extension1: boolean` — `true` ⇒ this instance claims T3. (Both `false` ⇒ T1-only.)
>
> The value MUST reflect the instance actually in hand, not merely what the producing implementation is capable of. Reading the symbol MUST NOT throw and MUST be stable for the shell's lifetime.

> **Ownership and mutability (MUST).** The symbol MUST resolve as an **own** property of the shell (a data property or own getter), not via the prototype chain. Every read MUST yield the same logical claim (an own getter MUST be idempotent and side-effect-free). The returned object SHOULD be frozen (`Object.freeze`), and consumers MUST treat it as **read-only**; an implementation MUST NOT hand out a shared mutable object whose later mutation would change what another consumer already observed.

> **Open shape (MUST ignore unknown fields).** The object MAY carry additional fields; consumers MUST ignore fields they do not recognize, and a validator MUST NOT reject the object for carrying fields beyond the required ones. The name space splits in two:
> - **Profile-defined fields** are reserved by this profile. The four required fields above, plus two **conditionally-required** reserved fields: `remoteCompatible: boolean` (§ Remote interop) — a shell claiming remote compatibility MUST set it `true`; absent ≡ `false` — and `reconnectResync` (§ 10) — a shell that detaches/reinstalls listeners across reconnect MUST set it to one of `"unconditional" | "changed-only" | "silent"`; a shell with no such gap MAY omit it. Future revisions MAY reserve further plain names; an implementation MUST NOT repurpose a plain name.
> - **Implementation-private fields** MAY be attached but MUST use an implementation namespace (e.g. `"myImpl:foo"` or a `vendor`-prefixed name) so they cannot collide with a present or future profile-defined name. A plain-named private field is non-conformant.

A package-level conformance document is **not** a substitute for the per-instance symbol: "this implementation *supports* T3" does not tell a tool whether *this instance* claims it. Until a tool has confirmed a T2 or T3 claim through this surface, it **MUST NOT** present a declared input as assignable or a declared command as invokable — it MUST treat declaration-only `inputs` / `commands` as descriptive metadata and render no execution affordance.

> **Security note — the claim is a hint, not a permission.** Any object in the same JS realm can set `Symbol.for("wc-bindable.composite.tiers")` (and the Extension-1 marker, § 8) to arbitrary values; these symbols are forgeable and carry no authenticity guarantee. A devtool / automation runner / adapter MUST NOT treat a `true` claim as permission to perform an action it would not otherwise be allowed to perform — composition is explicitly **not** a security boundary, and auth / authz remain upstream concerns. Reading the claim to decide *whether to show a set/invoke control* is fine; reading it to decide *whether the caller is allowed to* is not. (This restates the [§ Trust boundary](#trust-boundary-shared-by-extensions-1-and-2) responsibility; the binding statement lives there.)

### 1. Discovery

A composed shell MUST expose its synthesized declaration through `target.constructor.wcBindable`, and MUST NOT require consumers to read `target.wcBindable`. If per-instance declarations are needed, the shell MUST use an isolated constructor pattern (e.g. a generated subclass per composed target), the same shape remote proxies use for declaration isolation (see [SPEC.md § Discovery Contract](SPEC.md#discovery-contract)).

### 2. Declaration shape

The synthesized declaration MUST satisfy the core `WcBindableDeclaration` schema ([SPEC.md § Schema](SPEC.md#schema)). The profile SHOULD NOT add required composition-specific fields to the declaration object itself — core consumers MUST be able to ignore composition entirely and still bind to the shell.

A composed shell MUST NOT carry a source input's `attribute` hint into its synthesized declaration unless the shell itself maps that attribute, on its own element, to the composed input. (The source's hint names an attribute of the source element, not of the shell; see [§ The `attribute` hint](#the-attribute-hint).) A source command's `requires` hint is likewise rewritten rather than copied — see [§ 9](#9-commands).

### 3. Name mapping

Each exposed property / input / command MUST map to exactly one source member.

The same underlying source object MAY appear behind more than one composed name or more than one source id. Those are distinct exposed members for naming and delegation, and the shell MAY keep separate lookup tables or even separate listener registrations for them. **But aliasing does not relax § 6's determinism requirements:** when two or more composed properties are backed by the same underlying source-event occurrence, the shell's observable result MUST still be equivalent to **one shared extract → commit → dispatch cycle** across that whole set, even if the implementation internally reached them through multiple aliases or duplicate listener registrations. The profile does not require listener deduplication across aliases, but it does require **alias-transparent fan-out semantics**. This is a rule about one shell and its own sources. What an outer shell owes when it reaches one source through intermediate shells is in § 6.

Composition graphs MUST be **acyclic at construction time**: a shell MUST NOT depend on itself, directly or transitively, as one of its own sources. Because the declaration and tier claim are fixed before observation begins (§ 11), a cyclic composition has no conformant construction order.

The mapping SHOULD be modeled internally as structured data (`{ source: string; name: string }`). String forms such as `"s3.progress"` MAY be used as display names, but implementations SHOULD NOT parse them as the only source of truth — source names are not forbidden from containing dots, so splitting on `.` is ambiguous. The recommended default composed name is `<sourceId>.<sourceName>`.

An implementation that uses the default `<sourceId>.<sourceName>` naming MUST reject, at construction, an empty source id and a source id containing `.`. An implementation that requires every composed name to be given explicitly MAY relax the `.` restriction but still SHOULD reject an empty source id. Aliases are permitted but MUST still resolve to one source member unambiguously. Source ids are local labels, not source-declaration members, so the § 4 reserved-name rules do not apply to them.

> **Implementation guidance — prototype-pollution-safe source maps.** Because source ids are not wire names, the § 4 reserved-name rule does not cover them, but a JS implementation that stores id-keyed lookup tables as plain objects can still trip over `__proto__` / `constructor` / `prototype` *as map keys*. Implementations SHOULD key source maps with a `Map` or a `null`-prototype record (`Object.create(null)`), and MAY reject prototype-pollution-prone source ids at construction.

### 4. Collision policy

The synthesized declaration MUST NOT contain duplicate names within `properties`, within `inputs`, or within `commands`. A configuration that would put two **different** source members under one composed name in the same list MUST be rejected at construction. The shell MUST NOT keep one of them and drop the other: which member the name reaches would then depend on the implementation. The same holds for a configuration that gives one source id to two sources, since the id then no longer names one source: it MUST be rejected at construction. A configuration that only states the same mapping twice — the same composed name for the same member of the same source — is not a collision: an implementation MAY reject it or keep one entry.

**Reserved (wire) names.** An implementation that claims remote compatibility MUST reject **the entire wire profile's reserved-name set** by applying the **same reserved-name decision** that [§ Reserved names](#reserved-names) defines normatively — a name is rejected here if and only if that section would reject it. Where it can share the wire validator it SHOULD do so rather than re-implement the predicate; the profile does **not** keep its own normative copy of the set (that is what prevents drift). As of the current § Reserved names the minimum is: any name whose first 13 characters compared case-insensitively equal `@wc-bindable/`; and the exact strings `__proto__`, `constructor`, `prototype`. (Note the default *event* naming in § 6 uses the `@wc-bindable/composite:` namespace, but that is an event name, not a declared `name`; a composed **name** beginning with `@wc-bindable/` MUST be rejected under remote compatibility.) The reference implementation SHOULD reject this whole set **by default** even when remote compatibility is not claimed, because a name that can never be remoted has little upside.

**Fixed-API collisions (MUST).** A composed name that, once materialized, would shadow a member the shell requires as fixed public API MUST be rejected at construction. The reserved fixed-member set is the union of an **all-tiers base set** and the **per-tier sets** for whatever tiers the shell claims:

- **All tiers** (discovery + bind-target operational surface), reserved in **every** tier including T1:
  - **`constructor`** — core discovery reads `target.constructor.wcBindable`; a composed property named `constructor` breaks discovery.
  - **`addEventListener` / `removeEventListener`** — the consumer-side EventTarget surface `bind()` depends on — and **`dispatchEvent`** when the shell is also a dispatchable event source. Materializing any of these as a property getter corrupts the listener-install surface and initial sync.
  - **`__proto__` / `prototype`** — **MUST** reject when remote-compatible (they are in the wire reserved set) and **SHOULD** reject even for a local-only shell, because materializing them can corrupt the object's prototype chain. (The tier-claim symbol is symbol-keyed and cannot collide with a string composed name.)
- **T3** additionally reserves `set`, `setWithAck`, `setWithAckOptions`, `invoke`, `invokeWithOptions`, and `dispose`. A T3 shell MUST reject a composed name equal to any of these (or alias it).
- **T2** additionally reserves whatever own members it materializes for the local facade.
- A **T2 + T3** shell applies the base set plus both per-tier sets.

An implementation MAY reserve *additional* internal members, documented per the implementation-defined-extensions allowance in [§ Reserved names](#reserved-names).

**Cross-surface collisions (T2 only).** Core's name-uniqueness rule is per-array — a name MAY appear once each in `properties`, `inputs`, and `commands` simultaneously, because core never materializes those names as members of one object. A **local facade (T2)** does: a property becomes a readable member, an input an assignable member, a command a callable member of the *same* object. A T2 shell MUST therefore reject any name that collides **across** `properties`, `inputs`, and `commands`. This rule does **not** apply to a T3-only shell (its `set` / `invoke` route a composed name passed as a *string argument*, so a name appearing in both `inputs` and `commands` is unambiguous). A shell claiming **both** T2 and T3 is bound by the T2 rule for whichever names it materializes as members.

### 5. Initial synchronization

For every exposed property name `N`, the shell MUST surface the current composed value through ordinary property access, gated by the same `in` check core uses ([SPEC.md § Initial Value Synchronization](SPEC.md#initial-value-synchronization)):

- `N in shell` MUST reflect whether the mapped source member is currently known/present — it MUST NOT unconditionally return `true`.
- For a **synchronous local source**, `N in shell` is `true` and `shell[N]` returns the source's current value once the source itself reports the property present (`N_source in source`).
- For a **remote-proxy source** (or any source whose value arrives asynchronously), `N in shell` MUST be `false` until the source's value is known, then `true` once a value (or an explicit `undefined`) has been observed. A composed shell wrapping a remote source MUST preserve that source's `has` behavior (see [§ Consumer-side proxy `has` trap contract](#consumer-side-proxy-has-trap-contract)) rather than masking it with a blanket `true`.

The correctness of initial sync still depends on each source honoring core's getter/property parity requirement: when a source declaration uses a custom event `getter`, the source property the shell reads for initial sync MUST represent the same logical value the getter would later extract from the event. If a source violates that core invariant, the mismatch is inherited by the shell rather than repaired by composition.

**A source accessor that throws is never swallowed**, and no value is delivered in its place. When the shell answers `shell[N]` by reading the source and the read throws, the error MUST reach the reader unchanged. A consumer's `bind(shell, …)` then does what core requires of it ([SPEC.md § Teardown Contract](SPEC.md#teardown-contract)): it removes the listeners it installed on the shell and rethrows, as it would on the source itself. The shell keeps its own source listeners; a consumer's bind does not decide them (§ 10). When the shell itself reads its sources as part of its own setup, a read that throws is a setup failure: the shell is in the same position as core's install-time initial-sync throw, and MUST tear down any source listeners it already installed before propagating the error. In neither case does the § 12 getter-failure isolation rule apply; that rule is about a getter applied to a source event. A source whose `in` check throws is not known to have the member, and `N in shell` is `false`.

A shell learns a source's state when the shell is set up, and from then on from the source's events. Two things follow. First, a shell that is set up later than it is created — an element shell that creates its sources on first connection — reports no property present until then, and it need not dispatch a shell event for the values that become readable at setup: a consumer that bound earlier is in the position core describes for an element that is not connected yet, and defers its initial read ([SPEC.md § Deferring the Initial Sync Until Connection](SPEC.md#deferring-the-initial-sync-until-connection)). Second, a source member that becomes present, or changes, without its declared event — which a conforming producer does not do ([SPEC.md § Producer Obligations](SPEC.md#producer-obligations)) — need not show in `N in shell` or `shell[N]` before the source's next event for it. A shell that reads its source on demand MAY show it at once. The shell MAY implement property access with generated getters, a `Proxy`, or any equivalent mechanism; the observable behavior is what matters.

### 6. Event rewriting

A composed shell MUST expose shell-owned event names in its synthesized `properties` descriptors. The shell SHOULD NOT expose source event names directly (reusing them leaks implementation details and collides when multiple sources share an event name). Recommended default event naming is `@wc-bindable/composite:<composedName>`, or another implementation-owned namespace that cannot collide with source events.

**Each exposed property MUST map to a distinct shell-owned event name.** The default naming satisfies this automatically (composed names are unique per § 4); a different naming scheme MUST preserve the same one-property / one-event-name uniqueness.

**Fan-out dispatch (shared source events).** A single source event MAY back more than one exposed property (core permits multiple property descriptors to share one `event`, discriminated by `getter` — the `value` / `status` on one `my-fetch:response` event is canonical). **The fan-out set is defined by the underlying source-event occurrence, not by source-id boundaries:** if the same source object is among the shell's sources under more than one source id, or one of its members is exposed under more than one composed name, every composed property backed by that one occurrence belongs to the same three-phase cycle. Here, an **occurrence** means one `dispatchEvent(...)` call on one of the shell's **own sources** — the `EventTarget`s the shell was constructed over — the unit that delivers the same `Event` instance to every listener for that dispatch.

When a source event fires, the shell MUST process it in **three ordered phases**:

1. **Extract.** Evaluate **every** exposed source property mapped to that occurrence (not only the first), applying each property's getter per § 7, and collect successfully-extracted values into a **temporary buffer**. A getter that throws is caught per § 12 (reported, and that property omitted from the buffer); its siblings are still evaluated. The shell MUST NOT write any extracted value to its readable cache / `in` presence during this phase.
2. **Commit.** After all getters have run, commit the buffered values to the readable cache and `in` presence (§ 5) for every successfully-extracted property — still **before any shell event for this occurrence is dispatched**.
3. **Dispatch.** Then dispatch **one** shell event per buffered (committed) property, in declaration order, on each property's own shell-owned event name.

Separating extract from commit guarantees **no getter ever observes a partially-updated cache** (every getter in one fan-out sees the pre-event state). The pre-event state is what the shell has committed. For a property it has not committed yet, it is what § 5 reads from the source, and a source that updates its property before dispatching already holds the new value there. Separating commit from dispatch guarantees the **sibling-read snapshot**: a listener on `A`'s shell event that synchronously reads `shell["B"]` observes `B`'s **new** committed value. A property whose getter throws is neither committed nor dispatched while its successful siblings are. This makes the per-property fan-out deterministic rather than implementation-defined.

**A composed shell used as a source is a source like any other.** What an outer shell observes is the inner shell's shell events — one `dispatchEvent(...)` per inner property (phase 3) — not the event further down that caused them, and each of them is an occurrence of its own. An outer shell MUST run one cycle per such occurrence, in the order the occurrences happen, and MUST NOT hold one back in order to merge it with another: that would be the deferral the re-dispatch timing rule below forbids. Two consequences:

- **A chain.** Two properties that share one event at the innermost source reach the outer shell as two occurrences. The inner shell has committed both before it dispatches either, so `inner[B]` is already new while the outer shell handles `A`; the outer shell's own value for `B` is committed in the cycle for `B`'s occurrence.
- **A diamond.** When an outer shell reaches one source through two intermediate shells, one event on that source produces one cycle at the outer shell **per path**, in the order the intermediate shells receive the event (the order in which they installed their listeners on the source). Each cycle is complete, and every rule of this section holds within it.

In both cases the sibling-read snapshot holds within a cycle and not across cycles. A listener on the outer shell's event for a property that arrived through one occurrence, reading a property that arrives through a later one, observes the value the outer shell last committed for it, not the new one: the cycle that commits the new one has not run yet. Every path has been processed by the time the innermost `dispatchEvent(...)` returns. A composition that needs one cycle across such properties lists the source itself among the outer shell's sources, where the alias rule above applies.

> **Implementation guidance — fan-out multiplies synchronous work.** One source event can fan out to many composed properties, and nested shells / reentrant listeners multiply that cost further. Composition is not a security boundary, but implementers and operators SHOULD treat deep or wide graphs as a synchronous-cost amplifier when reasoning about performance.

**Re-dispatch timing — synchronous, no batching (MUST).** When a source event fires, the shell MUST perform the value-cache update and the shell-event dispatch **synchronously, within the same call stack** as the source event listener — it MUST NOT defer to a microtask, later task, or batched flush, and MUST NOT deduplicate or coalesce repeated source events. This mirrors core's "every event produces a callback, no batching/dedup" rule ([SPEC.md § Repeated Events for the Same Property](SPEC.md#repeated-events-for-the-same-property)). Within one occurrence the per-property fan-out dispatches in declaration order. **Across different sources the profile guarantees no total order** beyond each source's own synchronous propagation — the shell does not reorder, interleave, or serialize events from independent sources.

**Value-update-before-dispatch ordering (MUST).** For each composed property the shell dispatches, it MUST update the property's readable value and its `in` presence (§ 5) **before** dispatching the corresponding shell event, never after. A consumer reading `shell[N]` from inside a shell-event listener MUST observe the **new** value.

**Reentrant source events dispatch immediately (nested), not queued (MUST).** A shell-event listener MAY synchronously cause another source event to fire (e.g. write-back to a source). The shell MUST process that reentrant occurrence immediately and nested — running its own full extract → commit → dispatch cycle to completion before the outer cycle's dispatch phase resumes — and MUST NOT queue it (queuing would re-introduce batching and make ordering implementation-defined). Consequences the shell MUST honor: the reentrant cycle's commit phase runs against the **already-committed state of the outer cycle** (the outer commits before it dispatches); after the nested cycle completes, the outer cycle continues dispatching its remaining listeners, which now observe whatever the reentrant cycle committed (the cache is monotonic forward, never rolled back). This is the same nesting model the DOM uses for synchronous `dispatchEvent` re-entry.

If the shell exposes `dispose()` and a shell-event listener calls it synchronously during phase 3, `dispose()` MUST NOT retroactively cancel the already-buffered dispatch list for that same occurrence. The shell MUST finish dispatching the current cycle's already-committed properties in declaration order, then apply the disposed state to future source observation and pending-call handling per § 10 / § 12.

### 7. Getter semantics

The shell MUST preserve the observable getter semantics of each exposed source property. When a source property descriptor includes a custom `getter`, the shell MUST apply that getter to the source event and re-emit the already-extracted value on the shell event. Use a **presence check** on `getter`, not `getter?.(...) ?? sourceEvent.detail` — the `??` form discards a getter that intentionally extracts `undefined` / `null`. This matches core, which applies the declared getter and uses its result as-is, only falling back to the default getter when none is declared ([SPEC.md § Default Getter](SPEC.md#default-getter)).

Getter execution is part of phase-1 extraction only. A getter MAY read shell state but MUST NOT synchronously cause a source event to fire or otherwise re-enter the shell's source-event pipeline (reentrant source events are defined only for phase-3 listener dispatch, § 6). The synthesized shell property descriptor SHOULD omit `getter` so the default `event => event.detail` getter reads the already-extracted value.

> **Undefined / null preservation is a MUST; the mechanism is implementation-defined.** When a source getter (or the default extraction) yields a top-level `undefined` or `null`, the shell MUST deliver that exact value to a consumer binding the shell — observably identical to what a local consumer binding the source directly would have seen. A plain `new CustomEvent(shellEvent, { detail: undefined })` does **not** satisfy this (the `detail` boundary surfaces top-level `undefined` as `null`). The shell MUST use a mechanism that round-trips the value faithfully — a synthesized property `getter` returning the preserved value, a sentinel-envelope `detail` its own getter unwraps, or a non-`CustomEvent` internal event type. Only the observable result is normative: `undefined` stays `undefined`, `null` stays `null`. (This is the same representation gap Extension 2 addresses on the wire with `undefinedProperties`; locally there is no JSON boundary, so the shell simply preserves the JS value.)

### 8. Inputs

> **Execution-tier rule.** A **T1** shell MAY declare `inputs` as pure metadata and install no assignment delegation. The delegation MUSTs below bind a shell only once it claims an execution tier — property-assignment applies to **T2**, `set` / `setWithAck` applies to **T3**.

**T2 (local facade).** If a T2 shell exposes an input, assignment to the composed input member MUST delegate to the mapped source input (default: property assignment, `shell["ai.prompt"] = v` → `aiSource.prompt = v`).

**T3 (Extension 1).** If a T3 shell exposes an input, its `set()` / `setWithAck()` / `setWithAckOptions()` MUST resolve the composed input name to the mapped source input. When a shell claims both T2 and T3, both surfaces MUST resolve the same composed name to the same source input.

> **T3 inherits the full Extension 1 contract; this section defines only source routing.** Beyond name resolution, a T3 surface MUST behave exactly as a consumer-side Extension 1 surface — method signatures, the mandatory `setWithAckOptions` / `invokeWithOptions` variants, `AckOptions` lifecycle (`signal`, `timeoutMs` and its documented default), at-most-once vs. acknowledged delivery, and the error-envelope / `error.code` rules all follow [§ Methods](#methods) and [§ Error envelope](#error-envelope) unchanged.
>
> **Caller-order is scoped to a single source / logical channel.** Extension 1's order guarantee is about one proxy's single logical channel; a composite fans calls out to many sources, so it cannot inherit that globally. The shell MUST begin delegation in the order calls were received (it MUST NOT reorder before handing each to its mapped source); calls to the **same source** inherit that source's ordering contract; calls to **different sources / channels** get **no** guaranteed producer-side relative order — cross-source sequencing is the caller's responsibility.
>
> **Default-timeout ownership (uniform shell contract).** A T3 shell MUST pick one of two policies and **document which**. A "no-default-timeout call" means the caller supplied no effective `timeoutMs` (`setWithAck(N,v)` / `invoke(N,…)`, **and** `*WithOptions` where `opts` is omitted/`undefined` or carries `timeoutMs: undefined`); such a call MAY still carry other `AckOptions` (most importantly a `signal`), which MUST be preserved.
> - **Normalize (recommended):** the shell defines its own default `timeoutMs` and **merges** it into every no-default-timeout call before delegating — `source.setWithAckOptions(M, v, { ...opts, timeoutMs: shellDefault })` / `source.invokeWithOptions(M, args, { ...opts, timeoutMs: shellDefault })` — keeping the caller's `signal` and any other `AckOptions` verbatim. It MUST NOT forward only `{ timeoutMs: shellDefault }` when the caller passed a `signal` (that would drop the abort capability). The bare `source.setWithAck` / `source.invoke` form is never used under Normalize.
> - **Inherit-and-document:** the shell does not normalize; a no-default-timeout call is delegated bare (when it carries no other `AckOptions`) or as `source.setWithAckOptions(M, v, opts)` (when it carries a `signal` but no `timeoutMs`). The shell MUST document that its effective default is per-source.
>
> Either way, an *explicit* `timeoutMs` (including `0`) is always forwarded unchanged, and the caller's `signal` is **always** forwarded. A pre-aborted `signal` is rejected before delegating (§ 12).

The profile MUST also fix **what the shell calls on the source**, because the answer depends on the source's own capability:

- **Extension-1-capable source** (exposes the full input-kind subset — `set`, `setWithAck`, **and** `setWithAckOptions`; e.g. a `RemoteCoreProxy`): the shell MUST delegate to the matching method (`shell.set(N,v)` → `source.set(M,v)`, etc., forwarding the same `AckOptions`), so the source's at-most-once vs. acknowledged semantics, timeout/abort handling, and error codes propagate end-to-end. A `shell.setWithAck()` resolves only when the **source's** ack arrives. Because `AckOptions` are forwarded, `abort` / `timeout` are owned by the **source** (see § 12 pending-call lifecycle); the shell adds only `dispose()` as its own terminal.
- **Plain local source** (no Extension-1 surface): the shell wraps local assignment in Extension-1 semantics — `set()` does the assignment fire-and-forget; `setWithAck()` / `setWithAckOptions()` perform the assignment and resolve once it returns without throwing, or reject with the thrown error. A **pre-aborted** signal and **invalid options** MUST be checked before the assignment and reject without assigning, but `timeoutMs` **cannot preempt a synchronous setter** — the profile does NOT require `WC_BINDABLE_TIMEOUT` for synchronous local assignment (an implementation MAY ignore `timeoutMs` for that path).

**Three-way capability classification (MUST).** A shell detects source capability by feature-testing the methods it will actually call, and MUST classify each source per delegation kind into one of **three** states (not two). The default is **auto**:

- **Fully Extension-1-capable** — exposes the *entire* required subset for that kind (inputs: `set`, `setWithAck`, **and** `setWithAckOptions`; commands: `invoke` **and** `invokeWithOptions`) **and** advertises the marker (below). The shell delegates to the source's Extension 1 methods.
- **No Extension 1 surface at all** — exposes *none* of those methods for that kind (a genuine ordinary local target). Only then MAY the shell use the plain-local path.
- **Partial Extension 1 surface** — exposes *some but not all* required methods for that kind. The shell MUST reject at construction; it MUST NOT silently fall back to local assignment (which could corrupt a proxy's internal state) and MUST NOT call the missing method.

Test the specific methods (`typeof source.setWithAckOptions === "function"`, etc.), not source kind. A source MAY be fully capable for inputs but plain-local for commands or vice versa; the two kinds are classified independently.

> **`auto` requires a positive marker, not method names alone.** Core does NOT reserve `set` / `setWithAck` / `invoke` / … as input/command names, so method names alone misfire in both directions (a local source with a command literally named `invoke` looks *partial*; one exposing `set`+`setWithAck`+`setWithAckOptions` looks *full* and would be silently misrouted). Therefore a source counts as Extension-1-capable under `auto` only if it both exposes the full required subset **and** advertises the standard marker at `source[Symbol.for("wc-bindable.extension1")]`. Full method set present but marker **absent** ⇒ the source is **ambiguous**: the shell MUST NOT route it as Extension 1 and MUST reject at construction unless an explicit override disambiguates it.
>
> **The marker is a versioned discovery object** (same fail-closed reason as the tier claim):
>
> ```typescript
> { protocol: "wc-bindable.extension1", version: 1, inputs: boolean, commands: boolean }
> ```
>
> where `inputs` / `commands` state which delegation kinds the source supports. A consumer MUST read `protocol` / `version` first and **fail closed on an unsupported `version` or unrecognized `protocol`** — treating the source as *not* marker-capable (hence ambiguous under `auto`, resolvable only by an explicit override). Unknown fields are ignored (open shape); `version` MUST be an **integer `>= 1`**. The marker MUST obey the same access rules as the tier-claim object (own property/getter, stable, read-only, and a **throwing read ⇒ marker unavailable**).
>
> **Composite-to-composite interop.** A composed shell that claims **T3** and is intended to be usable as a source for another composite SHOULD also expose the marker at `Symbol.for("wc-bindable.extension1")`, with `inputs` / `commands` reflecting the kinds it actually routes. If a shell exposes both the composite tier claim and the marker, they MUST agree: a shell with `extension1: true` on the tier claim MUST NOT advertise a contradictory marker, and one with `extension1: false` MUST NOT present itself as Extension-1-capable via the marker.
>
> **Legacy shorthand:** a bare boolean `source[Symbol.for("wc-bindable.extension1")] === true` MAY be accepted as a v1 shorthand for `{ protocol: "wc-bindable.extension1", version: 1, inputs: true, commands: true }`. Implementations SHOULD emit the object form.
>
> **Standardization status.** This marker is introduced by this profile. A third-party source implementing only Extensions 1/2 (including current/legacy `@wc-bindable/remote` proxies) does **not** advertise it and is *intentionally ambiguous under `auto`* — delegating to it requires the explicit `extension1` override. `auto` detection is a convenience, not the interop contract; the explicit override is the guaranteed-interoperable path. The marker's `Symbol.for(...)` value is **forgeable** and carries no authenticity guarantee (same trust caveat as the tier claim): a shell MAY read it to *route* but MUST NOT treat it as authorization.
>
> **Override (interop requirement).** Independently of detection, an implementation MUST provide a way to override classification per delegation kind, so a legal local source is never permanently locked out by a name collision and an unmarked-but-genuine Extension 1 source can be opted in. The three modes:
> - **auto** (default) — the marker-gated full / none / partial / ambiguous classification above.
> - **local** — treat the source as an ordinary local target; Extension-1-looking names (and any marker) are ignored; no partial/ambiguous rejection.
> - **extension1** — assert the source is Extension-1-capable; delegate to its Extension 1 methods and reject at construction if the full required subset is absent. (Also how a genuine but unmarked Extension 1 source is opted in.)
>
> The override **MUST be expressible per delegation kind** (input-kind and command-kind are classified independently). A whole-source value is a permitted shorthand for "both kinds"; a per-kind value MUST take precedence.

The profile does not require a shell to expose every source input; it MAY expose an allowlist.

### 9. Commands

> **Execution-tier rule.** A **T1** shell MAY declare `commands` as pure metadata with no invocation delegation. The method-call rule applies to **T2**, the `invoke` rule to **T3**.

**T2 (local facade).** If a T2 shell exposes a command as a callable member, invoking it MUST delegate to the mapped source command (default: `await shell["ai.run"](...args)` → `await aiSource.run(...args)`). The facade calls a member of the source, and a declaration promises no member: when the source has no method of that name, the call MUST fail with a synchronous `TypeError`, as `source[M](...)` itself does, and MUST NOT be dropped or reported as done. A T2 claim says that the shell delegates; it does not say that every source it delegates to can be called.

**T3 (Extension 1).** If a T3 shell exposes a command, its `invoke()` / `invokeWithOptions()` MUST resolve the composed command name to the mapped source command. When a shell claims both T2 and T3, both MUST resolve the same composed name to the same source command. The full-Extension-1-contract note in § 8 applies identically. Delegation target depends on the source's command-kind capability, classified by the three-way rule in § 8 (full → `invoke` + `invokeWithOptions`; none → plain local; partial → reject in auto mode), tested independently and subject to the same per-kind override:

- **Extension-1-capable source** (`invoke` **and** `invokeWithOptions`): the shell MUST delegate (`shell.invoke(N, ...args)` → `source.invoke(M, ...args)`; `shell.invokeWithOptions(N, args, opts)` → `source.invokeWithOptions(M, args, opts)`, forwarding the same `AckOptions`), subject to the default-timeout policy of § 8.
- **Plain local source** (no `invoke`): the shell wraps the method call — `invoke()` calls `source[M](...args)`, resolves with the return value (awaiting it if thenable), or rejects with the thrown error / rejection, honoring inherited `AckOptions`. A pre-aborted signal and invalid options are checked before the call. Unlike the synchronous-setter case in § 8, `timeoutMs` **is** meaningful when the method returns a thenable: the shell races the awaited thenable against the timeout and rejects with `WC_BINDABLE_TIMEOUT` if it elapses first (the source method keeps running — the timeout is local, no cancellation is sent). For a synchronous return there is nothing to await, so `timeoutMs` does not apply.

If the source declaration marks a command `async: true`, the shell MUST preserve that hint in the synthesized command descriptor (read straight from the source descriptor; the shell never infers asynchrony). In the first profile version a composed command MUST map to exactly one source command — **command fan-out is out of scope**.

If the source declaration gives the command a `requires` hint ([§ The `requires` hint](#the-requires-hint)), the shell MUST NOT copy it unchanged: its names are source-member names, which in the synthesized declaration either do not exist or name a different member. For each name the shell either emits the composed name under which it exposes **that same source member** — the composed property if it exposes one, otherwise the composed input — or leaves the name out. A hint left with no names is omitted. Leaving a name out keeps the synthesized declaration true, since each name is a necessary condition on its own, but it under-declares: a shell SHOULD expose the members that its exposed commands require.

### 10. Lifecycle and teardown

On final teardown (dispose, or whatever terminal lifecycle event the implementation defines), a composed shell MUST remove every source event listener it installed — leaking source listeners is the failure this section prevents. Whether the shell *also* detaches listeners on a non-terminal disconnect (e.g. a DOM `disconnectedCallback`) is an implementation choice: a DOM shell MAY detach on disconnect and reinstall on reconnect; a headless shell with no such lifecycle keeps its listeners for its whole life. Both are conformant.

The shell's **source-subscription lifecycle is owned by the shell itself, not by downstream consumers binding to the shell**. A consumer's `bind(shell, …)` / unbind cycle adds or removes listeners on the shell only; it MUST NOT be the event that decides whether the shell installs or removes its own source listeners, except insofar as the shell instance itself is created, connected, disconnected, or disposed as part of the broader application lifecycle.

**`dispose()` obligation by tier.** A **T3** shell MUST expose `dispose()` (part of the mandatory Extension 1 surface, [§ Lifecycle methods](#lifecycle-methods)): idempotent, and after it `set()` throws while `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions` reject. A **T1 or T2** shell is not required to expose `dispose()`; if it does, that API SHOULD be idempotent and SHOULD make subsequent delegation fail predictably. Either way the final-teardown listener-removal MUST holds regardless of the terminal trigger.

**Source ownership — composition borrows its sources by default.** On `dispose()` (or final teardown) a composed shell MUST: remove every source event listener it installed; and reject every **shell-owned** pending call (a T3 shell's in-flight acknowledged promises reject with `WC_BINDABLE_DISPOSED` per the Extension 1 disposed contract). A composed shell MUST NOT dispose its source targets (MUST NOT call `source.dispose()` or any source-terminal API) **unless** the application explicitly configures cascading ownership. An implementation MAY offer an opt-in (e.g. `ownsSources`) that cascades `dispose()` to sources, but it MUST be off by default and documented; when enabled, the shell SHOULD dispose sources after detaching its own listeners and SHOULD tolerate a source `dispose()` that throws (best-effort, continue disposing the rest).

**Late source settlements after dispose are dropped.** After the shell's `dispose()` has rejected the shell-side promise with `WC_BINDABLE_DISPOSED`, a later `return` / `throw` settlement arriving from an Extension-1-capable source MUST NOT re-settle the shell-side promise (single-settlement) and MUST NOT be surfaced through any other channel; it SHOULD be dropped (optionally logged). The shell does not, and cannot, cancel the source-side call (no wire cancellation). This is the same late-envelope-drop posture `@wc-bindable/remote` uses.

**Updates missed while disconnected.** If a shell detaches its source listeners on disconnect, a source value MAY change before reconnect, leaving the last-dispatched value stale. The shell MUST make its choice observable; it MUST do one of:

- **Re-sync on reconnect (recommended).** When listeners are reinstalled, re-read each exposed source property (gated by the § 5 `in` check) and dispatch a shell event for every known/present property. Two equally-conformant dispatch policies are allowed; the shell MUST pick one:
  - **Unconditional** — dispatch for every known/present property (core permits repeated events with no dedup).
  - **Changed-only** — suppress a property whose re-read value has not changed since the last-dispatched value. The comparison MUST be `Object.is` (NOT `===`, which mishandles `+0`/`-0` and `NaN`, and NOT deep equality, which is undefined over the "any JS value" model).
- **Document silence explicitly.** If the shell does not re-sync, it MUST document that updates occurring while disconnected are not observed, and the next observed value is whatever the next source event carries after reconnect.

A shell that never detaches its listeners has no gap and is unaffected.

**Declaring the chosen policy (conditional MUST).** A shell that **detaches and reinstalls listeners across a disconnect/reconnect cycle** MUST expose its policy as a `reconnectResync: "unconditional" | "changed-only" | "silent"` field on the tier-claim object. A shell that **never detaches** MAY omit the field. Adding a new `reconnectResync` enum value is a **profile-version** change, not a same-version extension point; a consumer encountering an unknown value on an otherwise-supported claim MUST treat the field as unavailable for behavioral purposes (as if omitted) and MAY surface it only as a diagnostic.

### 11. Dynamic reconfiguration

The synthesized declaration MUST be **immutable for the lifetime of a given shell target**: once any consumer can observe it via `getWcBindableDeclaration()` or `bind()`, neither the declaration object nor the set of exposed property / input / command names may change on that target. This is a MUST (not SHOULD) because core's `bind()` reads the declaration once at bind time and there is no declaration-change notification channel; an existing consumer would never learn the surface changed. If the source set or expose map changes, the implementation MUST create a new shell target (or new isolated constructor) and let consumers re-bind, rather than mutating an existing target in place.

### 12. Delegation and error propagation

Where a behavior is tier-specific it is marked.

- **Source getter throws (T1+).** One shell listener may drive several composed properties off a single occurrence (§ 6), so an escaping throw would suppress the **siblings**. The shell MUST **isolate getter failures per composed property**: (1) catch each getter throw individually; (2) **report** it — never silently swallow it (preserving core's guarantee, [SPEC.md § Getter Errors](SPEC.md#getter-errors)) — via, in priority order, `reportError(error)` if available, else a deferred re-throw (`queueMicrotask` / `setTimeout`) so it surfaces as an uncaught error without aborting the fan-out, else (or additionally) the implementation's structured logger at error level; (3) dispatch **no** shell event for the failed property on that occurrence; (4) **continue** evaluating the remaining mapped properties and dispatch their shell events normally. The hard requirement is "no silent catch": at least one path MUST make the error observable, and the report MUST NOT abort the synchronous fan-out loop. The exact deferral (microtask vs. macrotask) is non-normative. A bare `catch {}` is non-conformant. If the report mechanism itself throws, the shell SHOULD fall through to the next mechanism and MUST NOT let the secondary throw abort the fan-out.

  > **Reference-implementation choice.** The re-throw fallback surfaces an *uncaught* error, which in Node can terminate the process under the default policy — too aggressive for one getter bug. A reference implementation SHOULD prefer `reportError` where present and otherwise route to an injected logger at error level, reserving the throw-on-a-task path for runtimes that expose neither, and SHOULD document which path it takes.

- **Source listener install failure / source missing at shell setup (T1+).** If a declared source is absent, or installing a source listener throws, the shell MUST tear down every source listener it already installed for that shell before propagating the error (matching core's install-time throw). A composed shell MUST NOT expose a property whose source cannot be resolved at construction time — resolve the full source set up front.

- **Input assignment throws (T2).** When local property-assignment delegation (`shell[N] = v` → `source[M] = v`) triggers a throwing source setter, the throw MUST propagate synchronously to the assigning caller, unaltered. The shell MUST NOT swallow or defer it.

- **Command invocation throws / rejects (T2).** A local method-call delegation MUST preserve the source method's completion shape: a synchronous throw propagates synchronously; a returned promise's rejection propagates as a rejection. The shell MUST NOT flatten one into the other.

- **Extension-1 surfaces (T3).** Failure mapping follows Extension 1, not the local-facade rules: `set()` is fire-and-forget, and acknowledged calls' failures surface as promise rejections carrying the Extension-1 error envelope with the appropriate `error.code` (`WC_BINDABLE_TIMEOUT` on `timeoutMs` elapse, `WC_BINDABLE_ABORTED` on signal abort — an `AbortError`-shaped error whose `cause` is the caller's `signal.reason` when present, per [§ AckOptions](#ackoptions) — `WC_BINDABLE_DISPOSED` after `dispose()`, the producer's serialized error on an application throw, etc., per § 8 / § 9 and [§ Error envelope](#error-envelope)). A T3 shell MUST NOT mix the synchronous-throw semantics of the local facade into its Extension-1 surface for the same underlying source failure.

  **This holds even when the underlying source is a plain local target** — the T3 error contract MUST NOT leak whether the source was local or Extension-1-capable. For a T3 call wrapping a plain local source: a **non-`Error` throw** MUST be canonicalized to an `Error` using the mapping Extension 1 pins ([§ Canonical mapping for non-Error throws](#canonical-mapping-for-non-error-throws): `name === "NonErrorThrow"`, safely-stringified `message`); an **application error** carries no protocol `error.code` by default (the shell SHOULD surface it under `WC_BINDABLE_REMOTE_THROW` or leave `code` unset, but MUST NOT invent a fake protocol code); a **shell-synthesized protocol error** (pre-aborted signal, invalid options, disposed, timeout on an awaited thenable) MUST carry its registered `WC_BINDABLE_*` code. In short: T3 normalizes local-source failures up to the Extension 1 contract, whereas **T2** deliberately does NOT normalize — its `shell[N] = v` / `shell[N](...)` surface re-raises the source's raw synchronous throw unaltered.

  > **T3 pending-call lifecycle.** A T3 acknowledged call MUST be backed by a **shell-owned pending entry** so the shell can apply `dispose()` as its own terminal. **Which component owns `abort` / `timeout` depends on the source kind, and the two MUST NOT both act on the same call.**
  > - **Extension-1-capable source.** The shell forwards the caller's `AckOptions` (same `signal` / `timeoutMs`) to `source.setWithAckOptions` / `source.invokeWithOptions`, so **`abort` and `timeout` are owned by the source's** Extension 1 layer: the source rejects its own pending with `WC_BINDABLE_ABORTED` / `WC_BINDABLE_TIMEOUT` and sends no wire cancellation, and the shell-owned entry simply **mirrors** that settlement. The shell MUST NOT also install its own abort/timeout for the same call, and a pre-aborted signal rejects before delegating. The shell adds exactly one terminal of its own: `dispose()`.
  > - **Plain local source.** There is no source-side lifecycle, so the **shell owns `abort` / `timeout` locally** (pre-aborted signal and invalid options checked before the call; `timeoutMs` applies only to an awaited thenable, never to a synchronous setter). The source call, once started, runs to completion; the shell drops its late settlement if the entry already settled.
  >
  > State machine (each terminal single-settlement, first-wins): `Pending → Settled | Disposed | Aborted | TimedOut`.
  > - On `dispose()`, the shell MUST reject all shell-owned pending entries **in caller order** with `WC_BINDABLE_DISPOSED`, drop any later source settlement for those entries, and MUST NOT dispose or cancel the source. `dispose()` wins even over a source settlement already in flight.
  > - **Same-turn race.** `dispose()` settles entries **synchronously at the call site**: invoking it MUST, before returning, mark every not-yet-settled shell-owned entry `Disposed` and reject it. Any source-settlement (or abort/timeout) callback that later runs for one of those entries MUST be a no-op — even when the source promise had already *resolved* and the shell's `.then` continuation was still queued. Conversely, an entry whose settlement callback already ran before `dispose()` is terminal; `dispose()` does not re-settle it. The outcome reduces to "which executed first — the synchronous `dispose()` mark or the settlement callback"; microtask vs. macrotask ordering never changes it.

The first profile version does not aggregate errors across sources (it does not support fan-out, § 9): each delegation resolves to exactly one source member, so each failure has exactly one origin.

### Remote interop

Two remote patterns are supported: (1) a composite shell can include remote proxies as sources; (2) a composite shell can itself be exposed through `@wc-bindable/remote`.

**Pattern 1 — remote proxies as sources.** The shell treats each remote proxy like any other source: bind to its synthetic per-property events and read its cached properties for initial sync. Pure observation of a remote-proxy source needs no override. A **T2** shell reaches such a source only through its members (§ 9): a proxy that takes commands through `invoke` and has no method per command, such as `@wc-bindable/remote`'s `RemoteCoreProxy`, gives the facade an input to assign but no command to call. A composition over it leaves those commands out of what it exposes. But delegating **inputs / commands** to a current/legacy `RemoteCoreProxy` under a T3 shell requires pinning that source's mode to `extension1` explicitly — a markerless remote proxy is ambiguous under `auto` and rejected (§ 8).

**Pattern 2 — composite shell exposed remotely.** The synthesized declaration must satisfy the same rules as any remote-producer declaration: reserved names rejected, every ordinary wire payload `JsonValue`-serializable.

> **The wire declaration MUST only advertise an execution surface the remote layer can actually drive.** `RemoteShellProxy` drives the producer only through the **local facade (T2)** — inbound `set` → `core[name] = value`, inbound `cmd` → `core[name](...)`. A composed shell that does not implement T2 has no such assignable property / callable method, so advertising `inputs` / `commands` it cannot drive is an interop break. Therefore:
> - A shell that **implements T2** MAY include in its wire declaration the `inputs` / `commands` it actually delegates; those are remote-writable / invokable as usual.
> - A shell that does **not** implement T2 (a T1 observation-only shell, or a T3-only shell whose Extension-1 methods `RemoteShellProxy` never calls) MUST be exposed with an **observation-only wire declaration** — `constructor.wcBindable` keeping `properties` only and omitting `inputs` / `commands`. Properties still sync and update normally.

> **Responsibility boundary — the composite implementation owns the projection, not `@wc-bindable/remote`.** `RemoteShellProxy` reads `producerTarget.constructor.wcBindable` **verbatim** and has no declaration-override / projection parameter. Consequently: passing a T1 shell that declares `inputs` / `commands` for local tooling *directly* to `new RemoteShellProxy(shell, transport)` is **non-conformant** (it would advertise un-drivable names). A composite implementation exposing a non-T2 shell remotely MUST hand `RemoteShellProxy` a **distinct remote-facing target whose `constructor.wcBindable` omits `inputs` / `commands`** — a generated isolated constructor / wrapper. The original shell keeps its full declaration for local tooling; only the remote-facing projection drops them. Mutating the original shell's `constructor.wcBindable` to delete `inputs` / `commands` is NOT acceptable (it destroys local metadata and violates § 11 immutability for any bound consumer).

> **A *reachable* remote-facing projection is itself a composed shell and MUST carry its own tier claim.** "Reachable" means a consumer can inspect or `bind()` the projection target directly. Such a projection MUST expose the `Symbol.for("wc-bindable.composite.tiers")` surface describing **the projection's own** surface: `localFacade` / `extension1` reflect what is actually drivable on the projection (an observation-only projection reports both `false`; a projection keeping a drivable T2 facade reports `localFacade: true`), and `remoteCompatible` MUST be `true`. The original shell keeps its own, possibly different, tier claim. A projection kept purely as an internal transport artifact never exposed to tooling MAY omit the claim.

#### Discovering remote compatibility

Remote compatibility is a **conditional** requirement: a shell claiming it must reject the full reserved-name set (§ 4) and keep every wire payload `JsonValue`-serializable, but a local-only shell need not. The profile reserves the optional `remoteCompatible: boolean` field on the tier-claim object so a tool knows *whether to apply those checks* without implementation-specific knowledge.

> **Exact meaning.** `remoteCompatible: true` ≡ "this object's *current declaration* can be handed directly to `RemoteShellProxy`" — a **responsibility claim, not a static payload guarantee**. It is the green light for `new RemoteShellProxy(thatObject, transport)`; a tool MUST NOT pass an object lacking the flag. A **non-T2 shell's original object MUST NOT set `remoteCompatible: true`** (passing it directly is the forbidden dead-write / method-not-found path); the flag belongs on the **remote-facing projection**. A T2 shell that is itself directly exposable MAY set it on its own object. So MAY a non-T2 shell whose declaration lists no `inputs` and no `commands`: its declaration is already the observation-only one § Remote interop asks for, and there is nothing to dead-write. "This implementation can *produce* a projection" is a different, weaker statement advertised out-of-band, never by setting `remoteCompatible` on a non-exposable object. A conformance runner treats absent/`false` as "no claim" and skips the remote-only vectors (hence MUST, not SHOULD).

`JsonValue`-serializability cannot be fully checked at construction (a property may later update to a function / symbol / cyclic object, a command may return one). So `remoteCompatible: true` is a claim that the shell **defers enforcement to the existing wire profile's validation gates** rather than inventing its own. The profile pins *which* failure modes apply:

- **`set.value` / `cmd.args[i]`** (inbound, T2 producer path): a non-`JsonValue` is rejected with `WC_BINDABLE_INVALID_JSON_VALUE` by the remote producer exactly as today.
- **Command return value** (T2 producer path): a non-`JsonValue` return is rejected with `WC_BINDABLE_INVALID_RETURN_VALUE` by the existing producer-side gate.
- **Property update / initial-sync value** (the observation path the composite drives): a value that cannot cross the JSON boundary MUST NOT be silently delivered as corrupted; the remote-facing target MUST let the wire layer's existing send-time serialization handle it — the non-serializable update is **dropped at the wire boundary** (never mutated into `null` / `{}` and forwarded). The drop MUST be **reported, not silent**. Responsibility sits with whichever layer performs the drop and is not duplicated: if the remote layer's send path already performs the producer-side non-`JsonValue` warning/drop (as `@wc-bindable/remote`'s `_safeSend` does), that satisfies the report requirement; the composite layer owns the report only when it drops the value itself before handing it to the wire layer, in which case the minimum report follows the same priority order as getter-failure reporting (§ 12). Local `bind()` consumers of the same shell still observe the real JS value; only the wire view is bound by `JsonValue`.

### Extension-1 capability marker (summary)

The marker object at `source[Symbol.for("wc-bindable.extension1")]` — `{ protocol: "wc-bindable.extension1", version: 1, inputs: boolean, commands: boolean }` — is defined normatively in § 8 (its shape, versioned fail-closed reading, access rules, composite-to-composite agreement rule, legacy boolean shorthand, and forgeability caveat). It is **proposed for promotion** into a future revision of this document's Extension 1 surface so that auto-detection becomes a cross-extension property rather than a composition-only one; until then it is defined here.

---

## License

MIT
