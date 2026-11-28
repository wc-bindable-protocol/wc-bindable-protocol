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
import { type Logger, resolveLogger } from "./logger.js";
import {
  buildDeclarationFingerprint,
  declarationFingerprintsEqual,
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
   * Soft cap on pending acknowledged requests (`setWithAck` + `invoke`).
   * When a new call would push the pending map past this count, it rejects
   * synchronously with a bounded-capacity error instead of letting the queue
   * grow under network stalls. Defaults to `Infinity` to preserve prior
   * behavior; set this in production to bound memory on untrusted or slow
   * peers.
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
   * provided. Only used when `preSyncBehavior` is `"queue"` (the default).
   */
  maxPreSyncQueue?: number;
  /**
   * **Conformance switch — what a call made before the first `sync`
   * response does.**
   *
   * - `"queue"` (the default; SPEC-extensions.md § Pre-sync call state
   *   machine): `set` / `setWithAck` / `invoke` are held on one queue and
   *   sent in caller order once the `sync` response has been processed. A
   *   `setWithAck` against a producer that turns out not to advertise
   *   `setAck` rejects locally and never reaches the wire. The wait is
   *   bounded by `syncTimeoutMs`, the queue by `maxPreSyncQueue`.
   * - `"eager"` (**non-conformant**, kept for callers that depend on the
   *   pre-0.11 behavior): every call is sent at once, before the `setAck`
   *   capability is known. A `setWithAck` sent this way to a producer that
   *   ends up advertising `setAck: false` rejects with
   *   `WC_BINDABLE_SET_ACK_UNSUPPORTED` when the `sync` response arrives —
   *   after the producer may already have applied it.
   *
   * `"eager"` and this option are scheduled for removal in 1.0. Say which
   * mode you chose in any public API surface that wraps
   * `createRemoteCoreProxy`.
   */
  preSyncBehavior?: "queue" | "eager";
  /**
   * Wall-clock deadline, in milliseconds, for the producer's `sync` response
   * (SPEC-extensions.md § Message types — client → server → "Consumer-side
   * `sync` response timeout"). It is armed every time a transport is
   * attached — at construction and on `reconnect()` — and cleared when the
   * `sync` response arrives.
   *
   * If it elapses first, the proxy treats the silence as a wire-protocol
   * failure: every pending and queued call rejects in caller order with
   * `error.code === "WC_BINDABLE_PROTOCOL_ERROR"`, the proxy enters
   * TerminalFailure (later calls fail with `WC_BINDABLE_TERMINAL_FAILURE`
   * until `reconnect()`), and the transport is disposed.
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
   * Nesting-depth resource limit for the values this proxy SENDS — `set.value`
   * and each `cmd.args[i]` (SPEC-extensions.md § Design invariants,
   * invariant 3 → "Resource limits during validation"). Deeper values risk
   * exceeding `JSON.stringify`'s stack. A deeper value is rejected with
   * `WC_BINDABLE_INVALID_JSON_VALUE` and a message that names the resource
   * limit. Defaults to 256. A positive integer, or `Infinity` to disable.
   */
  maxDepth?: number;
}

function normalizePendingLimit(value: number | undefined): number {
  if (value === undefined) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(value) || value < 1 || !Number.isInteger(value)) {
    throw new Error(
      "RemoteCoreProxy: maxPendingInvocations must be a positive integer or omitted",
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

function createPreSyncQueueFullError(maxPreSyncQueue: number): Error {
  return createCodedError(
    "WC_BINDABLE_PRE_SYNC_QUEUE_FULL",
    `RemoteCoreProxy: pre-sync queue exceeded maxPreSyncQueue=${maxPreSyncQueue}; ` +
      "the in-queue entries are preserved per SPEC-extensions.md MUST. " +
      "Either wait for the sync response to drain the queue, raise maxPreSyncQueue " +
      "on createRemoteCoreProxy(), or stop optimistic-bursting before the handshake.",
  );
}

function createSetAckUnsupportedError(): Error {
  return createCodedError(
    "WC_BINDABLE_SET_ACK_UNSUPPORTED",
    "RemoteCoreProxy: remote server does not support setWithAck(); use set() or upgrade the server",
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
  return JSON.stringify(shown);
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
 * One queued pre-sync call. The proxy uses this between transport attach
 * and the first received `sync` response so that `setWithAck` / `invoke`
 * never reach the wire before the `setAck` capability is known and the
 * fingerprint has been compared. Fire-and-forget `set` shares the queue so
 * the wire order equals the caller's order across all three. See
 * SPEC-extensions.md § Pre-sync call state machine.
 */
type PreSyncQueueEntry = {
  kind: "set-ack" | "invoke" | "set";
  name: string;
  /** Present for `set-ack` and `set` entries: the validated copy made at the call site. */
  value?: unknown;
  /** Present for `invoke` entries. */
  args?: unknown[];
  options: RemoteRequestOptions | undefined;
  timeoutContext: string;
  /** Forwards the post-drain dispatch (or pre-drain rejection) to the
   *  caller's awaited Promise. */
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  /** Tears down per-entry abort / timeout listeners and removes the entry
   *  from `_preSyncQueue` if still present. Idempotent. */
  cleanup: () => void;
};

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
  "WC_BINDABLE_INVALID_ACK_OPTIONS",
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
  private _values: Record<string, unknown> = {};
  private _pending: Map<string, {
    kind: "set-ack" | "invoke";
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
    cleanup: () => void;
  }> = new Map();
  private _cmdId = 0;
  private _connectionError: Error | null = null;
  private _disposedError: Error | null = null;
  private _transportGeneration = 0;
  private _setAckSupported: boolean | null = null;
  private _maxDepth: number;
  private _maxPendingInvocations: number;
  private _maxPreSyncQueue: number;
  private _syncTimeoutMs: number;
  /**
   * The outstanding `sync` request's deadline, or `null` when no `sync`
   * response is awaited (it arrived, or the transport is gone).
   */
  private _syncTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * When `"queue"` (default), pre-sync `set` / `setWithAck` / `invoke`
   * queue per SPEC-extensions.md § Pre-sync call state machine. When
   * `"eager"`, they skip the queue and are sent at once (legacy behavior).
   */
  private _preSyncBehavior: "queue" | "eager";
  private _logger: Logger;
  /**
   * True between transport attach and the first received `sync` response on
   * that transport. Reset to true on every reconnect. While true — and
   * unless `preSyncBehavior` is `"eager"` — `set` / `setWithAck` /
   * `setWithAckOptions` / `invoke` / `invokeWithOptions` queue onto
   * `_preSyncQueue` instead of issuing wire traffic immediately, per
   * SPEC-extensions.md § Pre-sync call state machine.
   */
  private _isPreSync = false;
  /**
   * FIFO queue of pre-sync `set` / `setWithAck` / `invoke` calls waiting for the
   * first `sync` response. Drained in caller order when the response
   * arrives (and replayed with the appropriate disposition per setAck
   * capability). Drained-and-rejected on terminal failure before sync.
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
    this._eventsByName = new Map(declaration.properties.map((prop) => [prop.name, prop.event]));
    this._inputs = new Set((declaration.inputs ?? []).map((input) => input.name));
    this._commands = new Set((declaration.commands ?? []).map((command) => command.name));
    this._maxPendingInvocations = normalizePendingLimit(options.maxPendingInvocations);
    this._maxPreSyncQueue = normalizePreSyncQueueLimit(options.maxPreSyncQueue);
    this._syncTimeoutMs = normalizeSyncTimeoutMs(options.syncTimeoutMs);
    this._maxDepth = normalizeMaxDepth(options.maxDepth, "RemoteCoreProxy");
    // "queue" is the conformant behavior (SPEC-extensions.md § Pre-sync call
    // state machine). Anything other than an explicit "eager" gets it, so a
    // misspelled option cannot silently select the non-conformant path.
    this._preSyncBehavior = options.preSyncBehavior === "eager" ? "eager" : "queue";
    this._logger = resolveLogger(options.logger);
    this._localFingerprint = buildDeclarationFingerprint(declaration);

    this._attachTransport(transport);
  }

  /** Set an input property on the remote Core. */
  set(name: string, value: unknown): void {
    // Check order (shared with setWithAck): name → disposed → terminal → value.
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
    if (this._isPreSync && this._preSyncBehavior === "queue") {
      if (this._preSyncQueue.length >= this._maxPreSyncQueue) {
        throw createPreSyncQueueFullError(this._maxPreSyncQueue);
      }
      this._preSyncQueue.push({
        kind: "set",
        name,
        value: checked.value,
        options: undefined,
        timeoutContext: `set("${name}")`,
        // Nobody awaits a fire-and-forget set, and it holds no listeners.
        resolve: () => {},
        reject: () => {},
        cleanup: () => {},
      });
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
    // Check order (shared with set): name → disposed → terminal → value.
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
    // setAck capability is known only after the first `sync` response.
    // Per SPEC-extensions.md § Pre-sync call state machine MUST, pre-sync
    // `setWithAck` MUST queue instead of fast-rejecting on a capability we
    // have not learned yet. `preSyncBehavior: "eager"` opts out and keeps the
    // legacy optimistic send.
    if (this._isPreSync && this._preSyncBehavior === "queue") {
      return this._enqueuePreSync<void>("set-ack", name, wireValue, undefined, options, context);
    }
    if (this._setAckSupported === false) {
      return Promise.reject(createSetAckUnsupportedError());
    }

    const signal = options.signal;
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal, context));
    }

    return this._createPendingRequest<void>(
      "set-ack",
      options,
      context,
      (id) => {
        this._sendPending(transport, { type: "set", name, value: wireValue, id }, id, context);
      },
    );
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

  /** Invoke a command on the remote Core with explicit wire arguments and lifecycle options. */
  invokeWithOptions(name: string, args: unknown[], options?: RemoteRequestOptions): Promise<unknown>;

  /**
   * @deprecated Scheduled for removal in v1.0. Use the explicit form
   * `invokeWithOptions(name, args, options)` instead.
   *
   * This legacy `invokeWithOptions(name, options, ...args)` overload is kept
   * only so existing 0.x callers do not break. It cannot disambiguate a first
   * wire argument that is itself an array — the runtime branches on
   * `Array.isArray(optionsOrArgs)`, so `invokeWithOptions("save", [1, 2, 3])`
   * is always interpreted as `args = [1, 2, 3]`, never as
   * `options = [1, 2, 3]`. New code must use the explicit form.
   *
   * Migration: pass wire args as a single array and options as the last
   * argument, e.g. `invokeWithOptions("save", [[1, 2, 3]], { timeoutMs: 0 })`.
   */
  invokeWithOptions(name: string, options: RemoteRequestOptions, ...args: unknown[]): Promise<unknown>;

  invokeWithOptions(
    name: string,
    optionsOrArgs: RemoteRequestOptions | unknown[],
    ...argsOrOptions: unknown[]
  ): Promise<unknown> {
    if (Array.isArray(optionsOrArgs)) {
      return this._invoke(name, optionsOrArgs, argsOrOptions[0] as RemoteRequestOptions | undefined);
    }

    return this._invoke(name, argsOrOptions, optionsOrArgs);
  }

  private _invoke(name: string, args: unknown[], options?: RemoteRequestOptions): Promise<unknown> {
    if (!this._commands.has(name)) {
      return Promise.reject(createCodedError(
        "WC_BINDABLE_UNDECLARED_COMMAND",
        `RemoteCoreProxy: command "${name}" is not declared in wcBindable.commands`,
      ));
    }
    if (this._disposedError) {
      return Promise.reject(this._disposedError);
    }
    // Validate-and-copy the arguments; an `undefined` argument cannot be
    // encoded in `cmd.args` and is rejected like any other non-JsonValue.
    // Each argument gets the full depth budget.
    const checked = toJsonArguments(args, this._maxDepth);
    if (!checked.ok) {
      return Promise.reject(createInvalidJsonValueError(`invoke("${name}") args`, args, checked));
    }
    const wireArgs = checked.value as unknown[];
    // Per SPEC-extensions.md § Pre-sync call state machine MUST, pre-sync
    // `invoke` MUST queue alongside `setWithAck` so caller-order FIFO is
    // preserved across mixed traffic. `preSyncBehavior: "eager"` opts out.
    if (this._isPreSync && this._preSyncBehavior === "queue") {
      return this._enqueuePreSync<unknown>("invoke", name, undefined, wireArgs, options, `invoke("${name}")`);
    }
    const transport = this._transport;
    if (!transport) {
      return Promise.reject(this._connectionError ?? createTerminalFailureError("Transport closed"));
    }
    const signal = options?.signal;
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal, `invoke("${name}")`));
    }

    return this._createPendingRequest<unknown>(
      "invoke",
      options,
      `invoke(\"${name}\")`,
      (id) => {
        this._sendPending(transport, { type: "cmd", name, id, args: wireArgs }, id, `invoke("${name}")`);
      },
    );
  }

  private _createPendingRequest<T>(
    kind: "set-ack" | "invoke",
    options: RemoteRequestOptions | undefined,
    timeoutContext: string,
    dispatch: (id: string) => void,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      // Normalize inside the executor so invalid timeoutMs surfaces as an
      // async rejection, matching the rest of this promise-returning API
      // (aborted/disposed/transport-closed all reject, never throw).
      let timeoutMs: number | null;
      try {
        timeoutMs = normalizeTimeoutMs(options);
      } catch (err) {
        reject(err);
        return;
      }
      if (this._pending.size >= this._maxPendingInvocations) {
        reject(createCodedError(
          PENDING_LIMIT_ERROR_CODE,
          `RemoteCoreProxy: pending invocations exceeded maxPendingInvocations=${this._maxPendingInvocations}`,
        ));
        return;
      }
      const signal = options?.signal;
      const id = createCommandId(() => ++this._cmdId);
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
        }
      };
      const onAbort = () => {
        const pending = this._pending.get(id);
        /* v8 ignore next -- cleanup removes the listener before pending can disappear */
        if (!pending) return;
        this._pending.delete(id);
        pending.cleanup();
        pending.reject(createAbortError(signal!, timeoutContext));
      };
      const onTimeout = () => {
        const pending = this._pending.get(id);
        /* v8 ignore next -- timeout is cleared when pending settles before it can fire */
        if (!pending) return;
        this._pending.delete(id);
        pending.cleanup();
        pending.reject(createTimeoutError(timeoutContext, timeoutMs!));
      };

      // The pending map is type-erased (resolve: (v: unknown) => void) so
      // set-ack (T = void) and invoke (T = unknown) can share one table.
      // Wrap to bridge the generic resolve back into the erased slot.
      this._pending.set(id, {
        kind,
        resolve: (v) => resolve(v as T),
        reject,
        cleanup,
      });

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      if (timeoutMs !== null) {
        timeoutHandle = setTimeout(onTimeout, timeoutMs);
      }

      dispatch(id);
    });
  }

  /**
   * Queue a pre-sync `setWithAck` / `invoke` call. The promise stays
   * pending until the first `sync` response arrives and `_drainPreSyncQueue`
   * either dispatches the wire message or rejects with
   * `WC_BINDABLE_SET_ACK_UNSUPPORTED`. Per-entry abort / timeout listeners
   * are installed while queued so the call settles even if `sync` never
   * arrives.
   *
   * Bounded by `_maxPreSyncQueue`: when the queue is at capacity, the new
   * call rejects with `WC_BINDABLE_PRE_SYNC_QUEUE_FULL` (the in-queue
   * entries MUST NOT be evicted, per SPEC-extensions.md § Pre-sync call
   * state machine → "Pre-sync queue depth bound (MUST)").
   */
  private _enqueuePreSync<T>(
    kind: "set-ack" | "invoke",
    name: string,
    value: unknown | undefined,
    args: unknown[] | undefined,
    options: RemoteRequestOptions | undefined,
    timeoutContext: string,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this._preSyncQueue.length >= this._maxPreSyncQueue) {
        reject(createPreSyncQueueFullError(this._maxPreSyncQueue));
        return;
      }
      // Validate timeoutMs at the call site so an invalid value surfaces as
      // an async rejection rather than being silently held until drain.
      let timeoutMs: number | null;
      try {
        timeoutMs = normalizeTimeoutMs(options);
      } catch (err) {
        reject(err);
        return;
      }
      const signal = options?.signal;
      if (signal?.aborted) {
        reject(createAbortError(signal, timeoutContext));
        return;
      }

      let entry: PreSyncQueueEntry;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        const idx = this._preSyncQueue.indexOf(entry);
        if (idx >= 0) this._preSyncQueue.splice(idx, 1);
      };
      const onAbort = () => {
        cleanup();
        /* v8 ignore next -- abort handler only fires while still queued; signal is non-null on this code path */
        reject(createAbortError(signal!, timeoutContext));
      };
      const onTimeout = () => {
        cleanup();
        reject(createTimeoutError(timeoutContext, timeoutMs!));
      };

      entry = {
        kind,
        name,
        value,
        args,
        options,
        timeoutContext,
        resolve: resolve as (v: unknown) => void,
        reject,
        cleanup,
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      if (timeoutMs !== null) {
        timeoutHandle = setTimeout(onTimeout, timeoutMs);
      }

      this._preSyncQueue.push(entry);
    });
  }

  /**
   * Replay the pre-sync queue in caller order once the first `sync`
   * response has been received and processed. For each entry:
   *
   * - `set-ack` against a producer that did NOT advertise `capabilities.setAck`
   *   rejects with `WC_BINDABLE_SET_ACK_UNSUPPORTED`; no wire message is sent.
   * - `set-ack` against a `setAck: true` producer is dispatched as an
   *   id-bearing `set` and the entry's promise resolves on the matching
   *   `return` / rejects on `throw`, timeout, abort, or transport
   *   terminal — same lifecycle as a post-sync `setWithAck`.
   * - `invoke` is dispatched as a `cmd` regardless of `setAck` (its
   *   semantics do not depend on the capability).
   * - a fire-and-forget `set` is sent as an id-less `set`, also regardless
   *   of `setAck`.
   *
   * Per-caller FIFO is preserved across mixed `set` + `set-ack` + `invoke` traffic.
   * After this method returns the proxy is in steady-state and new calls
   * skip the queue path entirely.
   */
  private _drainPreSyncQueue(): void {
    const queue = this._preSyncQueue;
    this._preSyncQueue = [];
    this._isPreSync = false;
    const setAckSupported = this._setAckSupported === true;
    for (const entry of queue) {
      // Tear down the pre-sync abort / timeout listeners — `_createPendingRequest`
      // will install its own for the post-drain pending entry.
      entry.cleanup();
      if (entry.kind === "set") {
        this._sendDrainedSet(entry);
        continue;
      }
      if (entry.kind === "set-ack" && !setAckSupported) {
        entry.reject(createSetAckUnsupportedError());
        continue;
      }
      this._dispatchDrainedEntry(entry);
    }
  }

  /**
   * Send a queued fire-and-forget `set`. There is no caller to report to:
   * if an earlier entry's send already took the transport down, the set is
   * dropped — the at-most-once outcome `set()` always had.
   */
  private _sendDrainedSet(entry: PreSyncQueueEntry): void {
    const transport = this._transport;
    if (!transport) return;
    const message: ClientMessage = { type: "set", name: entry.name, value: entry.value };
    try {
      transport.send(message);
    } catch (err) {
      if (!canSerializeClientMessage(message)) {
        this._logger.warn(
          `RemoteCoreProxy: dropped queued ${entry.timeoutContext}: the value could not be serialized in this runtime (resource limit)`,
        );
        return;
      }
      this._handleSendFailure(transport, err);
    }
  }

  /**
   * Allocate a pending-table id for a queue entry that has cleared the
   * sync-time admission rules, send the wire message, and forward its
   * settlement to the entry's original `resolve` / `reject`.
   */
  private _dispatchDrainedEntry(entry: PreSyncQueueEntry): void {
    const transport = this._transport;
    if (!transport) {
      // Transport torn down between sync arrival and drain — defensive
      // fallback. The standard terminal paths drain the queue with the
      // terminal error before this branch can fire under normal flow.
      /* v8 ignore next 2 */
      entry.reject(this._connectionError ?? this._disposedError ?? createTerminalFailureError("Transport closed"));
      return;
    }
    // Queue entries hold the validated copy made at the call site, so a
    // caller mutating its own value while queued cannot reach the wire.
    const dispatcher = (id: string) => {
      const message: ClientMessage = entry.kind === "invoke"
        ? { type: "cmd", name: entry.name, id, args: entry.args ?? [] }
        : { type: "set", name: entry.name, value: entry.value, id };
      this._sendPending(transport, message, id, entry.timeoutContext);
    };
    const pending = this._createPendingRequest<unknown>(
      entry.kind === "invoke" ? "invoke" : "set-ack",
      entry.options,
      entry.timeoutContext,
      dispatcher,
    );
    pending.then(entry.resolve, entry.reject);
  }

  /**
   * Drain the pre-sync queue with a terminal error — called from every
   * terminal / close path so a queued `setWithAck` / `invoke` whose drain
   * will never run does not leak its caller's awaited Promise.
   */
  private _rejectPreSyncQueue(error: Error): void {
    if (this._preSyncQueue.length === 0) {
      this._isPreSync = false;
      return;
    }
    const queue = this._preSyncQueue;
    this._preSyncQueue = [];
    this._isPreSync = false;
    for (const entry of queue) {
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
   * other cases: equal fingerprints, legacy fingerprint absent, legacy
   * fingerprint missing the `protocol` field, and non-`protocol`
   * mismatches (warn-and-continue per the same section).
   */
  private _compareDeclarationFingerprint(
    remote: DeclarationFingerprint | undefined,
  ): boolean {
    if (remote === undefined) return false;
    if (declarationFingerprintsEqual(remote, this._localFingerprint)) return false;
    const localProtocol = this._localFingerprint.protocol;
    const remoteProtocol = remote.protocol;
    if (
      typeof localProtocol === "string" &&
      typeof remoteProtocol === "string" &&
      localProtocol !== remoteProtocol
    ) {
      // `protocol` axis disagrees. This is a breaking-compatibility
      // boundary per SPEC.md § Versioning — continuing past it would let
      // a v1 consumer process v2-shaped envelopes (the silent-corruption
      // scenario SPEC-extensions.md § Wire format versioning item 4
      // exists to prevent). MUST terminal regardless of strict-mode opt-in.
      const triggerError = createCodedError(
        "WC_BINDABLE_PROTOCOL_ERROR",
        "RemoteCoreProxy: declaration protocol identifier mismatch between client and server " +
          `(local="${localProtocol}", remote="${remoteProtocol}"). Continuing past this would let ` +
          "the consumer silently process envelopes of a different wire-protocol version. " +
          "Update one side so both declarations advertise the same `protocol` identifier.",
      );
      this._terminate(triggerError);
      return true;
    }
    if (this._fingerprintMismatchWarned) return false;
    this._fingerprintMismatchWarned = true;
    this._logger.warn(
      "RemoteCoreProxy: declaration fingerprint mismatch between client and server. " +
        "The local declaration passed to createRemoteCoreProxy() does not match the " +
        "server-side wcBindable. Check that both sides are on the same package version. " +
        `Local=${JSON.stringify(this._localFingerprint)} Remote=${JSON.stringify(remote)}`,
    );
    return false;
  }

  /**
   * Tear the proxy down because a wire-protocol-level condition forces
   * TerminalFailure (a fingerprint `protocol` mismatch, or no `sync`
   * response within `syncTimeoutMs`). Pending
   * entries reject in caller order with the supplied `triggerError`
   * (carrying the trigger code per SPEC-extensions.md § Error envelope —
   * e.g. `WC_BINDABLE_PROTOCOL_ERROR`); subsequent `set` / `setWithAck` /
   * `invoke` calls reject with a `WC_BINDABLE_TERMINAL_FAILURE`-coded
   * error, matching vector 34's terminal-path rule and vector 35's
   * three-way code split.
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

  private _rejectUnsupportedSetAckPending(): void {
    const error = createSetAckUnsupportedError();

    for (const [id, pending] of this._pending) {
      if (pending.kind !== "set-ack") continue;
      this._pending.delete(id);
      pending.cleanup();
      pending.reject(error);
    }
  }

  private _attachTransport(transport: ClientTransport): void {
    const generation = ++this._transportGeneration;
    this._transport = transport;
    this._connectionError = null;
    this._setAckSupported = null;
    this._fingerprintMismatchWarned = false;
    // Fresh transport → fresh PreSync window. Unless the proxy is in
    // "eager" mode, any set / setWithAck / invoke called between now and
    // the first received `sync` response on this transport is queued onto
    // `_preSyncQueue` (or refused with WC_BINDABLE_PRE_SYNC_QUEUE_FULL when
    // the bound is reached).
    this._isPreSync = true;

    transport.onMessage((msg) => {
      /* v8 ignore next -- stale transport callbacks after reconnect are ignored defensively */
      if (generation !== this._transportGeneration) return;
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
      this._terminate(createCodedError(
        "WC_BINDABLE_PROTOCOL_ERROR",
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
    /* v8 ignore next -- late messages after dispose are intentionally ignored */
    if (this._disposedError) return;
    // A transport is trusted to hand over objects; one that does not is not
    // allowed to throw out of this handler.
    if (typeof msg !== "object" || msg === null) {
      this._logger.warn("RemoteCoreProxy: ignored an inbound message that is not an object");
      return;
    }
    switch (msg.type) {
      case "sync": {
        // The awaited response is here, whatever it turns out to say.
        this._clearSyncTimer();
        // A malformed `sync` ends the channel (§ Consumer-side malformed
        // message handling; CONFORMANCE.md vector 23). Waiting for a better
        // one never converges: only the producer can send another, and it has
        // already answered. Checked before anything reads the envelope, so a
        // missing `values` cannot throw out of this handler with the sync
        // deadline already cancelled.
        const malformed = describeMalformedSync(msg);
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
        // `WC_BINDABLE_PROTOCOL_ERROR` (CONFORMANCE.md vector 35). If we
        // ran the setAck-capability check first, pre-sync `setWithAck`
        // entries that landed in `_pending` under the legacy `"eager"`
        // path would already have rejected with
        // `WC_BINDABLE_SET_ACK_UNSUPPORTED` by the time `_terminate`
        // tried to drain them, masking the wire-protocol disagreement
        // with a capability-mismatch error. Protocol mismatch takes
        // precedence — capability and value processing are skipped
        // entirely on termination.
        if (this._compareDeclarationFingerprint(msg.declarationFingerprint)) {
          return;
        }
        this._setAckSupported = msg.capabilities?.setAck === true;
        if (!this._setAckSupported) {
          this._rejectUnsupportedSetAckPending();
        }
        const getterFailures = new Set(msg.getterFailures ?? []);
        const undefinedProperties = new Set(msg.undefinedProperties ?? []);
        // SPEC-extensions.md § getterFailures semantics: the producer could not
        // read (or could not transmit) these values. The cache keeps whatever it
        // had, and the consumer MUST say so.
        for (const name of getterFailures) {
          this._logger.warn(
            `RemoteCoreProxy: the producer could not read or transmit property "${name}" during sync; keeping the last known value`,
          );
        }
        // Populate cache and dispatch events for each initial value.
        for (const [name, value] of Object.entries(msg.values)) {
          const eventName = this._eventsByName.get(name);
          if (!eventName) {
            this._logger.warn(`RemoteCoreProxy: ignored sync value for undeclared property "${name}"`);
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
          const eventName = this._eventsByName.get(name);
          if (!eventName) {
            this._logger.warn(`RemoteCoreProxy: ignored sync undefinedProperties entry for undeclared property "${name}"`);
            continue;
          }
          this._values[name] = undefined;
          this._dispatchValue(eventName, undefined);
        }
        // Fallback ONLY for legacy servers that do not advertise the
        // `undefinedProperties` capability. A modern producer that
        // advertises the capability and sends `undefinedProperties: []`
        // is explicitly stating "no undefined values right now"; reverting
        // every omitted-but-cached property to undefined in that case
        // would be a spurious state change. The capability bit (not just
        // the field's presence) is the disambiguator — modern producers
        // MAY omit the empty array even with the capability set.
        const supportsUndefinedProperties = msg.capabilities?.undefinedProperties === true;
        if (supportsUndefinedProperties) {
          // A producer that advertises the capability accounts for every
          // property it has: in `values`, in `undefinedProperties` or in
          // `getterFailures`. A cached name in none of them is one the
          // producer no longer has. Its entry is removed, so the name reads
          // `undefined` and is no longer `in` the proxy, and no event is
          // dispatched: an `undefined` event here could not be told apart
          // from a real transition (§ Cache validity across transport
          // lifecycle, the diff rule; CONFORMANCE.md vector 29).
          for (const name of this._eventsByName.keys()) {
            if (!Object.prototype.hasOwnProperty.call(this._values, name)) continue;
            if (Object.prototype.hasOwnProperty.call(msg.values, name)) continue;
            if (undefinedProperties.has(name) || getterFailures.has(name)) continue;
            delete this._values[name];
          }
        } else {
          for (const name of this._eventsByName.keys()) {
            if (Object.prototype.hasOwnProperty.call(msg.values, name)) continue;
            /* v8 ignore next -- getterFailures only appears when an omitted property failed during sync */
            if (getterFailures.has(name)) continue;
            if (undefinedProperties.has(name)) continue;
            if (this._values[name] === undefined) continue;
            this._values[name] = undefined;
            this._dispatchValue(this._eventsByName.get(name)!, undefined);
          }
        }
        // Replay any pre-sync queued setWithAck / invoke in caller order
        // AFTER initial-sync events have dispatched. Doing this here (as
        // opposed to before value processing) preserves the spec's
        // ordering invariant: callers see initial-sync `onUpdate`
        // callbacks before any post-handshake `set` / `invoke` settles.
        this._drainPreSyncQueue();
        break;
      }
      case "update": {
        // Update local cache by property name, then dispatch a per-property
        // event so local bind() picks it up. The proxy uses synthetic event
        // names (see createRemoteCoreProxy) to avoid collisions when multiple
        // properties share an event name on the Core side.
        //
        // A malformed `update` is dropped with a warning that names the field
        // at fault; the cache and the channel are left alone (§ Consumer-side
        // malformed message handling; CONFORMANCE.md vector 32).
        if (typeof msg.name !== "string") {
          this._logger.warn("RemoteCoreProxy: dropped an update whose `name` is not a string");
          break;
        }
        const eventName = this._eventsByName.get(msg.name);
        if (!eventName) {
          this._logger.warn(`RemoteCoreProxy: ignored update for undeclared property "${msg.name}"`);
          break;
        }

        // Whether the update carries a value is decided by the key, not by
        // reading it: an absent `value` key is a transition to `undefined`
        // (§ Update envelope value field; CONFORMANCE.md vector 25).
        const value = Object.prototype.hasOwnProperty.call(msg, "value") ? msg.value : undefined;
        if (value !== undefined) {
          const reason = describeNonJsonValue(value, "value");
          if (reason !== null) {
            this._logger.warn(
              `RemoteCoreProxy: dropped update for "${msg.name}": \`value\` is not a JsonValue (${reason})`,
            );
            break;
          }
        }

        this._values[msg.name] = value;
        this._dispatchValue(eventName, value);
        break;
      }
      case "return": {
        const pending = this._pending.get(msg.id);
        if (!pending) {
          this._logger.warn(`RemoteCoreProxy: received return for unknown request id "${msg.id}"`);
          break;
        }
        this._pending.delete(msg.id);
        pending.cleanup();

        // Same key-presence rule as `update`: an absent `value` key is a
        // return of `undefined` (§ Return envelope value field).
        const value = Object.prototype.hasOwnProperty.call(msg, "value") ? msg.value : undefined;
        if (value !== undefined) {
          // A `return` whose value is not a JsonValue is malformed, whichever
          // call it answers. It settles this one entry and nothing else: the
          // channel stays usable (§ Consumer-side malformed message handling;
          // CONFORMANCE.md vector 24).
          const reason = describeNonJsonValue(value, "value");
          if (reason !== null) {
            this._logger.warn(
              `RemoteCoreProxy: malformed return for request id "${msg.id}": \`value\` is not a JsonValue (${reason}); rejecting the call`,
            );
            pending.reject(createCodedError(
              "WC_BINDABLE_PROTOCOL_ERROR",
              `RemoteCoreProxy: the producer answered with a malformed return: \`value\` is not a JsonValue (${reason})`,
            ));
            break;
          }
          if (pending.kind === "set-ack") {
            this._logger.warn(
              `RemoteCoreProxy: received return payload for setWithAck request id "${msg.id}"; ignoring unexpected value`,
            );
          }
        }
        pending.resolve(pending.kind === "set-ack" ? undefined : value);
        break;
      }
      case "throw": {
        const pending = this._pending.get(msg.id);
        if (!pending) {
          this._logger.warn(`RemoteCoreProxy: received throw for unknown request id "${msg.id}"`);
          break;
        }
        this._pending.delete(msg.id);
        pending.cleanup();

        // A `throw` whose `error` is not an object with a string `name` and
        // `message` is malformed. Like a malformed `return` it settles this
        // one entry, with an error built here, and leaves the channel alone
        // (§ Consumer-side malformed message handling; CONFORMANCE.md
        // vector 24). The payload goes to the log, not to the caller.
        const inbound: unknown = msg.error;
        const problem = describeMalformedThrownError(inbound);
        if (problem !== null) {
          this._logger.warn(
            `RemoteCoreProxy: malformed throw for request id "${msg.id}": ${problem}; rejecting the call`,
            inbound,
          );
          pending.reject(createMalformedThrowError(problem, inbound));
          break;
        }
        pending.reject(reviveThrownError(inbound as RemoteSerializedError));
        break;
      }
    }
  }

  _hasDeclaredProperty(name: string): boolean {
    return this._eventsByName.has(name);
  }

  _hasCachedValue(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this._values, name);
  }

  _isDeclaredInput(name: string): boolean {
    return this._inputs.has(name);
  }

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
    // SPEC.md § Discovery Contract: a wrapper MUST report the wrapped
    // declaration's `version`. It also feeds the local fingerprint, which the
    // producer's fingerprint is compared against.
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
