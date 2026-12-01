import { describe, expect, it } from "vitest";
import {
  describeMalformedSync,
  isClientMessage,
  isServerMessage,
  isReservedRemoteName,
  RESERVED_REMOTE_NAMES,
} from "../src/transport/messageValidation.js";

/** The wire baseline of a `sync` response (SPEC-extensions.md § Wire baseline). */
const capabilities = { setAck: true, undefinedProperties: true, getterFailures: true };
const declarationFingerprint = { protocol: "wc-bindable", version: 1, properties: ["value"], inputs: [], commands: [] };
/** A well-formed `sync` response with `overrides` applied; a key set to `undefined` is removed. */
function sync(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const message: Record<string, unknown> = { type: "sync", values: {}, capabilities, declarationFingerprint };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete message[key];
    else message[key] = value;
  }
  return message;
}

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
    expect(isServerMessage(sync({ values: { "@wc-bindable/x": 1 } }))).toBe(false);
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

    expect(isServerMessage(sync())).toBe(true);
    expect(isServerMessage(sync({ values: { value: 1 }, getterFailures: ["loading"] }))).toBe(true);
    // A name in more than one of the three lists, or twice in one, is malformed.
    expect(isServerMessage(sync({ values: { value: 1 }, getterFailures: ["value"] }))).toBe(false);
    expect(isServerMessage(sync({ values: { value: 1 }, undefinedProperties: ["value"] }))).toBe(false);
    expect(isServerMessage(sync({ undefinedProperties: ["loading"], getterFailures: ["loading"] }))).toBe(false);
    expect(isServerMessage(sync({ undefinedProperties: ["loading", "loading"] }))).toBe(false);
    expect(isServerMessage(sync({ undefinedProperties: ["loading", "value"] }))).toBe(true);
    expect(isServerMessage(sync({ values: null }))).toBe(false);
    expect(isServerMessage(sync({ values: reservedSyncValues }))).toBe(false);
    expect(isServerMessage(sync({ capabilities: { ...capabilities, setAck: "yes" } }))).toBe(false);
    expect(isServerMessage(sync({ getterFailures: [1] }))).toBe(false);
    expect(isServerMessage(sync({ undefinedProperties: "loading" }))).toBe(false);
    expect(isServerMessage(sync({ undefinedProperties: [1, 2] }))).toBe(false);
    // A response without the wire baseline is not a well-formed sync.
    expect(isServerMessage({ type: "sync", values: {} })).toBe(false);
    expect(isServerMessage(sync({ capabilities: undefined }))).toBe(false);
    expect(isServerMessage(sync({ declarationFingerprint: undefined }))).toBe(false);

    expect(isServerMessage({ type: "update", name: "value" })).toBe(true);
    expect(isServerMessage({ type: "update", name: "prototype" })).toBe(false);
    expect(isServerMessage({ type: "return", id: "1", value: 42 })).toBe(true);
    expect(isServerMessage({ type: "throw", id: "2", error: "boom" })).toBe(true);
    expect(isServerMessage({ type: "return", id: 1 })).toBe(false);
    expect(isServerMessage({ type: "throw", id: 2 })).toBe(false);
  });

  describe("describeMalformedSync", () => {
    it("returns null for a well-formed sync, with or without the optional lists", () => {
      expect(describeMalformedSync(sync())).toBeNull();
      expect(describeMalformedSync(sync({ values: { value: 1 }, getterFailures: [], undefinedProperties: ["loading"] }))).toBeNull();
    });

    it("ignores unknown sibling fields on the envelope and on the nested metadata objects", () => {
      expect(describeMalformedSync(sync({
        future: 1,
        capabilities: { ...capabilities, future: "x" },
        declarationFingerprint: { ...declarationFingerprint, future: [] },
      }))).toBeNull();
    });

    it("names the field that is wrong", () => {
      const cases: Array<[unknown, string]> = [
        [null, "the envelope is not an object"],
        [sync({ values: undefined }), "`values` is missing"],
        [sync({ values: [] }), "`values` is missing or is not an object"],
        [sync({ values: JSON.parse('{"__proto__":1}') }), '`values` holds the reserved name "__proto__"'],
        [sync({ getterFailures: "value" }), "`getterFailures`"],
        [sync({ undefinedProperties: [1] }), "`undefinedProperties`"],
        [sync({ declarationFingerprint: "x" }), "`declarationFingerprint` is not an object"],
        [sync({ declarationFingerprint: { ...declarationFingerprint, version: "1" } }), "`declarationFingerprint.version`"],
        [sync({ declarationFingerprint: { ...declarationFingerprint, properties: undefined } }), "`declarationFingerprint.properties`"],
        [sync({ declarationFingerprint: { ...declarationFingerprint, inputs: [1] } }), "`declarationFingerprint.inputs`"],
        [sync({ declarationFingerprint: { ...declarationFingerprint, commands: "run" } }), "`declarationFingerprint.commands`"],
      ];
      for (const [envelope, expected] of cases) {
        expect(describeMalformedSync(envelope)).toContain(expected);
      }
    });

    // The wire baseline: what a producer older than the supported format,
    // or one that does not implement it, leaves out.
    it("names the part of the wire baseline that is missing", () => {
      const cases: Array<[unknown, string]> = [
        [sync({ capabilities: undefined }), "`capabilities` is missing"],
        [sync({ capabilities: [] }), "`capabilities` is not an object"],
        [sync({ capabilities: {} }), "`capabilities.setAck` is not `true`"],
        [sync({ capabilities: { ...capabilities, setAck: false } }), "`capabilities.setAck` is not `true`"],
        [sync({ capabilities: { setAck: true, getterFailures: true } }), "`capabilities.undefinedProperties` is not `true`"],
        [sync({ capabilities: { setAck: true, undefinedProperties: true } }), "`capabilities.getterFailures` is not `true`"],
        [sync({ capabilities: { ...capabilities, getterFailures: 1 } }), "`capabilities.getterFailures` is not `true`"],
        [sync({ declarationFingerprint: undefined }), "`declarationFingerprint` is missing"],
        [sync({ declarationFingerprint: { version: 1, properties: ["value"], inputs: [], commands: [] } }), "`declarationFingerprint.protocol` is not a string"],
        [sync({ declarationFingerprint: { ...declarationFingerprint, protocol: 1 } }), "`declarationFingerprint.protocol` is not a string"],
      ];
      for (const [envelope, expected] of cases) {
        expect(describeMalformedSync(envelope)).toContain(expected);
      }
    });
  });
});
