import type { WcBindableDeclaration } from "@wc-bindable/core";
import type {
  ClientMessage,
  ClientTransport,
  DeclarationFingerprint,
  ServerMessage,
  RemoteRequestOptions,
  RemoteSerializedError,
} from "./types.js";
import { describeMalformedSync, isReservedRemoteName } from "./transport/messageValidation.js";
import { describePeerValue, type Logger, PeerWarnings, quotePeerText, resolveLogger } from "./logger.js";
import {
  buildDeclarationFingerprint,
  declarationFingerprintsEqual,
  describeFingerprintDifference,
} from "./declarationFingerprint.js";
import { type JsonValueResult, describeNonJsonValue, normalizeMaxDepth, toJsonArguments, toJsonValue } from "./jsonValue.js";

const DEFAULT_PENDING_TIMEOUT_MS = 30_000;

/**
 * MUST-level default per SPEC-extensions.md § Message types — client → server
 * → "Consumer-side `sync` response timeout". Configurable via `syncTimeoutMs`.
 */
const DEFAULT_SYNC_TIMEOUT_MS = 30_000;

/** `setTimeout` keeps its delay in a signed 32-bit integer; a larger delay fires at once. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * MUST-level default per SPEC-extensions.md § Pre-sync call state machine
 * → "Pre-sync queue depth bound (MUST)". Bounds the producer-controlled
 * latency surface: an unresponsive producer that never sends `sync` cannot
 * grow this queue without limit. Configurable via `maxPreSyncQueue`.
 */
const DEFAULT_MAX_PRE_SYNC_QUEUE = 1_024;

export interface RemoteCoreProxyOptions {
  /**
   * How many acknowledged calls (`setWithAck` + `invoke`) may be waiting
   * for their reply at a time. A call that would exceed it rejects at the
   * call site with `error.code === PENDING_LIMIT_ERROR_CODE` instead of
   * letting the table grow while a producer is slow or silent. Each waiting
   * call keeps its arguments until it settles, so this bounds a count and
   * not a number of bytes. Defaults to 1 024, the default of
   * `maxPreSyncQueue`. A positive integer, or `Infinity` for no limit.
   */
  maxPendingInvocations?: number;
  /**
   * Upper bound on the pre-sync queue depth — the count of `setWithAck` /
   * `setWithAckOptions` / `invoke` / `invokeWithOptions` calls waiting for
   * the first `sync` response (see SPEC-extensions.md § Pre-sync call state
   * machine). When a new call would push the queue past this count, it
   * rejects with an `error.code === "WC_BINDABLE_PRE_SYNC_QUEUE_FULL"`
   * error and the in-queue entries are NOT evicted; a fire-and-forget
   * `set` that would exceed it throws the same error synchronously. Defaults
   * to `DEFAULT_MAX_PRE_SYNC_QUEUE` (1 024). MUST be a positive integer if
   * provided.
   */
  maxPreSyncQueue?: number;
  /**
   * Wall-clock deadline, in milliseconds, for the producer's `sync` response
   * (SPEC-extensions.md § Message types — client → server → "Consumer-side
   * `sync` response timeout"). It is armed every time a transport is
   * attached — at construction and on `reconnect()` — and cleared when the
   * `sync` response arrives.
   *
   * If it elapses first, the channel ends: every pending and queued call
   * rejects in caller order with
   * `error.code === "WC_BINDABLE_SYNC_TIMEOUT"`, the proxy enters
   * TerminalFailure (later calls fail with `WC_BINDABLE_TERMINAL_FAILURE`
   * until `reconnect()`), and the transport is disposed.
   *
   * A `sync` response that arrives and is refused rejects with
   * `WC_BINDABLE_PROTOCOL_ERROR` instead, and the two ask for different
   * handling. A refusal comes back on every reconnect until the server or
   * the client has changed. A missing response can be transient, so the
   * usual answer to this code is to reconnect with a backoff. Up to 0.12 the
   * deadline rejected with `WC_BINDABLE_PROTOCOL_ERROR` too.
   *
   * This is the only bound on a call made with `timeoutMs: 0` before the
   * `sync` response, so it cannot be switched off. Defaults to 30 000. MUST be
   * a positive finite number if provided; a slow producer is accommodated by
   * raising it.
   */
  syncTimeoutMs?: number;
  /**
   * Logger used for diagnostic output (ignored-sync-value warnings,
   * unknown-response warnings, etc.). Defaults to `console.warn` /
   * `console.error`. Inject a structured logger in production.
   */
  logger?: Logger;
  /**
   * Nesting-depth resource limit for the values this proxy sends — `set.value`
   * and each `cmd.args[i]` — and for the ones it receives: `sync` and
   * `update` values, `return` values and a throw's `cause`
   * (SPEC-extensions.md § Design invariants, invariant 3 → "Resource limits
   * during validation"). A deeper value risks exceeding `JSON.stringify`'s
   * stack on the way out; on the way in it would hand the application a
   * value it cannot serialize or clone. A value to send that is too deep is
   * rejected with `WC_BINDABLE_INVALID_JSON_VALUE` and a message that names
   * the resource limit. A received one is treated as any other value that
   * fails validation: an `update` or a `sync` entry is dropped with a
   * warning, a `return` rejects its call. Defaults to 256, the shell's
   * default as well. A positive integer, or `Infinity` to disable.
   *
   * Keep it at 64 or more unless both sides are yours. The specification
   * requires a receiver to accept 64 levels, so a conformant peer may send
   * them. A lower value is accepted here and not reported.
   */
  maxDepth?: number;
}

/**
 * Acknowledged calls a proxy holds unanswered by default. Equal to
 * `DEFAULT_MAX_PRE_SYNC_QUEUE`: the replay of a full pre-sync queue has to
 * fit, or a burst that was legal before the `sync` response would be
 * rejected after it.
 */
const DEFAULT_MAX_PENDING_INVOCATIONS = 1_024;

function normalizePendingLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_PENDING_INVOCATIONS;
  if (value === Number.POSITIVE_INFINITY) return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(
      "RemoteCoreProxy: maxPendingInvocations must be a positive integer, Infinity or omitted",
    );
  }
  return value;
}

function normalizePreSyncQueueLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_PRE_SYNC_QUEUE;
  if (!Number.isFinite(value) || value < 1 || !Number.isInteger(value)) {
    throw new Error(
      "RemoteCoreProxy: maxPreSyncQueue must be a positive integer or omitted",
    );
  }
  return value;
}

/**
 * Build an Error with a machine-readable `code` field set to one of the
 * normatively-registered values in SPEC-extensions.md § Error envelope.
 * Consumer recovery branches MUST pattern-match on `code`, not on `message`.
 */
function createCodedError(code: string, message: string): Error {
  const error = new Error(message) as Error & { code?: string };
  error.code = code;
  return error;
}

/**
 * The events a proxy dispatched for a transition to `undefined`.
 *
 * `new CustomEvent(name, { detail: undefined }).detail` is `null`: WebIDL
 * replaces an `undefined` dictionary member with the member's default. An
 * event's `detail` therefore cannot carry `undefined`, and `bind()`'s
 * default getter (`e => e.detail`) would hand its callback `null` while
 * `proxy.<name>` reads `undefined`. The fact is kept here instead, keyed by
 * the event object, and {@link readProxyEventValue} reads it back.
 */
const UNDEFINED_EVENTS = new WeakSet<Event>();

/**
 * The `getter` of every property descriptor in a proxy's declaration.
 *
 * It is the one use SPEC-extensions.md allows for a getter on the consumer
 * side (§ CustomEvent `detail` and undefined preservation; CONFORMANCE.md
 * vector 6): it returns `undefined` for an event recorded in
 * {@link UNDEFINED_EVENTS} and the event's `detail` otherwise. The wire value
 * was already extracted by the producer, so there is nothing else to compute.
 */
function readProxyEventValue(event: Event): unknown {
  return UNDEFINED_EVENTS.has(event) ? undefined : (event as CustomEvent).detail;
}

/**
 * Code for the one locally-synthesized rejection the registry has no entry
 * for: the `maxPendingInvocations` admission limit, which is this
 * implementation's own option. Implementation-namespaced, because the
 * `WC_BINDABLE_` prefix is reserved for the registry (§ Error envelope).
 */
export const PENDING_LIMIT_ERROR_CODE = "WCB_REMOTE_PENDING_LIMIT";

/**
 * Abort rejection (SPEC-extensions.md § Error envelope, emission site B):
 * always a new `AbortError`-shaped Error carrying `WC_BINDABLE_ABORTED`.
 * The signal's `reason` becomes its `cause` and is never the rejection
 * value itself — a reason is whatever the caller passed to `abort()`, and
 * the default one is a DOMException whose legacy numeric `code` (20) would
 * sit where the registry code belongs.
 */
function normalizeSyncTimeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_SYNC_TIMEOUT_MS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(
      "RemoteCoreProxy: syncTimeoutMs must be a positive finite number or omitted",
    );
  }
  return Math.min(value, MAX_TIMER_DELAY_MS);
}

function createAbortError(signal: AbortSignal, operation: string): Error {
  const error = createCodedError("WC_BINDABLE_ABORTED", `RemoteCoreProxy: ${operation} was aborted`);
  error.name = "AbortError";
  if (signal.reason !== undefined) {
    defineCause(error, signal.reason);
  }
  return error;
}

function createTimeoutError(operation: string, timeoutMs: number): Error {
  const error = createCodedError(
    "WC_BINDABLE_TIMEOUT",
    `RemoteCoreProxy: ${operation} timed out after ${timeoutMs}ms`,
  );
  error.name = "TimeoutError";
  return error;
}

/**
 * The transport is gone (closed, or `send` threw). `cause` keeps the
 * transport's own error when there is one; `code` is what callers branch on.
 */
function createTerminalFailureError(message: string, cause?: unknown): Error {
  const error = createCodedError("WC_BINDABLE_TERMINAL_FAILURE", message);
  if (cause !== undefined) {
    defineCause(error, cause);
  }
  return error;
}

function createPendingLimitError(maxPendingInvocations: number): Error {
  return createCodedError(
    PENDING_LIMIT_ERROR_CODE,
    `RemoteCoreProxy: pending invocations exceeded maxPendingInvocations=${maxPendingInvocations}`,
  );
}

function createPreSyncQueueFullError(maxPreSyncQueue: number): Error {
  return createCodedError(
    "WC_BINDABLE_PRE_SYNC_QUEUE_FULL",
    `RemoteCoreProxy: pre-sync queue exceeded maxPreSyncQueue=${maxPreSyncQueue}; ` +
      "the in-queue entries are preserved per SPEC-extensions.md MUST. " +
      "Either wait for the sync response to drain the queue, raise maxPreSyncQueue " +
      "on createRemoteCoreProxy(), or stop optimistic-bursting before the handshake.",
  );
}

/**
 * Consumer-side `JsonValue` gate per SPEC-extensions.md § Design invariants,
 * invariant 3 → "Consumer-side (client → server traffic)".
 */
function createInvalidJsonValueError(
  context: string,
  value: unknown,
  result: Extract<JsonValueResult, { ok: false }>,
): Error {
  let message: string;
  if (result.resourceLimit) {
    message = `RemoteCoreProxy: ${context} was rejected by a resource limit: ${result.reason}`;
  } else if (value === undefined) {
    // `undefined` does not cross the wire (SPEC-extensions.md § Design
    // invariants, invariant 3); the conventional reset across Extension 2 is
    // `null` (§ Producer guidance for inputs, P2).
    message = `RemoteCoreProxy: ${context} is undefined, which cannot be sent; assign null to reset the input`;
  } else {
    message = `RemoteCoreProxy: ${context} is not a JsonValue: ${result.reason}`;
  }
  return createCodedError("WC_BINDABLE_INVALID_JSON_VALUE", message);
}

/**
 * Last-resort guard for a message that validated but still could not be
 * serialized (e.g. `JSON.stringify` ran out of stack because the caller was
 * already deep in its own stack). Only that call fails; the transport stays up.
 */
function canSerializeClientMessage(message: ClientMessage): boolean {
  try {
    JSON.stringify(message);
    return true;
  } catch {
    return false;
  }
}

function createUnserializableError(context: string, err: unknown): Error {
  const error = createCodedError(
    "WC_BINDABLE_INVALID_JSON_VALUE",
    `RemoteCoreProxy: ${context} could not be serialized in this runtime (resource limit): ` +
      (err instanceof Error ? err.message : String(err)),
  ) as Error & { cause?: unknown };
  error.cause = err;
  return error;
}

function normalizeTimeoutMs(options?: RemoteRequestOptions): number | null {
  const timeoutMs = options?.timeoutMs;
  if (timeoutMs === undefined) {
    return DEFAULT_PENDING_TIMEOUT_MS;
  }
  if (timeoutMs === 0) {
    return null;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    // § AckOptions: `RangeError`-shaped, and coded like every other error
    // the proxy builds from a known protocol condition.
    const error = new RangeError(
      "RemoteCoreProxy: timeoutMs must be a non-negative finite number; use 0 to disable the timeout",
    ) as RangeError & { code?: string };
    error.code = "WC_BINDABLE_INVALID_ACK_OPTIONS";
    throw error;
  }
  return timeoutMs;
}

/**
 * Call `onElapsed` once `delayMs` has passed, and return what cancels it.
 *
 * `AckOptions.timeoutMs` has no upper bound, and `setTimeout` has one
 * ({@link MAX_TIMER_DELAY_MS}): past it the timer fires at once, and the call
 * would time out about 1 ms after it was made. A longer delay is therefore
 * waited for in steps the timer can hold.
 */
function startDeadline(delayMs: number, onElapsed: () => void): () => void {
  let handle: ReturnType<typeof setTimeout>;
  const wait = (remainingMs: number): void => {
    const stepMs = Math.min(remainingMs, MAX_TIMER_DELAY_MS);
    handle = setTimeout(() => {
      if (remainingMs > stepMs) wait(remainingMs - stepMs);
      else onElapsed();
    }, stepMs);
  };
  wait(delayMs);
  return () => clearTimeout(handle);
}

function createCommandId(getFallbackId: () => number): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  return String(getFallbackId());
}

/**
 * Why the `error` of a `throw` envelope is not the shape the wire schema
 * requires — an object whose `name` and `message` are strings — or `null`
 * when it is (SPEC-extensions.md § Consumer-side malformed message handling,
 * the malformed-`throw` row). Optional fields of the wrong type (`stack`,
 * `code`) do not make it malformed; they are ignored when the error is
 * rebuilt.
 */
function describeMalformedThrownError(value: unknown): string | null {
  if (value === undefined) return "`error` is missing";
  if (value === null || typeof value !== "object") return "`error` is not an object";
  try {
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.name !== "string") return "`error.name` is not a string";
    if (typeof candidate.message !== "string") return "`error.message` is not a string";
    return null;
  } catch {
    // Only reachable through a transport that hands over live objects.
    return "`error` could not be inspected";
  }
}

const MALFORMED_THROW_PREVIEW_LENGTH = 200;

function previewString(value: string): string {
  const shown = value.length > MALFORMED_THROW_PREVIEW_LENGTH
    ? `${value.slice(0, MALFORMED_THROW_PREVIEW_LENGTH)}…`
    : value;
  return quotePeerText(shown);
}

/**
 * The rejection for a pending call whose `throw` envelope is malformed.
 *
 * Built here, from nothing but strings: the inbound `error` has no shape the
 * proxy can rely on, so it is neither surfaced as the rejection nor attached
 * as `cause`. Whatever of `name` / `message` / `code` was a string — or the
 * value itself when it is a primitive, which is what a producer older than
 * 0.10 sent for `throw "boom"` — goes into the message as a diagnostic.
 */
function createMalformedThrowError(problem: string, value: unknown): Error {
  const details: string[] = [];
  if (typeof value === "string") {
    details.push(`received ${previewString(value)}`);
  } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
    details.push(`received ${String(value)}`);
  } else if (typeof value === "object") {
    for (const key of ["name", "message", "code"]) {
      try {
        const part = (value as Record<string, unknown>)[key];
        if (typeof part === "string") details.push(`${key}: ${previewString(part)}`);
      } catch {
        /* a diagnostic only: skip what cannot be read */
      }
    }
  }
  return createCodedError(
    "WC_BINDABLE_PROTOCOL_ERROR",
    `RemoteCoreProxy: the producer answered with a malformed throw: ${problem}` +
      (details.length > 0 ? ` (${details.join(", ")})` : ""),
  );
}

/**
 * One acknowledged call (`setWithAck` / `invoke`), from the moment it passes
 * the call-site checks until it settles. The same record is first an entry of
 * the pre-sync queue and then an entry of the pending table, and the caller's
 * promise is settled through it directly in both.
 *
 * Its deadline and its abort listener are installed once, at the call, and
 * stay with it. So `timeoutMs` counts from the call whether the call is then
 * queued or sent (SPEC-extensions.md § AckOptions), and a call that waited in
 * the queue settles in the same turn as one that did not, which keeps a drain
 * of the pending table in caller order.
 */
interface PendingCall {
  kind: "set-ack" | "invoke";
  /** The wire id, once the message has been handed to the transport; `null` while queued. */
  id: string | null;
  /** Names the call in error messages and logs. */
  context: string;
  /** Builds the wire message around the validated copy made at the call site. */
  message: (id: string) => ClientMessage;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  /** Removes the abort listener and clears the deadline. Idempotent. */
  cleanup: () => void;
}

/** A fire-and-forget `set` made before the `sync` response. */
interface QueuedSet {
  kind: "set";
  name: string;
  /** The validated copy made at the call site. */
  value: unknown;
  context: string;
}

/**
 * An entry of the pre-sync queue. The proxy holds calls here between
 * transport attach and the `sync` response, so that nothing reaches the wire
 * before the response has been checked against the wire baseline and the
 * fingerprint has been compared. Fire-and-forget `set` shares the queue so
 * the wire order equals the caller's order across all three. See
 * SPEC-extensions.md § Pre-sync call state machine.
 */
type PreSyncQueueEntry = QueuedSet | PendingCall;

/**
 * Codes the registry defines only for errors the consumer-side proxy builds
 * itself (SPEC-extensions.md § Error envelope, emission site B). A producer
 * never legitimately sends one, so a `throw` envelope carrying it is an
 * application value — surfacing it would let a thrown object impersonate,
 * say, `WC_BINDABLE_DISPOSED` and switch off an adapter's reconnect logic.
 */
const CONSUMER_ONLY_CODES: ReadonlySet<string> = new Set([
  "WC_BINDABLE_TIMEOUT",
  "WC_BINDABLE_ABORTED",
  "WC_BINDABLE_DISPOSED",
  "WC_BINDABLE_TERMINAL_FAILURE",
  "WC_BINDABLE_PRE_SYNC_QUEUE_FULL",
  "WC_BINDABLE_SYNC_TIMEOUT",
  "WC_BINDABLE_INVALID_ACK_OPTIONS",
  // This implementation's own admission limit. A producer that could send it
  // would steer a caller into its back-off branch.
  PENDING_LIMIT_ERROR_CODE,
  // Retired: the proxy no longer builds it (a producer without `setAck` is
  // refused at the handshake). It stays here because code written against an
  // earlier release may still branch on it.
  "WC_BINDABLE_SET_ACK_UNSUPPORTED",
]);

function safeStringFrom(read: () => unknown, fallback: string): string {
  try {
    const s = String(read());
    return s || fallback;
  } catch {
    return fallback;
  }
}

function defineCause(error: Error & { cause?: unknown }, cause: unknown): void {
  try {
    Object.defineProperty(error, "cause", {
      value: cause,
      configurable: true,
      writable: true,
    });
  } catch {
    error.cause = cause;
  }
}

/** The fields of a serialized error this revision knows, minus `cause`. Built field by field: peer data is not spread. */
function withoutCause(value: RemoteSerializedError): RemoteSerializedError {
  const copy: RemoteSerializedError = { name: value.name, message: value.message };
  if (typeof value.code === "string") copy.code = value.code;
  if (typeof value.stack === "string") copy.stack = value.stack;
  return copy;
}

/**
 * Rebuild the `Error` a well-formed `throw` envelope describes. The caller
 * has checked the shape with {@link describeMalformedThrownError}.
 */
function reviveThrownError(value: RemoteSerializedError): Error {
  const error = new Error(value.message) as Error & { cause?: unknown; code?: string };
  error.name = value.name;
  // Emission site B, pass-through row: surface the producer's `code` — except
  // a consumer-only code, which no producer may send (see above).
  if (typeof value.code === "string") {
    error.code = CONSUMER_ONLY_CODES.has(value.code) ? "WC_BINDABLE_REMOTE_THROW" : value.code;
  }

  if (typeof value.stack === "string") {
    error.stack = value.stack;
  }

  defineCause(error, value);
  return error;
}

/**
 * Client-side proxy that represents a remote Core.
 *
 * It extends EventTarget so that `bind()` from @wc-bindable/core works
 * transparently. Input property setters and command invocations are
 * forwarded to the server via the provided transport.
 *
 * Use `createRemoteCoreProxy()` to create instances — it ensures each
 * proxy has an isolated `constructor.wcBindable` so that multiple proxies
 * with different declarations can coexist on the same page.
 */
export class RemoteCoreProxy extends EventTarget {
  private _transport: ClientTransport | null = null;
  private _eventsByName: Map<string, string>;
  private _inputs: Set<string>;
  private _commands: Set<string>;
  /**
   * The cached property values. No prototype: the keys are declared names,
   * and a declared `__proto__` must be a key like any other.
   */
  private _values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  private _pending: Map<string, PendingCall> = new Map();
  private _cmdId = 0;
  private _connectionError: Error | null = null;
  private _disposedError: Error | null = null;
  private _transportGeneration = 0;
  private _maxDepth: number;
  private _maxPendingInvocations: number;
  private _maxPreSyncQueue: number;
  private _syncTimeoutMs: number;
  /**
   * The outstanding `sync` request's deadline, or `null` when no `sync`
   * response is awaited (it arrived, or the transport is gone).
   */
  private _syncTimer: ReturnType<typeof setTimeout> | null = null;
  private _logger: Logger;
  /** Warnings the peer can cause by what it sends: counted, see {@link PeerWarnings}. */
  private _peerWarnings: PeerWarnings;
  /**
   * True between transport attach and the first received `sync` response on
   * that transport. Reset to true on every reconnect. While true, `set` /
   * `setWithAck` / `setWithAckOptions` / `invoke` / `invokeWithOptions`
   * queue onto `_preSyncQueue` instead of issuing wire traffic immediately,
   * per SPEC-extensions.md § Pre-sync call state machine.
   */
  private _isPreSync = false;
  /**
   * Whether the `sync` request this transport carried has been answered.
   * The proxy sends one request per transport, so a response that arrives
   * once this is set is unsolicited (SPEC-extensions.md § Consumer-side
   * malformed message handling, the late-or-duplicate-`sync` row).
   */
  private _syncAnswered = false;
  /**
   * The `update` envelopes that arrived while a `sync` response was being
   * applied, in arrival order; `null` the rest of the time. Each was sent
   * after the snapshot, so it is applied after it, not in the middle of it
   * (SPEC-extensions.md § Remote proxy lifecycle, SyncProcessing).
   */
  private _heldUpdates: Record<string, unknown>[] | null = null;
  /**
   * FIFO queue of pre-sync `set` / `setWithAck` / `invoke` calls waiting for the
   * first `sync` response. Drained in caller order when the response
   * arrives. Drained-and-rejected on terminal failure before sync.
   */
  private _preSyncQueue: PreSyncQueueEntry[] = [];
  /** Local fingerprint, computed once at construction and compared against
   *  the server's fingerprint on every `sync` response. See
   *  SPEC-extensions.md § Declaration fingerprint. */
  private _localFingerprint: DeclarationFingerprint;
  /** True once we have warned about a fingerprint mismatch on this
   *  transport; prevents per-resync log spam. Reset on reconnect. */
  private _fingerprintMismatchWarned = false;

  constructor(
    declaration: WcBindableDeclaration,
    transport: ClientTransport,
    options: RemoteCoreProxyOptions = {},
  ) {
    super();
    assertNoReservedNames(declaration);
    this._eventsByName = new Map(declaration.properties.map((prop) => [prop.name, prop.event]));
    this._inputs = new Set((declaration.inputs ?? []).map((input) => input.name));
    this._commands = new Set((declaration.commands ?? []).map((command) => command.name));
    this._maxPendingInvocations = normalizePendingLimit(options.maxPendingInvocations);
    this._maxPreSyncQueue = normalizePreSyncQueueLimit(options.maxPreSyncQueue);
    this._syncTimeoutMs = normalizeSyncTimeoutMs(options.syncTimeoutMs);
    this._maxDepth = normalizeMaxDepth(options.maxDepth, "RemoteCoreProxy");
    this._logger = resolveLogger(options.logger);
    this._peerWarnings = new PeerWarnings(this._logger, "RemoteCoreProxy");
    this._localFingerprint = buildDeclarationFingerprint(declaration);

    this._attachTransport(transport);
  }

  /** Set an input property on the remote Core. */
  set(name: string, value: unknown): void {
    // The order of call-site checks is normative and the same for every
    // method (SPEC-extensions.md § Order of call-site checks; CONFORMANCE.md
    // vector 46): name → disposed → terminal → value → options → aborted
    // signal → capacity. `set` has no options and no signal.
    this._validateInputName(name);
    const transport = this._requireTransport();
    // Validate-and-copy: what is serialized is exactly what was validated.
    // `undefined` is rejected like any other non-JsonValue.
    const checked = toJsonValue(value, "value", this._maxDepth);
    if (!checked.ok) {
      throw createInvalidJsonValueError(`set("${name}") value`, value, checked);
    }
    // Pre-sync, a fire-and-forget set waits on the same queue as the
    // id-bearing calls (§ Pre-sync call state machine, `set` row): sending it
    // now would put it on the wire ahead of a `setWithAck` / `invoke` the
    // caller issued before it. Both validations above have already run, so a
    // bad name or value still throws here and is never queued.
    if (this._isPreSync) {
      if (this._preSyncQueue.length >= this._maxPreSyncQueue) {
        throw createPreSyncQueueFullError(this._maxPreSyncQueue);
      }
      this._preSyncQueue.push({ kind: "set", name, value: checked.value, context: `set("${name}")` });
      return;
    }
    const message: ClientMessage = { type: "set", name, value: checked.value };
    try {
      transport.send(message);
    } catch (err) {
      if (!canSerializeClientMessage(message)) {
        throw createUnserializableError(`set("${name}") value`, err);
      }
      throw this._handleSendFailure(transport, err);
    }
  }

  /** Set an input property and wait for the server to acknowledge or reject it. */
  setWithAck(name: string, value: unknown): Promise<void> {
    return this.setWithAckOptions(name, value, {});
  }

  /** Set an input property and wait for the server reply with lifecycle options such as AbortSignal. */
  setWithAckOptions(name: string, value: unknown, options: RemoteRequestOptions): Promise<void> {
    try {
      this._validateInputName(name);
    } catch (err) {
      return Promise.reject(err);
    }
    // § Order of call-site checks: name → disposed → terminal → value, then
    // options → aborted signal → capacity inside the two paths below.
    if (this._disposedError) {
      return Promise.reject(this._disposedError);
    }
    const transport = this._transport;
    if (!transport) {
      /* v8 ignore next -- reaching transport=null without a recorded connection error requires mutating private state */
      return Promise.reject(this._connectionError ?? createTerminalFailureError("Transport closed"));
    }
    const context = `setWithAck("${name}")`;
    const checked = toJsonValue(value, "value", this._maxDepth);
    if (!checked.ok) {
      return Promise.reject(createInvalidJsonValueError(`${context} value`, value, checked));
    }
    const wireValue = checked.value;
    // Before the `sync` response the call is queued (§ Pre-sync call state
    // machine): nothing is sent to a producer whose response has not been
    // checked against the wire baseline yet.
    return this._startCall<void>("set-ack", options, context, (id) => ({ type: "set", name, value: wireValue, id }));
  }

  /**
   * Send an id-bearing message. A serialization failure (the validated copy
   * still could not be stringified, e.g. under stack pressure) rejects only
   * this call; any other send failure is a transport failure.
   */
  private _sendPending(transport: ClientTransport, message: ClientMessage, id: string, context: string): void {
    try {
      transport.send(message);
    } catch (err) {
      if (!canSerializeClientMessage(message)) {
        this._rejectPendingRequest(id, createUnserializableError(context, err));
        return;
      }
      // _handleSendFailure rejects all pending (including this id) and
      // clears the transport so reconnect() can attach a new one.
      this._handleSendFailure(transport, err);
    }
  }

  /** Invoke a command on the remote Core and return its result. */
  invoke(name: string, ...args: unknown[]): Promise<unknown> {
    return this._invoke(name, args);
  }

  /**
   * Invoke a command on the remote Core with explicit wire arguments and
   * lifecycle options. `args` is the array of wire arguments, so a command
   * that takes one array is called as `invokeWithOptions("save", [[1, 2, 3]])`.
   * Anything but an array rejects with `WC_BINDABLE_INVALID_JSON_VALUE`.
   */
  invokeWithOptions(name: string, args: unknown[], options?: RemoteRequestOptions): Promise<unknown> {
    return this._invoke(name, args, options);
  }

  private _invoke(name: string, args: unknown[], options?: RemoteRequestOptions): Promise<unknown> {
    if (!this._commands.has(name)) {
      return Promise.reject(createCodedError(
        "WC_BINDABLE_UNDECLARED_COMMAND",
        `RemoteCoreProxy: command "${name}" is not declared in wcBindable.commands`,
      ));
    }
    // § Order of call-site checks: name → disposed → terminal → value.
    if (this._disposedError) {
      return Promise.reject(this._disposedError);
    }
    const transport = this._transport;
    if (!transport) {
      return Promise.reject(this._connectionError ?? createTerminalFailureError("Transport closed"));
    }
    // Validate-and-copy the arguments; an `undefined` argument cannot be
    // encoded in `cmd.args` and is rejected like any other non-JsonValue.
    // Each argument gets the full depth budget.
    const checked = toJsonArguments(args, this._maxDepth);
    if (!checked.ok) {
      return Promise.reject(createInvalidJsonValueError(`invoke("${name}") args`, args, checked));
    }
    const wireArgs = checked.value as unknown[];
    // Queued alongside `setWithAck` before the `sync` response, so caller
    // order is preserved across mixed traffic (§ Pre-sync call state machine).
    return this._startCall<unknown>("invoke", options, `invoke("${name}")`, (id) => ({
      type: "cmd",
      name,
      id,
      args: wireArgs,
    }));
  }

  /**
   * Admit one acknowledged call: the per-call checks, then its deadline and
   * its abort listener, then the pre-sync queue or the wire.
   *
   * The deadline and the listener are installed here and nowhere else, so
   * they cover the call from this point until it settles, whichever of the
   * queue and the pending table holds it at the time.
   */
  private _startCall<T>(
    kind: "set-ack" | "invoke",
    options: RemoteRequestOptions | undefined,
    context: string,
    message: (id: string) => ClientMessage,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      // § Order of call-site checks, steps 5 to 7: options → aborted signal →
      // capacity. Normalizing inside the executor makes an invalid
      // `timeoutMs` a rejection, like every other failure of this
      // promise-returning API (aborted / disposed / transport closed).
      let timeoutMs: number | null;
      try {
        timeoutMs = normalizeTimeoutMs(options);
      } catch (err) {
        reject(err);
        return;
      }
      const signal = options?.signal;
      if (signal?.aborted) {
        reject(createAbortError(signal, context));
        return;
      }
      // Capacity comes last: a call that would fail for a reason of its own
      // is not reported as a full queue. Queue entries are never evicted to
      // make room (§ Pre-sync call state machine → "Pre-sync queue depth
      // bound (MUST)").
      const queued = this._isPreSync;
      if (queued) {
        if (this._preSyncQueue.length >= this._maxPreSyncQueue) {
          reject(createPreSyncQueueFullError(this._maxPreSyncQueue));
          return;
        }
      } else if (this._pending.size >= this._maxPendingInvocations) {
        reject(createPendingLimitError(this._maxPendingInvocations));
        return;
      }

      let cancelDeadline: (() => void) | null = null;
      const call: PendingCall = {
        kind,
        id: null,
        context,
        message,
        // The table is type-erased (resolve: (v: unknown) => void) so set-ack
        // (T = void) and invoke (T = unknown) can share it.
        resolve: (v) => resolve(v as T),
        reject,
        cleanup: () => {
          if (signal) signal.removeEventListener("abort", onAbort);
          cancelDeadline?.();
          cancelDeadline = null;
        },
      };
      // Abort and timeout settle the call locally: it leaves the queue or the
      // pending table, wherever it is, and no wire message follows.
      const settleLocally = (error: Error) => {
        /* v8 ignore next -- cleanup removes the listener and the timer when the call leaves its container */
        if (!this._forgetCall(call)) return;
        call.cleanup();
        reject(error);
      };
      const onAbort = () => settleLocally(createAbortError(signal!, context));
      const onTimeout = () => settleLocally(createTimeoutError(context, timeoutMs!));
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      if (timeoutMs !== null) {
        cancelDeadline = startDeadline(timeoutMs, onTimeout);
      }

      if (queued) {
        this._preSyncQueue.push(call);
      } else {
        this._sendCall(call);
      }
    });
  }

  /** Take a call out of the queue or the pending table. `false` when it is in neither. */
  private _forgetCall(call: PendingCall): boolean {
    if (call.id !== null) {
      /* v8 ignore next -- a call with an id is in the pending table until it settles */
      if (this._pending.get(call.id) !== call) return false;
      this._pending.delete(call.id);
      return true;
    }
    const index = this._preSyncQueue.indexOf(call);
    /* v8 ignore next -- a call without an id is in the queue until it is sent or settles */
    if (index < 0) return false;
    this._preSyncQueue.splice(index, 1);
    return true;
  }

  /**
   * Queued → Sent, or Created → Sent: allocate the wire id, enter the pending
   * table and hand the message to the transport. The record keeps the
   * deadline and the abort listener it was admitted with.
   */
  private _sendCall(call: PendingCall): void {
    const transport = this._transport;
    /* v8 ignore start -- callers check the proxy's state first, and the replay stops when the transport goes */
    if (!transport) {
      call.cleanup();
      call.reject(this._connectionError ?? this._disposedError ?? createTerminalFailureError("Transport closed"));
      return;
    }
    /* v8 ignore stop */
    const id = createCommandId(() => ++this._cmdId);
    call.id = id;
    this._pending.set(id, call);
    this._sendPending(transport, call.message(id), id, call.context);
  }

  /**
   * Replay the pre-sync queue in caller order once the `sync` response has
   * been received and processed. For each entry:
   *
   * - `set-ack` is sent as an id-bearing `set`, `invoke` as a `cmd`. The
   *   call keeps settling the promise it returned when it was queued: on the
   *   matching `return` / `throw`, on its deadline or abort, or with the
   *   transport.
   * - a fire-and-forget `set` is sent as an id-less `set`.
   *
   * A `sync` response without the wire baseline never gets here: it ends
   * the channel, and the queue is rejected instead.
   *
   * Entries leave the queue one at a time, and the proxy stays in PreSync
   * until the last one has gone. A call made while an earlier entry is being
   * handed to the transport therefore queues behind the entries still
   * waiting, and an entry that is aborted or times out meanwhile is removed
   * by its own handler and never sent.
   */
  private _drainPreSyncQueue(): void {
    const generation = this._transportGeneration;
    while (generation === this._transportGeneration) {
      const entry = this._preSyncQueue.shift();
      if (entry === undefined) break;
      if (entry.kind === "set") {
        this._sendDrainedSet(entry);
        continue;
      }
      // The admission limit of the pending table applies where the call
      // enters it.
      if (this._pending.size >= this._maxPendingInvocations) {
        entry.cleanup();
        entry.reject(createPendingLimitError(this._maxPendingInvocations));
        continue;
      }
      this._sendCall(entry);
    }
    // A send that failed during the replay has already ended this
    // transport's PreSync and rejected what was left of the queue, after the
    // entries sent before it: caller order across both.
    if (generation === this._transportGeneration) this._isPreSync = false;
  }

  /**
   * Send a queued fire-and-forget `set`. There is no caller to report to:
   * if the send takes the transport down, the set is lost — the at-most-once
   * outcome `set()` always had.
   */
  private _sendDrainedSet(entry: QueuedSet): void {
    const transport = this._transport;
    /* v8 ignore next -- the replay stops when the transport goes */
    if (!transport) return;
    const message: ClientMessage = { type: "set", name: entry.name, value: entry.value };
    try {
      transport.send(message);
    } catch (err) {
      if (!canSerializeClientMessage(message)) {
        this._logger.warn(
          `RemoteCoreProxy: dropped queued ${entry.context}: the value could not be serialized in this runtime (resource limit)`,
        );
        return;
      }
      this._handleSendFailure(transport, err);
    }
  }

  /**
   * Reject the pre-sync queue with a terminal error, in caller order —
   * called from every terminal / close path so a queued `setWithAck` /
   * `invoke` that will never be sent does not leave its caller waiting.
   */
  private _rejectPreSyncQueue(error: Error): void {
    const queue = this._preSyncQueue;
    this._preSyncQueue = [];
    this._isPreSync = false;
    for (const entry of queue) {
      // Nobody awaits a fire-and-forget set.
      if (entry.kind === "set") continue;
      entry.cleanup();
      entry.reject(error);
    }
  }

  /** Attach a new transport after the previous one closed. Existing subscribers remain active. */
  reconnect(transport: ClientTransport): void {
    if (this._disposedError) {
      throw this._disposedError;
    }
    if (this._transport && !this._connectionError) {
      throw new Error("RemoteCoreProxy: transport is already connected");
    }

    this._attachTransport(transport);
  }

  /** Reject pending work and stop processing future transport events. */
  dispose(): void {
    if (this._disposedError) return;
    const error = createCodedError("WC_BINDABLE_DISPOSED", "RemoteCoreProxy disposed");
    const transport = this._transport;
    this._disposedError = error;
    this._connectionError = error;
    this._transport = null;
    this._transportGeneration++;
    this._clearSyncTimer();
    this._rejectPending(error);
    // Drain any pre-sync queue with the same coded error so callers
    // awaiting a queued setWithAck/invoke get a deterministic rejection
    // instead of a hung Promise.
    this._rejectPreSyncQueue(error);
    this._disposeTransport(transport);
  }

  private _handleClose(): void {
    /* v8 ignore next -- late close callbacks after dispose are intentionally ignored */
    if (this._disposedError) return;
    const transport = this._transport;
    this._connectionError = createTerminalFailureError("Transport closed");
    this._transport = null;
    this._transportGeneration++;
    this._clearSyncTimer();
    this._rejectPending(this._connectionError);
    this._rejectPreSyncQueue(this._connectionError);
    this._disposeTransport(transport);
  }

  /**
   * Treat a thrown send() as a transport-level failure: clear the active
    * transport, reject pending work, and dispose only the failed transport.
    * The proxy itself remains reconnectable: it transitions into the same
    * disconnected state used by onClose rather than the terminal disposed
    * state. Without this, a transport that signals closure only by throwing
    * from send (and does not implement the optional onClose) would leave the
    * proxy permanently stuck — reconnect() would refuse because _transport is
    * still set.
   *
   * Returns the `WC_BINDABLE_TERMINAL_FAILURE`-coded Error — the transport's
   * own error is its `cause` — so callers can throw it synchronously. Pending
   * work drains with the same error, and later calls reject with it until
   * `reconnect()`. Safe to call when the proxy has already been disposed or
   * when another transport has since been attached — in both cases this is a
   * no-op.
   */
  private _handleSendFailure(transport: ClientTransport, err: unknown): Error {
    if (this._disposedError) return this._disposedError;
    const error = createTerminalFailureError(
      `RemoteCoreProxy: transport send failed: ${safeStringFrom(() => (err instanceof Error ? err.message : err), "unknown error")}`,
      err,
    );
    /* v8 ignore next -- a send failure on a transport that is no longer the active one requires a stale private-state race */
    if (this._transport !== transport) return error;
    this._connectionError = error;
    this._transport = null;
    this._transportGeneration++;
    this._clearSyncTimer();
    this._rejectPending(error);
    this._rejectPreSyncQueue(error);
    this._disposeTransport(transport);
    return error;
  }

  private _rejectPending(error: Error): void {
    for (const [, pending] of this._pending) {
      pending.cleanup();
      pending.reject(error);
    }
    this._pending.clear();
  }

  private _rejectPendingRequest(id: string, error: unknown): void {
    const pending = this._pending.get(id);
    /* v8 ignore next -- private helper may be called redundantly during send-failure cleanup */
    if (!pending) return;
    this._pending.delete(id);
    pending.cleanup();
    pending.reject(error);
  }

  private _validateInputName(name: string): void {
    // Validate the input name before checking transport state so that typos
    // surface as a declaration error even when the proxy is disconnected or
    // disposed — otherwise diagnosing client-side bugs on a stale proxy is
    // harder (see README "Error handling").
    if (!this._inputs.has(name)) {
      throw createCodedError(
        "WC_BINDABLE_UNDECLARED_INPUT",
        `RemoteCoreProxy: input "${name}" is not declared in wcBindable.inputs`,
      );
    }
  }

  private _requireTransport(): ClientTransport {
    if (this._disposedError) {
      throw this._disposedError;
    }
    if (!this._transport) {
      /* v8 ignore next -- reaching transport=null without a recorded connection error requires mutating private state */
      throw this._connectionError ?? createTerminalFailureError("Transport closed");
    }
    return this._transport;
  }

  private _disposeTransport(transport: ClientTransport | null): void {
    /* v8 ignore next -- dispose() is optional on the transport contract */
    if (!transport?.dispose) return;
    transport.dispose();
  }

  /**
   * Compare the producer's declaration fingerprint to the local one.
   *
   * Returns `true` when the consumer MUST treat the sync response as
   * terminal and stop processing it (the `protocol` axis differs — see
   * SPEC-extensions.md § Declaration fingerprint, "protocol differs"
   * bullet, and vector 35 in CONFORMANCE.md). Returns `false` for the
   * other cases: equal fingerprints, and non-`protocol` mismatches
   * (warn-and-continue per the same section). The caller has already checked
   * that the fingerprint is there and well-formed.
   */
  private _compareDeclarationFingerprint(remote: DeclarationFingerprint): boolean {
    if (declarationFingerprintsEqual(remote, this._localFingerprint)) return false;
    const localProtocol = this._localFingerprint.protocol;
    const remoteProtocol = remote.protocol;
    if (localProtocol !== remoteProtocol) {
      // `protocol` axis disagrees. This is a breaking-compatibility
      // boundary per SPEC.md § Versioning — continuing past it would let
      // a v1 consumer process v2-shaped envelopes (the silent-corruption
      // scenario SPEC-extensions.md § Wire format versioning item 4
      // exists to prevent). MUST terminal regardless of strict-mode opt-in.
      const triggerError = createCodedError(
        "WC_BINDABLE_PROTOCOL_ERROR",
        "RemoteCoreProxy: declaration protocol identifier mismatch between client and server " +
          `(local=${describePeerValue(localProtocol)}, remote=${describePeerValue(remoteProtocol)}). Continuing past this would let ` +
          "the consumer silently process envelopes of a different wire-protocol version. " +
          "Update one side so both declarations advertise the same `protocol` identifier.",
      );
      this._terminate(triggerError);
      return true;
    }
    if (this._fingerprintMismatchWarned) return false;
    this._fingerprintMismatchWarned = true;
    this._logger.warn(
      "RemoteCoreProxy: declaration fingerprint mismatch between client and server: " +
        `${describeFingerprintDifference(this._localFingerprint, remote)}. ` +
        "The local declaration passed to createRemoteCoreProxy() does not match the " +
        "server-side wcBindable. Check that both sides are on the same package version.",
    );
    return false;
  }

  /**
   * Tear the proxy down because a wire-protocol-level condition forces
   * TerminalFailure (a fingerprint `protocol` mismatch, or no `sync`
   * response within `syncTimeoutMs`). Pending
   * entries reject in caller order with the supplied `triggerError`
   * (carrying the trigger code per SPEC-extensions.md § Error envelope:
   * `WC_BINDABLE_PROTOCOL_ERROR` for a refused `sync` response,
   * `WC_BINDABLE_SYNC_TIMEOUT` for one that did not arrive); subsequent
   * `set` / `setWithAck` / `invoke` calls reject with a
   * `WC_BINDABLE_TERMINAL_FAILURE`-coded error, matching vector 34's
   * terminal-path rule and vector 35's three-way code split.
   *
   * Distinct from `dispose()` (which is consumer-initiated and emits
   * `WC_BINDABLE_DISPOSED`) and from `_handleSendFailure` (which is
   * transport-send-induced and currently leaves room for `reconnect()`
   * to recover). `reconnect()` MAY still recover from this terminal
   * state if the user attaches a transport whose producer advertises the
   * matching `protocol` identifier; the spec's TerminalFailure → PreSync
   * transition is preserved.
   */
  private _terminate(triggerError: Error): void {
    /* v8 ignore next -- dispose() has already torn everything down; nothing more to do */
    if (this._disposedError) return;
    const transport = this._transport;
    const terminalError = createCodedError(
      "WC_BINDABLE_TERMINAL_FAILURE",
      "RemoteCoreProxy: transport in terminal state",
    );
    this._connectionError = terminalError;
    this._transport = null;
    this._transportGeneration++;
    this._clearSyncTimer();
    this._rejectPending(triggerError);
    this._rejectPreSyncQueue(triggerError);
    this._disposeTransport(transport);
  }

  private _attachTransport(transport: ClientTransport): void {
    const generation = ++this._transportGeneration;
    this._transport = transport;
    this._connectionError = null;
    this._fingerprintMismatchWarned = false;
    // Fresh transport → fresh PreSync window. Any set / setWithAck / invoke
    // called between now and the first received `sync` response on this
    // transport is queued onto
    // `_preSyncQueue` (or refused with WC_BINDABLE_PRE_SYNC_QUEUE_FULL when
    // the bound is reached).
    this._isPreSync = true;
    this._syncAnswered = false;
    this._heldUpdates = null;
    // A new transport is a new peer as far as the log budget goes.
    this._peerWarnings.reset();

    transport.onMessage((msg) => {
      // A message from a transport the proxy no longer uses — it was
      // replaced, it failed, or the proxy was disposed — settles nothing
      // and changes nothing. It is dropped, and logged (§ Consumer-side
      // malformed message handling, the late-envelope rows; CONFORMANCE.md
      // vector 27).
      if (generation !== this._transportGeneration) {
        this._peerWarnings.warn(
          this._disposedError
            ? "RemoteCoreProxy: dropped a message that arrived after dispose()"
            : "RemoteCoreProxy: dropped a message from a transport that is no longer in use",
        );
        return;
      }
      this._handleMessage(msg);
    });
    transport.onClose?.(() => {
      /* v8 ignore next -- stale transport callbacks after reconnect are ignored defensively */
      if (generation !== this._transportGeneration) return;
      this._handleClose();
    });

    // Armed before the send: a transport may deliver the `sync` response
    // from inside `send()`, and that response has to find a timer to clear.
    this._armSyncTimer(generation);
    try {
      transport.send({ type: "sync" });
    } catch (err) {
      throw this._handleSendFailure(transport, err);
    }
  }

  /**
   * Start the deadline for the `sync` request this transport is about to
   * carry (SPEC-extensions.md § Message types — client → server →
   * "Consumer-side `sync` response timeout"). Without it a producer that
   * never answers leaves the proxy in PreSync indefinitely, and a call made
   * with `timeoutMs: 0` never settles.
   */
  private _armSyncTimer(generation: number): void {
    this._clearSyncTimer();
    const timeoutMs = this._syncTimeoutMs;
    this._syncTimer = setTimeout(() => {
      this._syncTimer = null;
      /* v8 ignore next -- every path that drops or replaces the transport clears this timer first */
      if (generation !== this._transportGeneration) return;
      // A code of its own: unlike a refused response, a missing one may
      // arrive on the next connection (SPEC-extensions.md § Retry guidance).
      this._terminate(createCodedError(
        "WC_BINDABLE_SYNC_TIMEOUT",
        `RemoteCoreProxy: the producer did not answer the sync request within syncTimeoutMs=${timeoutMs}ms`,
      ));
    }, timeoutMs);
  }

  private _clearSyncTimer(): void {
    if (this._syncTimer === null) return;
    clearTimeout(this._syncTimer);
    this._syncTimer = null;
  }

  /**
   * Dispatch the per-property event that tells `bind()` about `value`.
   * A transition to `undefined` is recorded out of band, because the event's
   * `detail` would read `null` (see {@link UNDEFINED_EVENTS}).
   */
  private _dispatchValue(eventName: string, value: unknown): void {
    const event = new CustomEvent(eventName, { detail: value });
    if (value === undefined) UNDEFINED_EVENTS.add(event);
    this.dispatchEvent(event);
  }

  private _handleMessage(msg: ServerMessage): void {
    // A message that arrives after dispose() settles nothing: every call
    // was rejected by dispose(). It is dropped, and logged (§ AckOptions,
    // late envelopes; CONFORMANCE.md vector 27).
    if (this._disposedError) {
      this._peerWarnings.warn("RemoteCoreProxy: dropped a message that arrived after dispose()");
      return;
    }
    try {
      this._dispatch(msg);
    } catch (error) {
      // Nothing a peer sends, and nothing a transport hands over, may throw
      // out of this handler. The paths below are written not to throw; this
      // is the guard for the one that was missed.
      this._logger.error("RemoteCoreProxy: an inbound message could not be handled:", error);
      // If it was the `sync` response, its deadline is already cancelled and
      // the queue has not drained: nothing would ever settle the queued
      // calls. End the channel, as for a malformed `sync`.
      if (this._isPreSync && this._syncAnswered) {
        this._terminate(createCodedError(
          "WC_BINDABLE_PROTOCOL_ERROR",
          "RemoteCoreProxy: the sync response could not be processed",
        ));
      }
    }
  }

  /** `held`: `msg` is an `update` taken out of `_heldUpdates`, whose turn has come. */
  private _dispatch(msg: ServerMessage, held = false): void {
    // A transport is trusted to hand over objects; one that does not is not
    // allowed to throw out of this handler.
    if (typeof msg !== "object" || msg === null) {
      this._peerWarnings.warn("RemoteCoreProxy: ignored an inbound message that is not an object");
      return;
    }
    // Each field is read once and only its copy is used from then on. JSON
    // gives plain data, but a transport may hand over a live object, and a
    // second read of one can answer differently from the read that was checked.
    const envelope = msg as unknown as Record<string, unknown>;
    const type = envelope.type;
    switch (type) {
      case "sync": {
        // A second response on the same transport answers no request. It is
        // dropped whole: reprocessing it would re-fire an initial-sync event
        // for every property and replace a cache the consumer already
        // committed (CONFORMANCE.md vector 47). Set before anything is
        // dispatched, so a response delivered from inside a `bind()`
        // callback is dropped as well.
        if (this._syncAnswered) {
          this._peerWarnings.warn(
            "RemoteCoreProxy: dropped a sync response: the sync request on this transport has already been answered",
          );
          return;
        }
        this._syncAnswered = true;
        // The awaited response is here, whatever it turns out to say.
        this._clearSyncTimer();
        // A malformed `sync` ends the channel (§ Consumer-side malformed
        // message handling; CONFORMANCE.md vector 23). Waiting for a better
        // one never converges: only the producer can send another, and it has
        // already answered. Checked before anything reads the envelope, so a
        // missing `values` cannot throw out of this handler with the sync
        // deadline already cancelled.
        const sync = {
          type: "sync",
          values: envelope.values,
          undefinedProperties: envelope.undefinedProperties,
          getterFailures: envelope.getterFailures,
          capabilities: envelope.capabilities,
          declarationFingerprint: envelope.declarationFingerprint,
        } as Extract<ServerMessage, { type: "sync" }>;
        const malformed = describeMalformedSync(sync);
        if (malformed !== null) {
          this._logger.error(`RemoteCoreProxy: malformed sync response (${malformed}); closing the channel`);
          this._terminate(createCodedError(
            "WC_BINDABLE_PROTOCOL_ERROR",
            `RemoteCoreProxy: the producer sent a malformed sync response: ${malformed}`,
          ));
          return;
        }
        // Compare the declaration fingerprint **before** any other sync
        // processing. A `protocol` axis disagreement is a breaking-
        // compatibility boundary (SPEC.md § Versioning) and the spec
        // requires pending entries to drain with the TRIGGER code
        // `WC_BINDABLE_PROTOCOL_ERROR` (CONFORMANCE.md vector 35). Value
        // processing is skipped entirely on termination.
        if (this._compareDeclarationFingerprint(sync.declarationFingerprint)) {
          return;
        }
        const getterFailures = new Set(sync.getterFailures ?? []);
        const undefinedProperties = new Set(sync.undefinedProperties ?? []);
        // A bind() callback can dispose the proxy while the response is
        // processed, and its transport can end then (SPEC-extensions.md
        // § Remote proxy lifecycle, SyncProcessing). Either takes the proxy
        // out of SyncProcessing, and the rest of the processing stops: no
        // further event is dispatched, the cache is not written, and the
        // queue is not replayed.
        const generation = this._transportGeneration;
        const leftSyncProcessing = () => generation !== this._transportGeneration;
        // An `update` delivered from here on — a transport may deliver one
        // synchronously, from code a `bind()` callback runs — was sent after
        // the snapshot, and is newer than the value the snapshot carries. It
        // waits until the snapshot has been applied.
        this._heldUpdates = [];
        // SPEC-extensions.md § getterFailures semantics: the producer could not
        // read (or could not transmit) these values. The cache keeps whatever it
        // had, and the consumer MUST say so.
        for (const name of getterFailures) {
          this._peerWarnings.warn(
            `RemoteCoreProxy: the producer could not read or transmit property ${describePeerValue(name)} during sync; keeping the last known value`,
          );
        }
        // Populate cache and dispatch events for each initial value.
        for (const [name, value] of Object.entries(sync.values)) {
          if (leftSyncProcessing()) return;
          const eventName = this._eventsByName.get(name);
          if (!eventName) {
            this._peerWarnings.warn(`RemoteCoreProxy: ignored sync value for undeclared property ${describePeerValue(name)}`);
            continue;
          }
          // An entry is checked as an `update` value is, nesting limit
          // included. One that fails is treated as that property's update
          // would be: dropped with a warning, the cache left alone.
          const reason = describeNonJsonValue(value, "value", this._maxDepth);
          if (reason !== null) {
            this._peerWarnings.warn(
              `RemoteCoreProxy: ignored sync value for ${describePeerValue(name)}: not a JsonValue this proxy accepts (${reason}); keeping the last known value`,
            );
            continue;
          }

          this._values[name] = value;
          this._dispatchValue(eventName, value);
        }
        // Emit explicit `undefined` events for properties the server marked
        // as currently undefined. Every listed name is notified on every
        // sync, whatever the cache held: a sync delivers the current state,
        // not a delta, and the proxy does not suppress an unchanged value on
        // the consumer's behalf (§ Cache validity across transport lifecycle
        // → "Re-sync re-notification").
        for (const name of undefinedProperties) {
          if (leftSyncProcessing()) return;
          const eventName = this._eventsByName.get(name);
          if (!eventName) {
            this._peerWarnings.warn(`RemoteCoreProxy: ignored sync undefinedProperties entry for undeclared property ${describePeerValue(name)}`);
            continue;
          }
          this._values[name] = undefined;
          this._dispatchValue(eventName, undefined);
        }
        if (leftSyncProcessing()) return;
        // The producer accounts for every property it has: in `values`, in
        // `undefinedProperties` or in `getterFailures` (the wire baseline
        // requires both lists' capabilities). A cached name in none of them
        // is one the producer no longer has. Its entry is removed, so the
        // name reads `undefined` and is no longer `in` the proxy, and no
        // event is dispatched: an `undefined` event here could not be told
        // apart from a real transition (§ Cache validity across transport
        // lifecycle, the diff rule; CONFORMANCE.md vector 29).
        for (const name of this._eventsByName.keys()) {
          if (!Object.prototype.hasOwnProperty.call(this._values, name)) continue;
          if (Object.prototype.hasOwnProperty.call(sync.values, name)) continue;
          if (undefinedProperties.has(name) || getterFailures.has(name)) continue;
          delete this._values[name];
        }
        // The updates that arrived meanwhile, in arrival order, and before
        // the replay: an update the replay causes is newer still. One that
        // arrives while these are applied, from a `bind()` callback, joins the
        // end of the list: applied at once, it would overtake the ones still
        // waiting, and an older value would be the last one written.
        const heldUpdates = this._heldUpdates;
        for (let update = heldUpdates.shift(); update !== undefined; update = heldUpdates.shift()) {
          this._dispatch(update as unknown as ServerMessage, true);
          if (leftSyncProcessing()) return;
        }
        this._heldUpdates = null;
        // Replay any pre-sync queued setWithAck / invoke in caller order
        // AFTER initial-sync events have dispatched. Doing this here (as
        // opposed to before value processing) preserves the spec's
        // ordering invariant: callers see initial-sync `onUpdate`
        // callbacks before any post-handshake `set` / `invoke` settles.
        this._drainPreSyncQueue();
        break;
      }
      case "update": {
        // An `update` that arrives before the `sync` response is dropped,
        // without a log entry: it is not an error. A producer forwards a
        // change that happens before it reads the `sync` request, and on an
        // ordered channel that `update` lands first. The snapshot is built
        // afterwards, so it already carries the value. Applying the update
        // would make the property present before the sync response and
        // deliver the initial state twice (CONFORMANCE.md vector 47); after a
        // reconnect it would change the cache before the new snapshot does.
        if (!this._syncAnswered) break;
        if (this._heldUpdates !== null && !held) {
          this._heldUpdates.push(envelope);
          break;
        }
        // Update local cache by property name, then dispatch a per-property
        // event so local bind() picks it up. The proxy uses synthetic event
        // names (see createRemoteCoreProxy) to avoid collisions when multiple
        // properties share an event name on the Core side.
        //
        // A malformed `update` is dropped with a warning that names the field
        // at fault; the cache and the channel are left alone (§ Consumer-side
        // malformed message handling; CONFORMANCE.md vector 32).
        const name = envelope.name;
        if (typeof name !== "string") {
          this._peerWarnings.warn("RemoteCoreProxy: dropped an update whose `name` is not a string");
          break;
        }
        const eventName = this._eventsByName.get(name);
        if (!eventName) {
          this._peerWarnings.warn(`RemoteCoreProxy: ignored update for undeclared property ${describePeerValue(name)}`);
          break;
        }

        // Whether the update carries a value is decided by the key, not by
        // reading it: an absent `value` key is a transition to `undefined`
        // (§ Update envelope value field; CONFORMANCE.md vector 25).
        const value = Object.prototype.hasOwnProperty.call(envelope, "value") ? envelope.value : undefined;
        if (value !== undefined) {
          // The nesting limit applies to what is received as it does to what
          // is sent: a value nested deeper than the application can
          // serialize or clone is not handed to it.
          const reason = describeNonJsonValue(value, "value", this._maxDepth);
          if (reason !== null) {
            this._peerWarnings.warn(
              `RemoteCoreProxy: dropped update for ${describePeerValue(name)}: \`value\` is not a JsonValue (${reason})`,
            );
            break;
          }
        }

        this._values[name] = value;
        this._dispatchValue(eventName, value);
        break;
      }
      case "return": {
        const id = envelope.id;
        const pending = typeof id === "string" ? this._pending.get(id) : undefined;
        if (typeof id !== "string" || !pending) {
          this._peerWarnings.warn(`RemoteCoreProxy: received return for unknown request id ${describePeerValue(id)}`);
          break;
        }
        this._pending.delete(id);
        pending.cleanup();

        // Same key-presence rule as `update`: an absent `value` key is a
        // return of `undefined` (§ Return envelope value field).
        const value = Object.prototype.hasOwnProperty.call(envelope, "value") ? envelope.value : undefined;
        if (value !== undefined) {
          // A `return` whose value is not a JsonValue is malformed, whichever
          // call it answers. It settles this one entry and nothing else: the
          // channel stays usable (§ Consumer-side malformed message handling;
          // CONFORMANCE.md vector 24). The nesting limit counts as for an
          // `update`.
          const reason = describeNonJsonValue(value, "value", this._maxDepth);
          if (reason !== null) {
            this._peerWarnings.warn(
              `RemoteCoreProxy: malformed return for request id ${describePeerValue(id)}: \`value\` is not a JsonValue (${reason}); rejecting the call`,
            );
            pending.reject(createCodedError(
              "WC_BINDABLE_PROTOCOL_ERROR",
              `RemoteCoreProxy: the producer answered with a malformed return: \`value\` is not a JsonValue (${reason})`,
            ));
            break;
          }
          if (pending.kind === "set-ack") {
            this._peerWarnings.warn(
              `RemoteCoreProxy: received return payload for setWithAck request id ${describePeerValue(id)}; ignoring unexpected value`,
            );
          }
        }
        pending.resolve(pending.kind === "set-ack" ? undefined : value);
        break;
      }
      case "throw": {
        const id = envelope.id;
        const pending = typeof id === "string" ? this._pending.get(id) : undefined;
        if (typeof id !== "string" || !pending) {
          this._peerWarnings.warn(`RemoteCoreProxy: received throw for unknown request id ${describePeerValue(id)}`);
          break;
        }
        this._pending.delete(id);
        pending.cleanup();

        // A `throw` whose `error` is not an object with a string `name` and
        // `message` is malformed. Like a malformed `return` it settles this
        // one entry, with an error built here, and leaves the channel alone
        // (§ Consumer-side malformed message handling; CONFORMANCE.md
        // vector 24). The payload goes to the log, not to the caller.
        const inbound: unknown = envelope.error;
        const problem = describeMalformedThrownError(inbound);
        if (problem !== null) {
          this._peerWarnings.warn(
            `RemoteCoreProxy: malformed throw for request id ${describePeerValue(id)}: ${problem}; rejecting the call`,
            // The payload itself, as structured data for the log and not for the caller.
            inbound,
          );
          pending.reject(createMalformedThrowError(problem, inbound));
          break;
        }
        // A `cause` that is not a JsonValue is dropped, with a warning, and
        // the rest of the error is surfaced (§ Consumer-side malformed message
        // handling, the `error.cause` row).
        let serialized = inbound as RemoteSerializedError;
        if (serialized.cause !== undefined) {
          const reason = describeNonJsonValue(serialized.cause, "error.cause", this._maxDepth);
          if (reason !== null) {
            this._peerWarnings.warn(
              `RemoteCoreProxy: dropped the \`cause\` of the throw for request id ${describePeerValue(id)}: not a JsonValue (${reason})`,
            );
            serialized = withoutCause(serialized);
          }
        }
        pending.reject(reviveThrownError(serialized));
        break;
      }
      default: {
        // § Consumer-side malformed message handling: an envelope whose
        // `type` this revision does not know is dropped with a warning. A
        // later revision may add one, so the channel stays open.
        this._peerWarnings.warn(`RemoteCoreProxy: ignored an inbound message of unknown type ${describePeerValue(type)}`);
      }
    }
  }

  // The four members below are what the Proxy handler of
  // `createRemoteCoreProxy` needs from the instance it wraps. They are not
  // part of the API: `@internal` keeps them out of the emitted `.d.ts`
  // (`stripInternal`), and scripts/check-api.mjs fails if one comes back.

  /** @internal */
  _hasDeclaredProperty(name: string): boolean {
    return this._eventsByName.has(name);
  }

  /** @internal */
  _hasCachedValue(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this._values, name);
  }

  /** @internal */
  _isDeclaredInput(name: string): boolean {
    return this._inputs.has(name);
  }

  /** @internal */
  _getCachedValue(name: string): unknown {
    return this._values[name];
  }
}

// Proxy handler for property access on cached values.
// Native EventTarget methods (addEventListener, dispatchEvent, etc.) must
// be bound to the real target, not the Proxy — browsers throw "Illegal
// invocation" when native methods are called with a Proxy as `this`.
const handler: ProxyHandler<RemoteCoreProxy> = {
  // Make `in` reflect what bind()'s initial sync can actually read: a
  // declared property is reported as present only when a value has been
  // cached (i.e. the server has synced or pushed an update for it). Without
  // this trap, `"value" in proxy` would fall through to the underlying
  // RemoteCoreProxy class and return false even for declared properties.
  has(target, prop) {
    if (typeof prop === "string" && target._hasCachedValue(prop)) {
      return true;
    }
    return Reflect.has(target, prop);
  },
  get(target, prop) {
    if (typeof prop === "string" && target._hasDeclaredProperty(prop)) {
      return target._getCachedValue(prop);
    }

    // Hide proxy internals like _values and _pending from external reads so
    // consumers only observe the declared remote surface.
    if (typeof prop === "string" && prop.startsWith("_")) {
      return undefined;
    }

    if (prop in target || typeof prop === "symbol") {
      const value = Reflect.get(target, prop, target);
      if (typeof value === "function" && prop !== "constructor") {
        return value.bind(target);
      }
      return value;
    }
    return target._getCachedValue(prop as string);
  },
  set(target, prop, value) {
    if (typeof prop === "string" && target._isDeclaredInput(prop)) {
      target.set(prop, value);
      return true;
    }

    if (typeof prop === "string" && prop.startsWith("_")) {
      throw new Error(`RemoteCoreProxy: cannot assign to internal property "${prop}"`);
    }

    if (typeof prop === "string" && target._hasDeclaredProperty(prop)) {
      throw new Error(`RemoteCoreProxy: declared property "${prop}" is read-only; only wcBindable.inputs are assignable`);
    }

    if (typeof prop === "symbol" || prop in target) {
      return Reflect.set(target, prop, value, target);
    }

    throw new Error(`RemoteCoreProxy: cannot assign to undeclared property "${prop}"`);
  },
};

/** Synthetic event-name prefix used by proxy declarations. */
const PROXY_EVENT_PREFIX = "@wc-bindable/remote:";

// Names that, if used anywhere in the declared remote surface, would be
// shadowed by the real target before the Proxy can route them to cached
// properties, input setters, or command helpers.
const RESERVED_PROXY_MEMBER_NAMES: ReadonlySet<string> = (() => {
  const names = new Set<string>(["constructor"]);
  let proto: object | null = RemoteCoreProxy.prototype;
  while (proto && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor" || name.startsWith("_")) continue;
      names.add(name);
    }
    proto = Object.getPrototypeOf(proto);
  }
  return names;
})();

/**
 * Reject a declaration that uses a reserved name. Called by the constructor,
 * so that it holds for every way a proxy is made: through
 * `createRemoteCoreProxy()` and through `new RemoteCoreProxy()`.
 */
function assertNoReservedNames(declaration: WcBindableDeclaration): void {
  // Two separate reasons a declared name must be rejected here — both are
  // reserved-name rejections and carry `WC_BINDABLE_RESERVED_NAME`
  // (SPEC-extensions.md § Reserved names; CONFORMANCE.md vectors 15 and 20):
  //   1. RESERVED_PROXY_MEMBER_NAMES — shadowed by the Proxy target, would
  //      break bind()/isWcBindable() / input / command routing locally.
  //   2. isReservedRemoteName — the wire validator drops messages carrying
  //      these names (see messageValidation.ts). Allowing them at
  //      construction would turn the property/command into a runtime black
  //      hole where all traffic is silently discarded. Fail fast instead.
  for (const p of declaration.properties) {
    if (RESERVED_PROXY_MEMBER_NAMES.has(p.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: property name "${p.name}" collides with a reserved EventTarget/proxy member and would break bind()/isWcBindable()`,
      );
    }
    if (isReservedRemoteName(p.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: property name "${p.name}" is reserved on the wire protocol and its sync/update messages would be dropped`,
      );
    }
  }

  for (const input of declaration.inputs ?? []) {
    if (RESERVED_PROXY_MEMBER_NAMES.has(input.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: input name "${input.name}" collides with a reserved EventTarget/proxy member and would break proxy input access`,
      );
    }
    if (isReservedRemoteName(input.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: input name "${input.name}" is reserved on the wire protocol and its set messages would be dropped`,
      );
    }
  }

  for (const command of declaration.commands ?? []) {
    if (RESERVED_PROXY_MEMBER_NAMES.has(command.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: command name "${command.name}" collides with a reserved EventTarget/proxy member and would break proxy command access`,
      );
    }
    if (isReservedRemoteName(command.name)) {
      throw createCodedError(
        "WC_BINDABLE_RESERVED_NAME",
        `RemoteCoreProxy: command name "${command.name}" is reserved on the wire protocol and its cmd messages would be dropped`,
      );
    }
  }
}

/**
 * Create a RemoteCoreProxy with an isolated `constructor.wcBindable`.
 *
 * Each call generates a unique subclass so that `isWcBindable()` and
 * `bind()` read the correct declaration per instance — multiple proxies
 * with different declarations can safely coexist on the same page.
 *
 * The returned object is wrapped in a Proxy so that declared property
 * names (e.g. `proxy.value`, `proxy.loading`) resolve from the internal
 * cache. This is required for `bind()`'s initial value synchronization.
 *
 * The proxy declaration rewrites each property's `event` to a synthetic
 * per-property name. This prevents collisions when the original Core
 * declares multiple properties on the same event (e.g. `value` and
 * `status` both driven by `my-fetch:response` with different getters) —
 * the wire protocol is property-centric, so the proxy must dispatch
 * per-property events internally for local `bind()` to discriminate.
 */
export function createRemoteCoreProxy(
  declaration: WcBindableDeclaration,
  transport: ClientTransport,
  options?: RemoteCoreProxyOptions,
): RemoteCoreProxy {
  // Reserved names are rejected by the constructor (see `assertNoReservedNames`).
  // Create a unique subclass per declaration so that
  // constructor.wcBindable is isolated per proxy instance.
  //
  // Each descriptor carries one `getter`, the same for all of them. It does
  // not extract anything — the producer applied the Core's getter — it only
  // restores an `undefined` that an event's `detail` cannot hold.
  const proxyProperties = declaration.properties.map((p) => ({
    name: p.name,
    event: PROXY_EVENT_PREFIX + p.name,
    getter: readProxyEventValue,
  }));

  const proxyDeclaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    // SPEC.md § Discovery Contract: the proxy reports the `version` of the
    // declaration it was constructed with, not the producer's. It also feeds
    // the local fingerprint, which the producer's is compared against.
    version: declaration.version,
    properties: proxyProperties,
    inputs: declaration.inputs,
    commands: declaration.commands,
  };

  class IsolatedProxy extends RemoteCoreProxy {
    static wcBindable: WcBindableDeclaration = proxyDeclaration;
  }

  const instance = new IsolatedProxy(proxyDeclaration, transport, options);
  return new Proxy(instance, handler);
}
