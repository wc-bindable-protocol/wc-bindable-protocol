// Type tests for @wc-bindable/remote.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import {
  buildDeclarationFingerprint,
  createRemoteCoreProxy,
  PENDING_LIMIT_ERROR_CODE,
  RemoteCoreProxy,
  RemoteShellProxy,
  SHELL_PENDING_LIMIT_ERROR_CODE,
  toJsonValue,
  WebSocketClientTransport,
  WebSocketServerTransport,
} from "../src/index.js";
import type {
  ClientMessage,
  ClientTransport,
  DeclarationFingerprint,
  JsonValue,
  JsonValueResult,
  Logger,
  RemoteCoreProxyOptions,
  RemoteRequestOptions,
  RemoteShellProxyOptions,
  ServerMessage,
  ServerTransport,
} from "../src/index.js";

const declared = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "x:value-changed" }],
  inputs: [{ name: "url" }],
  commands: [{ name: "run", async: true }],
} as const;
// Values, because vitest also runs this file. Only their types matter.
const clientTransport = {} as ClientTransport;
const serverTransport = {} as ServerTransport;

describe("types of @wc-bindable/remote", () => {
  it("an `as const` declaration is accepted wherever a declaration is expected", () => {
    expectTypeOf(createRemoteCoreProxy).toBeCallableWith(declared, clientTransport);
    expectTypeOf(buildDeclarationFingerprint).toBeCallableWith(declared);
    expectTypeOf(buildDeclarationFingerprint).returns.toEqualTypeOf<DeclarationFingerprint>();
  });

  it("the factory returns a RemoteCoreProxy, which is an EventTarget", () => {
    expectTypeOf(createRemoteCoreProxy).returns.toEqualTypeOf<RemoteCoreProxy>();
    expectTypeOf<RemoteCoreProxy>().toExtend<EventTarget>();
    expectTypeOf(createRemoteCoreProxy).parameter(2).toEqualTypeOf<RemoteCoreProxyOptions | undefined>();
  });

  it("the call surface of the proxy", () => {
    type Proxy = RemoteCoreProxy;
    expectTypeOf<Proxy["set"]>().toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf<Proxy["setWithAck"]>().toEqualTypeOf<(name: string, value: unknown) => Promise<void>>();
    expectTypeOf<Proxy["setWithAckOptions"]>().toEqualTypeOf<(name: string, value: unknown, options: RemoteRequestOptions) => Promise<void>>();
    expectTypeOf<Proxy["invoke"]>().toEqualTypeOf<(name: string, ...args: unknown[]) => Promise<unknown>>();
    expectTypeOf<Proxy["invokeWithOptions"]>().toEqualTypeOf<(name: string, args: unknown[], options?: RemoteRequestOptions) => Promise<unknown>>();
    expectTypeOf<Proxy["reconnect"]>().toEqualTypeOf<(transport: ClientTransport) => void>();
    expectTypeOf<Proxy["dispose"]>().toEqualTypeOf<() => void>();
    expectTypeOf<RemoteRequestOptions>().toEqualTypeOf<{ signal?: AbortSignal; timeoutMs?: number }>();
  });

  it("the removed (name, options, ...args) form of invokeWithOptions does not compile", () => {
    const call = (proxy: RemoteCoreProxy) => {
      // @ts-expect-error the second argument is the argument array
      void proxy.invokeWithOptions("run", { timeoutMs: 0 }, 1, 2);
      void proxy.invokeWithOptions("run", [1, 2], { timeoutMs: 0 });
    };
    void call;
  });

  it("the removed options are not accepted", () => {
    // @ts-expect-error preSyncBehavior was removed in 0.13
    const options: RemoteCoreProxyOptions = { preSyncBehavior: "eager" };
    void options;
  });

  it("the package's own error codes are literal types", () => {
    expectTypeOf<typeof PENDING_LIMIT_ERROR_CODE>().toEqualTypeOf<"WCB_REMOTE_PENDING_LIMIT">();
    expectTypeOf<typeof SHELL_PENDING_LIMIT_ERROR_CODE>().toEqualTypeOf<"WCB_REMOTE_SHELL_PENDING_LIMIT">();
  });

  it("the limits are numbers on the side they belong to", () => {
    expectTypeOf<RemoteCoreProxyOptions>().toExtend<{
      maxPendingInvocations?: number;
      maxPreSyncQueue?: number;
      syncTimeoutMs?: number;
      maxDepth?: number;
      logger?: Logger;
    }>();
    expectTypeOf<RemoteShellProxyOptions>().toExtend<{
      maxPendingCalls?: number;
      maxSyncUpdateBuffer?: number;
      maxDepth?: number;
      includeStack?: boolean;
      includeCause?: boolean;
      logger?: Logger;
    }>();
  });

  it("the shell takes a Core and a server transport", () => {
    expectTypeOf(RemoteShellProxy).toBeConstructibleWith(new EventTarget(), serverTransport);
    expectTypeOf(RemoteShellProxy).toBeConstructibleWith(new EventTarget(), serverTransport, { maxPendingCalls: 8 });
    expectTypeOf<RemoteShellProxy["dispose"]>().toEqualTypeOf<() => void>();
  });

  it("a transport carries messages of its direction", () => {
    expectTypeOf<ClientTransport["send"]>().toEqualTypeOf<(message: ClientMessage) => void>();
    expectTypeOf<ServerTransport["send"]>().toEqualTypeOf<(message: ServerMessage) => void>();
    expectTypeOf<WebSocketClientTransport>().toExtend<ClientTransport>();
    expectTypeOf<WebSocketServerTransport>().toExtend<ServerTransport>();
  });

  it("a message is discriminated by its type", () => {
    const read = (message: ServerMessage) => {
      if (message.type === "update") expectTypeOf(message.name).toEqualTypeOf<string>();
      if (message.type === "return") expectTypeOf(message.id).toEqualTypeOf<string>();
    };
    void read;
  });

  it("toJsonValue reports why a value was refused", () => {
    expectTypeOf(toJsonValue).returns.toEqualTypeOf<JsonValueResult>();
    const result = toJsonValue(1);
    if (result.ok) {
      expectTypeOf(result.value).toEqualTypeOf<JsonValue>();
    } else {
      expectTypeOf(result.reason).toEqualTypeOf<string>();
      expectTypeOf(result.resourceLimit).toEqualTypeOf<boolean>();
    }
  });
});
