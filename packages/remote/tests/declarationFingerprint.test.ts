import { describe, it, expect } from "vitest";
import {
  buildDeclarationFingerprint,
  declarationFingerprintsEqual,
  describeFingerprintDifference,
} from "../src/declarationFingerprint.js";
import type { DeclarationFingerprint } from "../src/types.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

describe("declarationFingerprint", () => {
  it("produces deterministic sorted-deduplicated name lists", () => {
    const decl: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "x:value" },
        { name: "loading", event: "x:loading" },
      ],
      inputs: [{ name: "url" }, { name: "method" }],
      commands: [{ name: "fetch" }, { name: "abort" }],
    };
    expect(buildDeclarationFingerprint(decl)).toEqual({
      protocol: "wc-bindable",
      version: 1,
      properties: ["loading", "value"],
      inputs: ["method", "url"],
      commands: ["abort", "fetch"],
    });
  });

  it("ignores source ordering — different orderings yield equal fingerprints", () => {
    const a: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "a", event: "x:a" },
        { name: "b", event: "x:b" },
      ],
    };
    const b: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "b", event: "x:b" },
        { name: "a", event: "x:a" },
      ],
    };
    expect(
      declarationFingerprintsEqual(
        buildDeclarationFingerprint(a),
        buildDeclarationFingerprint(b),
      ),
    ).toBe(true);
  });

  it("ignores event names (only structural names matter)", () => {
    const a: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "core:value-changed" }],
    };
    const b: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "@wc-bindable/remote:value" }],
    };
    expect(
      declarationFingerprintsEqual(
        buildDeclarationFingerprint(a),
        buildDeclarationFingerprint(b),
      ),
    ).toBe(true);
  });

  it("reports inequality when a name is added", () => {
    const a: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "x:value" }],
      inputs: [{ name: "url" }],
    };
    const b: WcBindableDeclaration = {
      ...a,
      inputs: [{ name: "url" }, { name: "method" }],
    };
    expect(
      declarationFingerprintsEqual(
        buildDeclarationFingerprint(a),
        buildDeclarationFingerprint(b),
      ),
    ).toBe(false);
  });

  it("reports inequality on version change", () => {
    const a: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "x:value" }],
    };
    const b: WcBindableDeclaration = { ...a, version: 2 };
    expect(
      declarationFingerprintsEqual(
        buildDeclarationFingerprint(a),
        buildDeclarationFingerprint(b),
      ),
    ).toBe(false);
  });

  it("handles missing inputs/commands as empty arrays", () => {
    const decl: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "x:value" }],
    };
    const fp = buildDeclarationFingerprint(decl);
    expect(fp.inputs).toEqual([]);
    expect(fp.commands).toEqual([]);
  });
});

describe("describeFingerprintDifference: what the mismatch warning names", () => {
  const local: DeclarationFingerprint = {
    protocol: "wc-bindable",
    version: 1,
    properties: ["v"],
    inputs: ["url"],
    commands: ["fetch"],
  };

  it("names the list that differs and the names that are on one side only", () => {
    expect(describeFingerprintDifference(local, { ...local, commands: ["abort", "fetch"] }))
      .toBe('commands: ["abort"] only on the server');
    expect(describeFingerprintDifference(local, { ...local, inputs: ["method"] }))
      .toBe('inputs: ["method"] only on the server, ["url"] only here');
  });

  it("names every field that differs, a version included, and no field that does not", () => {
    const text = describeFingerprintDifference(local, { ...local, version: 2, properties: [] });

    expect(text).toBe('version: 1 here, 2 on the server; properties: ["v"] only here');
    expect(text).not.toContain("inputs");
    expect(text).not.toContain("commands");
  });

  it("reports a server list that holds the same names out of the canonical form", () => {
    const two = { ...local, inputs: ["a", "b"] };
    const reported = "inputs: the same names, but the server's list is not sorted and deduplicated";

    expect(describeFingerprintDifference(two, { ...two, inputs: ["b", "a"] })).toBe(reported);
    expect(describeFingerprintDifference(two, { ...two, inputs: ["a", "a", "b"] })).toBe(reported);
  });

  it("bounds what it prints of the server's names: ten per side, each cut, quoted and escaped", () => {
    const many = Array.from({ length: 50_000 }, (_, index) => `p${index}`);
    const text = describeFingerprintDifference(local, {
      ...local,
      properties: ["v", ...many],
      commands: ["fetch", "x".repeat(1_000), "line\nbreak\u001b[31m"],
    });

    expect(text).toContain('properties: ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", and 49990 more] only on the server');
    expect(text).toContain(`"${"x".repeat(64)}…"`);
    expect(text).toContain('"line\\u000abreak\\u001b[31m"');
    expect(text).not.toMatch(/[\n\u001b]/);
    expect(text.length).toBeLessThan(400);
  });
});
