# A model of the remote lifecycle

This directory holds a formal model of the part of the protocol where order matters most: a consumer-side proxy, a channel and a producer-side shell, from the first `sync` request to `dispose()`. A model checker explores every interleaving the model allows in a small scope and checks the properties below in each state it reaches.

The model is written from [SPEC-extensions.md](../SPEC-extensions.md), not from `@wc-bindable/remote`. It says whether the spec is consistent on its own, which is what an implementation in another language has to rely on.

| File | What it is |
|---|---|
| [remote.qnt](remote.qnt) | The model and its properties, in [Quint](https://quint-lang.org) |
| [scopes.qnt](scopes.qnt) | The scopes it is checked in |
| [check.mjs](check.mjs) | Runs the model checker over the scopes and compares each result with what is expected |

## Running it

```bash
cd formal
npm ci
node check.mjs            # the default run, what CI runs: about 4 minutes on a workstation
node check.mjs --traces   # also print the counterexample of each check that fails a property
node check.mjs --all      # also the two larger scopes: about 14 more minutes on 24 cores
node check.mjs --only calls,liveness
node check.mjs --list
```

CI runs the default run when a pull request changes this directory, and on `main` for the same changes ([model-check.yml](../.github/workflows/model-check.yml)). The model does not read the library's code, so nothing else can change its result. On a GitHub runner the run takes seven to nine minutes.

It needs Node 18 or later and a JDK, 17 or later, on `PATH` or in `JAVA_HOME`. The checker is TLC, which Quint drives with `quint verify --backend tlc`; on its first run Quint downloads it (about 190 MB) into `~/.quint`. This directory is a package of its own and is not one of the repository's workspaces, so `npm ci` at the root does not install any of this.

`npx quint run scopes.qnt --main combined` runs random simulations of a scope and checks the invariants on each. It needs no JVM, and is the quick way to try a change to the model.

## What is modelled

Three parties, each a record of state, and the actions that change them:

| In the model | In the spec |
|---|---|
| `Lifecycle`: Constructed, PreSync, SyncProcessing, Active, TransientFailure, TerminalFailure, Reconnecting, Disposed | [§ Remote proxy lifecycle](../SPEC-extensions.md#remote-proxy-lifecycle), with the same names |
| `Phase`: Queued, Sent, Resolved, Rejected, Aborted, TimedOut | [§ Pending-call lifecycle](../SPEC-extensions.md#pending-call-lifecycle-setwithack--setwithackoptions--invoke--invokewithoptions). Created is not a state here: a call is made and checked in one step. `Thrown` and `Lost` are for fire-and-forget `set`, which has no pending entry |
| `consumer.queue`, `consumer.pending` | The pre-sync queue and the `id → pending` table |
| `Shell`: ShellActive, BuildingSyncSnapshot, ShellDisposed | [§ Producer-side shell lifecycle](../SPEC-extensions.md#producer-side-shell-lifecycle): Active, BuildingSyncSnapshot, Disposed |
| `channel.up`, `channel.down` | One ordered stream each way: the transport in use |
| `Slot`: Absent, Undef, Val | The one declared property: not there, `undefined`, or a value. On the consumer side `Absent` is `name in proxy === false` |

The reference model of the generated-sequence tests ([packages/remote/tests/model/](../packages/remote/tests/model/)) uses the same names for the states it has.

What can happen in a run:

- **The consumer** makes a call (`set`, `setWithAck` or `invoke`, with or without a deadline), aborts one, lets a deadline pass, disposes itself, reconnects after a failure.
- **The channel** delivers the next frame in either direction, delivers one malformed, closes, and masks an outage during which it loses a frame on its way to the producer.
- **The producer** answers the `sync` request in two steps (it starts a snapshot, then sends it), applies a `set` or starts a command, lets a command settle later with a `return` or a `throw`, and may lack the wire baseline.
- **The Core** changes its property, to a value or to `undefined`; between two connections it may stop having the property; a snapshot read may fail.

## The scope

Fixed by the gate ([#76](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/76)): one input, one command, one property; at most three calls; at most one reconnect; a channel that delivers in order and can close, lose a frame and deliver one malformed frame.

Exploring all of that at once, together with changes of the property, is 117 million states. That is too much for a CI runner, so the default run splits it:

| Scope | Calls | Changes of the property | Checked for |
|---|---|---|---|
| `calls` | 3 | none | Properties 1 and 2 |
| `cache` | 1 | 3, and one failed read | Property 3 |
| `combined` | 2 | 1, and one failed read | All three together, and the witnesses |
| `liveness` | 2, with and without a deadline | none | The liveness half of property 1 |

The split relies on calls and property values not influencing each other: neither rule set reads the other's state, and they meet only on the channel. `combined` checks them together with one call fewer, and the two larger scopes, `full` and `liveness3`, check the whole of it by hand.

## The properties

**1. Single settlement.** Every `setWithAck` and `invoke` settles exactly once.

| Invariant | Says |
|---|---|
| `settledAtMostOnce` | No promise is settled twice |
| `tablesMatchPhases` | The queue and the pending table hold exactly the calls that are open |
| `openCallsAreCovered` | An open call is queued while a `sync` response is awaited, or sent on a transport in use. Nothing is open in TerminalFailure or Disposed |
| `acknowledgedMeansApplied` | A call that resolved was applied by the producer, and no call is applied twice |
| `everyCallSettles` (liveness) | If time passes, every call settles — unless it has no deadline, was sent, and its transport stays up |

**2. Order, and the wire baseline as a gate.**

| Invariant | Says |
|---|---|
| `nothingBeforeBaseline` | Until a `sync` response has been accepted, nothing but the `sync` request is handed to the transport |
| `legacyProducerAppliesNothing` | A producer without the wire baseline never applies a call |
| `callerOrder` | Calls reach the wire, and the Core, in caller order |

That a refused response rejects every queued call follows from `openCallsAreCovered`; that an entry which fails does not cancel the ones after it is the witness `failedEntryDoesNotCancelTheNext`.

**3. Cache coherence.**

| Invariant | Says |
|---|---|
| `absentBeforeFirstSync` | Before the first `sync` response the property is absent and `bind()` has heard nothing |
| `bindAgreesWithCache` | What `bind()` was last told is what the proxy reads |
| `cacheSurvivesFailure` | TerminalFailure, Reconnecting and the wait for the new `sync` response change neither |
| `convergesAtRest` | With no frame delivered malformed and no failed read, a proxy at rest holds what the Core holds |

`convergesAtRest` is the one property that needs all three parties: it holds because the consumer drops an `update` that arrives before the `sync` response **and** the producer holds back the updates it produces while it builds a snapshot. Take either rule out and it fails.

## Last result

Quint 0.35.0 with the TLC of Apalache 0.62.4, Temurin JDK 21, 24 logical cores, 2026-11-29.

| Check | Result | Distinct states | Depth |
|---|---|---|---|
| `calls` | holds | 1,778,331 | 26 |
| `cache` | holds | 579,273 | 22 |
| `combined` | holds; 22 of 22 witnesses reached | 4,043,033 | 24 |
| `liveness` / `everyCallSettles` | holds | 183,737 | 22 |
| `full` (by hand) | holds | 117,424,094 | 29 |
| `liveness3` (by hand) | holds | 7,810,919 | 26 |

TLC stores a 64-bit fingerprint of each state, and estimates the chance that two states shared one, so that a state went unexplored. For `full` its estimate is 0.0036; for the scopes of the default run it is below 0.0001.

## The protocol with one rule taken out

Each scope below is the protocol without one rule, and each is expected to fail the property named. `check.mjs` treats it as an error if one of them holds: a model that could not tell these protocols from the real one would prove nothing by passing.

| Scope | The rule taken out | Fails | Shortest run found |
|---|---|---|---|
| `withoutSyncTimeout` | The `sync` request has a deadline | `everyCallSettles` | A call with `timeoutMs: 0` is queued, and the response never comes. This is the defect behind CONFORMANCE.md vector 44 |
| `sendsBeforeBaseline` | A call made before the `sync` response is queued | `nothingBeforeBaseline`, `legacyProducerAppliesNothing`, `callerOrder` | A call queued before the `sync` request is overtaken by one sent after it |
| `appliesEarlyUpdate` | An `update` before the `sync` response is dropped | `absentBeforeFirstSync`, `cacheSurvivesFailure` | The Core changes while the request is in flight. This is the defect [#74](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/74) found in the reference implementation |
| `keepsSettledEntry` | A settled entry leaves the queue or the pending table | `settledAtMostOnce`, `tablesMatchPhases` | A call is aborted, then rejected again by `dispose()` |
| `sendsUpdatesDuringSnapshot` | An `update` produced during a snapshot is buffered | `convergesAtRest` | The shell reads the property, the Core changes, the update overtakes the snapshot and is dropped as early |
| `keepsUnreportedProperty` | A cached name the new snapshot does not report is removed | `convergesAtRest` | The Core loses the property between two connections. The defect behind vector 29 |
| `losesFramesTowardConsumer` | A transport that stays up loses nothing on the way to the consumer | `convergesAtRest` | An `update` is lost during a masked outage; the proxy stays Active with the old value |

`appliesEarlyUpdate` does not fail `convergesAtRest`: the snapshot that follows overrides the early update. What that defect breaks is what `bind()` sees on the way — the property present before the handshake, the initial value delivered twice.

## What the model found

No interleaving in scope breaks a property of the protocol as the spec defines it. Writing the model, and the one scope that failed where it was not expected to, changed the spec in these places:

- **A transport may not lose a frame on its way to the consumer.** The transport contract said messages map 1:1, and Extension 1 said a message may be lost during a masked outage. Both cannot hold. The model shows what a lost `update` does: the proxy is Active, at rest, and wrong, and nothing in the protocol repairs it. [§ Transport adapter contract](../SPEC-extensions.md#transport-adapter-contract) now has invariant 8: toward the consumer nothing is lost while the transport is up, and a transport that cannot guarantee that reports a close; toward the producer a message may be lost during a masked outage, which is the at-most-once gap that was already documented. CONFORMANCE.md vector 53 goes with it.
- **The lifecycle table had no row for a refused `sync` response.** SyncProcessing listed Active and Disposed as its exits; a response that is malformed, lacks the wire baseline or names another `protocol` leads to TerminalFailure. PreSync did not name the `sync` deadline as a way into TerminalFailure.
- **The pending-call table did not say where a call goes in two states.** A call made in SyncProcessing (from a `bind()` callback) or in Reconnecting is queued; one made in TransientFailure is sent.
- **Constructed and Reconnecting had no exit to Disposed,** although `dispose()` is allowed in every state.

## Reading its limits

- **Bounded, not proven.** The properties hold for every run within the scope. A defect that needs four calls or two reconnects would not show.
- **One of each.** One property, one input, one command. Nothing here is about several properties sharing an event.
- **No clock.** A deadline can fire at any moment after its call. The model therefore cannot say *when* a call times out (CONFORMANCE.md vector 50 does), only that it does.
- **No re-entrancy beyond SyncProcessing.** A call made from inside `transport.send()` is not modelled here. The generated-sequence tests of `packages/remote` cover it, for the consumer side.
- **Messages are abstract.** A frame is malformed or it is not. Which field is at fault, what a value looks like, `JsonValue` validation, the declaration fingerprint beyond "baseline or not": all of that is in the conformance vectors and the tests.
- **A second `sync` response on one transport** cannot arise from these three parties, so the rule that drops it (vector 47) is not exercised here.
- **The one call that never settles** is in the model and is intended: a call made with `timeoutMs: 0`, sent, on a transport that stays up, whose message was lost on the way to the producer or whose command never settles. `everyCallSettles` names this case as its exception.

## After 1.0

Decided with the gate: the model stays as it is for 1.0 and runs in CI. A change to one of the lifecycle tables of SPEC-extensions.md changes `remote.qnt` in the same commit, and a new rule gets a scope that takes it out.

It is extended when one of these happens, not before:

- **Re-entrancy becomes a question.** Calls from inside a `bind()` callback after SyncProcessing, or from inside `send()`, are a gap of this model; the generated-sequence tests cover them for the consumer side.
- **The Extension-1-capable tier of Extension 4 gets a reference implementation** ([#59](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/59)). A composed shell that forwards acknowledged calls is the next place where two state machines meet.

Core's `bind()` and deferred `syncOn` are not candidates: one party, no channel, and the tests already enumerate its states.
