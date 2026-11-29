// -*- mode: Bluespec; -*-
//
// The scopes the model in remote.qnt is checked in. A scope fixes how much
// may happen in one run and which rules are in force. check.mjs runs them
// and says what each is expected to show.
//
// Quint has no default for a constant, so every scope lists all of them. The
// first block of each is the size of the run, the second the rules; a scope
// that describes the protocol as the spec defines it has every rule `true`.

// --- The protocol as the spec defines it ---------------------------------------------

/// Properties 1 and 2 in the scope the gate states: three calls of every
/// kind, one reconnect, a transport that closes, masks one outage and loses
/// one frame in it, one malformed frame, and producers with and without the
/// wire baseline. The Core's property does not change.
module calls {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 3, MAX_RECONNECTS = 1, MAX_CHANGES = 0,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 0,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// Property 3: the Core's property changes three times, loses the property
/// between two connections, and one snapshot read fails. One call is in
/// flight, so that replies and updates share the channel.
module cache {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 1, MAX_RECONNECTS = 1, MAX_CHANGES = 3,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// Everything at once, with one call fewer: two calls, one change of the
/// property, every fault. The witnesses are searched for in this scope.
module combined {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// The liveness half of property 1: two calls, each with or without a
/// deadline (`timeoutMs: 0`).
module liveness {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 0,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 0,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true, false), INITIAL_CORE = Set(Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

// --- Larger scopes, run by hand --------------------------------------------------------
//
// Minutes on a workstation, so they are not part of the default run. The
// README records their last result.

/// `liveness` with three calls.
module liveness3 {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 3, MAX_RECONNECTS = 1, MAX_CHANGES = 0,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 0,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true, false), INITIAL_CORE = Set(Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// `combined` with three calls: the stated scope and property 3 in one run.
module full {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 3, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

// --- The protocol with one rule taken out ---------------------------------------------
//
// Each of these is expected to FAIL a property. A model that could not tell
// these protocols from the real one would prove nothing by passing.

/// No deadline on the `sync` request: a call made with `timeoutMs: 0` before
/// a `sync` response that never comes is never settled. This is the defect
/// that was found by review and became CONFORMANCE.md vector 44.
module withoutSyncTimeout {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 0,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 0,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true, false), INITIAL_CORE = Set(Val(1)),

    RULE_SYNC_TIMEOUT = false, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// Calls are sent as they are made, before the `sync` response has been
/// checked: the `preSyncBehavior: "eager"` the reference implementation
/// still offers and documents as non-conformant.
module sendsBeforeBaseline {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = false, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// An `update` that arrives before the `sync` response is applied: the
/// defect gate C5 (#74) found in the reference implementation.
module appliesEarlyUpdate {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = false,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// An entry that timed out or was aborted stays in the queue or the pending
/// table, so that a late reply settles it a second time.
module keepsSettledEntry {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = false, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// The shell sends an `update` at once while it is building a snapshot,
/// ahead of the `sync` response. The consumer drops it as an early update,
/// and the snapshot that follows was read before the change.
module sendsUpdatesDuringSnapshot {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = false, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// A cached property the new snapshot no longer reports keeps its value:
/// the defect behind CONFORMANCE.md vector 29.
module keepsUnreportedProperty {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 2,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = false,
    RULE_NO_LOSS_TOWARD_CONSUMER = true
  ).* from "./remote"
}

/// A transport that masks an outage loses a frame on its way to the
/// consumer. A lost `update` leaves the proxy with a value the Core no
/// longer has, and nothing in the protocol repairs it.
module losesFramesTowardConsumer {
  import remoteTypes.* from "./remote"
  import remote(
    MAX_CALLS = 2, MAX_RECONNECTS = 1, MAX_CHANGES = 1,
    MAX_OUTAGES = 1, MAX_DROPS = 1, MAX_CORRUPTIONS = 1, MAX_GETTER_FAILURES = 1,
    LEGACY_PRODUCERS = true,
    KINDS = Set(FireAndForget, SetWithAck, Invoke), DEADLINES = Set(true), INITIAL_CORE = Set(Absent, Undef, Val(1)),

    RULE_SYNC_TIMEOUT = true, RULE_QUEUE_UNTIL_BASELINE = true, RULE_DROP_UPDATE_BEFORE_SYNC = true,
    RULE_FORGET_SETTLED_ENTRY = true, RULE_BUFFER_DURING_SNAPSHOT = true, RULE_REMOVE_UNREPORTED = true,
    RULE_NO_LOSS_TOWARD_CONSUMER = false
  ).* from "./remote"
}
