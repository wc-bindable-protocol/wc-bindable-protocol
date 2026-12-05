# Upgrading from 0.x to 1.0

This guide is for code that uses the `@wc-bindable/*` packages at a 0.x version and moves to 1.0. It says what to change, with an example before and after each change that needs code.

**0.13.0 carries almost every breaking change of 1.0.** Upgrade to 0.13.0 or 0.14.0 first, work through this guide, and only [§ 5](#5-the-framework-adapters) (initial-value typing in 1.0.0-rc.2) remains for 1.0. Every package has the same version, so upgrade them together.

**On 0.12.0?** Its packages on npm were published from the wrong source tree, and every one of them is deprecated. Move to 0.12.1, or straight to 0.13.0.

Which sections apply depends on where you start:

| You are on | Read |
|---|---|
| 0.13.0, 0.14.0 or 1.0.0-rc.1 | [§ 5](#5-the-framework-adapters) if TypeScript code calls a stateful adapter with `V` and omits or partially supplies `initialValues`; nothing at run time |
| 0.12.1 | [Environments](#1-environments), then everything marked **0.13** |
| 0.10.x or 0.11.x | Everything. The changes marked **0.12** came first |
| 0.9 or older | Everything, and [§ 3.4](#34-peers-older-than-010-are-no-longer-supported-012): a client or server older than 0.10 no longer interoperates |

What changed in the specification itself, for those who implement the protocol, is in [SPEC-CHANGELOG.md](SPEC-CHANGELOG.md). The full list of changes per release is in [RELEASE_NOTES.md](RELEASE_NOTES.md).

## Contents

1. [Environments](#1-environments)
2. [`@wc-bindable/core`](#2-wc-bindablecore)
3. [`@wc-bindable/remote`](#3-wc-bindableremote)
4. [`@wc-bindable/composite`](#4-wc-bindablecomposite)
5. [The framework adapters](#5-the-framework-adapters)
6. [If you implement the protocol yourself](#6-if-you-implement-the-protocol-yourself)

---

## 1. Environments

**0.13.** The supported environments are stated, and tested at both ends (the README's § Supported environments).

| | Supported |
|---|---|
| Node.js | 22 and later. Every package declares `engines.node >=22` |
| Browsers | Chromium, Firefox and WebKit, with ES2020 and custom elements |
| TypeScript | 5.0 and later, for the published types |
| Frameworks | From the version each adapter's peer range names; see [§ 5](#5-the-framework-adapters) |

---

## 2. `@wc-bindable/core`

### 2.1 `SUPPORTED_PROTOCOL_VERSION` is removed (0.13)

It was deprecated in favor of `MIN_COMPATIBLE_VERSION`, which has the same value, `1`.

```ts
// Before
import { SUPPORTED_PROTOCOL_VERSION } from "@wc-bindable/core";
const supported = declaration.version >= SUPPORTED_PROTOCOL_VERSION;

// After
import { MIN_COMPATIBLE_VERSION } from "@wc-bindable/core";
const supported = declaration.version >= MIN_COMPATIBLE_VERSION;
```

### 2.2 Behavior that changed without an API change (0.13)

| What you may notice | What to do |
|---|---|
| An `onUpdate` that calls the cleanup `bind()` returned, during an initial sync that `syncOn: "define"` or `"connect"` deferred, receives nothing more: the rest of that initial sync is not delivered. An `onUpdate` that unbinds and then throws no longer removes the listeners twice | Nothing, unless code relied on deliveries after it had unbound |
| `options.syncOn` is read once, when `bind()` is called. An options object whose `syncOn` getter throws, or a revoked `Proxy` passed as options, binds as `"call"` instead of throwing | Pass the options you mean when you call `bind()` |
| `bind()` reads each property descriptor once, when it registers the property. A declaration changed while a binding is live is not observed by that binding | Bind again; a declaration should not change on a live target in the first place |
| A `customElements.whenDefined()` that throws, or that returns something other than a promise (a custom registry), arms no wait under `syncOn: "define"`; the initial sync runs at once | Nothing for the platform registry |

---

## 3. `@wc-bindable/remote`

### 3.1 Removed APIs (0.13)

Each of these was deprecated, or announced as going away in 1.0. TypeScript reports every one at compile time. In JavaScript, two of them fail quietly; they are marked.

**`invokeWithOptions(name, options, ...args)`.** The arguments are one array, and the options come last.

```ts
// Before
await proxy.invokeWithOptions("save", { timeoutMs: 0 }, 1, 2);

// After
await proxy.invokeWithOptions("save", [1, 2], { timeoutMs: 0 });
```

*Quiet in JavaScript:* the old form reads the options object as the argument list, and the call rejects with `WC_BINDABLE_INVALID_JSON_VALUE` ("args is not an array"). Nothing is sent.

**The `preSyncBehavior` option** of `createRemoteCoreProxy`, with its `"eager"` mode. Remove it.

```ts
// Before
const proxy = createRemoteCoreProxy(declaration, transport, { preSyncBehavior: "eager" });

// After
const proxy = createRemoteCoreProxy(declaration, transport);
```

*Quiet in JavaScript:* the option is ignored. A call made before the `sync` response is held until the response has been processed, then sent in caller order; it waits at most `syncTimeoutMs`, and counts against `maxPreSyncQueue`. Code that relied on a call being on the wire before the response has to stop relying on it. `preSyncBehavior: "queue"` was the default: removing it changes nothing.

**The `RemoteInvokeOptions` type.** It is the same type as `RemoteRequestOptions`.

```ts
// Before
import type { RemoteInvokeOptions } from "@wc-bindable/remote";
const options: RemoteInvokeOptions = { timeoutMs: 5_000 };

// After
import type { RemoteRequestOptions } from "@wc-bindable/remote";
const options: RemoteRequestOptions = { timeoutMs: 5_000 };
```

**Four members of `RemoteCoreProxy`** that existed for its own `Proxy` handler were declared in the types: `_hasDeclaredProperty`, `_hasCachedValue`, `_isDeclaredInput`, `_getCachedValue`. On a proxy made by `createRemoteCoreProxy()` they already read `undefined` at run time; only the types are new.

```ts
// Before
if (proxy._hasCachedValue("value")) render(proxy._getCachedValue("value"));

// After: the proxy answers `in` and a property read for every declared property
const view = proxy as unknown as Record<string, unknown>;
if ("value" in view) render(view.value);
```

### 3.2 Limits that were unlimited have a default (0.13)

Changing a default after 1.0 would be a breaking change, so the defaults that existed only to keep the old behavior are settled now. Each option accepts `Infinity` for the old behavior; up to 0.12, passing `Infinity` to the first three threw.

| Option | On | Was | Is | At the limit |
|---|---|---|---|---|
| `maxPendingInvocations` | `createRemoteCoreProxy` | no limit | 1 024 | the call rejects with `WCB_REMOTE_PENDING_LIMIT` |
| `maxPreOpenQueue` | `WebSocketClientTransport` | no limit | 1 024 | `send()` throws |
| `maxSyncUpdateBuffer` | `RemoteShellProxy` | never warned | warns once past 16 384 | a warning; buffering goes on |
| `maxDepth` | `createRemoteCoreProxy`, `RemoteShellProxy` | 256, for values sent | 256, for values sent and received | a received value is refused like any invalid value |
| `maxPendingCalls` | `RemoteShellProxy` | — (new) | 1 024 | the call is answered with a `throw`, code `WCB_REMOTE_SHELL_PENDING_LIMIT` |
| `maxBufferedBytes` | both WebSocket transports | — (new) | 16 MiB | the transport reports a close and ends the connection |

```ts
// Before (0.12): no limit unless one was set
const proxy = createRemoteCoreProxy(declaration, transport);

// After, to keep the old behavior for a proxy that really holds more than 1 024 acknowledged calls at once
const proxy = createRemoteCoreProxy(declaration, transport, { maxPendingInvocations: Infinity });

// Or raise it to what the application needs
const shell = new RemoteShellProxy(core, serverTransport, { maxPendingCalls: 10_000 });
```

`maxDepth` applies to both sides, so raise it on both together. The other limits kept their defaults: the 30 s call timeout, `syncTimeoutMs` (30 s), `maxPreSyncQueue` (1 024), `maxFrameBytes` (1 MiB), `includeStack` and `includeCause` (`false`). All of them are in the package README under "Limits and their defaults".

### 3.3 A property that becomes `undefined` reaches `bind()` as `undefined` (0.12)

`bind()` on a `RemoteCoreProxy`, and every framework adapter on top of it, received `null` when the producer drove a property to `undefined`, while `proxy.<name>` read `undefined`. Both read `undefined` now (CONFORMANCE.md vector 6).

```ts
// Before (0.11): null meant "the producer has no value"
bind(proxy, (name, value) => {
  if (value === null) showPlaceholder(name);
});

// After: undefined means it. `== null` covers both, and a null the producer sends is still null
bind(proxy, (name, value) => {
  if (value === undefined) showPlaceholder(name);
});
```

| Also check | Why |
|---|---|
| Code that read `proxy.<name>` to work around the `null` | It still works; it is no longer needed |
| Code that inspects `proxy.constructor.wcBindable` | Each property descriptor carries a `getter`, the same function for every property. It restores the `undefined` |
| Code that listens to the synthetic `@wc-bindable/remote:<name>` events directly | `event.detail` is still `null` for an `undefined` transition, as for any `CustomEvent`. Apply the descriptor's `getter` to the event to get `undefined` |

### 3.4 Peers older than 0.10 are no longer supported (0.12)

A client and a server interoperate when both are on **0.10.0 or later**; between those versions the wire format did not change. A test runs the published 0.10.0 against the current source in both directions.

| Peer | What happens |
|---|---|
| Client or server on 0.10 or later | Full interoperation |
| Server on 0.7.1 to 0.9 | The connection works, outside the guarantee: a thrown non-`Error` value arrives as `WC_BINDABLE_PROTOCOL_ERROR` |
| Server on 0.4.0 to 0.7.0 | The client refuses the `sync` response and ends the channel with `WC_BINDABLE_PROTOCOL_ERROR` |
| Client on 0.9 or older | Works, outside the guarantee, except that `set(name, undefined)` is dropped by the server with a warning |

Upgrade both sides to 0.10 or later. The client decides at the handshake: a `sync` response must carry the **wire baseline**, the capabilities `setAck`, `undefinedProperties` and `getterFailures`, each `true`, and a `declarationFingerprint` with all five of its fields (`protocol`, `version`, `properties`, `inputs`, `commands`). Every release since 0.7.1 sends it, so this concerns code that builds `sync` responses itself:

```ts
import { buildDeclarationFingerprint } from "@wc-bindable/remote";

// Before: accepted up to 0.11
transport.send({ type: "sync", values: { count: 1 } });

// After
transport.send({
  type: "sync",
  values: { count: 1 },
  capabilities: { setAck: true, undefinedProperties: true, getterFailures: true },
  declarationFingerprint: buildDeclarationFingerprint(declaration),
});
```

The same goes for a test that hands a proxy a minimal `{ type: "sync", values }`.

| Also check | Why |
|---|---|
| Code that branches on `WC_BINDABLE_SET_ACK_UNSUPPORTED`, to fall back to `set()` | The proxy no longer builds that code: a server without `setAck` is refused at the handshake. Remove the branch. No release ever shipped such a server |
| A server that relied on an old client's `set(name, undefined)` reaching the setter | A `set` without `value` is malformed: one with an `id` is answered with a `WC_BINDABLE_PROTOCOL_ERROR` `throw`, any other is logged and dropped. Clients on 0.10 or later reject `undefined` at the call site |
| A server older than 0.10 that throws non-`Error` values | It sends them raw (`error: "boom"`), which is malformed. The call rejects with `WC_BINDABLE_PROTOCOL_ERROR`, the value quoted in the message. A server on 0.10 or later sends `{ name: "NonErrorThrow", message }`, which arrives as before |
| TypeScript code that builds `ServerMessage`, `RemoteCapabilities` or `DeclarationFingerprint` values | `capabilities` and `declarationFingerprint` are required on a `sync`, the three capability flags are required, `DeclarationFingerprint.protocol` is required, and `value` is required on a `set` |

### 3.5 Behavior that changed without an API change

None of these needs a change for a current, well-behaved peer on the bundled transports. Each is a place where the package now does what the specification says.

**0.12**

| What you may notice | What to do |
|---|---|
| `WC_BINDABLE_PROTOCOL_ERROR` no longer always means the channel has ended. A `return` whose value is not a `JsonValue`, or a malformed `throw`, rejects only the call it answers | Code that rebuilds the proxy on that code still works; the proxy it rebuilds was usable |
| A call's `timeoutMs` counts from the call, also when the call waits for the `sync` response first | Raise `timeoutMs` for calls made right after `createRemoteCoreProxy()` or `reconnect()`, or make them after the handshake |
| An `update` that arrives before the `sync` response is dropped; a second `sync` response on one transport is dropped | Simulate a re-sync with `reconnect()` and a new transport, not with a second response |
| After `reconnect()`, a property the new `sync` leaves out is removed from the cache, and every property it reports is notified again | Nothing, unless code expected the old values to stay |
| A declared property the server-side Core does not have is left out of the `sync`: no initial `undefined`, and `name in proxy` is `false` | Give the Core a field or an accessor for it if it should read as `undefined` |
| When a call fails more than one check, every method reports them in one order: name, disposed, terminal, value, options, aborted signal, capacity | Nothing, unless a test pinned another order |

**0.13**

| What you may notice | What to do |
|---|---|
| The shell hands the Core the validated copy of a received value, not the object a same-process transport passed | Compare received values by content, not by identity |
| The reply for a return value that is not a `JsonValue` says that it could not be sent; where it failed is in the producer's log | Read the path from the log, not from the error message |
| A peer-supplied name or id in a log line is quoted, cut to 64 characters and escaped; after 32 warnings caused by one peer on one transport, the rest are not logged | Adjust log processing that matched the old lines |
| The warning about a declaration fingerprint mismatch names the fields that differ, and the names on one side only (`commands: ["abort"] only on the server`), instead of printing both fingerprints | Adjust log processing that read `Local=` and `Remote=` |
| `WebSocketServerTransport` parses text and bytes and refuses any other payload, such as the array the `ws` library delivers with `binaryType = "fragments"`. It used to convert it with `String()` | Leave `binaryType` at its default on a server socket |
| The shell reports a reserved name as `WC_BINDABLE_RESERVED_NAME`, not as undeclared, and the bundled server transport hands a malformed `set` / `cmd` that carries an `id` to the shell, which answers it | Nothing for a conforming client |
| When the server does not answer the `sync` request within `syncTimeoutMs`, the calls reject with `WC_BINDABLE_SYNC_TIMEOUT`, not `WC_BINDABLE_PROTOCOL_ERROR`. A refused `sync` response still rejects with `WC_BINDABLE_PROTOCOL_ERROR` | Code that reconnects on `WC_BINDABLE_PROTOCOL_ERROR`: reconnect with a backoff on `WC_BINDABLE_SYNC_TIMEOUT`, and after a refused handshake not until the server or the client has changed |
| A string, or an object key, with an unpaired surrogate (`"\uD800"`) is not a `JsonValue`. `set()` throws, `setWithAck()` and `invoke()` reject, with `WC_BINDABLE_INVALID_JSON_VALUE`; a received one is refused like any other invalid value | Send text as well-formed UTF-16; encode binary data, as base64 for example |
| A `sync` response that lists a name twice — in two of `values`, `undefinedProperties` and `getterFailures`, or twice in one — is refused as malformed | Nothing for the bundled server |
| An `update` that arrives while the `sync` response is processed is applied after the snapshot. A `bind()` callback that disposes the proxy, or closes its transport, during the initial sync ends it: no further callback, and no queued call is sent | Nothing |

---

## 4. `@wc-bindable/composite`

**0.12**

| Change | What to do |
|---|---|
| `remoteCompatible: true` is refused at construction on a shell that has no local facade and still declares inputs or commands | Enable the facade (`localFacade: true`), or expose properties only, or drop the flag |
| An element shell carries its tier claim and its command members from construction. A command called before the first connection throws `command <name> called before the element was first connected` | Nothing; a reference taken early works once the element is connected |
| An element shell's property is not `in` the element until its value is known, and `bind()` delivers no premature `undefined` for it | Bind with `syncOn: "connect"` if you bind before the element is connected |

**0.13**

| Change | What to do |
|---|---|
| A source accessor that throws is no longer swallowed: reading the composed property, and `bind()` on the shell, throw the source's error | Fix the source, or catch around the read. The shell keeps observing its sources |
| A source list that gives one id to two sources is rejected by every entry point | Give each source an id of its own |
| The declarative paths validate a source's declaration as `createCompositeTarget()` does, with core's discovery | Fix a declaration that discovery refuses: it produced an element that was not wc-bindable itself |
| A command whose source has no such method throws a `TypeError` that names the source and the method | Leave such commands out of `expose`. A `RemoteCoreProxy` source is the usual case: call `proxy.invoke()` instead |
| The class that `defineCompositeClass()`, `defineComposite()` and `CompositeLitElement()` return is typed with the composed members (`CompositeInstance`) | Nothing; code that cast to reach `this["ai.answer"]` can drop the cast |
| An element class defined by 0.12 or earlier in the same page is not recognized as one of the package's own: the brand on generated classes moved out of the `Symbol.for("wc-bindable.…")` keys, which the specification now reserves. This matters only when two releases of the package run in one page, as during a hot module reload across the upgrade | Reload the page |

The README's own subclass code compiles under `strict` now; up to 0.12 both marked lines were type errors:

```ts
class Workbench extends (await defineCompositeClass(options)) {
  connectedCallback() {
    super.connectedCallback(); // 0.12: connectedCallback was not declared
    this["ai.prompt"] = "";    // 0.12: the composed members were not declared
  }
}
```

---

## 5. The framework adapters

**0.13.** Each adapter's peer range now starts at a version its tests run on. Four ranges were raised, because the adapter did not work, or was never run, on the versions they admitted:

| Package | Was | Is |
|---|---|---|
| `@wc-bindable/alpine` | `alpinejs >=3` | `>=3.11.0` |
| `@wc-bindable/preact` | `preact >=10` | `>=10.5.0` |
| `@wc-bindable/vue` | `vue >=3` | `>=3.2.13` |
| `@wc-bindable/mithril` | `mithril >=2` | `>=2.0.1` |

**`@wc-bindable/angular` now works in an Angular application (0.13).** Every earlier release failed to compile with `NG2012` at `imports: [WcBindableDirective]`, because it was built without the Angular compiler. If you worked around it by calling `bind()` from core, the directive is now an option; the workaround keeps working. The lowest supported Angular is 17.0.0.

**Omitted or partial `initialValues` are reflected in the return type (1.0.0-rc.2).** When a stateful adapter (`useWcBindable`, `createWcBindable` or `WcBindableController`) is given a value type `V` without complete `initialValues: V`, the returned `values` / `state` is now typed as `Partial<V>` (and `subjects` / `signals` / `states` in RxJS, TC39 Signals and VanJS as `Partial<…>`) rather than `V`, because properties not supplied in `initialValues` are `undefined` before `bind()` runs its initial sync. Passing complete `initialValues: V` keeps `V`. Nothing changes at run time.

```tsx
// Before (up to 1.0.0-rc.1): compiled, then threw on the first render
const [ref, values] = useWcBindable<HTMLElement, { value: string }>();
values.value.toUpperCase();

// After: either supply complete initial values…
const [ref, values] = useWcBindable<HTMLElement, { value: string }>({ value: "" });
values.value.toUpperCase();

// …or handle `undefined` before the initial sync
const [ref, values] = useWcBindable<HTMLElement, { value: string }>();
values.value?.toUpperCase();
```

**`@wc-bindable/vue` rebinds when the template `ref` changes (1.0.0-rc.2).** `useWcBindable()` watches `ref` instead of binding once in `onMounted`, so elements rendered conditionally (`v-if`) or replaced (`:key`) are bound when attached and unbound when removed. The README says what each adapter does and where they differ, under "What every adapter does, and where they differ".

---

## 6. If you implement the protocol yourself

A custom transport, a hand-written producer, or an implementation of `bind()` or of the remote proxy in another language follows the specification, not this guide:

- [SPEC-CHANGELOG.md](SPEC-CHANGELOG.md) lists every change to SPEC.md, SPEC-extensions.md and the conformance vectors, release by release, each marked as a clarification, an addition, a tightening or a break.
- The wire baseline ([§ 3.4](#34-peers-older-than-010-are-no-longer-supported-012)) is the change most likely to break a hand-written producer.
- The review of the specification for 1.0 added requirements that code written against an earlier release is likely to miss: a producer-side shell bounds the calls it holds pending and checks an inbound message in a fixed order; a transport refuses a frame over its limit before parsing it and bounds what waits to be sent; both sides apply the nesting-depth limit to what they receive; a string with an unpaired surrogate is not a `JsonValue`. SPEC-CHANGELOG.md has a row for each.
- [CONFORMANCE.md](CONFORMANCE.md) has the runnable vectors; [SPEC-extensions.md § Stability at 1.0](SPEC-extensions.md#stability-at-10) says which parts are stable at 1.0.
