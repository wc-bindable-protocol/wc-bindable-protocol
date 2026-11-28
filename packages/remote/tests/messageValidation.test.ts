import { describe, expect, it } from "vitest";
import {
  describeMalformedSync,
  isClientMessage,
  isServerMessage,
  isReservedRemoteName,
  RESERVED_REMOTE_NAMES,
} from "../src/transport/messageValidation.js";

describe("messageValidation", () => {
  it("recognizes reserved remote names", () => {
    for (const name of RESERVED_REMOTE_NAMES) {
      expect(isReservedRemoteName(name)).toBe(true);
    }
    expect(isReservedRemoteName("value")).toBe(false);
  });

  it("reserves the @wc-bindable/ prefix case-insensitively (§ Reserved names, rule 1)", () => {
    for (const name of ["@wc-bindable/x", "@WC-BINDABLE/x", "@Wc-Bindable/remote:value", "@wc-bindable/"]) {
      expect(isReservedRemoteName(name), name).toBe(true);
    }
    // Only a leading match counts, and only the full 13 characters.
    for (const name of ["x@wc-bindable/", "@wc-bindable", "wc-bindable/x", "@wc-bindablex/y"]) {
      expect(isReservedRemoteName(name), name).toBe(false);
    }
  });

  it("drops inbound messages that carry a name in the reserved prefix", () => {
    expect(isClientMessage({ type: "set", name: "@wc-bindable/x", value: 1 })).toBe(false);
    expect(isClientMessage({ type: "cmd", name: "@WC-Bindable/x", id: "1", args: [] })).toBe(false);
    expect(isServerMessage({ type: "update", name: "@wc-bindable/x", value: 1 })).toBe(false);
    expect(isServerMessage({ type: "sync", values: { "@wc-bindable/x": 1 } })).toBe(false);
  });

  it("rejects non-record client messages and unknown client message types", () => {
    expect(isClientMessage(null)).toBe(false);
    expect(isClientMessage([])).toBe(false);
    expect(isClientMessage({})).toBe(false);
    expect(isClientMessage({ type: "unknown" })).toBe(false);
  });

  it("validates client set/cmd shapes including reserved names and required args", () => {
    expect(isClientMessage({ type: "set", name: "url" })).toBe(true);
    expect(isClientMessage({ type: "set", name: "url", id: 1 })).toBe(false);
    expect(isClientMessage({ type: "set", name: "", value: 1 })).toBe(false);
    expect(isClientMessage({ type: "set", name: "__proto__", value: 1 })).toBe(false);

    expect(isClientMessage({ type: "cmd", name: "doFetch", id: "1", args: [] })).toBe(true);
    expect(isClientMessage({ type: "cmd", name: "", id: "1", args: [] })).toBe(false);
    expect(isClientMessage({ type: "cmd", name: "constructor", id: "1", args: [] })).toBe(false);
    expect(isClientMessage({ type: "cmd", name: "doFetch", id: "", args: [] })).toBe(false);
    expect(isClientMessage({ type: "cmd", name: "doFetch", id: "1", args: "nope" })).toBe(false);
  });

  it("rejects non-record server messages and unknown server message types", () => {
    expect(isServerMessage(null)).toBe(false);
    expect(isServerMessage([])).toBe(false);
    expect(isServerMessage({})).toBe(false);
    expect(isServerMessage({ type: "unknown" })).toBe(false);
  });

  it("validates sync/update/return/throw server messages", () => {
    const reservedSyncValues = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;

    expect(isServerMessage({ type: "sync", values: null })).toBe(false);
    expect(isServerMessage({
      type: "sync",
      values: { value: 1 },
      capabilities: { setAck: true },
      getterFailures: ["value"],
    })).toBe(true);
    expect(isServerMessage({
      type: "sync",
      values: reservedSyncValues,
    })).toBe(false);
    expect(isServerMessage({
      type: "sync",
      values: {},
      capabilities: { setAck: "yes" },
    })).toBe(false);
    expect(isServerMessage({
      type: "sync",
      values: {},
      getterFailures: [1],
    })).toBe(false);

    expect(isServerMessage({
      type: "sync",
      values: {},
      undefinedProperties: ["loading", "value"],
    })).toBe(true);
    expect(isServerMessage({
      type: "sync",
      values: {},
      undefinedProperties: "loading",
    })).toBe(false);
    expect(isServerMessage({
      type: "sync",
      values: {},
      undefinedProperties: [1, 2],
    })).toBe(false);

    expect(isServerMessage({ type: "update", name: "value" })).toBe(true);
    expect(isServerMessage({ type: "update", name: "prototype" })).toBe(false);
    expect(isServerMessage({ type: "return", id: "1", value: 42 })).toBe(true);
    expect(isServerMessage({ type: "throw", id: "2", error: "boom" })).toBe(true);
    expect(isServerMessage({ type: "return", id: 1 })).toBe(false);
    expect(isServerMessage({ type: "throw", id: 2 })).toBe(false);
  });

  describe("describeMalformedSync", () => {
    const fingerprint = { protocol: "wc-bindable", version: 1, properties: ["value"], inputs: [], commands: [] };

    it("returns null for a well-formed sync, with or without the optional fields", () => {
      expect(describeMalformedSync({ type: "sync", values: {} })).toBeNull();
      expect(describeMalformedSync({
        type: "sync",
        values: { value: 1 },
        capabilities: { setAck: true },
        getterFailures: [],
        undefinedProperties: ["loading"],
        declarationFingerprint: fingerprint,
      })).toBeNull();
    });

    it("accepts a fingerprint without `protocol`: a legacy emitter, not a malformed one", () => {
      const { protocol: _protocol, ...legacy } = fingerprint;
      expect(describeMalformedSync({ type: "sync", values: {}, declarationFingerprint: legacy })).toBeNull();
    });

    it("ignores unknown sibling fields on the envelope and on the nested metadata objects", () => {
      expect(describeMalformedSync({
        type: "sync",
        values: {},
        future: 1,
        capabilities: { setAck: true, future: "x" },
        declarationFingerprint: { ...fingerprint, future: [] },
      })).toBeNull();
    });

    it("names the field that is wrong", () => {
      const cases: Array<[unknown, string]> = [
        [null, "the envelope is not an object"],
        [{ type: "sync" }, "`values` is missing"],
        [{ type: "sync", values: [] }, "`values` is missing or is not an object"],
        [{ type: "sync", values: JSON.parse('{"__proto__":1}') }, '`values` holds the reserved name "__proto__"'],
        [{ type: "sync", values: {}, capabilities: [] }, "`capabilities`"],
        [{ type: "sync", values: {}, getterFailures: "value" }, "`getterFailures`"],
        [{ type: "sync", values: {}, undefinedProperties: [1] }, "`undefinedProperties`"],
        [{ type: "sync", values: {}, declarationFingerprint: "x" }, "`declarationFingerprint` is not an object"],
        [{ type: "sync", values: {}, declarationFingerprint: { ...fingerprint, protocol: 1 } }, "`declarationFingerprint.protocol`"],
        [{ type: "sync", values: {}, declarationFingerprint: { ...fingerprint, version: "1" } }, "`declarationFingerprint.version`"],
        [{ type: "sync", values: {}, declarationFingerprint: { ...fingerprint, properties: undefined } }, "`declarationFingerprint.properties`"],
        [{ type: "sync", values: {}, declarationFingerprint: { ...fingerprint, inputs: [1] } }, "`declarationFingerprint.inputs`"],
        [{ type: "sync", values: {}, declarationFingerprint: { ...fingerprint, commands: "run" } }, "`declarationFingerprint.commands`"],
      ];
      for (const [envelope, expected] of cases) {
        expect(describeMalformedSync(envelope)).toContain(expected);
      }
    });
  });
});