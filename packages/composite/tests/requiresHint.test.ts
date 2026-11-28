import { describe, expect, it } from "vitest";
import { getWcBindableDeclaration, type WcBindableDeclaration } from "@wc-bindable/core";
import { planComposition } from "../src/index.js";

// SPEC-extensions.md Extension 4 § 9, CONFORMANCE.md vector C54: a source
// command's `requires` names source members, so the shell rewrites each name
// to the composed name of that same source member, or leaves it out. It is
// never copied.

const socket: WcBindableDeclaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "connected", event: "socket:connected-changed" },
    { name: "message", event: "socket:message" },
  ],
  inputs: [{ name: "url" }, { name: "connected" }],
  commands: [
    { name: "connect", requires: ["url"] },
    { name: "send", requires: ["connected"] },
    { name: "resend", requires: ["connected", "url"] },
    { name: "close" },
  ],
};

// A second source with the same member names: nothing of it may leak into the
// first source's hints.
const other: WcBindableDeclaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "connected", event: "other:connected-changed" }],
  inputs: [{ name: "url" }],
  commands: [{ name: "ping", requires: ["connected"] }],
};

const sources = () => new Map([["sock", socket], ["other", other]]);

const requiresOf = (declaration: WcBindableDeclaration) =>
  Object.fromEntries((declaration.commands ?? []).map((c) => [c.name, c.requires]));

describe("C54: composed requires hint", () => {
  it("rewrites every name to the composed name of the same source member", () => {
    const { declaration } = planComposition(sources(), "all-prefixed", { localFacade: false });

    expect(requiresOf(declaration)).toEqual({
      "sock.connect": ["sock.url"],
      "sock.send": ["sock.connected"],
      "sock.resend": ["sock.connected", "sock.url"],
      "sock.close": undefined,
      "other.ping": ["other.connected"],
    });
  });

  it("uses explicit composed names, preferring the property when a member is exposed both ways", () => {
    const { declaration } = planComposition(
      sources(),
      {
        properties: { online: { source: "sock", name: "connected" } },
        inputs: {
          endpoint: { source: "sock", name: "url" },
          forceOnline: { source: "sock", name: "connected" },
        },
        commands: {
          send: { source: "sock", name: "send" },
          connect: { source: "sock", name: "connect" },
        },
      },
      { localFacade: false },
    );

    expect(requiresOf(declaration)).toEqual({ send: ["online"], connect: ["endpoint"] });
  });

  it("falls back to the composed input when the member is not exposed as a property", () => {
    const { declaration } = planComposition(
      sources(),
      {
        properties: {},
        inputs: { forceOnline: { source: "sock", name: "connected" } },
        commands: { send: { source: "sock", name: "send" } },
      },
      { localFacade: false },
    );

    expect(requiresOf(declaration)).toEqual({ send: ["forceOnline"] });
  });

  it("leaves out a name whose member is not exposed, and omits a hint left empty", () => {
    const { declaration } = planComposition(
      sources(),
      {
        properties: { online: { source: "sock", name: "connected" } },
        inputs: {},
        commands: {
          resend: { source: "sock", name: "resend" },
          connect: { source: "sock", name: "connect" },
        },
      },
      { localFacade: false },
    );

    // `url` is not exposed: `resend` keeps the name it can express, and
    // `connect` — whose only name was `url` — carries no hint at all.
    expect(requiresOf(declaration)).toEqual({ resend: ["online"], connect: undefined });
    expect(declaration.commands?.find((c) => c.name === "connect")).not.toHaveProperty("requires");
  });

  it("never substitutes a same-named member of another source", () => {
    const { declaration } = planComposition(
      sources(),
      {
        // Only the OTHER source's `connected` is exposed.
        properties: { connected: { source: "other", name: "connected" } },
        commands: { send: { source: "sock", name: "send" } },
      },
      { localFacade: false },
    );

    expect(declaration.commands?.[0]).toEqual({ name: "send" });
  });

  it("drops a name the source declares nowhere, and a repeated name once rewritten", () => {
    const sloppy: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "ready", event: "s:ready" }],
      commands: [{ name: "go", requires: ["ready", "nowhere", "ready"] }],
    };

    const { declaration } = planComposition(new Map([["s", sloppy]]), "all-prefixed", { localFacade: false });

    expect(requiresOf(declaration)).toEqual({ "s.go": ["s.ready"] });
  });

  it("keeps the async hint alongside, and emits a frozen list in a valid declaration", () => {
    const source: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "ready", event: "s:ready" }],
      commands: [{ name: "run", async: true, requires: ["ready"] }],
    };

    const { declaration } = planComposition(new Map([["s", source]]), "all-prefixed", { localFacade: false });
    const command = declaration.commands![0];

    expect(command).toEqual({ name: "s.run", async: true, requires: ["s.ready"] });
    expect(Object.isFrozen(command.requires)).toBe(true);
    // The synthesized declaration passes core discovery (C1).
    class Shell extends EventTarget { static wcBindable = declaration; }
    expect(getWcBindableDeclaration(new Shell())).toBe(declaration);
  });
});
