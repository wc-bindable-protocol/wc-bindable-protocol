import { describe, expect, it } from "vitest";
import { getWcBindableDeclaration, type WcBindableDeclaration } from "@wc-bindable/core";
import { createRemoteCoreProxy } from "../src/RemoteCoreProxy.js";
import { buildDeclarationFingerprint, declarationFingerprintsEqual } from "../src/declarationFingerprint.js";
import { createSyncTransportPair } from "./_helpers.js";

// SPEC-extensions.md § The `requires` hint, "Across the other extensions":
// under Extension 2 the hint travels in the declaration each side holds, and
// it is not part of the declaration fingerprint.

const declaration: WcBindableDeclaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "connected", event: "socket:connected-changed" }],
  inputs: [{ name: "url" }],
  commands: [{ name: "connect", requires: ["url"] }, { name: "send", requires: ["connected"] }],
};

describe("requires hint across the remote proxy", () => {
  it("is carried on the proxy's own declaration, with names that still resolve", () => {
    const { client } = createSyncTransportPair();
    const proxy = createRemoteCoreProxy(declaration, client);

    const proxied = getWcBindableDeclaration(proxy)!;

    expect(proxied.commands).toEqual(declaration.commands);
    // Property names are unchanged on the proxy (only event names are rewritten).
    expect(proxied.properties.map((p) => p.name)).toContain("connected");
    expect(proxied.inputs?.map((i) => i.name)).toContain("url");
  });

  it("is not part of the fingerprint: sides that differ only in the hint match", () => {
    const without: WcBindableDeclaration = {
      ...declaration,
      commands: declaration.commands!.map(({ name }) => ({ name })),
    };

    expect(declarationFingerprintsEqual(
      buildDeclarationFingerprint(declaration),
      buildDeclarationFingerprint(without),
    )).toBe(true);
  });
});
