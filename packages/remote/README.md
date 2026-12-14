# @wc-bindable/remote

Remote proxy for the **wc-bindable** protocol — connect Core and Shell over a network.

Splits the wc-bindable Core/Shell boundary across a network using WebSocket. The server runs the real Core; the client gets a proxy EventTarget that works transparently with `bind()` and framework adapters.

> **For interop implementers:** the canonical wire-format and call-semantics specification is in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md) (Extensions 1 and 2). This README documents the reference implementation's API surface and operational behavior. If you are writing a third-party transport, proxy, or shell, target the SPEC; refer to this README only for examples and back-pressure / logging hooks.

## Install

```bash
npm install @wc-bindable/remote
```

## Architecture

```
Client (Browser)                        Server (Node / Deno / etc.)
┌──────────────────────┐  WebSocket   ┌──────────────────────┐
│  RemoteCoreProxy     │◄────────────►│  RemoteShellProxy    │
│  (EventTarget)       │              │                      │
│                      │              │  Core (EventTarget)  │
│  bind() just works   │              │  Business logic here │
└──────────────────────┘              └──────────────────────┘

  { type: "sync" }     ──────────►  Read current values
                       ◄──────────  { type: "sync", values: { ... } }
  set("url", "/api")  ──────────►  core.url = "/api"
  invoke("fetch")     ──────────►  core.fetch()
                      ◄──────────  update: loading = true
                      ◄──────────  update: value  = { ... }
```

## Security model / trust boundary

**This package does not provide transport security, authentication, or authorization.** `RemoteCoreProxy` and `RemoteShellProxy` are a protocol layer, not a security boundary. Treat the Core as sitting inside a trust boundary that the operator controls, and enforce anything stronger in the layer that owns the transport.

What this package **does not** provide:

- **Transport security** — TLS termination, origin checks, cookie/token verification, mTLS. Provide these at the WebSocket server (`wss://`, reverse proxy, Node `ws` `verifyClient` hook, etc.) before handing the socket to `WebSocketServerTransport`.
- **Authentication** — there is no concept of "which client is connected". `WebSocketServerTransport` forwards whatever messages arrive.
- **Authorization** — once a transport is wired to `RemoteShellProxy`, the connected peer can call `set()` on any declared `input` and `invoke()` any declared `command`, with any JSON-serializable payload. The server validates message **shape** and declared-name membership, but it does not gate by identity, role, or per-message policy.
- **Per-client rate limiting or connection quotas** — see back-pressure below for the memory-safety guardrails this package does offer; anything beyond that (admission control, connection caps, fair-share scheduling) belongs upstream.
- **Payload validation beyond declaration** — command arguments are forwarded to the Core as-is once they pass JSON deserialization and name validation. Per-command argument schemas are the Core's responsibility.

Attack surface that follows from exposing a `RemoteShellProxy` to an arbitrary peer:

- The peer can drive any declared `input` to any JSON value the Core's setter accepts (including values the local UI would never produce).
- The peer can invoke any declared `command` with arbitrary args and observe the `return`/`throw` envelope, including the `name` and `message` of thrown `Error` values unless the Core sanitizes its errors — and their `stack` / `cause` if the shell opts in with `includeStack` / `includeCause`.
- The peer can issue `setWithAck` / `invoke` calls as fast as it likes. The package bounds what is held, not the rate: the shell keeps at most `maxPendingCalls` (1 024) calls unanswered and the proxy at most `maxPendingInvocations` (1 024); see [Limits and their defaults](#limits-and-their-defaults). Rate limiting belongs upstream.
- The peer can issue repeated `sync` requests to force full snapshot builds. If a getter is expensive, enforce rate limits at the transport layer.

Recommended practices when a peer is untrusted or semi-trusted:

1. Authenticate the WebSocket connection (session cookie, signed token, mTLS) at the server, and reject the handshake before instantiating `WebSocketServerTransport`. A credential the browser sends by itself — a cookie, HTTP authentication, a client certificate — needs an `Origin` allow-list as well: a browser sends it on a handshake that a page of another site starts. An `Origin` check on its own authenticates nobody.
2. Wrap `RemoteShellProxy` behind a `ServerTransport` adapter that inspects each incoming `ClientMessage` and filters by identity/role (e.g. allow-list of `input.name`s and `command.name`s per connection). The transport interface is intentionally small to make such wrapping straightforward.
3. Do not expose a Core whose commands have operator-level side effects (deleting records, mutating other users' state) without per-message authorization in that adapter.
4. Pair the limits of this package ([Limits and their defaults](#limits-and-their-defaults)) with upstream rate limiting. The limits bound memory; they do not bound how often a peer may try.
5. Leave `includeStack` / `includeCause` off (the default), so a thrown error's `stack` and `cause` stay on the server. `name` and `message` always cross the wire: sanitize thrown errors on the server side if internal messages should not — serialization happens after the throw, not before.

If these guarantees are not acceptable, the Core should sit behind an additional service that owns the trust boundary.

### What the package does on its own

Reviewed against the threat model of [SPEC-extensions.md § Threat model](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#threat-model-shared-by-extensions-1-and-2) for 1.0. Against a hostile peer, with the default options:

- **A message cannot throw out of a handler.** The shell and the proxy check a message before they format or use any part of it, read each field once, and catch what is left: one frame does not end the process, on the bundled transports or on a custom one that only runs `JSON.parse`.
- **What one peer can make a side hold is bounded**: the calls the shell has not answered (`maxPendingCalls`), the calls the proxy waits for (`maxPendingInvocations`, `maxPreSyncQueue`), the length of an `id` (256), the size of a frame (`maxFrameBytes`), the bytes waiting to be sent to a peer that does not read (`maxBufferedBytes`), and the nesting of a value in either direction (`maxDepth`).
- **What a peer can write into the log is bounded and escaped.** A peer-supplied `name` or `id` is quoted, cut to 64 characters, and has its control characters escaped wherever it is logged or sent back. Each transport lifetime gets 32 warnings caused by the peer, then one line that says the rest are not logged (see [Logging](#logging)).
- **What goes back to a peer is not more than it needs.** `stack` and `cause` are not sent unless asked for. A return value that is not a `JsonValue` is reported as such, and where it failed — which names fields and classes of a server-side object — goes to the producer's log only.

What it leaves to you, in addition to the list above:

- **Every connected peer receives every declared property's value**, and the names of every property, input and command (the `sync` response and its declaration fingerprint). An allow-list in front of the shell can filter what a peer sends; it does not filter what the shell sends. If two peers must not see the same properties, give them different Cores or declarations.
- **The socket is yours.** `dispose()` on a transport, or on the shell or proxy that owns it, detaches from the socket and does not close it. Close it when the session ends. After `dispose()` the transport leaves one listener for `error` on an EventEmitter-style socket (the `ws` library), which does nothing: without it, a peer that breaks the framing after `dispose()` raises an uncaught exception.
- **The per-node `JsonValue` limits** (`maxArrayLength`, `maxObjectProperties`, `maxTotalNodes`) are not enforced. Their right values depend on the application's payloads, the frame limit already bounds the number of nodes a frame can carry, and validation is linear in that number. Starting values are [below](#starting-point-values-for-jsonvalue-resource-limits).
- **A transport must hand over plain data.** The bundled transports parse JSON. A custom transport that passes live objects — getters, Proxies — is outside the contract ([Transport contract](#transport-contract)); the handlers read each field once and do not throw, but a nested object that changes after it was validated is not defended against.
- **`maxSyncUpdateBuffer` warns and does not limit.** A remote peer cannot fill that buffer, and an update must not be dropped while the connection stays up.

### Deployment checklist for untrusted peers

This is a **deployment checklist, not a conformance test**. None of the items below are required for [SPEC-extensions.md Extension 2](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#extension-2--wire-format-remote-proxying) wire-format conformance — a conformant `RemoteShellProxy` will run without any of them. They are the operator-facing companion to [SPEC-extensions.md § Remote Security Profile for untrusted networks](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md), and they MUST be satisfied (by something — this package, your transport, your reverse proxy, or your application) before exposing `RemoteShellProxy` to a peer that is not part of the same trust domain.

Before exposing `RemoteShellProxy` to untrusted peers:

- [ ] **Authentication before protocol-message handling.** No peer-supplied envelope reaches the shell's message handler before the peer's identity has been established (handshake-time `verifyClient`, authenticating reverse proxy, or a `ServerTransport` wrapper that buffers messages until handshake completes).
- [ ] **Per-input / per-command authorization.** Each inbound `{ type: "set", name }` / `{ type: "cmd", name }` is checked against the peer's identity / role *before* it is forwarded to the shell. Deny-by-default with an explicit per-role allow-list.
- [ ] **Rate limiting per peer.** Configurable separately for `sync` (expensive — full snapshot) and `set` / `cmd` (cheap). Enforced at the transport or upstream proxy.
- [ ] **Frame byte-length limit.** Reject oversized inbound frames at the WebSocket / transport layer before JSON parsing. The Node `ws` default (~100 MiB) is too permissive for almost every deployment — set it to your application's largest legitimate payload.
- [ ] **`JsonValue` depth / node / array / property-count limits.** Enforce the resource limits enumerated in [SPEC-extensions.md § Design invariants](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#design-invariants) invariant 3 on every inbound `set.value` / `cmd.args[i]`. See "Starting-point values" below.
- [ ] **Pending-call cap.** The shell's `maxPendingCalls` (default 1 024) bounds the producer-side table of unanswered calls per connection. Lower it to what the application's slowest command needs.
- [ ] **Producer-side `invoke` / `setWithAck` timeout.** A wall-clock deadline per acknowledged call so a hung command implementation cannot keep pending entries alive indefinitely.
- [ ] **Structured audit logger.** Inject a `Logger` (per [§ Logging](#logging)) that records connection-open / -close events with established peer identity, every rejected `set` / `cmd` with the reason, and every emitted `throw` envelope with its `error.code`. The default `console.warn` / `console.error` logger is for development.
- [ ] **`stack` redaction policy.** On untrusted boundaries, omit `stack` from `throw` envelopes by default; require explicit opt-in to include it. `RemoteShellProxy` does this: `stack` is sent only with `includeStack: true`. See [SPEC-extensions.md § Security note on `stack` and `cause`](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md).
- [ ] **`cause` redaction policy.** Passing `isJsonValue` does NOT make `cause` safe to transmit — it only guarantees the wire shape is serializable. On untrusted boundaries, drop `cause` by default or replace it with a sanitized JsonValue (e.g. a producer-side error code plus a constant string). Pass-through SHOULD require explicit opt-in per command / per shell, and the redaction policy SHOULD live in the producer-side error mapper (not inline in each command implementation) so it is auditable in one place. `RemoteShellProxy` drops `cause` unless constructed with `includeCause: true`; that option is all-or-nothing per shell, so a sanitized replacement still belongs in your error mapper.

### Starting-point values for `JsonValue` resource limits

[SPEC-extensions.md § Wire framing and encoding](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#wire-framing-and-encoding) rule 3 pins `maxFrameBytes` at a **MUST-level 1 MiB default** (configurable per implementation), and [§ Design invariants](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#design-invariants) invariant 3 makes the nesting depth a MUST as well, with a default of 256. The other `JsonValue`-shape limits below remain SHOULD-level per the same invariant — their right values depend on application payload shape more than on protocol shape; the numbers below are **non-normative starting points** for operators wiring this up the first time.

| Limit | Starting point | Status in reference impl | Notes |
|---|---|---|---|
| `maxFrameBytes` | **1 MiB** | **Enforced by default** in both `WebSocketClientTransport` and `WebSocketServerTransport` (configurable via constructor option `maxFrameBytes`). Inbound frames exceeding the limit are dropped with a warn-log before `JSON.parse`; the transport stays open. | Per SPEC-extensions.md rule 3 MUST. Raise explicitly for legitimate large-payload deployments; lower for tighter untrusted-peer hardening. |
| `maxDepth` | **256**, the default; not below **64** | Enforced on the values each side sends and on the values it receives, with a default of **256** (`maxDepth` option on both; `Infinity` disables). The limit is not negotiated: raise it on both sides together, or the receiver refuses what the sender accepted. | Nesting depth of objects / arrays. Most application payloads are well under 10. The specification lets a deployment lower the limit to 64 and no further: a receiver must not refuse a value of 64 levels or less for its depth, because every conformant peer may send one. The option accepts a lower number and does not report it; use one only where both sides are yours. |
| `maxArrayLength` | **10 000** | Not enforced by the reference transports — wire at the application layer. | Per single array node. Size to your largest legitimate array (paginated lists, batch operations). |
| `maxObjectProperties` | **1 000** | Not enforced by the reference transports — wire at the application layer. | Per single object node. Generous default for property bags; lower for tightly schema'd payloads. |
| `maxTotalNodes` | **50 000** | Not enforced by the reference transports — wire at the application layer. | Across the whole value. Guards against wide-but-shallow shapes that pass each per-node limit individually. |

These compose: a payload that satisfies every per-node limit can still fail `maxTotalNodes`, and a payload that satisfies `maxTotalNodes` can still fail `maxFrameBytes` if it is mostly long strings. Enforce all of them; do not pick one and skip the others.

Of these limits, the reference `WebSocketClientTransport` and `WebSocketServerTransport` enforce `maxFrameBytes`, and the proxy and the shell enforce `maxDepth` (the two the spec makes a MUST). The remaining `JsonValue`-shape limits stay opt-in at the application layer — either by extending `WebSocketServerTransport` or by writing a custom `ServerTransport` that runs `isJsonValue`-with-limits inline before forwarding the message to the shell. The reference proxies do NOT enforce the per-node `JsonValue` limits because their right values depend on the application's legitimate payload shape, which the protocol layer cannot know.

## Known conformance divergences

Any conformance vector the reference `@wc-bindable/remote` implementation does not satisfy is listed in one place, [CONFORMANCE.md § Known divergences in the reference implementation](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md#known-divergences-in-the-reference-implementation), and a check in CI fails when that list and the test suite disagree. At the time of writing the list is empty.

Everything this section used to list is closed. The `preSyncBehavior: "eager"` option, which sent calls before the proxy had seen the `sync` response, was removed in 0.13: [§ Pre-sync call state machine](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#pre-sync-call-state-machine) requires those calls to be queued, and that is the only thing the proxy does now. Every rejection the proxy or the shell builds itself carries an `error.code` (see [Error handling](#error-handling)), and a property the producer drives to `undefined` reaches `bind()` callbacks as `undefined` — up to 0.11 it arrived as `null`, because a `CustomEvent`'s `detail` cannot hold `undefined`.

CONFORMANCE.md remains the authoritative source for the vector list and for the divergences. Every vector is named by a test in this repository; `node scripts/check-conformance.mjs --list` prints the map.

## Compatibility with older peers

From 0.12, a client and a server interoperate when both are on **0.10.0 or later**. The wire format did not change between 0.10 and 0.11. The statement is normative in [SPEC-extensions.md § Wire baseline](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#wire-baseline) and is checked in this repository by a test that runs the published 0.10.0 against the current source in both directions (`tests/compat-0.10.test.ts`).

| Peer | What happens |
|---|---|
| Client or server on 0.10 or later | Full interoperation. |
| Server on 0.7.1 to 0.9 | The connection works, but the server is outside the guarantee: a non-`Error` value thrown on the server arrives as `WC_BINDABLE_PROTOCOL_ERROR`, not as a `NonErrorThrow`. |
| Server on 0.4.0 to 0.7.0 | The client refuses the `sync` response and ends the channel with `WC_BINDABLE_PROTOCOL_ERROR`. |
| Client on 0.9 or older | Works, except that `set(name, undefined)` is dropped by the server with a warning. Outside the guarantee. |

The client decides at the handshake. A `sync` response must carry the wire baseline: `capabilities.setAck`, `capabilities.undefinedProperties` and `capabilities.getterFailures`, each `true`, and a `declarationFingerprint` with its `protocol`. Without it the response is treated like any malformed `sync`: every pending and queued call rejects with `WC_BINDABLE_PROTOCOL_ERROR`, later calls fail with `WC_BINDABLE_TERMINAL_FAILURE`, and the transport is disposed. The proxy does not fall back to weaker behavior against such a server.

A custom `ServerTransport` or a hand-written producer has to send the same baseline. `buildDeclarationFingerprint(declaration)` is exported for the fingerprint.

## Connection lifecycle

1. The server creates a `RemoteShellProxy`, which subscribes to the Core's declared events and starts forwarding updates.
2. The client creates a `RemoteCoreProxy`, which immediately sends a `sync` request and starts the `syncTimeoutMs` deadline (30 s by default) for its answer.
3. The server responds with the Core's current property values.
  Properties whose current value is `undefined` are omitted from `values` (matching local `bind()` initial synchronization) but are enumerated in the `undefinedProperties` field when at least one such property exists. The client reads this field to tell "currently `undefined`" from "not transmitted", and dispatches an explicit reset event even on the very first `sync`.

  The response also carries the three capabilities and the declaration fingerprint that make up the wire baseline. The client checks them first and refuses a response without them — see [Compatibility with older peers](#compatibility-with-older-peers).
4. The client populates its cache and dispatches events for each value — `bind()` on the client side picks these up as if they were normal state changes.
5. From this point, all Core events are forwarded in real time.

`set` / `setWithAck` / `invoke` calls made before step 4 are not sent yet: they wait on a queue and go out, in the order they were made, once step 4 has finished. If the server never answers, the `syncTimeoutMs` deadline rejects them.

```
Client                              Server
  │                                   │  RemoteShellProxy created
  │                                   │  subscribes to declared Core events
  │  RemoteCoreProxy created          │
  │── { type: "sync" } ─────────────► │
  │                                   │  Read core.value, core.loading, ...
  │  ◄── { type: "sync",          ── │
  │        values: {                  │
  │          value: null,             │
  │          loading: false,          │
  │          error: null,             │
  │          status: 0                │
  │        }                          │
  │      }                            │
  │  Cache updated + events fired     │
  │  bind() delivers initial state    │
  │                                   │
  │── { type: "set", "url", "/api" }► │  core.url = "/api"
  │── { type: "cmd", "fetch", … } ──► │  core.fetch()
  │                                   │
  │  ◄── { type: "update",        ── │  core dispatches loading-changed
  │        name: "loading",           │
  │        value: true }              │
  │                                   │
  │  ◄── { type: "update",        ── │  core dispatches response;
  │        name: "value",             │  getters on the server split the
  │        value: { … } }            │  event into per-property updates
  │  ◄── { type: "update",        ── │  (e.g. `value` and `status` both
  │        name: "status",            │  driven by a shared event are sent
  │        value: 200 }               │  as two distinct updates).
  │                                   │
  │  ◄── { type: "return",        ── │  fetch() resolved
  │        id: "1", value: { … } }   │
```

## Usage

### Server

```typescript
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { MyFetchCore } from "./my-fetch-core.js";

// When a WebSocket connection is established:
const core = new MyFetchCore();
const transport = new WebSocketServerTransport(socket);
const shell = new RemoteShellProxy(core, transport);
```

`RemoteShellProxy` reads the declaration from `core.constructor.wcBindable` at runtime. That means the object you pass in must expose the declared `static wcBindable` on its effective constructor. If you wrap a Core in a `Proxy`, decorator, or mixin that changes the constructor chain, preserve or re-expose that static property on the final constructor before passing it to `RemoteShellProxy`.

`WebSocketServerTransport` expects incoming client messages to arrive either as text JSON frames or as UTF-8 binary bytes such as Node `Buffer`, `Uint8Array`, or `ArrayBuffer`. If your runtime surfaces `Blob` payloads for message events, prefer text frames or adapt the socket before passing it in, because the transport API is synchronous and does not await `Blob.text()`.

### Client

```typescript
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { bind } from "@wc-bindable/core";
import { MyFetchCore } from "./my-fetch-core.js"; // for wcBindable declaration only

const ws = new WebSocket("ws://localhost:3000");
const transport = new WebSocketClientTransport(ws);
const proxy = createRemoteCoreProxy(MyFetchCore.wcBindable, transport);

// bind() works exactly as if Core were local
bind(proxy, (name, value) => {
  console.log(name, value);
});

// Set input properties — `setWithAck` is the safe default whenever a later
// `invoke` (or any other call) depends on the assignment having actually
// landed on the server. It resolves only after the JS-level
// `core.url = "/api/users"` has executed on the trusted side. Plain
// `set()` is fire-and-forget (at-most-once, can be silently dropped on
// transient outages) and is the right choice only when you do NOT want
// to await acknowledgement — see "Error handling" below.
await proxy.setWithAck("url", "/api/users");

// Invoke commands
const result = await proxy.invoke("fetch");
```

> **`set()` vs `setWithAck()` — pick `setWithAck()` first.** The fire-and-forget `set()` is a low-latency optimization for cases where you genuinely do not care whether the write reaches the server (e.g. high-rate telemetry, last-write-wins UI hints) — it MUST NOT be used when a subsequent `invoke()` or read depends on the assignment having landed. The proxy's call queue is FIFO but **not transactional**: a later `invoke()` does not auto-cancel if an earlier queued `set()` was silently dropped. For the full semantics see [SPEC-extensions.md § Methods](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#methods) and the "Error handling" section below.
>
> **⚠ Security-sensitive inputs: never `set()` before a dependent `invoke()`.** Use `await setWithAck()` for any input that gates authorization, target URL, HTTP method, identity / role, feature flag, or anything token-like before invoking a command that depends on it. Plain `set()` is at-most-once: under a transient transport outage the frame is silently dropped, the FIFO queue does NOT auto-cancel the subsequent `invoke()`, and the command runs against whatever value the producer last saw — typically a *previous* user's URL, a stale auth context, or the producer-side default. The failure mode is silent on both sides. The conformant pattern is:
>
> ```ts
> await proxy.setWithAck("authToken", token);        // wait for the assignment
> await proxy.setWithAck("targetUrl", "/api/secure"); // (or chain only the security-relevant set)
> const result = await proxy.invoke("savePayment");   // now safe to depend on the above
> ```
>
> If you find yourself reaching for `set()` ahead of `invoke()`, treat that as a code-review red flag — model the operation as a single `command` whose arguments carry the gating values, or `await setWithAck()` first.

### With a framework adapter

```tsx
// React — the proxy is an EventTarget, so useWcBindable works via bind()
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
import { bind } from "@wc-bindable/core";

const ws = new WebSocket("ws://localhost:3000");
const transport = new WebSocketClientTransport(ws);
// proxy is created once here, so the empty dependency list is intentional.
const proxy = createRemoteCoreProxy(MyFetchCore.wcBindable, transport);

// Subscribe with bind() and feed into React state
const [values, setValues] = useState({});
useEffect(() => {
  return bind(proxy, (name, value) => {
    setValues((prev) => ({ ...prev, [name]: value }));
  });
}, []);
```

## Custom transport

The `ClientTransport` and `ServerTransport` interfaces are intentionally minimal. Implement them to use any transport — WebSocket, WebTransport, MessagePort, BroadcastChannel, Worker postMessage, etc. — as long as it can satisfy the protocol contract.

```typescript
import type { ClientTransport, ClientMessage, ServerMessage } from "@wc-bindable/remote";

class MyCustomTransport implements ClientTransport {
  send(message: ClientMessage): void { /* ... */ }
  onMessage(handler: (message: ServerMessage) => void): void { /* ... */ }
}
```

### Transport contract

The normative transport adapter contract — the full set of invariants a `ClientTransport` / `ServerTransport` implementation MUST satisfy to interoperate with `RemoteCoreProxy` and `RemoteShellProxy` — lives in [SPEC-extensions.md § Transport adapter contract](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). It covers FIFO delivery on a single channel, JSON-shape payload boundary enforcement, `onClose` at-most-once semantics, `dispose()` idempotency, single-handler `onMessage`, and the no-silent-message-manipulation rule. Third-party transports MUST target that spec; this README is operational guidance, not normative.

A few practical reminders that flow from the spec:

- **WebSocket** (per-connection) and `MessagePort` (per-port) satisfy FIFO out of the box.
- **`BroadcastChannel` is NOT conformant by itself** — it is a fan-out channel by design, and different receivers can observe different orderings under tab suspension / throttling. A `BroadcastChannel`-based adapter is conformant **only if** it wraps the channel to provide single-producer / single-consumer / FIFO / no-fanout semantics on top (typically by negotiating a per-connection id and filtering messages by it). Raw `BroadcastChannel` passed directly to a proxy is out of contract.
- Even on transports whose native channel could carry structured-clone values, the adapter MUST validate every value as `JsonValue` **before** serializing it at the boundary (see [SPEC-extensions.md § Transport adapter contract](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md) invariant 2). `JSON.stringify` alone is not validation — it silently coerces `NaN` / `Infinity` to `null` and drops embedded `undefined` / functions / symbols, so a value can survive serialization with corrupted shape.

### Back-pressure

The package bounds what it holds; it does not slow a peer down. Every limit has a finite default, listed under [Limits and their defaults](#limits-and-their-defaults). In production, pair them with admission control, connection quotas, reverse-proxy limits or per-client rate limiting if untrusted or slow peers are possible.

### Limits and their defaults

| Option | On | Default | At the limit |
|---|---|---|---|
| `maxFrameBytes` | both transports | 1 MiB (1 048 576) | The inbound frame is dropped before `JSON.parse`, with a warning. The connection stays up. For what the sender of a dropped frame has to know, see [A value too large for a frame](#a-value-too-large-for-a-frame). |
| `maxBufferedBytes` | both transports | 16 MiB | The peer is not reading what it is sent. The transport reports a close and ends the connection. `Infinity` disables. No effect on a socket without `bufferedAmount`: the specification asks a transport to bound what waits to be sent, and over such a socket bounding it is the socket's job. `ws` and browser sockets have it. |
| `maxPreOpenQueue` | `WebSocketClientTransport` | 1 024 messages | `send()` throws. `Infinity` disables. |
| `maxPreSyncQueue` | `createRemoteCoreProxy` | 1 024 calls | The call rejects with `WC_BINDABLE_PRE_SYNC_QUEUE_FULL`; a fire-and-forget `set()` throws it. |
| `maxPendingInvocations` | `createRemoteCoreProxy` | 1 024 calls | The call rejects with `WCB_REMOTE_PENDING_LIMIT`. `Infinity` disables. |
| `syncTimeoutMs` | `createRemoteCoreProxy` | 30 000 ms | The channel ends: pending and queued calls reject with `WC_BINDABLE_SYNC_TIMEOUT`. Cannot be disabled. |
| `timeoutMs` (per call) | `setWithAckOptions` / `invokeWithOptions` | 30 000 ms | The call rejects with `WC_BINDABLE_TIMEOUT`. `0` disables it for that call. Any finite number is kept as it is, also past the 2³¹ − 1 ms (about 24.8 days) that `setTimeout` can hold. |
| `maxDepth` | `createRemoteCoreProxy`, `RemoteShellProxy` | 256 levels | A value to send: the call rejects with `WC_BINDABLE_INVALID_JSON_VALUE`. A received value: refused like any value that fails validation. `Infinity` disables. Below 64, a received value that every conformant peer may send can be refused: the specification requires a receiver to accept 64 levels. |
| `maxPendingCalls` | `RemoteShellProxy` | 1 024 calls | The call is not started and is answered with a `throw` whose code is `WCB_REMOTE_SHELL_PENDING_LIMIT`. `Infinity` disables. |
| `maxSyncUpdateBuffer` | `RemoteShellProxy` | 16 384 updates | One warning; buffering goes on. A diagnostic threshold, not a limit. `Infinity` never warns. |
| `includeStack`, `includeCause` | `RemoteShellProxy` | `false` | — |
| Length of an `id` | fixed | 256 UTF-16 code units | The shell treats a longer one as malformed: logged and dropped. |
| Warnings caused by the peer | every class | 32 per transport lifetime | One more line says that further ones are not logged. |

Not enforced: `maxArrayLength`, `maxObjectProperties`, `maxTotalNodes`. See [Starting-point values](#starting-point-values-for-jsonvalue-resource-limits).

#### A value too large for a frame

A frame over the receiver's `maxFrameBytes` is dropped, and the connection stays up. The proxy never sees the frame, so it cannot tell the application. For what the server sends, the effect depends on the message:

| Dropped message | What the client is left with |
|---|---|
| `update` | `proxy.<name>` and every `bind()` subscriber keep the **previous value**, until the property changes to one that fits. No call fails, and no error is raised. |
| `sync` response | The handshake ends after `syncTimeoutMs` with `WC_BINDABLE_SYNC_TIMEOUT`. The response carries every property, so **one value over the limit stops every new connection**, and reconnecting does not help for as long as it stays that large. |
| `return`, `throw` | The call ends at its own deadline, with `WC_BINDABLE_TIMEOUT`. With `timeoutMs: 0` it waits until the transport closes or the proxy is disposed. |

`WebSocketServerTransport` logs a warning when it sends a frame over the **default** limit of 1 MiB, once per connection for each property and each other kind of message. It sends the frame all the same, because it does not know the client's limit. With a custom transport the check is yours to make.

If a property can grow without bound — a list, a document, a log — either:

- raise `maxFrameBytes` on the client's `WebSocketClientTransport` above the largest `sync` response, which holds all properties together. The server's warning then stays, and is harmless; or
- keep the property small: publish a count, a version or a page, and let the client fetch the rest with a command, in parts that fit.

An `update` that the client refuses for another reason — nested deeper than its `maxDepth`, or not a `JsonValue` — leaves the previous value in the same way. There the proxy logs a warning that names the property.

Up to 0.12, `maxPendingInvocations`, `maxPreOpenQueue` and `maxSyncUpdateBuffer` had no limit unless one was set, and the options that are new in 0.13 did not exist.

### Logging

All diagnostic output (dropped `set`/`cmd` frames, unknown response ids, invalid server frames, getter failures, send failures) is routed through an injectable `Logger`. By default it forwards to `console.warn` / `console.error`, but every class — `RemoteCoreProxy` / `createRemoteCoreProxy`, `RemoteShellProxy`, `WebSocketClientTransport`, `WebSocketServerTransport` — accepts `options.logger` so production deployments can adapt structured loggers (pino, winston, bunyan, ...) without monkey-patching `console`.

```typescript
import type { Logger } from "@wc-bindable/remote";
import pino from "pino";

const pinoInstance = pino();
const logger: Logger = {
  warn: (message, ...extras) => pinoInstance.warn({ extras }, message),
  error: (message, ...extras) => pinoInstance.error({ extras }, message),
};

const shell = new RemoteShellProxy(core, transport, { logger });
const proxy = createRemoteCoreProxy(declaration, clientTransport, { logger });
```

**What a peer can cause in the log.** Warnings that a peer can cause by what it sends — a malformed message, an undeclared name, an unknown `id`, a bad frame — are counted per transport lifetime, for each of the proxy, the shell and the transports. The first 32 are written. Then one line says that further ones are not logged, and the count starts again on a new transport (`reconnect()`, a new connection). Errors that come from this side, such as a setter that throws or a failed send, are not counted. A peer-supplied string in a message is quoted, cut to 64 characters with its full length noted, and has its control characters escaped; the extras passed after the message are structured data and are not cut.

The `Logger` contract is intentionally minimal (`{ warn(message, ...extras): void; error(message, ...extras): void }`) so any logger can be adapted in a few lines. Pass the same `logger` to every component you construct on the same side of the wire to keep diagnostics correlated.

## API

| Export | Description |
|---|---|
| `createRemoteCoreProxy(declaration, transport, options?)` | Create a client-side proxy. Returns an EventTarget compatible with `bind()`. `options` accepts `maxPreSyncQueue` (default 1 024), `syncTimeoutMs` (default 30 000; deadline for the `sync` response), `maxPendingInvocations` (default 1 024), `maxDepth` (default 256; nesting limit for values sent and received), and `logger` (see Logging). |
| `RemoteCoreProxy` | The underlying proxy class (use `createRemoteCoreProxy` for property access support). |
| `RemoteShellProxy` | Server-side proxy that connects a real Core to the transport. Constructor accepts an options bag with `maxPendingCalls`, `maxDepth`, `maxSyncUpdateBuffer`, `includeStack`, `includeCause` and `logger`. |
| `WebSocketClientTransport` | `ClientTransport` implementation using the standard `WebSocket` API. Constructor accepts an options bag with `maxFrameBytes` (default 1 MiB; SPEC-extensions.md § Wire framing and encoding rule 3 MUST — enforced on inbound frames before `JSON.parse`), `maxPreOpenQueue` (default 1 024), `maxBufferedBytes` (default 16 MiB), and `logger`. |
| `WebSocketServerTransport` | `ServerTransport` implementation using any `WebSocketLike` object. Constructor accepts an options bag with `maxFrameBytes` (default 1 MiB; SPEC-extensions.md § Wire framing and encoding rule 3 MUST — enforced on inbound frames before `JSON.parse`), `maxBufferedBytes` (default 16 MiB), and `logger`. |
| `Logger`, `consoleLogger` | Logger contract (`{ warn, error }`) and the default implementation that forwards to `console`. See Logging. |

### RemoteCoreProxy

| Method | Description |
|---|---|
| `set(name, value)` | Set an input property on the remote Core. Fire-and-forget — see "Error handling" below. |
| `setWithAck(name, value)` | Set an input property and wait for the server to acknowledge or reject it. |
| `setWithAckOptions(name, value, options)` | Set an input property with lifecycle options such as `AbortSignal` and `timeoutMs`, without changing the wire payload sent to the server. |
| `invoke(name, ...args)` | Invoke a command on the remote Core. Returns a Promise that settles when the server replies, the send fails, the transport closes, or the default 30s timeout expires. |
| `invokeWithOptions(name, args, options)` | Invoke a command with explicit wire arguments and lifecycle options such as `AbortSignal` and `timeoutMs`. `args` is the array of wire arguments. |
| `reconnect(transport)` | Attach a fresh client transport after the previous one closed. Existing `bind()` subscribers stay attached and a new `sync` request is sent immediately. |
| `dispose()` | Reject pending invocations and stop processing future transport messages for this proxy instance. |

#### Error handling

**Pattern-match on `error.code`.** Every failure that `RemoteCoreProxy` builds itself — validation, timeout, abort, dispose, transport failure, pre-sync queue full, `sync` timeout — carries a stable `error.code` drawn from the [SPEC-extensions.md § Error envelope](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#error-envelope) registry (CONFORMANCE.md vector 30), and so does every `throw` the shell synthesizes. `code` is the load-bearing classifier; `name` / `message` are diagnostic. Two kinds of error have no `code`: an application error the Core threw without one (it arrives with the Core's `name` and `message`), and programmer errors thrown synchronously outside the call surface — invalid constructor options, `reconnect()` on a connected proxy, an assignment to a property that is not an input.

The `code` values you will encounter:

| `error.code` | When it fires |
|---|---|
| `WC_BINDABLE_UNDECLARED_INPUT` | `set()` / `setWithAck()` called with a `name` not in the consumer-side declaration's `inputs`. The proxy validates membership before send. |
| `WC_BINDABLE_UNDECLARED_COMMAND` | `invoke()` called with a `name` not in `commands`. |
| `WC_BINDABLE_INVALID_JSON_VALUE` | `set.value` / `cmd.args[i]` failed consumer-side `JsonValue` deep validation (`Date`, `Map`, `NaN`, accessor properties, cycles, a string or key with an unpaired surrogate, an `undefined` command argument, nesting deeper than `maxDepth` — reported as `(resource limit)` — etc.). No wire message is sent. This includes an `undefined` input value (`set(name, undefined)` / `setWithAck(name, undefined)` / `proxy[name] = undefined`): `undefined` does not cross the wire, so assign `null` to reset an input. The producer-side shell applies the same check to inbound values and replies with this code. |
| `WC_BINDABLE_INVALID_RETURN_VALUE` | A command on the producer returned (or resolved with) a value that is not a `JsonValue`. The shell sends a `throw` with this code instead of a coerced `return`. |
| `WC_BINDABLE_INVALID_ACK_OPTIONS` | `setWithAckOptions` / `invokeWithOptions` received a malformed `timeoutMs` (negative, non-finite, non-numeric) or other `AckOptions` validation failure. The returned `Promise` is **synchronously already-rejected** with a `RangeError`-shaped error carrying this code. |
| `WC_BINDABLE_TIMEOUT` | `AckOptions.timeoutMs` elapsed before the server's `return` / `throw` arrived. The default is 30 s for `invoke()` / `setWithAck()` — pass `timeoutMs: 0` to disable. **No wire cancellation is sent**; the server keeps running and a late envelope is silently dropped. |
| `WC_BINDABLE_ABORTED` | `AckOptions.signal` fired (caller-initiated abort). Same posture as `WC_BINDABLE_TIMEOUT` — local-only, no wire cancellation. `err.cause` is the signal's `reason`. |
| `WC_BINDABLE_TERMINAL_FAILURE` | The transport reached terminal state (`onClose` fired, `send` synchronously threw — the transport's own error is then `err.cause`). Every pending entry drains in caller order with this code; subsequent `set()` throws synchronously and `setWithAck` / `invoke` return already-rejected with the same code. Distinct from `WC_BINDABLE_DISPOSED` so adapters that auto-reconnect on terminal failure do NOT auto-reconnect on a disposed proxy. |
| `WC_BINDABLE_DISPOSED` | `dispose()` was called. All pending entries reject with this code; subsequent `set()` throws synchronously and `setWithAck` / `invoke` return already-rejected. A disposed proxy is, by contract, never reusable — `reconnect()` MUST throw. |
| `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` | The proxy's pre-sync queue (the buffer holding calls issued before the `sync` response arrives) is at its `maxPreSyncQueue` bound (default 1 024). The new call is rejected — `set()` throws — and in-queue entries are NOT evicted. Bound the producer-controlled latency surface. |
| `WC_BINDABLE_PROTOCOL_ERROR` | A wire-protocol bug. A malformed `sync` response — one that lacks the wire baseline included, which is what a producer older than 0.7.1 sends — and a declaration `protocol` mismatch end the channel: the proxy transitions to TerminalFailure as part of the rejection. A malformed reply — a `return` whose value is not a `JsonValue`, or a `throw` whose `error` is not an object with a string `name` and `message` — rejects only the call it answers, and the proxy stays usable. Distinct from `WC_BINDABLE_TERMINAL_FAILURE` (this code is the *trigger* for the terminal transition; the `TERMINAL_FAILURE` code is for *subsequent* calls against an already-terminal proxy — see [SPEC-extensions.md § Error envelope](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#error-envelope) for the three-way split). A refused handshake does not go away by itself: reconnecting before one side has changed is refused again. |
| `WC_BINDABLE_SYNC_TIMEOUT` | The server did not answer the `sync` request within `syncTimeoutMs` (default 30 s). Every call made since the transport was attached rejects with it, in caller order — calls made with `timeoutMs: 0` included — the proxy enters TerminalFailure, and the transport is disposed. Unlike a refused handshake it can be transient, and reconnecting with a backoff is the usual response. Up to 0.12 the deadline rejected with `WC_BINDABLE_PROTOCOL_ERROR`. |
| `WC_BINDABLE_RESERVED_NAME` | `createRemoteCoreProxy()` / `new RemoteShellProxy()` rejected a declaration whose `properties` / `inputs` / `commands` `name` matches a reserved-namespace rule (`@wc-bindable/` prefix in any letter case, `__proto__`, `constructor`, `prototype`). Thrown synchronously at construction. `createRemoteCoreProxy()` rejects with the same code a name that would shadow a member of the proxy object itself — `set`, `setWithAck`, `invoke`, `reconnect`, `dispose`, `addEventListener` and the other public methods. |
| `WCB_REMOTE_PENDING_LIMIT` | The `maxPendingInvocations` option's limit was reached; the new `setWithAck` / `invoke` is rejected. This limit is this package's own, not the protocol's, so the code is outside the reserved `WC_BINDABLE_` namespace. Exported as `PENDING_LIMIT_ERROR_CODE`. |
| `WCB_REMOTE_SHELL_PENDING_LIMIT` | Sent by the shell, in a `throw`: it already holds `maxPendingCalls` unanswered calls, and declined this one without starting it ([SPEC-extensions.md § Applier profile](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#applier-profile), declining a call). The call can be retried once others have settled. Like the code above it is this package's own. Exported as `SHELL_PENDING_LIMIT_ERROR_CODE`. |
| `WC_BINDABLE_REMOTE_THROW` | An application-level failure on the producer side that the shell had to label. It is **not** added to an ordinary application error: an `Error` thrown without a `code` arrives with `err.code === undefined`, and one thrown with an application-namespaced `code` keeps it (`code: "MYAPP_X"` arrives as `err.code === "MYAPP_X"`). The shell replaces any application code in the reserved `WC_BINDABLE_` namespace with `WC_BINDABLE_REMOTE_THROW`. The consumer does the same for a consumer-only code (`WC_BINDABLE_DISPOSED`, `WC_BINDABLE_TIMEOUT`, …) that arrives in a `throw` envelope, so an application value cannot impersonate a lifecycle state. Also used when a declared command is not implemented on the Core. A thrown non-`Error` value arrives as an `Error` named `NonErrorThrow`. |

**Conformant pattern.** Switch on `code`. A rejection whose `code` is `undefined` is an application error from the Core, not a protocol failure — surface it rather than swallow it:

```ts
try {
  await proxy.setWithAck("url", "/api/users");
} catch (err) {
  switch (err.code) {
    case "WC_BINDABLE_TIMEOUT":
    case "WC_BINDABLE_ABORTED":
      // Local timeout / abort. Producer may still apply; treat as "outcome unknown".
      break;
    case "WC_BINDABLE_TERMINAL_FAILURE":
    case "WC_BINDABLE_SYNC_TIMEOUT":
      // Transport gone, or the server never answered the handshake.
      // reconnect() with a backoff, or construct a new proxy.
      break;
    case "WC_BINDABLE_DISPOSED":
      // We tore the proxy down. Do not retry; build a new one.
      break;
    default:
      throw err;  // unexpected — re-throw for upstream handling
  }
}
```

**Notes on specific surfaces:**

- **`invoke()`** errors on the server are serialized and delivered as `throw` messages, which reject the returned Promise. When the server throws an `Error`, the payload carries its `name` and `message`. Its `stack` and `cause` are sent only if the shell was constructed with `includeStack: true` / `includeCause: true` (see [RemoteShellProxy](#remoteshellproxy)); without them, `err.stack` on the client is the client's own stack. The shell forwards the thrown `Error`'s own string `code` (e.g. `"APP_FORBIDDEN"`) and adds none when there is none, so an uncoded application error arrives with `err.code === undefined`; `WC_BINDABLE_REMOTE_THROW` appears only in the cases its row above lists. If the thrown value itself is not JSON-serializable, `RemoteShellProxy` falls back to a serializable `RemoteShellProxyError` payload instead of leaving the client request pending.
- **`setWithAckOptions()`** / **`invokeWithOptions()`** support `AbortSignal` and `timeoutMs`. Aborting rejects with an `AbortError` carrying `WC_BINDABLE_ABORTED`; the signal's `reason`, when it has one, is that error's `cause` and is never the rejection value itself. Timing out rejects with a `TimeoutError` carrying `WC_BINDABLE_TIMEOUT`. `timeoutMs` counts from the call: a call made before the `sync` response spends part of it waiting for the handshake, and one that reaches its deadline while still queued is never sent. Both clear the pending entry locally and do NOT send wire-level cancellation — the server runs to completion and the late `return` / `throw` envelope is silently dropped.
- **`invokeWithOptions(name, args, options)` takes the wire arguments as one array.** A command that takes a single array is called as `invokeWithOptions("save", [[1, 2, 3]], { timeoutMs: 0 })`. The older `(name, options, ...args)` form was removed in 0.13, because it could not tell a first argument that is an array from an options object. A call still written that way passes an options object where the array belongs and rejects with `WC_BINDABLE_INVALID_JSON_VALUE` ("args is not an array"); nothing is sent.
- **`sync` response deadline — `syncTimeoutMs`** (`createRemoteCoreProxy` option, **default 30 000 ms**). If the server has not answered the `sync` request by then, every call made since the transport was attached rejects in caller order with `WC_BINDABLE_SYNC_TIMEOUT` — including calls issued with `timeoutMs: 0`, for which this is the only bound before the handshake completes — the proxy enters TerminalFailure, and the transport is disposed. `reconnect()` starts a new deadline. It must be a positive finite number; there is no value that disables it, so raise it for a server that is slow to build its first snapshot. Per [SPEC-extensions.md § Message types — client → server](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#message-types--client--server).
- **What the proxy does with a malformed message from the server.** It validates what it receives, whatever transport delivered it:
  - A malformed `sync` response (`values` missing or not an object, a `capabilities` / `getterFailures` / `undefinedProperties` / `declarationFingerprint` of the wrong shape, a reserved name among the keys of `values`, a name that appears more than once across `values`, `undefinedProperties` and `getterFailures`) ends the channel: every pending and queued call rejects in caller order with `WC_BINDABLE_PROTOCOL_ERROR`, later calls fail with `WC_BINDABLE_TERMINAL_FAILURE`, and the transport is disposed. Nothing else would recover, since only the server can send another `sync`. The WebSocket transport hands such a `sync` to the proxy instead of dropping it.
  - A malformed `update` (a `name` that is not a string, or a value that is not a `JsonValue`) is dropped with a warning that names the field. The cached value and the channel are untouched.
  - A malformed `return` (a value that is not a `JsonValue`) rejects the call it answers with `WC_BINDABLE_PROTOCOL_ERROR` and logs a warning that names the path of the offending value. Other calls and the channel are untouched. A `setWithAck` reply is treated the same way; a reply to `setWithAck` that carries a `JsonValue` is still ignored with a warning, and the call resolves.
  - A malformed `throw` (`error` missing, not an object, or without a string `name` and `message`) rejects the call it answers with `WC_BINDABLE_PROTOCOL_ERROR` as well. The error is built by the proxy: the payload is neither the rejection nor its `cause`. Whatever of `name` / `message` / `code` was a string is quoted in the message, and the payload itself goes to the warning. A producer older than 0.10 sent a thrown non-`Error` value as it was (`error: "boom"`); up to 0.11 the proxy turned that into a `NonErrorThrow`, and it is now this protocol error. Current producers send `{ name: "NonErrorThrow", message }`, which is well-formed and arrives as before.
  - Whether an `update` or a `return` carries a value is decided by the presence of the `value` key.
  - A second `sync` response on the same transport is dropped with a warning: no `bind()` callback fires and the cache is not touched. The proxy sends one `sync` request per transport, so a second response answers nothing. A re-sync happens through `reconnect()`.
  - An `update` that arrives before the `sync` response is dropped without a log entry. A server forwards a change that happens before it has read the `sync` request, and that `update` can land first; the snapshot that follows already carries the value. Up to 0.11 the proxy applied it, which delivered the initial value twice.
- **When a call fails more than one check, which error it reports is fixed:** name → disposed → terminal → value → `AckOptions` → aborted signal → capacity. `set("x", new Date())` on a proxy whose transport has closed throws `WC_BINDABLE_TERMINAL_FAILURE`, and `invoke` checks the proxy's state before its arguments, as `set` and `setWithAck` do. See [SPEC-extensions.md § Order of call-site checks](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#order-of-call-site-checks).
- **`dispose()` and a transport close.** Whichever comes first decides what pending calls reject with: `WC_BINDABLE_DISPOSED` if `dispose()` ran first, `WC_BINDABLE_TERMINAL_FAILURE` if the transport closed first. Each call settles once, and the transport's `dispose()` is called once, also when the transport reports its close from inside it.
- **The shell's lifecycle.** A `RemoteShellProxy` serves `set` and `cmd` and forwards changes from construction, whether or not a `sync` request has arrived. While it builds a `sync` response it buffers the `update`s a getter's side effect produces and sends them after the response, in order. After `dispose()`, or once the transport reports its close, it ignores inbound messages, forwards nothing, and sends no reply for a command that was still running. See [SPEC-extensions.md § Producer-side shell lifecycle](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#producer-side-shell-lifecycle).
- **What the shell does with a reused id.** A `cmd` or an id-bearing `set` whose `id` belongs to a command the shell has not answered yet is logged and dropped: it is not applied and not answered, and the pending command runs on to its own reply. An id is free again once its reply has been sent.
- **Back-pressure controls.** Two of the back-pressure / framing limits are MUST-level per spec and **enforced by default in the reference implementation**:
  - `maxFrameBytes` (`WebSocketClientTransport` and `WebSocketServerTransport` constructor option) — inbound frame byte-length bound, **default 1 MiB**. Frames exceeding the limit are dropped before `JSON.parse` with a warn-log; the transport stays open. Per [SPEC-extensions.md § Wire framing and encoding](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#wire-framing-and-encoding) rule 3.
  - `maxPreSyncQueue` (`createRemoteCoreProxy` option) — bound on the pre-sync queue depth, **default 1 024 entries**. Calls exceeding the bound reject with `error.code === "WC_BINDABLE_PRE_SYNC_QUEUE_FULL"`. A fire-and-forget `set()` past the bound throws the same code synchronously. Per [SPEC-extensions.md § Pre-sync call state machine](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md#pre-sync-call-state-machine).
  - The other limits have finite defaults as well; all of them are in [Limits and their defaults](#limits-and-their-defaults):
    - `createRemoteCoreProxy(decl, transport, { maxPendingInvocations: N })` rejects further `setWithAck` / `invoke` calls once N are waiting for their reply (default 1 024).
    - `new WebSocketClientTransport(ws, { maxPreOpenQueue: N })` throws when a `send()` would grow the pre-open buffer past N (default 1 024).
    - `new RemoteShellProxy(core, transport, { maxSyncUpdateBuffer: N })` logs one warning when a getter side-effect pushes the queued-updates buffer past N (default 16 384). Buffering continues, so wire-level ordering is preserved.
  - Each accepts a positive integer, or `Infinity` for no limit.
- **`set()` validation.** Undeclared names throw synchronously with `WC_BINDABLE_UNDECLARED_INPUT`. `JsonValue`-invalid values throw synchronously with `WC_BINDABLE_INVALID_JSON_VALUE`; the proxy sends a validated copy, so later mutation of the caller's value cannot reach the wire. `set(name, undefined)` throws `WC_BINDABLE_INVALID_JSON_VALUE` like any other non-`JsonValue`; assign `null` to reset an input. (A `set` without `value`, which consumers before 0.10 sent for `set(name, undefined)`, is malformed: the shell answers an acknowledged one with `WC_BINDABLE_PROTOCOL_ERROR` and drops a fire-and-forget one.) The proxy disposed / transport terminal throws are covered by `WC_BINDABLE_DISPOSED` / `WC_BINDABLE_TERMINAL_FAILURE` above. For declared inputs on a healthy transport, `set()` remains fire-and-forget — **at-most-once delivery**, can be silently dropped on transient transport outages. Prefer `setWithAck()` when the input is not idempotent or a later call depends on the assignment having landed; see the security callout near the top of this README.
- **`WC_BINDABLE_SET_ACK_UNSUPPORTED` is retired.** Up to 0.11 the proxy rejected `setWithAck()` with it against a server whose `sync` response did not advertise `capabilities.setAck`. Such a response is now refused as a whole (see [Compatibility with older peers](#compatibility-with-older-peers)), so the proxy never builds this code. A `case` for it in existing code is dead, not harmful.
- **Fire-and-forget setter failures** on plain `set()` are caught and logged via the injected `Logger` on the server so they do not escape the transport's message handler or terminate the connection.
- **Server send failures** while forwarding `sync`, `update`, `return`, or `throw` messages are caught and logged via the injected `Logger`. The failing message is dropped; the connection is not closed automatically.
- **At-most-once delivery.** The reference WebSocket transports meet it by construction ([CONFORMANCE.md vector 26](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md), the non-duplicating-medium mode): each accepted `send()` writes exactly one frame, each frame calls the handler once, and there is no retry, replay or duplicate detection. A transport built on a medium that can duplicate frames has to add its own defense.
- **Server transport teardown**: if the `ServerTransport` implements `onClose()`, `RemoteShellProxy` disposes itself automatically. If the transport also implements `dispose()`, `RemoteShellProxy.dispose()` calls it so message/close listeners can be released. `WebSocketServerTransport` does both for standard WebSocket and Node `ws` close events.

### RemoteShellProxy

| Method | Description |
|---|---|
| `constructor(core, transport, options?)` | Connect a Core to the transport. Subscribes to Core events and listens for client messages. `options.maxPendingCalls` bounds the calls held unanswered, `options.maxDepth` the nesting of values sent and received, and `options.maxSyncUpdateBuffer` is the threshold of a one-shot warning (see [Limits and their defaults](#limits-and-their-defaults)). `options.includeStack` / `options.includeCause` send a thrown error's `stack` / `cause` in `throw` envelopes (see below). |
| `dispose()` | Unsubscribe from Core events and release transport-owned listeners if supported. Call when the connection closes. |

#### Error disclosure: `includeStack` / `includeCause`

A `throw` envelope always carries the thrown error's `name` and `message`, plus its `code` when it has one. Two more fields are **off by default**, because the client is usually a peer the server does not control:

| Option | Default | Sends |
|---|---|---|
| `includeStack` | `false` | The error's `stack` — server file paths, function names, dependency entry points. |
| `includeCause` | `false` | The error's `cause`. For a thrown non-`Error` value this is the value itself, so without the option `throw { status: 503 }` reaches the client as a `NonErrorThrow` whose message is `"[object Object]"` and nothing else. A nested `Error` cause follows the same two options. |

```ts
// Local development, or a link between two of your own services.
new RemoteShellProxy(core, transport, { includeStack: true, includeCause: true });
```

Neither field is read from the thrown error unless its option is set. To send a *sanitized* cause instead of all or nothing, catch and rethrow in the Core (or a wrapper around it) with the fields you are willing to disclose, and set `includeCause: true`.

### Message protocol

```
Client → Server:
  { type: "sync" }
  { type: "set", name: string, value: unknown, id?: string }
  { type: "cmd", name: string, id: string, args: unknown[] }

Server → Client:
  { type: "sync", values: Record<string, unknown>, capabilities: { setAck: true, undefinedProperties: true, getterFailures: true }, declarationFingerprint: DeclarationFingerprint, getterFailures?: string[], undefinedProperties?: string[] }
  { type: "update", name: string, value: unknown }
  { type: "return", id: string, value: unknown }
  { type: "throw", id: string, error: unknown }
```

### Design decisions

**Why `sync` instead of automatic initial push?**
The server subscribes to future Core events, but it does not push initial values during construction. The `sync` request/response pattern ensures the client receives initial state only when it is ready to process it.

**Why no sequence numbers?**
WebSocket guarantees FIFO message ordering, and JavaScript's single-threaded execution ensures that `sync` responses and `event` messages are enqueued in a consistent order. A `sync` response always reflects the Core's state at the time the request was processed; any events dispatched after that point are sent after the `sync` response. To preserve that guarantee even when a getter emits a synchronous side-effect event while the server is building the `sync` snapshot, `RemoteShellProxy` buffers those `update` messages and flushes them only after the `sync` response is sent. This makes sequence numbers unnecessary under these constraints.

If a declared getter throws while building `sync`, or the value it returns is not a `JsonValue` and cannot be transmitted, the server logs the failure and includes that property name in `getterFailures`. The client logs a warning and preserves its previous cached value for those names on re-sync. A property the response lists nowhere — not in `values`, `undefinedProperties` or `getterFailures` — is one the server no longer has, and the client drops its cached value without an event. A non-`JsonValue` value in an `update` is likewise dropped with a server-side warning, and the client keeps its last value.

A symmetric `undefinedProperties` array explicitly enumerates declared properties whose getter returned `undefined` (rather than throwing or being absent). This lets the client distinguish "currently `undefined`" from other reasons a property might be missing from `values`, and makes the initial `sync` able to deliver a reset event for those properties even when there is no prior cached value to compare against. A server may omit the field when no property is `undefined`. A declared property the Core does not have at all (`name in core` is `false`) is in neither list and not in `getterFailures`: on the client it stays absent, with `name in proxy === false` and no initial event, until the Core dispatches its change event — what a local `bind()` on the same Core does. `bind()` subscribers receive `undefined` for these resets, the value `proxy.<name>` reads. A `CustomEvent`'s `detail` cannot hold `undefined` (it reads `null`), so each property descriptor in the proxy's declaration carries a `getter` that restores it; a listener attached to the synthetic `@wc-bindable/remote:<name>` event directly should apply that getter instead of reading `detail`.

**`set()` is at-most-once; `setWithAck()` is acknowledged delivery.**
The fire-and-forget `set()` frame is sent at most once: if the transport drops after the client hands the frame to `transport.send()` but before it reaches the server, the client sees no error for that specific call, and `reconnect()` does **not** replay it. The follow-up `sync` triggered by `reconnect()` re-reads the server's authoritative state, so eventual convergence is guaranteed **provided the input is idempotent** — if the latest desired value is what you care about rather than the number of applications, the protocol self-heals.

`setWithAck()` provides a stronger guarantee: when the returned Promise **resolves**, the server applied the set. When it rejects, however, the outcome is indeterminate in the general case — for example, a `Transport closed` rejection may mean the frame left the client, reached the server, and was processed before the socket went down, but the `return` ack was lost; a `TimeoutError` likewise cannot distinguish "server never saw it" from "server applied but the ack was dropped". In other words, `setWithAck()` is acknowledged delivery (ack ⇒ applied) but not transactional (no-ack ⇏ not-applied).

Practical guidance when an input is **not** idempotent (increments, event emissions, log appends, billing counters, etc.):

- Use `setWithAck()` and ignore the rejection — the `reconnect()` + `sync` loop will reconcile the server's authoritative state back to the client. Safe if the input represents a desired target, not a delta.
- Or model the operation as a `command` and pass a client-generated idempotency token in `args`. The Core can then dedupe on that token server-side so replay attempts after reconnect collapse.
- Avoid using plain `set()` for non-idempotent inputs: `set("counter", counter + 1)` is a footgun because you cannot tell a transport-lost frame apart from a successful one, and re-issuing it after reconnect risks a double-apply.

**Cancellation is client-local.**
Aborting a `setWithAckOptions()` / `invokeWithOptions()` call — whether via the caller's `AbortSignal`, the built-in `timeoutMs`, the default 30s `invoke()` timeout, `dispose()`, or a transport close — rejects the client-side Promise and drops the entry from the client's pending map. **No cancellation message is sent to the server.** The server continues running the corresponding command or setter to completion and eventually returns or throws; those late `return` / `throw` responses are matched against a pending map that no longer has the request id and are silently ignored.

Operational implications to plan for when wiring long-running commands (HTTP fetches, database calls, streaming responses) behind `invoke()`:

- Server-side resource lifetime is **not** bounded by client cancellation. If the command opens sockets, files, or external requests, bound them with the Core's own `AbortController` / deadline — do not rely on a cancelled client promise to free them.
- A client that re-issues a command after an abort may race with the previous still-running one. Commands that are not idempotent should either dedupe on the Core, or be surfaced through a stateful input (`set` with an id) rather than raw `invoke`.
- `invoke()` and `setWithAck()` apply a default 30s client-side timeout so a dropped response never leaves the UI Promise pending forever. Raise or disable it (`timeoutMs: 0`) when the server-side work is known to exceed 30s; otherwise keep the default.

The wire protocol does not currently carry a cancellation frame. A future extension could add `{ type: "cancel", id }` with an opt-in capability bit (analogous to `capabilities.setAck`) so servers that can propagate cancellation — for example into an `AbortController` passed to the Core command — advertise it, and older servers keep the current "runs to completion" semantics. Such an extension can be added without breaking existing clients or servers.

**Why is the wire protocol property-centric, not event-centric?**
A Core may declare multiple properties that share the same event and differ only by `getter` — for example, `value` and `status` both driven by `my-fetch:response` with `detail.value` and `detail.status`. Sending the raw event name and detail would collapse those properties on the client side. Instead, `RemoteShellProxy` registers one listener per declared property, applies that property's getter on the server, and sends a distinct `{ type: "update", name, value }` message for each property. The client updates its cache by `name` and dispatches a synthetic per-property event so local `bind()` can discriminate.

**Why are getters not applied on the client?**
Because the server already applies them. The wire value is the already-extracted per-property value, and the client proxy rewrites each property's `event` to a synthetic per-property name (`@wc-bindable/remote:<name>`) so the default getter (`e => e.detail`) is always sufficient. As a consequence, `getter` functions do not need to be serializable — but note that this also means `addEventListener` on the proxy with the original Core event name will not fire. **When migrating existing code to Remote, treat `bind()` or property access as required; code that directly subscribed to Core event names must be rewritten.**

**What values can cross the wire?**
Messages are encoded with `JSON.stringify`, so only JSON-serializable values round-trip faithfully. Values such as `Date`, `Map`, `Set`, `BigInt`, functions, class instances, or cyclic objects will be transformed, dropped, or throw during serialization. If serialization fails while the server is sending `sync`, `update`, or `return`, `RemoteShellProxy` logs the failure and drops that message. For `throw` responses, it instead falls back to a serializable `RemoteShellProxyError` payload so the client request can still reject.

## License

MIT
