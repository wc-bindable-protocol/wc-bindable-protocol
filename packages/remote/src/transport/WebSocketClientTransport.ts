import type { ClientTransport, ClientMessage, ServerMessage } from "../types.js";
import { isServerMessage } from "./messageValidation.js";
import { type Logger, PeerWarnings, resolveLogger } from "../logger.js";
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const WS_CLOSING = 2;
const WS_CLOSED = 3;

/**
 * SPEC-extensions.md § Wire framing and encoding rule 3 and § Transport
 * adapter contract invariant 10: a receiving transport MUST refuse, before
 * JSON parsing, a frame whose UTF-8 length exceeds its limit — 1 MiB unless
 * configured otherwise with the `maxFrameBytes` option. The proxy is handed
 * parsed messages and never sees a byte length.
 */
const DEFAULT_MAX_FRAME_BYTES = 1_048_576;

/** Messages held before the socket opens, by default. Equal to the proxy's default limits. */
const DEFAULT_MAX_PRE_OPEN_QUEUE = 1024;

function normalizeLimit(value: number | undefined, label: string): number {
  if (value === undefined) return DEFAULT_MAX_PRE_OPEN_QUEUE;
  if (value === Number.POSITIVE_INFINITY) return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(
      `WebSocketClientTransport: ${label} must be a positive integer or omitted; use Infinity for no limit`,
    );
  }
  return value;
}

function normalizeFrameBytesLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_FRAME_BYTES;
  if (!Number.isFinite(value) || value < 1 || !Number.isInteger(value)) {
    throw new Error(
      "WebSocketClientTransport: maxFrameBytes must be a positive integer or omitted",
    );
  }
  return value;
}

/** Sixteen frames of the default size. */
const DEFAULT_MAX_BUFFERED_BYTES = 16 * 1_048_576;

function normalizeBufferedBytesLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_BUFFERED_BYTES;
  if (value === Number.POSITIVE_INFINITY) return value;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(
      "WebSocketClientTransport: maxBufferedBytes must be a positive integer, Infinity or omitted",
    );
  }
  return value;
}

/** Stays on a socket after `dispose()`: see there. */
const ignoreSocketError = (): void => {};

function frameByteLength(data: unknown): number {
  if (typeof data === "string") {
    if (typeof Buffer !== "undefined") {
      return Buffer.byteLength(data, "utf8");
    }
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(data).byteLength;
    }
    /* v8 ignore next 2 -- every supported runtime has Buffer or TextEncoder; this sizes a string where neither exists */
    return data.length;
  }
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) {
    return data.byteLength;
  }
  if (typeof ArrayBuffer !== "undefined") {
    if (data instanceof ArrayBuffer) return data.byteLength;
    if (ArrayBuffer.isView(data)) return data.byteLength;
  }
  /* v8 ignore next -- a payload that is neither text nor bytes has no size to check; the parse step refuses it */
  return 0;
}

function isBinaryMessagePayload(data: unknown): boolean {
  /* v8 ignore next -- ArrayBuffer is available in supported runtimes; this keeps the fallback defensive */
  if (typeof ArrayBuffer !== "undefined") {
    if (data instanceof ArrayBuffer) {
      return true;
    }

    if (ArrayBuffer.isView(data)) {
      return true;
    }
  }

  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return true;
  }

  return typeof Buffer !== "undefined" && Buffer.isBuffer(data);
}

function parseServerMessage(
  data: unknown,
  logger: PeerWarnings,
  maxFrameBytes: number,
): ServerMessage | null {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    logger.warn(
      "WebSocketClientTransport: ignoring invalid server message",
      new Error("Blob payloads are not supported; expected a text JSON frame"),
    );
    return null;
  }

  // Enforce maxFrameBytes BEFORE JSON.parse so the parser itself is bounded
  // (per SPEC-extensions.md § Wire framing and encoding rule 3 MUST). Oversized
  // inbound frames are dropped with a warn-log; the transport stays open so
  // a single oversized frame does NOT escalate to channel teardown.
  if (Number.isFinite(maxFrameBytes)) {
    const byteLength = frameByteLength(data);
    if (byteLength > maxFrameBytes) {
      logger.warn(
        `WebSocketClientTransport: dropping inbound frame of ${byteLength} bytes; ` +
          `exceeds maxFrameBytes=${maxFrameBytes} (configurable via constructor options). ` +
          "Per SPEC-extensions.md § Wire framing and encoding (rule 3 MUST), oversized " +
          "frames are dropped at the transport-frame layer before JSON parsing.",
      );
      return null;
    }
  }

  try {
    // Only text is parsed. Anything else is not converted with String():
    // that has no size the limit above could have checked.
    if (typeof data !== "string") {
      throw new Error("the payload is not text; expected a text JSON frame");
    }
    const message = JSON.parse(data);
    if (!isServerMessage(message)) {
      // A malformed `sync` is handed on instead of dropped. Dropping it
      // leaves the proxy waiting for an answer the producer already gave;
      // the proxy validates the envelope itself and ends the channel
      // (SPEC-extensions.md § Consumer-side malformed message handling).
      if (typeof message === "object" && message !== null && !Array.isArray(message) && message.type === "sync") {
        return message as ServerMessage;
      }
      throw new Error("invalid server message shape");
    }
    return message;
  } catch (error) {
    logger.warn("WebSocketClientTransport: ignoring invalid server message", error);
    return null;
  }
}

/**
 * ClientTransport implementation using the standard WebSocket API.
 *
 * Messages sent before the connection is open are buffered and flushed
 * automatically once the WebSocket reaches the OPEN state. If the
 * connection fails (close/error before open), buffered messages are
 * discarded and subsequent `send()` calls throw.
 *
 * Works in browsers and any runtime that provides the global `WebSocket`
 * (Deno, Bun, Node.js 22+, etc.). No external dependencies.
 *
 * Usage:
 *   const ws = new WebSocket("ws://localhost:3000");
 *   const transport = new WebSocketClientTransport(ws);
 *   const proxy = createRemoteCoreProxy(declaration, transport);
 */
export interface WebSocketClientTransportOptions {
  /**
   * Soft cap on the pre-open send() buffer. When a send() would push the
   * buffer past this count before the socket has opened, it throws
   * synchronously instead of letting the buffer grow unboundedly.
   * Defaults to 1 024. A positive integer, or `Infinity` for no limit.
   */
  maxPreOpenQueue?: number;
  /**
   * Maximum decoded inbound frame byte length. Frames whose size exceeds
   * the limit are dropped at the transport layer **before** invoking
   * `JSON.parse`, with a warn-log naming the offending size; the transport
   * stays open. Per [SPEC-extensions.md § Wire framing and encoding rule 3
   * MUST]; spec-pinned default is **1 MiB (1 048 576 bytes)**. Raise
   * explicitly for legitimate large-payload applications; lower for
   * tighter untrusted-peer hardening. MUST be a positive integer if
   * provided.
   */
  maxFrameBytes?: number;
  /**
   * How many bytes may wait in the socket's send buffer. When
   * `bufferedAmount` passes it after a send, the peer is not reading what it
   * is sent: the transport reports a close and tears the socket down, so the
   * buffer cannot grow for as long as the peer likes. Closing is the only
   * safe reaction, because a message must not be dropped while the
   * connection stays up (SPEC-extensions.md § Transport adapter contract,
   * invariant 8). Defaults to 16 MiB. A positive integer, or `Infinity` to
   * disable. Has no effect on a socket that does not expose `bufferedAmount`.
   */
  maxBufferedBytes?: number;
  /**
   * Logger used for diagnostic output (invalid server frames, unexpected
   * binary payloads, oversized inbound frames). Defaults to `console.warn`.
   * Inject a structured logger in production.
   */
  logger?: Logger;
}

export class WebSocketClientTransport implements ClientTransport {
  private _ws: WebSocket;
  // Buffer the already-serialized payload, not the raw message, so that a
  // non-JSON-serializable value (BigInt, cyclic object, …) throws
  // synchronously from send() and reaches the caller's try/catch. Buffering
  // the raw message would defer JSON.stringify to the open handler, where
  // the exception would escape as an unhandled event-listener error and the
  // original send() call would already have returned successfully.
  private _buffer: string[] | null;
  private _closed = false;
  private _disposed = false;
  private _warnedBinaryPayload = false;
  private _maxPreOpenQueue: number;
  private _maxFrameBytes: number;
  private _maxBufferedBytes: number;
  private _logger: Logger;
  private _peerWarnings: PeerWarnings;
  /** The close handler the proxy registered, so that the transport can report a close itself. */
  private _reportClose: (() => void) | null = null;
  private _openListener: (() => void) | null = null;
  private _failListener: (() => void) | null = null;
  private _messageListener: ((event: MessageEvent) => void) | null = null;
  private _closeListener: (() => void) | null = null;
  private _errorListener: (() => void) | null = null;

  constructor(ws: WebSocket, options: WebSocketClientTransportOptions = {}) {
    this._ws = ws;
    this._maxPreOpenQueue = normalizeLimit(options.maxPreOpenQueue, "maxPreOpenQueue");
    this._maxFrameBytes = normalizeFrameBytesLimit(options.maxFrameBytes);
    this._maxBufferedBytes = normalizeBufferedBytesLimit(options.maxBufferedBytes);
    this._logger = resolveLogger(options.logger);
    this._peerWarnings = new PeerWarnings(this._logger, "WebSocketClientTransport");
    if (ws.readyState === WS_CLOSING || ws.readyState === WS_CLOSED) {
      // Already dead on arrival — no listeners needed.
      this._buffer = null;
      this._closed = true;
      return;
    }

    if (ws.readyState === WS_OPEN) {
      this._buffer = null;
    } else {
      this._buffer = [];
      this._openListener = () => {
        // Guard against a close/error racing the open flush.
        /* v8 ignore next -- _openListener only runs while a buffer exists and before the transport is marked closed */
        if (this._closed || this._buffer === null) return;
        const queued = this._buffer;
        this._buffer = null;
        for (const payload of queued) {
          if (this._closed) break;
          ws.send(payload);
        }
      };
      ws.addEventListener("open", this._openListener, { once: true });
    }

    // Always watch for close/error regardless of initial readyState so
    // that a socket that transitions to CLOSED *after* construction is
    // reflected in our internal state. Without this, send() called after
    // a post-construction close would pass the _closed guard and invoke
    // ws.send on a closed socket, producing runtime-dependent behavior.
    this._failListener = () => {
      this._buffer = null;
      this._closed = true;
    };
    ws.addEventListener("close", this._failListener, { once: true });
    ws.addEventListener("error", this._failListener, { once: true });
  }

  send(message: ClientMessage): void {
    if (this._closed) {
      throw new Error("WebSocketClientTransport: connection is closed");
    }
    if (this._buffer !== null && this._buffer.length >= this._maxPreOpenQueue) {
      throw new Error(
        `WebSocketClientTransport: pre-open queue exceeded maxPreOpenQueue=${this._maxPreOpenQueue}`,
      );
    }
    const payload = JSON.stringify(message);
    if (this._buffer !== null) {
      this._buffer.push(payload);
      return;
    }
    this._ws.send(payload);
    const buffered = this._ws.bufferedAmount;
    if (typeof buffered !== "number" || buffered <= this._maxBufferedBytes) return;
    // The peer is not reading. Report a close and end the connection: the
    // buffer must not grow without a bound, and a message must not be
    // dropped while the connection stays up.
    this._logger.error(
      `WebSocketClientTransport: ${buffered} bytes are waiting to be sent, more than maxBufferedBytes=${this._maxBufferedBytes}; ` +
        "the peer is not reading. Closing the connection.",
    );
    this._closed = true;
    const report = this._reportClose;
    try {
      this._ws.close(1013, "send buffer limit exceeded");
    } catch (error) {
      this._logger.error("WebSocketClientTransport: closing the connection failed:", error);
    }
    report?.();
  }
  onMessage(handler: (message: ServerMessage) => void): void {
    if (this._messageListener) {
      this._ws.removeEventListener("message", this._messageListener);
    }

    const listener = (event: MessageEvent) => {
      if (!this._warnedBinaryPayload && isBinaryMessagePayload(event.data)) {
        this._warnedBinaryPayload = true;
        this._logger.warn(
          "WebSocketClientTransport: received a binary message payload; this transport expects text JSON frames from the server. Check the server framing or browser binaryType.",
        );
      }
      const msg = parseServerMessage(event.data, this._peerWarnings, this._maxFrameBytes);
      /* v8 ignore next -- invalid frames are dropped after parseServerMessage logs a warning */
      if (!msg) return;
      handler(msg);
    };
    this._messageListener = listener;
    this._ws.addEventListener("message", listener);
  }

  onClose(handler: () => void): void {
    if (this._closeListener && this._errorListener) {
      this._ws.removeEventListener("close", this._closeListener);
      this._ws.removeEventListener("error", this._errorListener);
    }

    // Fire on whichever comes first — close or error.
    // Guard against double invocation when both fire.
    let called = false;
    let closeListener: (() => void) | null = null;
    let errorListener: (() => void) | null = null;
    const cleanup = () => {
      /* v8 ignore start -- these guards only protect against manual mutation of the listener locals */
      if (closeListener) {
        this._ws.removeEventListener("close", closeListener);
      }
      if (errorListener) {
        this._ws.removeEventListener("error", errorListener);
      }
      if (this._closeListener === closeListener) {
        this._closeListener = null;
      }
      if (this._errorListener === errorListener) {
        this._errorListener = null;
      }
      /* v8 ignore stop */
    };
    const guard = () => {
      if (called) return;
      called = true;
      cleanup();
      handler();
    };
    closeListener = guard;
    errorListener = guard;
    this._reportClose = guard;
    this._closeListener = closeListener;
    this._errorListener = errorListener;
    this._ws.addEventListener("close", closeListener);
    this._ws.addEventListener("error", errorListener);
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._buffer = null;
    this._closed = true;
    this._reportClose = null;
    // An EventEmitter-style socket (a client socket of the `ws` library)
    // raises an `error` with no listener as an uncaught exception, and the
    // listeners removed below are the only ones this transport knows of.
    // `dispose()` does not close the socket, so leave a listener that does
    // nothing. A browser `WebSocket` has no `on` and is not touched.
    const emitter = this._ws as unknown as { on?: (type: "error", listener: () => void) => void };
    if (typeof emitter.on === "function") emitter.on("error", ignoreSocketError);
    /* v8 ignore start -- each listener is optional depending on connection state and which APIs were registered */
    if (this._openListener) {
      this._ws.removeEventListener("open", this._openListener);
      this._openListener = null;
    }

    if (this._failListener) {
      this._ws.removeEventListener("close", this._failListener);
      this._ws.removeEventListener("error", this._failListener);
      this._failListener = null;
    }

    if (this._messageListener) {
      this._ws.removeEventListener("message", this._messageListener);
      this._messageListener = null;
    }

    if (this._closeListener && this._errorListener) {
      this._ws.removeEventListener("close", this._closeListener);
      this._ws.removeEventListener("error", this._errorListener);
      this._closeListener = null;
      this._errorListener = null;
    }
    /* v8 ignore stop */
  }
}
