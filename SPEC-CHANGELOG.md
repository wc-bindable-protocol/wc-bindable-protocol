# Specification changelog

What changed in the normative documents of the wc-bindable protocol, release by release: [SPEC.md](SPEC.md), [SPEC-extensions.md](SPEC-extensions.md) and the vectors of [CONFORMANCE.md](CONFORMANCE.md).

This file is for someone who implements the protocol and needs to know what a revision asks of an implementation. What changed in the packages is in [RELEASE_NOTES.md](RELEASE_NOTES.md).

The documents are released with the packages and are identified by the same release number. The `version` integer of a declaration is a different thing: it is `1` in every release listed here. Version `1` is the specification as released at 1.0, and everything added before 1.0 is part of it ([SPEC.md § Versioning](SPEC.md#versioning)).

## Classes of change

Each entry carries one of four classes.

| Class | What it means for an implementation |
|---|---|
| **Clarification** | The text says more precisely what was already required, or a vector is added for a rule that already existed. An implementation that conformed still conforms. |
| **Additive** | A new optional field, hint, message or capability: "safely additive" or "capability-gated additive" in [SPEC.md § Change classification](SPEC.md#change-classification). An implementation that does not know it keeps working. |
| **Tightened** | A requirement was added, or made stricter, where the text was silent, ambiguous or contradicted itself. An implementation that conformed to the earlier text may have to change. |
| **Breaking** | An earlier requirement was reversed or withdrawn. Two implementations that each conformed to a different revision may no longer interoperate. |

Before 1.0, all four occur. From 1.0 on, a part that is **stable** ([SPEC-extensions.md § Stability at 1.0](SPEC-extensions.md#stability-at-10)) changes only by clarification or addition; a change that breaks it needs a new `protocol` identifier. A part that is **experimental** may still be tightened or broken, and every such change gets an entry here.

A change to a lifecycle table of SPEC-extensions.md also changes the formal model in [formal/](formal/README.md), in the same commit.

---

## Unreleased

| Class | Change |
|---|---|
| Clarification | **SPEC-extensions.md § Stability at 1.0** (new) states, for the core protocol, each extension and each hint, whether it is stable, informational or experimental at 1.0. Extension 4's tier T3 is experimental: it has no implementation. The section lists the open questions and whether each can be answered additively after 1.0. No requirement changes. |
| Tightened | **§ Message types — client → server**: an `id` is at most 256 UTF-16 code units. A consumer MUST NOT allocate a longer one, and a producer MAY treat a longer one as malformed. Before, any non-empty string was well-formed, and a producer had to keep it for as long as the call was pending. No release of the reference consumer allocates an `id` longer than 36 characters. Vector 54. |
| Clarification | **§ Design invariants, invariant 3** (informative part): the reference implementation applies its nesting-depth limit to the values it receives as well as to the ones it sends, with the same default on both sides. The requirement itself, a SHOULD for implementations at an untrusted boundary, is unchanged. **§ Remote Security Profile** names the reference implementation's bound on the producer's pending calls. |
| Clarification | **SPEC.md § Versioning** says that everything in SPEC.md is stable at 1.0, and that version `1` is the specification as released at 1.0: the additions made before 1.0 are part of version `1`, and the bump rules apply to the revisions after it. |
| Tightened | **SPEC.md § Discovery API**: `getWcBindableDeclaration` returns `undefined` when `inputs` or `commands` is present and is not an array. The list named only a `properties` that is not an array. The reference implementation already refused both. |
| Clarification | **SPEC.md**, the unknown-top-level-fields rule: that an adapter which does not recognize such a field still binds is a MUST; it was written in lowercase. **SPEC.md § Conformance Levels** says how a claim is written: `,` separates the levels claimed, and `+` joins the two Level 1 facets. |
| Tightened | **§ Message types — server → client**: the `name` of an `update` MUST be one the producer declares in `properties`; it was a SHOULD. § Undeclared-name update handling is about a name the producer declares and the consumer's declaration lacks. A producer-side shell observes the events of the properties it declares and no others, so it has no other name to send. |
| Tightened | **§ Message types — server → client**: a producer MUST NOT send more than one envelope, a `return` or a `throw`, for an `id`. The text said that it "MAY emit only ONE". **§ Design invariants** adds that the `throw` a producer sends in place of a `return` whose value it cannot send is that one envelope, so the duplicate-`id` rule is not involved. |
| Tightened | **§ Error envelope**, the rows of `WC_BINDABLE_UNDECLARED_INPUT` and `WC_BINDABLE_UNDECLARED_COMMAND`: a consumer-side proxy detects an undeclared name at the call site, as the first of the checks in § Order of call-site checks, and a producer answers a message that reaches it all the same. The rows said that either side MAY detect it, which § Order of call-site checks did not allow. Vector 56. |
| Tightened | **§ Pre-sync call state machine** and **§ Message types — client → server**: the bound on the pre-sync queue is 1 024 entries, and the deadline for the `sync` response 30 000 ms, unless the deployment configures other values. They were defaults only for an implementation that offered no configuration, so one that did could choose any default, no bound included. Vector 55. |
| Tightened | **§ Consumer-side malformed message handling**: a consumer refuses a malformed `sync` response when it receives it. `syncTimeoutMs` is for a response that cannot reach the proxy as an envelope at all. A transport adapter that validates envelopes SHOULD hand a malformed `sync` on to the proxy instead of dropping it. Vector 23. |
| Clarification | **§ Consumer-side malformed message handling**: an `update` or a `return` whose `value` key holds `undefined` is not malformed (vector 25); a nested `undefined` makes it malformed (vector 32 (c)). **§ Call-order preservation** names its one exception, the low-latency profile of § Pre-sync call state machine. **§ Reserved names**: `__proto__`, `constructor` and `prototype` are compared case-sensitively; only the `@wc-bindable/` prefix folds case. One "producer-side proxy" now says "producer-side shell", as the rest of the document does. |
| Clarification | **§ Threat model** corrects what it said about replay: a replayed `cmd` that arrives after its call was settled runs the command a second time, because the producer no longer holds the `id`, and the consumer drops the second reply. The text said that neither case runs the command twice. Only a replay inside the pending window is stopped. |
| Clarification | **CONFORMANCE.md** adds vectors 55 to 59, for rules that had none: the bound on the pre-sync queue, an undeclared name rejected through the `Promise`, call order across the call methods, a signal that is already aborted, and unknown fields on an envelope. Vectors 14, 22, 23, 25, 26, 27, 28, 31, 32, 33, 37, 38, 39, 46 and AP1 are corrected where they could not be followed as written, or could be passed without meeting their rule. Among them: vector 27's late-settlement probe read `true` for any implementation; vector 31 called `reconnect()` on a healthy transport, which vector 28 requires to throw; vector 38's sample class did not work under the simulated upgrade of its own harness; vector 14 fixed an order of cleanups that SPEC.md does not fix; vector 37 accepted a warning that does not identify the differing field. The starter list of § Conformance summary includes vectors 31, 32 and 55 to 59. |
| Tightened | **Extension 4 § 6** answers the open question about nested shells. An occurrence is a `dispatchEvent(...)` on one of the shell's **own** sources. An outer shell runs one cycle per event of the shells it composes and never holds one back to merge it with another, so a source reached through two intermediate shells gives the outer shell one cycle per path, in the order the intermediate shells subscribed. The alias rule of § 3 is about one shell and its own sources. § 6 also says what the pre-event state is before a property's first commit. The question is removed from § Stability at 1.0. C48 gains case (b). |
| Tightened | **Extension 4 § 4**: a configuration that puts two different source members under one composed name in one list, or gives one source id to two sources, MUST be rejected at construction; a shell does not keep one and drop the other. Repeating one mapping is not a collision. C8. |
| Tightened | **Extension 4 § 5**: a source accessor that throws is never swallowed. `shell[N]` throws the source's error; a consumer's `bind(shell, …)` removes its own listeners and rethrows; the shell keeps its source listeners. A shell that reads its sources during its own setup removes its source listeners before the error leaves. A source whose `in` check throws does not have the member. § 5 also says that a shell set up later than it is created, such as an element shell on its first connection, need not dispatch anything for the values that become readable then. C55, new. |
| Clarification | **Extension 4 § 9**: a T2 facade call fails with a synchronous `TypeError` when the source has no method for the command, and is never dropped or reported as done. § Remote interop, Pattern 1, says that a `RemoteCoreProxy` source has no method per command. |
| Clarification | **CONFORMANCE.md**: a scope `[reader]`, for code that reads a tier claim, holds C38 and C47, which ask nothing of a shell. C19 is conditional, as C37 already was: only a shell that detaches its listeners across a reconnect has a gap to re-sync. |

## 0.12.1

No change to the normative documents. 0.12.1 re-released 0.12.0, whose packages on npm had been published from the wrong source tree.

## 0.12.0

The release that completed the lifecycle of Extension 2. Every conformance vector got a test, the lifecycle tables were checked against a formal model, and the rules below were added where either of them found the text silent. Details: [RELEASE_NOTES.md § v0.12.0](RELEASE_NOTES.md#v0120), "Spec & conformance".

| Class | Change |
|---|---|
| Breaking | **§ Wire baseline** (new). A producer's `sync` response MUST carry the capabilities `setAck`, `undefinedProperties` and `getterFailures` and a complete `declarationFingerprint`. A consumer MUST refuse a response that lacks them, as a malformed `sync`, and MUST NOT continue with reduced semantics. The earlier text told a consumer how to work with a producer that sent none of them; those passages are removed, and the reference pseudocode for `sync` handling loses its legacy branch. `WC_BINDABLE_SET_ACK_UNSUPPORTED`, which only such a producer could cause, is retired in the error-code registry: never emitted, never reused. Vectors 10 and 36 changed with it; vector 16 no longer needs a legacy producer. |
| Breaking | A consumer's `set` MUST carry `value`, and a producer MUST treat a `set` without it as malformed (§ Wire baseline; § Design invariants, invariant 3). The earlier text let a producer accept the value-less form. Vector 41. |
| Tightened | **§ Order of call-site checks** makes the order of the checks a call goes through normative. Vector 46; vector 34's invariant and vector 40's note now state it. |
| Tightened | **§ Producer-side shell lifecycle** (new) gives the shell three states — Active, BuildingSyncSnapshot, Disposed — and says what each does with an inbound message. Vector 49. |
| Tightened | **§ Remote proxy lifecycle**: a `sync` response that answers no outstanding request is dropped; an `update` that arrives before the response has been processed is dropped; and the section says which of `dispose()` and a transport close decides when both happen. Vectors 47 and 48. |
| Tightened | **§ AckOptions**: `timeoutMs` counts from the call, not from the moment a queued call is sent. Vector 50. |
| Tightened | **§ Pre-sync call state machine**: an entry keeps its place in caller order after it has left the queue, also when the transport fails during the replay. Vector 51. |
| Tightened | **§ Transport adapter contract, invariant 8**: for as long as a transport has not reported a close, every server → client message reaches the consumer, once and in order. A transport that cannot guarantee that across an outage reports a close. The contract had said "1:1" in one place and "may be lost during a masked outage" in another. Loss toward the producer during a masked outage is still allowed. Vector 53. |
| Tightened | **§ Design invariants**: a producer drops something that is not an envelope, without throwing. |
| Tightened | A declared property the Core does not have is in none of `values`, `undefinedProperties` and `getterFailures` of a `sync` response. Vector 52. |
| Tightened | A new `sync` that changes nothing re-notifies every property it reports (vector 29, new variant). |
| Clarification | The lifecycle tables get the rows the formal model showed to be missing: a refused `sync` response leads from SyncProcessing to TerminalFailure; the `sync` deadline is a way out of PreSync; a call made in SyncProcessing or Reconnecting is queued and one made in TransientFailure is sent; `dispose()` leads to Disposed from Constructed and Reconnecting too. The tables no longer mention the `setAck` capability. |
| Clarification | **§ Update envelope value field**: an own `value` key that holds `undefined` carries that value; it is not a malformed envelope. |
| Clarification | **§ Return envelope value field**: "ignore the value and resolve" is about a well-formed envelope. A value that is not a `JsonValue` makes the `return` malformed whichever call it answers. Vector 24's example payload is corrected to `{ n: NaN }`. |
| Clarification | The reference pseudocode for `sync` handling gains the step that removes a cached property the producer no longer reports. The rule on a consumer-side `getter` names the out-of-band form next to the sentinel form. § Discovering remote compatibility says that a shell with no inputs and no commands may carry `remoteCompatible: true` without being T2. AP2 says which relaying appliers can be handed `undefined`. |
| Clarification | CONFORMANCE.md § Known divergences in the reference implementation is empty. The notes on the reference implementation's `null` for `undefined` are replaced by a description of what it does now. |

## 0.11.0 and earlier

Summaries. The release notes are the record for these releases, and the section named in the last column has the detail.

| Release | Changes to the normative documents | In RELEASE_NOTES.md |
|---|---|---|
| 0.11.0 | **Tightened:** abort and timeout rejections are built by the proxy, not taken from the signal's `reason` (§ AckOptions); an implementation that exposes `syncTimeoutMs` rejects a value that is not a positive finite number. **Additive:** the `requires` hint on a command descriptor, a declaration only. Vectors 44, 45 and C54. | [v0.11.0](RELEASE_NOTES.md#v0110), "Spec & conformance" |
| 0.10.0 | **Tightened:** Extension 1 § Applier profile (A1 to A3), which a relaying applier MUST satisfy and a binding applier MAY claim, and § Producer guidance for inputs (P1 to P4). In Extension 2, `undefined` never travels client → server, an array must have `Array.prototype`, a producer validates inbound values before it touches the Core, and return values are validated; `getterFailures` also covers a value that could not be transmitted. In Extension 4, a composed shell does not carry its sources' `attribute` hints. Vectors 40 to 43, AP1 to AP3, C51 to C53b. | [v0.10.0](RELEASE_NOTES.md#v0100), "Spec & conformance" |
| 0.9.0 | **Additive:** SPEC.md § Deferring Discovery Until Definition and § Composing `syncOn` modes, with the `AwaitingDefinition` state of `bind()`. **Tightened:** the teardown contract covers the deferred path and re-entrant teardown. Vectors 38 and 39. | [v0.9.0](RELEASE_NOTES.md#v090), "Spec & conformance" |
| 0.8.0 | **Additive:** Extension 4 — Composition becomes part of SPEC-extensions.md, with its tiers, collision rules, event rewriting, delegation, remote compatibility and lifecycle. The composition vectors are added. | [v0.8.0](RELEASE_NOTES.md#v080), "Spec & conformance" |
| 0.7.1 | CONFORMANCE.md is new. **Clarification** throughout SPEC.md. **Tightened:** in SPEC-extensions.md, call-order preservation, duplicate pending ids, at-most-once delivery for transport adapters and the error-code registry (`WC_BINDABLE_DISPOSED` becomes a MUST; `WC_BINDABLE_INVALID_ACK_OPTIONS` is added). | [v0.7.1](RELEASE_NOTES.md#v071), "Spec & conformance" |
| 0.7.0 | SPEC.md is restructured: the teardown contract and the `in`-operator rule for initial synchronization become normative, and § Versioning, § Discovery Contract and § Trust Boundaries are added. SPEC-extensions.md is new and takes the input and command invocation contract out of the core document. | [v0.7.0](RELEASE_NOTES.md#v070), "Spec changes" |
| 0.6.1 and earlier | The specification was one document, SPEC.md, first published with 0.2.0. Its changes in these releases were not recorded. | — |
