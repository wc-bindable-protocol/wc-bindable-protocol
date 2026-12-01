// -*- mode: Bluespec; -*-
//
// A model of the remote lifecycle of the wc-bindable protocol: a
// consumer-side proxy, a channel, and a producer-side shell with its Core.
//
// It is written from SPEC-extensions.md, not from an implementation. State
// and transition names are the ones the spec's tables use, so that the model
// can be read against them:
//
//   Lifecycle      § Remote proxy lifecycle
//   Phase          § Pending-call lifecycle
//   Shell          § Producer-side shell lifecycle
//
// The README next to this file says what the model leaves out and how to run
// it.

/// The vocabulary of the model: the states the spec's tables name, and the
/// frames on the wire.
module remoteTypes {
  /// § Remote proxy lifecycle.
  type Lifecycle =
    | Constructed
    | PreSync
    | SyncProcessing
    | Active
    | TransientFailure
    | TerminalFailure
    | Reconnecting
    | Disposed

  /// § Producer-side shell lifecycle.
  type Shell = ShellActive | BuildingSyncSnapshot | ShellDisposed

  /// `set`, `setWithAck` / `setWithAckOptions`, `invoke` / `invokeWithOptions`.
  type Kind = FireAndForget | SetWithAck | Invoke

  /// Why an acknowledged call was rejected.
  type Cause =
    | ByDispose            // WC_BINDABLE_DISPOSED
    | ByTerminalFailure    // WC_BINDABLE_TERMINAL_FAILURE
    | ByRefusedSync        // WC_BINDABLE_PROTOCOL_ERROR: the sync response was refused
    | ByMissingSync        // WC_BINDABLE_SYNC_TIMEOUT: no sync response within syncTimeoutMs
    | ByMalformedReply     // WC_BINDABLE_PROTOCOL_ERROR: a malformed return / throw
    | ByThrow              // a `throw` from the producer

  /// § Pending-call lifecycle. `Thrown` and `Lost` are for fire-and-forget
  /// `set`, which has no pending entry: `set()` threw at the call site, or the
  /// call was queued behind a `sync` response that was then refused.
  type Phase =
    | Queued
    | Sent
    | Resolved
    | Rejected(Cause)
    | Aborted
    | TimedOut
    | Thrown
    | Lost

  type Call = {
    kind: Kind,
    // `false` is `timeoutMs: 0`.
    deadline: bool,
    phase: Phase,
    // Times the caller's promise was settled.
    settlements: int,
  }

  /// The one declared property, on either side: not there, there and
  /// `undefined`, or there with a value.
  type Slot = Absent | Undef | Val(int)

  /// What a `sync` response says about the property: `values`,
  /// `undefinedProperties` or neither (`Reported`), or `getterFailures`.
  type Report = Reported(Slot) | GetterFailed

  type ClientFrame = SyncRequest | CallFrame(int)

  type ServerFrame =
    | SyncResponse({ report: Report, baseline: bool })
    | UpdateFrame(Slot)
    | ReturnFrame(int)
    | ThrowFrame(int)

  type Consumer = {
    lifecycle: Lifecycle,
    // Every call, in caller order. A call's index is its id.
    calls: List[Call],
    // The pre-sync queue.
    queue: List[int],
    // The `id → pending` table.
    pending: Set[int],
    // The per-property cache; `Absent` is `name in proxy === false`.
    cache: Slot,
    reconnects: int,
  }

  /// The transport in use: one ordered stream each way.
  type Channel = { up: List[ClientFrame], down: List[ServerFrame] }

  type Producer = {
    shell: Shell,
    // Whether this producer sends the wire baseline.
    baseline: bool,
    // The Core's property.
    core: Slot,
    // What the snapshot being built will report.
    snapshot: Report,
    // Updates produced while a snapshot is being built.
    buffered: List[ServerFrame],
    // Commands that have started and not settled.
    running: Set[int],
  }

  /// What an observer of the run has seen. Nothing here influences a
  /// transition. Apart from `applied`, each field is a monitor: it records
  /// that something happened, not the history that led to it, so that a run
  /// in which nothing goes wrong adds no states.
  type Seen = {
    // Calls a producer applied to the Core.
    applied: Set[int],
    // A call was applied a second time.
    appliedTwice: bool,
    // A call was applied after a later one.
    appliedOutOfOrder: bool,
    // A producer without the wire baseline applied a call.
    appliedByLegacy: bool,
    // A call was handed to a transport whose `sync` response had not been accepted.
    sentBeforeBaseline: bool,
    // A call was handed to the transport after a later one.
    sentOutOfOrder: bool,
    // A `sync` response has been accepted, on any transport.
    everSynced: bool,
    // What `bind()` was last told about the property; `Absent`: nothing, or
    // nothing since the property was removed.
    lastDelivery: Slot,
    // The cache as of the last moment the consumer was allowed to change it.
    settledCache: Slot,
  }

  type Budget = { changes: int, outages: int, drops: int, corruptions: int, getterFailures: int }
}

module remote {
  import remoteTypes.*

  // --- Scope -----------------------------------------------------------------

  /// Calls the consumer makes in one run.
  const MAX_CALLS: int
  /// Times the consumer attaches a second transport.
  const MAX_RECONNECTS: int
  /// Times the Core's property changes.
  const MAX_CHANGES: int
  /// Outages the transport masks (Active → TransientFailure).
  const MAX_OUTAGES: int
  /// Frames lost during an outage.
  const MAX_DROPS: int
  /// Frames delivered malformed.
  const MAX_CORRUPTIONS: int
  /// Snapshot reads that fail (`getterFailures`).
  const MAX_GETTER_FAILURES: int
  /// Whether a producer without the wire baseline may be on the other end.
  const LEGACY_PRODUCERS: bool
  /// The kinds of call the consumer makes.
  const KINDS: Set[Kind]
  /// Whether an acknowledged call has a deadline: `false` is `timeoutMs: 0`.
  const DEADLINES: Set[bool]
  /// What the Core's property is when the run starts.
  const INITIAL_CORE: Set[Slot]

  // --- Rules that can be switched off ---------------------------------------
  //
  // `true` is what the spec says. A scope with one of them `false` describes a
  // protocol without that rule; the properties below are expected to fail on
  // it, which is how the model shows that it can tell the difference.

  /// § Message types — client → server: the `sync` request has a deadline.
  const RULE_SYNC_TIMEOUT: bool
  /// § Pre-sync call state machine: a call made before the `sync` response is queued.
  const RULE_QUEUE_UNTIL_BASELINE: bool
  /// § Remote proxy lifecycle: an `update` before the `sync` response is dropped.
  const RULE_DROP_UPDATE_BEFORE_SYNC: bool
  /// § Pending-call lifecycle: a settled entry leaves the queue or the pending table.
  const RULE_FORGET_SETTLED_ENTRY: bool
  /// § Producer-side shell lifecycle: an `update` produced during a snapshot is buffered.
  const RULE_BUFFER_DURING_SNAPSHOT: bool
  /// § Cache validity: a cached name the new snapshot does not report is removed.
  const RULE_REMOVE_UNREPORTED: bool
  /// § Transport adapter contract: a transport that stays up loses nothing on
  /// the way to the consumer. Toward the producer it may, during an outage it masks.
  const RULE_NO_LOSS_TOWARD_CONSUMER: bool

  // --- State -------------------------------------------------------------------

  var consumer: Consumer
  var channel: Channel
  var producer: Producer
  var seen: Seen
  var budget: Budget

  // --- Helpers -------------------------------------------------------------------

  pure def isAck(kind: Kind): bool = kind != FireAndForget

  /// An acknowledged call that has not settled, or a `set` still in the queue.
  pure def isOpen(call: Call): bool =
    call.phase == Queued or (call.phase == Sent and isAck(call.kind))

  pure def mark(calls: List[Call], i: int, phase: Phase): List[Call] =
    calls.replaceAt(i, { ...calls[i], phase: phase })

  /// A terminal transition of the pending-call lifecycle: the promise is settled.
  pure def settle(calls: List[Call], i: int, phase: Phase): List[Call] =
    calls.replaceAt(i, { ...calls[i], phase: phase, settlements: calls[i].settlements + 1 })

  pure def members(list: List[int]): Set[int] =
    list.foldl(Set(), (acc, i) => acc.union(Set(i)))

  /// The proxy rejects everything it holds, in the queue and in the pending
  /// table, and moves on. A queued fire-and-forget `set` has nobody to tell.
  pure def drained(c: Consumer, cause: Cause, into: Lifecycle): Consumer = {
    ...c,
    lifecycle: into,
    calls: members(c.queue).union(c.pending).fold(c.calls, (acc, i) =>
      if (isAck(acc[i].kind)) settle(acc, i, Rejected(cause)) else mark(acc, i, Lost)
    ),
    queue: [],
    pending: Set(),
  }

  /// Abort and timeout settle one call locally; no wire message follows.
  pure def settledLocally(c: Consumer, i: int, phase: Phase): Consumer = {
    ...c,
    calls: settle(c.calls, i, phase),
    queue: if (RULE_FORGET_SETTLED_ENTRY) c.queue.select(j => j != i) else c.queue,
    pending: if (RULE_FORGET_SETTLED_ENTRY) c.pending.exclude(Set(i)) else c.pending,
  }

  val closedChannel: Channel = { up: [], down: [] }

  /// The transport is gone: the shell is disposed with it, and a command
  /// that is still running will not be answered.
  def shellGone: Producer = { ...producer, shell: ShellDisposed, buffered: [], running: Set() }

  /// A later call that has visibly been handed to a transport already.
  def laterCallWasSent(i: int): bool =
    consumer.calls.indices().exists(j => j > i and (
      consumer.calls[j].phase == Sent or consumer.calls[j].phase == Resolved or
      consumer.calls[j].phase == Rejected(ByThrow) or consumer.calls[j].phase == Rejected(ByMalformedReply)
    ))

  /// Whether a call made now waits for the `sync` response.
  def queuesNow: bool = {
    val state = consumer.lifecycle
    if (RULE_QUEUE_UNTIL_BASELINE)
      state == Constructed or state == Reconnecting or state == PreSync or state == SyncProcessing
    else
      state == Constructed or state == Reconnecting
  }

  // --- The consumer --------------------------------------------------------------

  /// Constructed → PreSync, Reconnecting → PreSync: the `sync` request is sent.
  action sendsSyncRequest = all {
    consumer.lifecycle == Constructed or consumer.lifecycle == Reconnecting,
    consumer' = { ...consumer, lifecycle: PreSync },
    channel' = { ...channel, up: channel.up.append(SyncRequest) },
    seen' = seen,
    producer' = producer,
    budget' = budget,
  }

  /// `set`, `setWithAck` or `invoke`, with or without a deadline.
  action makesCall = {
    nondet kind = KINDS.oneOf()
    nondet deadline = DEADLINES.oneOf()
    val i = consumer.calls.length()
    val state = consumer.lifecycle
    val call: Call = { kind: kind, deadline: deadline, phase: Queued, settlements: 0 }
    all {
      i < MAX_CALLS,
      // A fire-and-forget `set` has no deadline to choose.
      isAck(kind) or deadline == DEADLINES.contains(true),
      if (state == Disposed or state == TerminalFailure) all {
        // § Order of call-site checks: the proxy's own state decides.
        consumer' = { ...consumer, calls: consumer.calls.append(
          if (isAck(kind))
            { ...call, phase: Rejected(if (state == Disposed) ByDispose else ByTerminalFailure), settlements: 1 }
          else
            { ...call, phase: Thrown }
        ) },
        channel' = channel,
        seen' = seen,
      } else if (queuesNow) all {
        // Created → Queued.
        consumer' = { ...consumer, calls: consumer.calls.append(call), queue: consumer.queue.append(i) },
        channel' = channel,
        seen' = seen,
      } else all {
        // Created → Sent.
        consumer' = {
          ...consumer,
          calls: consumer.calls.append({ ...call, phase: Sent }),
          pending: if (isAck(kind)) consumer.pending.union(Set(i)) else consumer.pending,
        },
        channel' = { ...channel, up: channel.up.append(CallFrame(i)) },
        // Sent directly, so no later call exists yet; what can be wrong is the moment.
        seen' = { ...seen, sentBeforeBaseline: seen.sentBeforeBaseline or (state != Active and state != TransientFailure) },
      },
      producer' = producer,
      budget' = budget,
    }
  }

  /// Queued → Aborted, Sent → Aborted: the caller's signal fires.
  action aborts = {
    nondet i = 0.to(MAX_CALLS - 1).oneOf()
    all {
      i < consumer.calls.length(),
      isAck(consumer.calls[i].kind),
      isOpen(consumer.calls[i]),
      consumer' = settledLocally(consumer, i, Aborted),
      channel' = channel,
      producer' = producer,
      seen' = seen,
      budget' = budget,
    }
  }

  /// Queued → TimedOut, Sent → TimedOut: the call's deadline arrives.
  action callTimesOut = {
    nondet i = 0.to(MAX_CALLS - 1).oneOf()
    all {
      i < consumer.calls.length(),
      isAck(consumer.calls[i].kind),
      consumer.calls[i].deadline,
      isOpen(consumer.calls[i]),
      // Time does not pass inside the synchronous processing of a message.
      consumer.lifecycle != SyncProcessing,
      consumer' = settledLocally(consumer, i, TimedOut),
      channel' = channel,
      producer' = producer,
      seen' = seen,
      budget' = budget,
    }
  }

  /// The `sync` response is refused, or the wait for it is over: the queue is
  /// rejected, the proxy enters TerminalFailure and releases the transport.
  /// → TerminalFailure, the handshake having failed for `cause`.
  action endsSync(cause: Cause): bool = all {
    consumer' = drained(consumer, cause, TerminalFailure),
    channel' = closedChannel,
    producer' = shellGone,
    seen' = seen,
  }

  action refusesSync = endsSync(ByRefusedSync)

  /// PreSync → TerminalFailure: no `sync` response within `syncTimeoutMs`.
  action syncTimesOut = all {
    RULE_SYNC_TIMEOUT,
    consumer.lifecycle == PreSync,
    endsSync(ByMissingSync),
    budget' = budget,
  }

  /// → TerminalFailure: the transport reports its close. Either end can be
  /// the cause; the shell is disposed with its transport. A close can come
  /// before the `sync` request has been sent (Constructed, Reconnecting —
  /// sending it can throw, too), and while a response is processed
  /// (SyncProcessing), after which nothing is replayed.
  action transportCloses = all {
    consumer.lifecycle == Constructed or consumer.lifecycle == Reconnecting or consumer.lifecycle == PreSync
      or consumer.lifecycle == SyncProcessing or consumer.lifecycle == Active or consumer.lifecycle == TransientFailure,
    consumer' = drained(consumer, ByTerminalFailure, TerminalFailure),
    channel' = closedChannel,
    producer' = shellGone,
    seen' = seen,
    budget' = budget,
  }

  /// → Disposed, from any state.
  action disposes = all {
    consumer.lifecycle != Disposed,
    consumer' = drained(consumer, ByDispose, Disposed),
    channel' = closedChannel,
    producer' = if (consumer.lifecycle == TerminalFailure) producer else shellGone,
    seen' = seen,
    budget' = budget,
  }

  /// TerminalFailure → Reconnecting: a fresh transport, and a fresh shell on
  /// the same Core at its other end.
  action reconnects = {
    nondet baseline = (if (LEGACY_PRODUCERS) Set(true, false) else Set(true)).oneOf()
    all {
      consumer.lifecycle == TerminalFailure,
      consumer.reconnects < MAX_RECONNECTS,
      consumer' = { ...consumer, lifecycle: Reconnecting, reconnects: consumer.reconnects + 1 },
      channel' = closedChannel,
      producer' = { ...producer, shell: ShellActive, baseline: baseline, buffered: [], running: Set() },
      seen' = seen,
      budget' = budget,
    }
  }

  /// A `sync` response the consumer accepts: SyncProcessing. The cache takes
  /// what the snapshot reports, and `bind()` is told.
  action acceptsSync(report: Report): bool = {
    val cache = match report {
      | Reported(slot) => if (slot == Absent and not(RULE_REMOVE_UNREPORTED)) consumer.cache else slot
      // A failed read asserts nothing: the cache keeps what it had.
      | GetterFailed => consumer.cache
    }
    all {
      consumer' = { ...consumer, lifecycle: SyncProcessing, cache: cache },
      seen' = {
        ...seen,
        everSynced: true,
        settledCache: cache,
        lastDelivery: match report {
          // Removal is silent: `bind()` is told nothing, and has nothing current.
          | Reported(slot) => if (slot == Absent) (if (cache == Absent) Absent else seen.lastDelivery) else slot
          | GetterFailed => seen.lastDelivery
        },
      },
      producer' = producer,
    }
  }

  /// An `update` is applied: the cache changes and `bind()` is told.
  action appliesUpdate(slot: Slot): bool = all {
    consumer' = { ...consumer, cache: slot },
    seen' = {
      ...seen,
      lastDelivery: slot,
      // While the consumer waits for a `sync` response it may not touch the cache.
      settledCache: if (consumer.lifecycle == PreSync) seen.settledCache else slot,
    },
    producer' = producer,
  }

  action ignoresFrame = all {
    consumer' = consumer,
    seen' = seen,
    producer' = producer,
  }

  /// A `return` / `throw` settles the entry its id names, if there is one.
  action settlesEntry(i: int, phase: Phase): bool = all {
    consumer' = { ...consumer, calls: settle(consumer.calls, i, phase), pending: consumer.pending.exclude(Set(i)) },
    seen' = seen,
    producer' = producer,
  }

  action consumerHandles(frame: ServerFrame, malformed: bool): bool =
    match frame {
      | SyncResponse(response) =>
        if (consumer.lifecycle != PreSync)
          // It answers no outstanding request.
          all { ignoresFrame, channel' = { ...channel, down: channel.down.tail() } }
        else if (malformed or not(response.baseline))
          // § Consumer-side malformed message handling, first row; § Wire baseline.
          refusesSync
        else
          all { acceptsSync(response.report), channel' = { ...channel, down: channel.down.tail() } }
      | UpdateFrame(slot) => all {
          if (malformed)
            ignoresFrame
          else if (consumer.lifecycle == PreSync and RULE_DROP_UPDATE_BEFORE_SYNC)
            ignoresFrame
          else
            appliesUpdate(slot),
          channel' = { ...channel, down: channel.down.tail() },
        }
      | ReturnFrame(i) => all {
          if (consumer.pending.contains(i))
            settlesEntry(i, if (malformed) Rejected(ByMalformedReply) else Resolved)
          else
            // A late envelope.
            ignoresFrame,
          channel' = { ...channel, down: channel.down.tail() },
        }
      | ThrowFrame(i) => all {
          if (consumer.pending.contains(i))
            settlesEntry(i, if (malformed) Rejected(ByMalformedReply) else Rejected(ByThrow))
          else
            ignoresFrame,
          channel' = { ...channel, down: channel.down.tail() },
        }
    }

  /// The consumer takes the next frame off the channel. In SyncProcessing it
  /// takes none: a frame that arrives while the `sync` response is processed
  /// waits, as § Remote proxy lifecycle holds such an `update` until the
  /// snapshot has been applied. (The reference implementation applies the held
  /// updates just before the queue is replayed, the model just after; nothing
  /// the model observes tells the two apart.)
  action consumerReceives = {
    nondet malformed = Set(false, true).oneOf()
    all {
      channel.down.length() > 0,
      consumer.lifecycle == PreSync or consumer.lifecycle == Active or consumer.lifecycle == TransientFailure,
      malformed implies budget.corruptions > 0,
      consumerHandles(channel.down.head(), malformed),
      budget' = if (malformed) { ...budget, corruptions: budget.corruptions - 1 } else budget,
    }
  }

  /// SyncProcessing → Active: the queue is replayed in caller order.
  action completesSync = {
    val replay = consumer.queue.foldl(
      { calls: consumer.calls, pending: consumer.pending, up: channel.up, outOfOrder: false },
      (acc, i) => {
        calls: mark(acc.calls, i, Sent),
        pending: if (isAck(acc.calls[i].kind)) acc.pending.union(Set(i)) else acc.pending,
        up: acc.up.append(CallFrame(i)),
        outOfOrder: acc.outOfOrder or laterCallWasSent(i),
      }
    )
    all {
      consumer.lifecycle == SyncProcessing,
      consumer' = { ...consumer, lifecycle: Active, calls: replay.calls, pending: replay.pending, queue: [] },
      channel' = { ...channel, up: replay.up },
      seen' = { ...seen, sentOutOfOrder: seen.sentOutOfOrder or replay.outOfOrder },
      producer' = producer,
      budget' = budget,
    }
  }

  // --- The channel ---------------------------------------------------------------

  /// Active → TransientFailure: the transport starts masking an outage.
  action outageBegins = all {
    consumer.lifecycle == Active,
    budget.outages > 0,
    consumer' = { ...consumer, lifecycle: TransientFailure },
    budget' = { ...budget, outages: budget.outages - 1 },
    channel' = channel,
    producer' = producer,
    seen' = seen,
  }

  /// TransientFailure → Active: the transport recovers.
  action outageEnds = all {
    consumer.lifecycle == TransientFailure,
    consumer' = { ...consumer, lifecycle: Active },
    channel' = channel,
    producer' = producer,
    seen' = seen,
    budget' = budget,
  }

  /// A frame is lost during the outage: one on its way to the producer, the
  /// at-most-once gap of a transport that masks an outage.
  action frameIsLost = {
    nondet upward = (if (RULE_NO_LOSS_TOWARD_CONSUMER) Set(true) else Set(false, true)).oneOf()
    all {
      consumer.lifecycle == TransientFailure,
      budget.drops > 0,
      if (upward) all {
        channel.up.length() > 0,
        channel' = { ...channel, up: channel.up.tail() },
      } else all {
        channel.down.length() > 0,
        channel' = { ...channel, down: channel.down.tail() },
      },
      budget' = { ...budget, drops: budget.drops - 1 },
      consumer' = consumer,
      producer' = producer,
      seen' = seen,
    }
  }

  // --- The producer ----------------------------------------------------------------

  def applied(i: int): Seen = {
    ...seen,
    applied: seen.applied.union(Set(i)),
    appliedTwice: seen.appliedTwice or seen.applied.contains(i),
    appliedOutOfOrder: seen.appliedOutOfOrder or seen.applied.exists(j => j > i),
    appliedByLegacy: seen.appliedByLegacy or not(producer.baseline),
  }

  action shellHandles(frame: ClientFrame, malformed: bool, throws: bool, readFails: bool): bool =
    match frame {
      | SyncRequest => all {
          not(throws),
          if (malformed) all {
            // Not a message the shell can answer: dropped.
            not(readFails),
            producer' = producer,
            budget' = { ...budget, corruptions: budget.corruptions - 1 },
          } else all {
            readFails implies budget.getterFailures > 0,
            // Active → BuildingSyncSnapshot: the declared property is read.
            producer' = {
              ...producer,
              shell: BuildingSyncSnapshot,
              snapshot: if (readFails) GetterFailed else Reported(producer.core),
            },
            budget' = if (readFails) { ...budget, getterFailures: budget.getterFailures - 1 } else budget,
          },
          channel' = { ...channel, up: channel.up.tail() },
          seen' = seen,
        }
      | CallFrame(i) => {
          val kind = consumer.calls[i].kind
          all {
            not(readFails),
            if (malformed) all {
              // § Design invariants, invariant 3: a `throw` against the id, or a drop; the Core is not touched.
              not(throws),
              channel' = {
                up: channel.up.tail(),
                down: if (isAck(kind)) channel.down.append(ThrowFrame(i)) else channel.down,
              },
              producer' = producer,
              seen' = seen,
            } else if (kind == FireAndForget) all {
              not(throws),
              channel' = { ...channel, up: channel.up.tail() },
              producer' = producer,
              seen' = applied(i),
            } else if (kind == SetWithAck) all {
              // The acknowledgement follows the assignment; a setter that throws is answered with a `throw`.
              channel' = {
                up: channel.up.tail(),
                down: channel.down.append(if (throws) ThrowFrame(i) else ReturnFrame(i)),
              },
              producer' = producer,
              seen' = applied(i),
            } else all {
              // The command starts. It settles later, if the shell is still there.
              not(throws),
              channel' = { ...channel, up: channel.up.tail() },
              producer' = { ...producer, running: producer.running.union(Set(i)) },
              seen' = applied(i),
            },
            budget' = if (malformed) { ...budget, corruptions: budget.corruptions - 1 } else budget,
          }
        }
    }

  /// The shell takes the next frame off the channel. It serves `set` and
  /// `cmd` in Active and in BuildingSyncSnapshot alike.
  action shellReceives = {
    nondet malformed = Set(false, true).oneOf()
    nondet throws = Set(false, true).oneOf()
    nondet readFails = Set(false, true).oneOf()
    all {
      channel.up.length() > 0,
      producer.shell != ShellDisposed,
      malformed implies budget.corruptions > 0,
      shellHandles(channel.up.head(), malformed, throws, readFails),
      consumer' = consumer,
    }
  }

  /// A running command settles: its `return` or `throw` is sent.
  action commandSettles = {
    nondet i = 0.to(MAX_CALLS - 1).oneOf()
    nondet throws = Set(false, true).oneOf()
    all {
      producer.running.contains(i),
      producer.shell != ShellDisposed,
      producer' = { ...producer, running: producer.running.exclude(Set(i)) },
      channel' = { ...channel, down: channel.down.append(if (throws) ThrowFrame(i) else ReturnFrame(i)) },
      consumer' = consumer,
      seen' = seen,
      budget' = budget,
    }
  }

  /// BuildingSyncSnapshot → Active: the response goes out, and the updates
  /// buffered meanwhile follow it, in order.
  action shellFinishesSnapshot = all {
    producer.shell == BuildingSyncSnapshot,
    channel' = {
      ...channel,
      down: channel.down
        .append(SyncResponse({ report: producer.snapshot, baseline: producer.baseline }))
        .concat(producer.buffered),
    },
    producer' = { ...producer, shell: ShellActive, buffered: [] },
    consumer' = consumer,
    seen' = seen,
    budget' = budget,
  }

  /// The Core's property changes and its event fires. Active: an `update` is
  /// sent. BuildingSyncSnapshot: it is buffered. Disposed: nobody listens.
  action coreChanges = {
    nondet slot = Set(Undef, Val(1), Val(2)).oneOf()
    val update = UpdateFrame(slot)
    all {
      budget.changes > 0,
      slot != producer.core,
      budget' = { ...budget, changes: budget.changes - 1 },
      if (producer.shell == ShellActive) all {
        producer' = { ...producer, core: slot },
        channel' = { ...channel, down: channel.down.append(update) },
      } else if (producer.shell == BuildingSyncSnapshot and RULE_BUFFER_DURING_SNAPSHOT) all {
        producer' = { ...producer, core: slot, buffered: producer.buffered.append(update) },
        channel' = channel,
      } else if (producer.shell == BuildingSyncSnapshot) all {
        producer' = { ...producer, core: slot },
        channel' = { ...channel, down: channel.down.append(update) },
      } else all {
        producer' = { ...producer, core: slot },
        channel' = channel,
      },
      consumer' = consumer,
      seen' = seen,
    }
  }

  /// Between two connections the Core stops having the property. No event
  /// announces that; the next snapshot simply does not report it.
  action coreLosesProperty = all {
    budget.changes > 0,
    producer.shell == ShellDisposed,
    producer.core != Absent,
    producer' = { ...producer, core: Absent },
    budget' = { ...budget, changes: budget.changes - 1 },
    channel' = channel,
    consumer' = consumer,
    seen' = seen,
  }

  // --- The system ------------------------------------------------------------------

  action init = {
    nondet core = INITIAL_CORE.oneOf()
    nondet baseline = (if (LEGACY_PRODUCERS) Set(true, false) else Set(true)).oneOf()
    all {
      consumer' = { lifecycle: Constructed, calls: [], queue: [], pending: Set(), cache: Absent, reconnects: 0 },
      channel' = closedChannel,
      // The shell serves from the moment it is constructed.
      producer' = {
        shell: ShellActive,
        baseline: baseline,
        core: core,
        snapshot: Reported(Absent),
        buffered: [],
        running: Set(),
      },
      seen' = {
        applied: Set(),
        appliedTwice: false,
        appliedOutOfOrder: false,
        appliedByLegacy: false,
        sentBeforeBaseline: false,
        sentOutOfOrder: false,
        everSynced: false,
        lastDelivery: Absent,
        settledCache: Absent,
      },
      budget' = {
        changes: MAX_CHANGES,
        outages: MAX_OUTAGES,
        drops: MAX_DROPS,
        corruptions: MAX_CORRUPTIONS,
        getterFailures: MAX_GETTER_FAILURES,
      },
    }
  }

  /// Nothing happens. Every run is finite; this lets it end without a deadlock.
  action idles = all {
    consumer' = consumer,
    channel' = channel,
    producer' = producer,
    seen' = seen,
    budget' = budget,
  }

  action step = any {
    sendsSyncRequest,
    makesCall,
    aborts,
    callTimesOut,
    syncTimesOut,
    transportCloses,
    disposes,
    reconnects,
    consumerReceives,
    completesSync,
    outageBegins,
    outageEnds,
    frameIsLost,
    shellReceives,
    commandSettles,
    shellFinishesSnapshot,
    coreChanges,
    coreLosesProperty,
    idles,
  }

  // --- Property 1: single settlement ------------------------------------------------

  def inQueue(i: int): bool = members(consumer.queue).contains(i)

  /// A promise is never settled twice.
  invariant settledAtMostOnce =
    consumer.calls.indices().forall(i => consumer.calls[i].settlements <= 1)

  /// The queue and the pending table hold exactly the calls that are open:
  /// the two state machines of the spec stay consistent.
  invariant tablesMatchPhases =
    consumer.calls.indices().forall(i => {
      val call = consumer.calls[i]
      and {
        inQueue(i) iff call.phase == Queued,
        consumer.pending.contains(i) iff (call.phase == Sent and isAck(call.kind)),
        isAck(call.kind) implies (call.settlements == 1 iff not(isOpen(call))),
      }
    })

  /// An open call is always in a state from which it will settle: queued
  /// while a `sync` response is awaited, or sent on a transport that is in
  /// use. Nothing is left open in TerminalFailure or Disposed.
  invariant openCallsAreCovered = {
    val state = consumer.lifecycle
    val awaitingSync = state == Constructed or state == Reconnecting or state == PreSync or state == SyncProcessing
    val inUse = state == Active or state == TransientFailure
    and {
      consumer.queue.length() > 0 implies awaitingSync,
      consumer.pending.size() > 0 implies inUse,
    }
  }

  /// A call that resolved was applied, and no call is applied twice: the
  /// acknowledgement is truthful, and delivery is at most once.
  invariant acknowledgedMeansApplied = and {
    consumer.calls.indices().forall(i => consumer.calls[i].phase == Resolved implies seen.applied.contains(i)),
    not(seen.appliedTwice),
  }

  // --- Property 2: order, and the wire baseline as a gate ---------------------------

  /// Until a `sync` response has been accepted, nothing but the `sync`
  /// request is handed to the transport. A refused response is never
  /// accepted, so nothing else reaches a producer the consumer refuses.
  invariant nothingBeforeBaseline = not(seen.sentBeforeBaseline)

  /// A producer without the wire baseline never applies a call.
  invariant legacyProducerAppliesNothing = not(seen.appliedByLegacy)

  /// Calls reach the wire, and the Core, in caller order.
  invariant callerOrder = not(seen.sentOutOfOrder) and not(seen.appliedOutOfOrder)

  // --- Property 3: cache coherence ---------------------------------------------------

  /// Before the first `sync` response the property is absent and `bind()` has heard nothing.
  invariant absentBeforeFirstSync =
    not(seen.everSynced) implies (consumer.cache == Absent and seen.lastDelivery == Absent)

  /// What `bind()` was last told is what the proxy reads.
  invariant bindAgreesWithCache =
    consumer.cache != Absent implies seen.lastDelivery == consumer.cache

  /// Losing the transport, reconnecting, and waiting for the new `sync`
  /// response change neither the cache nor what `bind()` has heard: only
  /// an accepted `sync` response, and an `update` after it, may.
  invariant cacheSurvivesFailure = consumer.cache == seen.settledCache

  /// A proxy at rest holds what the Core holds, provided no frame was
  /// delivered malformed and no read failed. For those two the spec says that
  /// the consumer keeps its last value; a frame lost on the way to the
  /// producer does not matter here.
  invariant convergesAtRest = {
    val noFaults = and {
      budget.corruptions == MAX_CORRUPTIONS,
      budget.getterFailures == MAX_GETTER_FAILURES,
    }
    val atRest = and {
      consumer.lifecycle == Active,
      producer.shell == ShellActive,
      channel.up == [],
      channel.down == [],
    }
    (noFaults and atRest) implies consumer.cache == producer.core
  }

  // --- Property 1, the liveness half -------------------------------------------------

  /// Time passes: a deadline that can fire, fires; a step the proxy takes on
  /// its own, it takes.
  action timePasses = any { callTimesOut, syncTimesOut, sendsSyncRequest, completesSync }

  def stillOpen(i: int): bool =
    i < consumer.calls.length() and isOpen(consumer.calls[i])

  /// The one way a call may stay open for ever: it was made with
  /// `timeoutMs: 0`, it was sent, and the transport it was sent on is still
  /// in use.
  def openWithoutDeadline(i: int): bool = and {
    stillOpen(i),
    not(consumer.calls[i].deadline),
    consumer.calls[i].phase == Sent,
    consumer.lifecycle == Active or consumer.lifecycle == TransientFailure,
  }

  /// Every call settles, unless it has no deadline and its transport stays up.
  temporal everyCallSettles =
    weakFair(timePasses, (consumer, channel, producer, seen, budget)) implies
      0.to(MAX_CALLS - 1).forall(i =>
        always(stillOpen(i) implies eventually(not(stillOpen(i)) or openWithoutDeadline(i)))
      )

  // --- Witnesses -----------------------------------------------------------------------
  //
  // States the model must be able to reach. An invariant that holds because
  // the interesting states are unreachable proves nothing, so each of these is
  // searched for; a scope lists the ones it is expected to reach.

  def phaseOf(i: int): Phase = consumer.calls[i].phase
  def someCall(test: Call => bool): bool = consumer.calls.indices().exists(i => test(consumer.calls[i]))

  observation reachesSyncProcessing = consumer.lifecycle == SyncProcessing
  observation reachesTransientFailure = consumer.lifecycle == TransientFailure
  observation reachesReconnecting = consumer.lifecycle == Reconnecting
  /// A second handshake completes.
  observation resyncs = consumer.lifecycle == Active and consumer.reconnects > 0
  observation shellBuildsSnapshot = producer.shell == BuildingSyncSnapshot

  observation callResolves = someCall(call => call.phase == Resolved)
  observation callIsRejectedByThrow = someCall(call => call.phase == Rejected(ByThrow))
  observation callIsRejectedByMalformedReply = someCall(call => call.phase == Rejected(ByMalformedReply))
  observation callIsRejectedByRefusedSync = someCall(call => call.phase == Rejected(ByRefusedSync))
  observation callIsRejectedByMissingSync = someCall(call => call.phase == Rejected(ByMissingSync))
  observation callIsRejectedByTerminalFailure = someCall(call => call.phase == Rejected(ByTerminalFailure))
  observation callIsRejectedByDispose = someCall(call => call.phase == Rejected(ByDispose))
  observation callIsAborted = someCall(call => call.phase == Aborted)
  observation callTimesOutWhileSent = consumer.calls.indices().exists(i => phaseOf(i) == TimedOut and seen.applied.contains(i))
  observation queuedSetIsLost = someCall(call => call.phase == Lost)

  /// A reply is on its way to a call that has already timed out or been aborted.
  observation replyComesTooLate =
    channel.down.indices().exists(k => match channel.down[k] {
      | ReturnFrame(i) => phaseOf(i) == TimedOut or phaseOf(i) == Aborted
      | ThrowFrame(i) => phaseOf(i) == TimedOut or phaseOf(i) == Aborted
      | _ => false
    })

  /// § Pre-sync call state machine, "Queue ordering is not transactional": an
  /// entry fails and a later one still resolves.
  observation failedEntryDoesNotCancelTheNext =
    consumer.calls.indices().exists(i => consumer.calls.indices().exists(j => and {
      i < j,
      phaseOf(i) == Aborted or phaseOf(i) == TimedOut or phaseOf(i) == Rejected(ByThrow),
      phaseOf(j) == Resolved,
    }))

  /// A command is still running when its shell is disposed: it was applied,
  /// and the consumer's entry was settled on the consumer's side.
  observation commandOutlivesItsShell =
    consumer.calls.indices().exists(i => and {
      consumer.calls[i].kind == Invoke,
      seen.applied.contains(i),
      phaseOf(i) == Rejected(ByTerminalFailure),
    })

  observation legacyProducerIsRefused = not(producer.baseline) and consumer.lifecycle == TerminalFailure

  /// An `update` is waiting for a consumer that is still in PreSync.
  observation updateArrivesBeforeSync =
    consumer.lifecycle == PreSync and channel.down.length() > 0 and (match channel.down[0] {
      | UpdateFrame(_) => true
      | _ => false
    })

  /// The Core lost the property between two connections and the proxy followed.
  observation resyncRemovesProperty =
    consumer.lifecycle == Active and consumer.reconnects > 0 and consumer.cache == Absent and producer.core == Absent and seen.lastDelivery == Absent and budget.changes < MAX_CHANGES

  /// A failed read left the proxy with a value the Core no longer has.
  observation getterFailureKeepsCache =
    consumer.lifecycle == Active and budget.getterFailures < MAX_GETTER_FAILURES and consumer.cache != producer.core and channel.down == [] and producer.shell == ShellActive

  /// The proxy reads `undefined` and `bind()` was told `undefined`.
  observation undefinedIsDelivered = consumer.cache == Undef and seen.lastDelivery == Undef
}
