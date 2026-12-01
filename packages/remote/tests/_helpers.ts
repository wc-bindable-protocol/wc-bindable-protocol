import type { WcBindableDeclaration } from "@wc-bindable/core";
import type {
  ClientTransport,
  ServerTransport,
  ClientMessage,
  ServerMessage,
} from "../src/types.js";
import { buildDeclarationFingerprint } from "../src/declarationFingerprint.js";

/**
 * The capabilities every `sync` response carries (SPEC-extensions.md § Wire
 * baseline). A consumer refuses a response without all three.
 */
export const BASELINE_CAPABILITIES = { setAck: true, undefinedProperties: true, getterFailures: true } as const;

/**
 * A well-formed `sync` response from a producer whose declaration is
 * `declaration`: `values`, the baseline capabilities and the declaration's
 * fingerprint. `overrides` is applied last; a key set to `undefined` is
 * removed, so a test can build a response that lacks one field.
 */
export function baselineSync(
  declaration: WcBindableDeclaration,
  values: Record<string, unknown> = {},
  overrides: Record<string, unknown> = {},
): ServerMessage {
  const message: Record<string, unknown> = {
    type: "sync",
    values,
    capabilities: { ...BASELINE_CAPABILITIES },
    declarationFingerprint: buildDeclarationFingerprint(declaration),
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete message[key];
    else message[key] = value;
  }
  return message as unknown as ServerMessage;
}

/** A mock transport pair that directly connects client and server. */
export function createMockTransportPair(): {
  client: ClientTransport;
  server: ServerTransport;
} {
  let clientHandler: ((msg: ServerMessage) => void) | null = null;
  let serverHandler: ((msg: ClientMessage) => void) | null = null;

  const client: ClientTransport = {
    send: (msg) => {
      // Deliver to server handler asynchronously to simulate real transport.
      if (serverHandler) Promise.resolve().then(() => serverHandler!(msg));
    },
    onMessage: (handler) => {
      clientHandler = handler;
    },
  };

  const server: ServerTransport = {
    send: (msg) => {
      if (clientHandler) Promise.resolve().then(() => clientHandler!(msg));
    },
    onMessage: (handler) => {
      serverHandler = handler;
    },
  };

  return { client, server };
}

/** A synchronous transport pair — messages are delivered immediately. */
export function createSyncTransportPair(): {
  client: ClientTransport;
  server: ServerTransport;
} {
  let clientHandler: ((msg: ServerMessage) => void) | null = null;
  let serverHandler: ((msg: ClientMessage) => void) | null = null;

  const client: ClientTransport = {
    send: (msg) => { if (serverHandler) serverHandler(msg); },
    onMessage: (handler) => { clientHandler = handler; },
  };

  const server: ServerTransport = {
    send: (msg) => { if (clientHandler) clientHandler(msg); },
    onMessage: (handler) => { serverHandler = handler; },
  };

  return { client, server };
}

/**
 * A client transport a test drives by hand. `deliver` hands the proxy a
 * server message, `close` reports the transport closed, and `sent` records
 * what the proxy sent. A second `sync` response belongs on a second
 * transport, after `close()` and `proxy.reconnect()`: on the same one it
 * answers no request and is dropped.
 */
export function manualClientTransport(): {
  client: ClientTransport;
  sent: ClientMessage[];
  deliver(message: ServerMessage): void;
  close(): void;
} {
  let handler: ((msg: ServerMessage) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  const sent: ClientMessage[] = [];
  const client: ClientTransport = {
    send: (msg) => { sent.push(msg); },
    onMessage: (h) => { handler = h; },
    onClose: (h) => { closeHandler = h; },
  };
  return {
    client,
    sent,
    deliver: (message) => handler!(message),
    close: () => closeHandler!(),
  };
}

/** Flush microtasks so async transport deliveries complete. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Drive a proxy out of PreSync into Active by feeding a well-formed `sync`
 * response through the supplied `handler`. After this returns, the proxy's
 * pre-sync queue is drained and subsequent `setWithAck` / `invoke` calls
 * take the steady-state path (immediate wire send) — which is what most
 * tests want when they are not exercising the pre-sync queue itself.
 *
 * The response carries the wire baseline for `declaration` (default: the
 * declaration of {@link TestCore}, which most tests use). Pass `values` /
 * `undefinedProperties` / `getterFailures` / `capabilities` /
 * `declarationFingerprint` to replace individual fields.
 */
export function deliverSync(
  handler: ((msg: ServerMessage) => void) | null | undefined,
  opts: {
    declaration?: WcBindableDeclaration;
    values?: Record<string, unknown>;
    undefinedProperties?: string[];
    getterFailures?: string[];
    capabilities?: Record<string, unknown>;
    declarationFingerprint?: unknown;
  } = {},
): void {
  if (!handler) {
    throw new Error("deliverSync: handler is not registered yet; call after createRemoteCoreProxy()");
  }
  const overrides: Record<string, unknown> = {};
  for (const key of ["undefinedProperties", "getterFailures", "capabilities", "declarationFingerprint"] as const) {
    if (opts[key] !== undefined) overrides[key] = opts[key];
  }
  handler(baselineSync(opts.declaration ?? TestCore.wcBindable, opts.values ?? {}, overrides));
}

/** A simple test Core with wcBindable declaration. */
export class TestCore extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "test:value-changed" },
      { name: "loading", event: "test:loading-changed" },
    ],
    inputs: [
      { name: "url" },
    ],
    commands: [
      { name: "doFetch", async: true },
      { name: "abort" },
    ],
  };

  private _value: unknown = null;
  private _loading = false;
  private _url = "";
  private _target: EventTarget;

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get value(): unknown { return this._value; }
  get loading(): boolean { return this._loading; }
  get url(): string { return this._url; }
  set url(v: string) { this._url = v; }

  async doFetch(): Promise<unknown> {
    this._loading = true;
    this._target.dispatchEvent(new CustomEvent("test:loading-changed", { detail: true }));
    const result = { data: "fetched:" + this._url };
    this._value = result;
    this._loading = false;
    this._target.dispatchEvent(new CustomEvent("test:value-changed", { detail: result }));
    this._target.dispatchEvent(new CustomEvent("test:loading-changed", { detail: false }));
    return result;
  }

  abort(): void {
    this._loading = false;
    this._target.dispatchEvent(new CustomEvent("test:loading-changed", { detail: false }));
  }
}

export class MockBrowserWebSocket {
  readyState: number;
  sent: string[] = [];
  private _listeners = new Map<string, Array<{ listener: (event?: unknown) => void; once: boolean }>>();

  constructor(readyState: number) {
    this.readyState = readyState;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  addEventListener(type: string, listener: (event?: unknown) => void, options?: boolean | AddEventListenerOptions): void {
    const once = typeof options === "object" && options?.once === true;
    const entries = this._listeners.get(type) ?? [];
    entries.push({ listener, once });
    this._listeners.set(type, entries);
  }

  removeEventListener(type: string, listener: (event?: unknown) => void): void {
    const entries = this._listeners.get(type) ?? [];
    const kept = entries.filter((entry) => entry.listener !== listener);

    if (kept.length > 0) {
      this._listeners.set(type, kept);
    } else {
      this._listeners.delete(type);
    }
  }

  listenerCount(type: string): number {
    return (this._listeners.get(type) ?? []).length;
  }

  emit(type: string, event?: unknown): void {
    const entries = [...(this._listeners.get(type) ?? [])];
    const kept: Array<{ listener: (event?: unknown) => void; once: boolean }> = [];

    for (const entry of entries) {
      entry.listener(event);
      if (!entry.once) {
        kept.push(entry);
      }
    }

    if (kept.length > 0) {
      this._listeners.set(type, kept);
    } else {
      this._listeners.delete(type);
    }
  }
}

/**
 * CONFORMANCE.md vector 61: a declaration that uses only version-1 fields, and
 * the variants of it that every reader accepts as they are — a later
 * `version`, and root and descriptor keys this revision does not define.
 */
export function vector61Declarations(): Array<[label: string, declaration: WcBindableDeclaration]> {
  type Loose = WcBindableDeclaration & Record<string, unknown>;
  const base = (): Loose => ({
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
    inputs: [{ name: "url", attribute: "url" }],
    commands: [{ name: "fetch", async: true, requires: ["url"] }],
  });
  const laterVersion = (n: number) => (d: Loose): Loose => ({ ...d, version: n });
  const unknownRootKeys = (d: Loose): Loose => ({
    ...d,
    description: "Fetches a URL",
    initial: { value: null },
    "myTool:docs": { en: "Fetches a URL" },
    future: null,
  });
  const unknownDescriptorKeys = (d: Loose): Loose => ({
    ...d,
    properties: [{ ...d.properties[0], description: 42, attribute: 42, "myTool:unit": "ms" } as never],
    inputs: [{ ...d.inputs![0], async: "not a boolean", requires: 7, initial: null } as never],
    commands: [{ ...d.commands![0], attribute: 42, signature: ["string"] } as never],
  });
  return [
    ["version 2", laterVersion(2)(base())],
    ["version 2 ** 31", laterVersion(2 ** 31)(base())],
    ["unknown root keys", unknownRootKeys(base())],
    ["unknown descriptor keys", unknownDescriptorKeys(base())],
    ["all of them", unknownDescriptorKeys(unknownRootKeys(laterVersion(2)(base())))],
  ];
}
