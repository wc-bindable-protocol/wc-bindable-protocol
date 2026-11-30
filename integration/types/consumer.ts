/**
 * A consumer of the published types, compiled by `scripts/check-typescript-versions.mjs`
 * under the lowest and the newest TypeScript the packages support.
 *
 * It imports the built `.d.ts` of the three packages that have no framework
 * dependency, with `skipLibCheck` off, so the declaration files themselves
 * are checked and not only what this file uses of them. A construct that an
 * older compiler cannot parse, emitted into a `.d.ts` by the newer one the
 * repository builds with, fails here.
 *
 * The adapters are not part of it: their `.d.ts` import their framework's
 * types, whose own TypeScript floor applies.
 */
import { bind, getWcBindableDeclaration, isWcBindable, MIN_COMPATIBLE_VERSION } from "../../packages/core/dist/index.js";
import type { BindOptions, UnbindFn, WcBindableDeclaration } from "../../packages/core/dist/index.js";
import {
  createRemoteCoreProxy,
  PENDING_LIMIT_ERROR_CODE,
  RemoteShellProxy,
  SHELL_PENDING_LIMIT_ERROR_CODE,
  toJsonValue,
  WebSocketClientTransport,
  WebSocketServerTransport,
} from "../../packages/remote/dist/index.js";
import type {
  ClientTransport,
  JsonValue,
  RemoteCoreProxy,
  RemoteCoreProxyOptions,
  RemoteRequestOptions,
  RemoteShellProxyOptions,
  ServerTransport,
} from "../../packages/remote/dist/index.js";
import { COMPOSITE_TIERS_SYMBOL, createCompositeTarget, defineCompositeClass } from "../../packages/composite/dist/index.js";
import type { CompositeElementConstructor, CompositeInstance, CompositeTierClaim } from "../../packages/composite/dist/index.js";

const declaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "x:value-changed" }],
  inputs: [{ name: "url" }],
  commands: [{ name: "run", async: true, requires: ["value"] }],
} as const;

// core
const accepted: WcBindableDeclaration = declaration;
const options: BindOptions = { syncOn: ["define", "connect"] };
const unbind: UnbindFn = bind(new EventTarget(), (name: string, value: unknown) => void [name, value], options);
unbind();
const found: WcBindableDeclaration | undefined = getWcBindableDeclaration(new EventTarget());
const minimum: 1 = MIN_COMPATIBLE_VERSION;
export const core = [accepted, found, minimum, isWcBindable];

// remote
declare const clientTransport: ClientTransport;
declare const serverTransport: ServerTransport;
const proxyOptions: RemoteCoreProxyOptions = { maxPendingInvocations: 8, maxPreSyncQueue: 8, syncTimeoutMs: 1000, maxDepth: 16 };
const proxy: RemoteCoreProxy = createRemoteCoreProxy(declaration, clientTransport, proxyOptions);
const request: RemoteRequestOptions = { timeoutMs: 0 };
const invoked: Promise<unknown> = proxy.invokeWithOptions("run", [], request);
const acknowledged: Promise<void> = proxy.setWithAck("url", "/api");
const shellOptions: RemoteShellProxyOptions = { maxPendingCalls: 8, includeStack: false };
const shell = new RemoteShellProxy(new EventTarget(), serverTransport, shellOptions);
const pendingLimit: "WCB_REMOTE_PENDING_LIMIT" = PENDING_LIMIT_ERROR_CODE;
const shellPendingLimit: "WCB_REMOTE_SHELL_PENDING_LIMIT" = SHELL_PENDING_LIMIT_ERROR_CODE;
const checked = toJsonValue({ a: [1, "two", null] });
const value: JsonValue | undefined = checked.ok ? checked.value : undefined;
export const remote = [invoked, acknowledged, shell, pendingLimit, shellPendingLimit, value, WebSocketClientTransport, WebSocketServerTransport];

// composite
const target = createCompositeTarget({ sources: {} });
const claim: CompositeTierClaim = target[COMPOSITE_TIERS_SYMBOL];
export async function author(): Promise<CompositeElementConstructor> {
  const Base = await defineCompositeClass({ sources: [{ id: "ai", tag: "ai-agent" }] });
  class Workbench extends Base {
    connectedCallback(): void {
      super.connectedCallback();
      this["ai.prompt"] = "";
    }
  }
  const instance: CompositeInstance = new Workbench();
  void instance;
  return Workbench;
}
export const composite = [claim];
