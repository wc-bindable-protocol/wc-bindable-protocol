/**
 * Messages sent from client (Shell side) to server (Core side).
 */
export type ClientMessage =
  | { type: "sync" }
  /**
   * `value` is required on the wire. A `set` without it is malformed: the
   * producer-side shell answers an id-bearing one with a
   * `WC_BINDABLE_PROTOCOL_ERROR` `throw` and drops any other.
   */
  | { type: "set"; name: string; value: unknown; id?: string }
  | { type: "cmd"; name: string; id: string; args: unknown[] };

/**
 * The capabilities a `sync` response advertises. All three are part of the
 * wire baseline: a producer MUST send each as `true`, and a consumer treats a
 * `sync` response without them as malformed (SPEC-extensions.md
 * § Wire baseline). A capability added later is optional and additive.
 */
export interface RemoteCapabilities {
  /** The producer honors `setWithAck` (an id-bearing `set`). */
  setAck: boolean;
  /**
   * The producer lists in `undefinedProperties` every declared property
   * whose value is `undefined`, and sends an `update` without `value` for a
   * later transition to `undefined`.
   */
  undefinedProperties: boolean;
  /**
   * The producer lists in `getterFailures` every declared property it could
   * not read or transmit when it built the snapshot.
   */
  getterFailures: boolean;
}

/**
 * Canonical structural fingerprint of a wcBindable declaration. Carries the
 * version integer and the sorted-and-deduplicated name lists from
 * `properties`, `inputs`, and `commands` — everything that determines whether
 * two declarations describe the same surface to a remote consumer. Event
 * names are intentionally NOT included: the consumer-side proxy rewrites them
 * to synthetic per-property names, so equality there would be spurious.
 */
export interface DeclarationFingerprint {
  /**
   * The protocol identifier (e.g. "wc-bindable"). When the two sides'
   * values differ, the comparison drives the proxy into TerminalFailure
   * (SPEC-extensions.md § Declaration fingerprint).
   */
  protocol: string;
  version: number;
  properties: string[];
  inputs: string[];
  commands: string[];
}

/**
 * Messages sent from server (Core side) to client (Shell side).
 */
export type ServerMessage =
  | {
      type: "sync";
      values: Record<string, unknown>;
      capabilities: RemoteCapabilities;
      /**
       * Declared properties whose getter threw while building this sync
       * snapshot. The server logs the error; the client preserves any prior
       * cached value for these names.
       */
      getterFailures?: string[];
      /**
       * Declared properties whose getter returned `undefined` at snapshot
       * time. Transmitting this list lets the client disambiguate
       * "currently undefined" from "not transmitted for some other reason"
       * (e.g. ignored under a stale declaration) and dispatch an explicit
       * `undefined` event even on the initial sync. A producer MAY omit
       * the field when the list is empty.
       */
      undefinedProperties?: string[];
      /**
       * Canonical fingerprint of the server-side `wcBindable` declaration —
       * the set of names the producer actually exposes in `properties`,
       * `inputs`, and `commands`, plus the `protocol` and `version`. Part of
       * the wire baseline: a `sync` response without it is malformed. It lets
       * the client detect a different protocol identifier, which ends the
       * channel, and a stale or mismatched declaration (different package
       * version, partial deploy, etc.), which it warns about before the
       * mismatch surfaces as a per-message rejection.
       */
      declarationFingerprint: DeclarationFingerprint;
    }
  | { type: "update"; name: string; value?: unknown }
  | { type: "return"; id: string; value: unknown }
  | { type: "throw"; id: string; error: unknown };

export interface RemoteSerializedError {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
  /**
   * Machine-readable failure class (SPEC-extensions.md § Error envelope).
   * Present on every error the producer-side shell synthesizes itself;
   * optional on application throws.
   */
  code?: string;
}

export interface RemoteRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** @deprecated Use RemoteRequestOptions. */
export type RemoteInvokeOptions = RemoteRequestOptions;

/**
 * Transport interface for the client (Shell) side.
 *
 * Implementations wrap a concrete transport (WebSocket, MessagePort, etc.)
 * and handle serialization.
 */
export interface ClientTransport {
  /** Send a message to the server. */
  send(message: ClientMessage): void;
  /**
   * Register the transport's single server-message handler.
   *
   * Consumers are expected to call this at most once per transport
   * lifetime. Implementations may replace any previously registered
   * handler when called again.
   */
  onMessage(handler: (message: ServerMessage) => void): void;
  /**
   * Register the transport's single close/error handler. Optional.
   *
   * Consumers are expected to call this at most once per transport
   * lifetime. Implementations may replace any previously registered
   * handler when called again.
   */
  onClose?(handler: () => void): void;
  /** Release listeners and any transport-owned resources. Optional. */
  dispose?(): void;
}

/**
 * Transport interface for the server (Core) side.
 *
 * Implementations wrap a concrete transport (WebSocket, MessagePort, etc.)
 * and handle serialization.
 */
export interface ServerTransport {
  /** Send a message to the client. */
  send(message: ServerMessage): void;
  /**
   * Register the transport's single client-message handler.
   *
   * Consumers are expected to call this at most once per transport
   * lifetime. Implementations may replace any previously registered
   * handler when called again.
   */
  onMessage(handler: (message: ClientMessage) => void): void;
  /**
   * Register the transport's single close/error handler. Optional.
   *
   * Consumers are expected to call this at most once per transport
   * lifetime. Implementations may replace any previously registered
   * handler when called again.
   */
  onClose?(handler: () => void): void;
  /** Release listeners and any transport-owned resources. Optional. */
  dispose?(): void;
}
