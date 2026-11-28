import { describe, expect, it } from "vitest";
import { bind, type WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy, RemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import { RemoteShellProxy } from "../src/RemoteShellProxy.js";
import { buildDeclarationFingerprint } from "../src/declarationFingerprint.js";
import { createSyncTransportPair } from "./_helpers.js";

// The declaration lists are typed `readonly` in @wc-bindable/core, so a
// declaration written `as const` can be handed to every API here without a
// cast. The deep freeze checks the other half: none of them writes to it.

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

const declaration = deepFreeze({
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "count", event: "counter:count-changed" }],
  inputs: [{ name: "step" }],
  commands: [{ name: "reset", async: true }],
} as const);

class CounterCore extends EventTarget {
  static wcBindable: WcBindableDeclaration = declaration;
  count = 3;
  step = 1;
  reset(): number {
    this.count = 0;
    this.dispatchEvent(new CustomEvent("counter:count-changed", { detail: 0 }));
    return this.count;
  }
}

describe("a declaration with readonly, frozen lists", () => {
  it("drives a proxy and a shell end to end", async () => {
    const { client, server } = createSyncTransportPair();
    const core = new CounterCore();
    new RemoteShellProxy(core, server);
    const proxy = createRemoteCoreProxy(declaration, client);
    const updates: Array<[string, unknown]> = [];
    bind(proxy, (name, value) => { updates.push([name, value]); });

    await proxy.setWithAck("step", 5);
    await expect(proxy.invoke("reset")).resolves.toBe(0);

    expect(core.step).toBe(5);
    expect(updates).toEqual([["count", 3], ["count", 0]]);
  });

  it("is accepted by the RemoteCoreProxy constructor and the fingerprint builder", () => {
    const { client } = createSyncTransportPair();

    expect(() => new RemoteCoreProxy(declaration, client)).not.toThrow();
    expect(buildDeclarationFingerprint(declaration)).toEqual({
      protocol: "wc-bindable",
      version: 1,
      properties: ["count"],
      inputs: ["step"],
      commands: ["reset"],
    });
  });
});
