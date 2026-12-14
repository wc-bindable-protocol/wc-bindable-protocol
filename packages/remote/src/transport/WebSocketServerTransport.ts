import type { ServerTransport, ServerMessage, ClientMessage } from "../types.js";
import { isAnswerableClientMessage, isClientMessage } from "./messageValidation.js";
import { describePeerValue, type Logger, PeerWarnings, resolveLogger } from "../logger.js";
function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    // ignoreBOM keeps a byte order mark in the text. A frame that starts with
    // one is not valid JSON (§ Wire framing and encoding), and the parser
    // below is what rejects it — as it does for a Buffer.
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("utf8");
  }

  return String(bytes);
}

/** The frame as text, or `null` for a payload that is neither text nor bytes. */
function toJsonText(data: unknown): string | null {
  if (typeof data === "string") {
    return data;
  }

  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }

  if (typeof ArrayBuffer !== "undefined") {
    if (data instanceof ArrayBuffer) {
      return decodeUtf8Bytes(new Uint8Array(data));
    }

    if (ArrayBuffer.isView(data)) {
      return decodeUtf8Bytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
  }
  // Anything else — an array of fragments, a Blob — has no size this
  // transport can check and is not converted with String(), which would
  // let it past `maxFrameBytes`.
  return null;
}
/**
 * SPEC-extensions.md § Wire framing and encoding rule 3 and § Transport
 * adapter contract invariant 10: a receiving transport MUST refuse, before
 * JSON parsing, a frame whose UTF-8 length exceeds its limit — 1 MiB unless
 * configured otherwise. Raise it explicitly for legitimate large-payload
 * deployments, or lower it for tighter untrusted-peer hardening, via the
 * `maxFrameBytes` constructor option. The shell is handed parsed messages and
 * never sees a byte length.
 */
const DEFAULT_MAX_FRAME_BYTES = 1_048_576;

function normalizeFrameBytesLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_FRAME_BYTES;
  if (!Number.isFinite(value) || value < 1 || !Number.isInteger(value)) {
    throw new Error(
      "WebSocketServerTransport: maxFrameBytes must be a positive integer or omitted",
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
      "WebSocketServerTransport: maxBufferedBytes must be a positive integer, Infinity or omitted",
    );
  }
  return value;
}

/** Stays on a socket after `dispose()`: see there. */
const ignoreSocketError = (): void => {};

function frameByteLength(data: unknown): number {
  if (typeof data === "string") {
    // UTF-8 byte length. Buffer.byteLength is preferred when available;
    // fall back to a TextEncoder-based count for non-Node runtimes.
    if (typeof Buffer !== "undefined") {
      return Buffer.byteLength(data, "utf8");
    }
    /* v8 ignore next -- TextEncoder is available in all spec-supported runtimes; fallback for defensive sizing only */
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(data).byteLength;
    }
    /* v8 ignore next 2 -- every supported runtime has Buffer or TextEncoder; this sizes a string where neither exists */
    return data.length; // pessimistic but bounded
  }
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) {
    return data.byteLength;
  }
  if (typeof ArrayBuffer !== "undefined") {
    if (data instanceof ArrayBuffer) return data.byteLength;
    if (ArrayBuffer.isView(data)) return data.byteLength;
  }
  /* v8 ignore next -- non-string/non-binary payloads fall through to the parse step which rejects them with a separate diagnostic */
  return 0;
}

/**
 * Names an outbound message for the warning about its length, and says what a
 * peer that drops it is left with. The peer cannot tell the application
 * either: a refused frame has no `type` or `id` it could report
 * (SPEC-extensions.md § Wire framing and encoding, rule 4).
 */
function describeOversizedMessage(message: ServerMessage): { what: string; consequence: string } {
  switch (message.type) {
    case "update":
      return {
        what: `the update for ${describePeerValue(message.name)}`,
        consequence: "keeps the property's previous value until a later change fits",
      };
    case "sync":
      return {
        what: "the sync response",
        consequence: "ends the channel with WC_BINDABLE_SYNC_TIMEOUT",
      };
    default:
      return {
        what: `a ${message.type}`,
        consequence: "leaves the call it answers to its deadline",
      };
  }
}

function parseClientMessage(
  data: unknown,
  logger: PeerWarnings,
  maxFrameBytes: number,
): ClientMessage | null {
  const text = toJsonText(data);
  if (text === null) {
    logger.warn(
      "WebSocketServerTransport: ignoring invalid client message",
      new Error("the payload is neither text nor bytes; expected a text JSON frame"),
    );
    return null;
  }
  // Enforce maxFrameBytes BEFORE invoking JSON.parse so the parser itself is
  // bounded (per SPEC-extensions.md § Wire framing and encoding rule 3 MUST).
  // Oversized inbound frames are dropped with a warn-log; the transport
  // stays open so a single oversized frame does NOT escalate to channel
  // teardown (the proxy / shell decides escalation via the same path it
  // uses for any other malformed-inbound envelope).
  if (Number.isFinite(maxFrameBytes)) {
    const byteLength = frameByteLength(data);
    if (byteLength > maxFrameBytes) {
      logger.warn(
        `WebSocketServerTransport: dropping inbound frame of ${byteLength} bytes; ` +
          `exceeds maxFrameBytes=${maxFrameBytes} (configurable via constructor options). ` +
          "Per SPEC-extensions.md § Wire framing and encoding (rule 3 MUST), oversized " +
          "frames are dropped at the transport-frame layer before JSON parsing.",
      );
      return null;
    }
  }
  try {
    const message = JSON.parse(text);
    if (!isClientMessage(message)) {
      // A malformed `set` / `cmd` that carries an id is handed on, not
      // dropped: the shell answers it with a `throw`, and dropping it here
      // would leave the consumer's call to its timeout.
      if (isAnswerableClientMessage(message)) return message as ClientMessage;
      throw new Error("invalid client message shape");
    }

    return message;
  } catch (error) {
    logger.warn("WebSocketServerTransport: ignoring invalid client message", error);
    return null;
  }
}

/**
 * Minimal interface for a server-side WebSocket connection.
 *
 * Supports two listener patterns:
 * - Standard API: `addEventListener("message", (event) => { event.data })`
 *   (Deno, Bun, Node.js 22+, browsers)
 * - Node EventEmitter: `on("message", (data) => {})`
 *   (ws library, legacy Node.js WebSocket implementations)
 *
 * Incoming payloads are expected to already be text JSON or UTF-8 bytes
 * (`Buffer`, `Uint8Array`, `ArrayBuffer`, etc.). Blob-like payloads are not
 * decoded here because the ServerTransport contract is synchronous.
 *
 * If both are present, `addEventListener` is preferred.
 */
export interface WebSocketLike {
  send(data: string): void;
  addEventListener?(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener?(type: "close", listener: () => void): void;
  addEventListener?(type: "error", listener: () => void): void;
  removeEventListener?(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener?(type: "close", listener: () => void): void;
  removeEventListener?(type: "error", listener: () => void): void;
  on?(type: "message", listener: (data: unknown) => void): void;
  on?(type: "close", listener: () => void): void;
  on?(type: "error", listener: () => void): void;
  off?(type: "message", listener: (data: unknown) => void): void;
  off?(type: "close", listener: () => void): void;
  off?(type: "error", listener: () => void): void;
  /** Bytes queued for sending and not yet handed to the network, where the socket reports it. */
  readonly bufferedAmount?: number;
  /** Ends the connection at once (the `ws` library). Preferred over `close` for a peer that is not reading. */
  terminate?(): void;
  close?(code?: number, reason?: string): void;
}
/**
 * ServerTransport implementation using a WebSocket-like object.
 *
 * Accepts any object that implements `send(string)` and either
 * `addEventListener("message", ...)` or `on("message", ...)`.
 *
 * Usage:
 *   // Standard WebSocket API (Deno, Bun, Node.js 22+)
 *   const transport = new WebSocketServerTransport(socket);
 *
 *   // ws library (Node.js)
 *   import { WebSocketServer } from "ws";
 *   wss.on("connection", (ws) => {
 *     const transport = new WebSocketServerTransport(ws);
 *     const shell = new RemoteShellProxy(core, transport);
 *   });
 */
export interface WebSocketServerTransportOptions {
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
   * Logger used for diagnostic output (invalid client frames, oversized
   * inbound frames). Defaults to `console.warn`. Inject a structured
   * logger in production. Warnings caused by what the peer sends are
   * counted: the first 32 on a connection are written, then one line says
   * that the rest are not.
   */
  logger?: Logger;
}
export class WebSocketServerTransport implements ServerTransport {
  private _ws: WebSocketLike;
  // WebSocketLike does not require a removeEventListener/off method, so we
  // cannot swap listeners on the underlying socket. Instead, we attach each
  // underlying listener at most once and route through a mutable handler
  // field. Re-registering replaces the field — honoring the "later
  // registration may replace earlier" contract in ServerTransport.
  private _messageHandler: ((message: ClientMessage) => void) | null = null;
  private _messageListenerAttached = false;
  private _messageEventListener: ((event: { data: unknown }) => void) | null = null;
  private _messageDataListener: ((data: unknown) => void) | null = null;
  private _closeHandler: (() => void) | null = null;
  private _closeFired = false;
  private _closeListener: (() => void) | null = null;
  private _logger: Logger;
  private _peerWarnings: PeerWarnings;
  private _maxFrameBytes: number;
  private _maxBufferedBytes: number;
  /** The messages {@link _warnIfOversized} has warned about: a property's update, or another kind. */
  private _oversizedWarned = new Set<string>();
  /** Set once the transport has given up on a peer that does not read. */
  private _overflowed = false;
  private _errorSinkAttached = false;
  private _reportClose: () => void;
  constructor(ws: WebSocketLike, options: WebSocketServerTransportOptions = {}) {
    this._ws = ws;
    this._logger = resolveLogger(options.logger);
    this._peerWarnings = new PeerWarnings(this._logger, "WebSocketServerTransport");
    this._maxFrameBytes = normalizeFrameBytesLimit(options.maxFrameBytes);
    this._maxBufferedBytes = normalizeBufferedBytesLimit(options.maxBufferedBytes);
    const guard = () => {
      if (this._closeFired) return;
      this._closeFired = true;
      this._closeHandler?.();
    };
    this._closeListener = guard;
    this._reportClose = guard;
    if (this._ws.addEventListener) {
      this._ws.addEventListener("close", this._closeListener);
      this._ws.addEventListener("error", this._closeListener);
    } else if (this._ws.on) {
      this._ws.on("close", this._closeListener);
      this._ws.on("error", this._closeListener);
    }
  }

  send(message: ServerMessage): void {
    // The connection has been given up: the close is reported, and what is
    // sent now has nowhere to go.
    if (this._overflowed) return;
    const text = JSON.stringify(message);
    this._ws.send(text);
    this._warnIfOversized(message, text);
    const buffered = this._ws.bufferedAmount;
    if (typeof buffered !== "number" || buffered <= this._maxBufferedBytes) return;
    // The peer is not reading. Dropping a message while the connection stays
    // up is not allowed (§ Transport adapter contract, invariant 8), and
    // buffering without a bound is what the peer wants. Report a close and
    // end the connection.
    this._overflowed = true;
    this._logger.error(
      `WebSocketServerTransport: ${buffered} bytes are waiting to be sent, more than maxBufferedBytes=${this._maxBufferedBytes}; ` +
        "the peer is not reading. Closing the connection.",
    );
    const ws = this._ws;
    this._reportClose();
    try {
      if (typeof ws.terminate === "function") ws.terminate();
      else ws.close?.(1013, "send buffer limit exceeded");
    } catch (error) {
      this._logger.error("WebSocketServerTransport: closing the connection failed:", error);
    }
  }

  /**
   * Warn about a frame a peer with the default limit drops. The frame is
   * sent all the same: the peer's limit is not known here, and one that was
   * configured with a larger limit accepts it. The comparison is therefore
   * with the default, which a sender SHOULD keep to (SPEC-extensions.md § Wire
   * framing and encoding, rule 3), and not with this side's own
   * `maxFrameBytes`, which is about what it receives.
   *
   * Without this the producer side has no sign of it: the only other trace is
   * a warning on the consumer side, which in a browser is the end user's
   * console. Once per connection for each property and each other kind of
   * message, so a large value that changes often does not fill the log.
   */
  private _warnIfOversized(message: ServerMessage, text: string): void {
    // A UTF-16 code unit takes at most three bytes of UTF-8, so most frames
    // are known to fit without being measured.
    if (text.length * 3 <= DEFAULT_MAX_FRAME_BYTES) return;
    const byteLength = frameByteLength(text);
    if (byteLength <= DEFAULT_MAX_FRAME_BYTES) return;
    const { what, consequence } = describeOversizedMessage(message);
    if (this._oversizedWarned.has(what)) return;
    this._oversizedWarned.add(what);
    this._logger.warn(
      `WebSocketServerTransport: ${what} was sent as a frame of ${byteLength} bytes, over the default frame limit of ` +
        `${DEFAULT_MAX_FRAME_BYTES}. Unless the peer's maxFrameBytes was raised, it drops the frame and ${consequence}. ` +
        "This is logged once per connection.",
    );
  }

  onMessage(handler: (message: ClientMessage) => void): void {
    this._messageHandler = handler;
    if (this._messageListenerAttached) return;

    const dispatch = (data: unknown) => {
      if (!this._messageHandler) return;
      const msg = parseClientMessage(data, this._peerWarnings, this._maxFrameBytes);
      if (!msg) return;
      this._messageHandler(msg);
    };

    if (this._ws.addEventListener) {
      // Standard API: event.data contains the payload.
      this._messageEventListener = (event: { data: unknown }) => {
        dispatch(event.data);
      };
      this._ws.addEventListener("message", this._messageEventListener);
      this._messageListenerAttached = true;
    } else if (this._ws.on) {
      // Node EventEmitter style (ws library): data is passed directly.
      this._messageDataListener = dispatch;
      this._ws.on("message", this._messageDataListener);
      this._messageListenerAttached = true;
    }
  }

  onClose(handler: () => void): void {
    this._closeHandler = handler;
    if (this._closeFired) {
      handler();
    }
  }

  dispose(): void {
    if (this._messageEventListener && this._ws.removeEventListener) {
      this._ws.removeEventListener("message", this._messageEventListener);
    }
    if (this._messageDataListener && this._ws.off) {
      this._ws.off("message", this._messageDataListener);
    }
    if (this._closeListener && this._ws.removeEventListener) {
      this._ws.removeEventListener("close", this._closeListener);
      this._ws.removeEventListener("error", this._closeListener);
    }
    if (this._closeListener && this._ws.off) {
      this._ws.off("close", this._closeListener);
      this._ws.off("error", this._closeListener);
    }
    // The socket belongs to the application, and it can outlive this
    // transport: `dispose()` does not close it. An EventEmitter-style socket
    // (the `ws` library) raises an `error` with no listener as an uncaught
    // exception, and the listener removed above was the only one this
    // transport knows of. A peer that breaks the framing after the shell has
    // been disposed would otherwise end the process. Leave a listener that
    // does nothing; the application's own listeners are not affected.
    if (!this._errorSinkAttached && this._ws.on) {
      this._errorSinkAttached = true;
      this._ws.on("error", ignoreSocketError);
    }
    // A socket without removeEventListener / off keeps the listener. It is
    // then still attached, and a later onMessage() must not add a second one.
    const removed = this._messageEventListener
      ? typeof this._ws.removeEventListener === "function"
      : this._messageDataListener
        ? typeof this._ws.off === "function"
        : true;
    this._messageHandler = null;
    if (removed) {
      this._messageListenerAttached = false;
      this._messageEventListener = null;
      this._messageDataListener = null;
    }
    this._closeHandler = null;
    this._closeListener = null;
  }
}
