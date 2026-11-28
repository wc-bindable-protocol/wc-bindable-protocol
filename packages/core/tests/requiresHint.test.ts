import { describe, expect, it } from "vitest";
import { bind, getWcBindableDeclaration, isWcBindable } from "../src/index";

// SPEC-extensions.md § The `requires` hint, CONFORMANCE.md vector 45: core
// checks the field's type and does nothing else with it. A name that is
// declared nowhere is a declaration error for tooling to report — it does not
// make the target unbindable.

// Passed to `declare()` for a command descriptor that has no `requires` key at
// all — as opposed to one whose `requires` is `undefined`.
const ABSENT = Symbol("no requires field");

function declare(requires: unknown) {
  const send = requires === ABSENT ? { name: "send" } : { name: "send", requires };
  return class extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "connected", event: "t:connected-changed" }],
      inputs: [{ name: "url" }],
      commands: [send, { name: "close" }],
    };
    connected = false;
  };
}

describe("vector 45: commands[].requires", () => {
  it.each([
    ["a property name", ["connected"]],
    ["an input name", ["url"]],
    ["several names", ["connected", "url"]],
    ["an empty list", []],
    ["a repeated name", ["connected", "connected"]],
    ["a name declared nowhere", ["not-declared-anywhere"]],
    ["a frozen list", Object.freeze(["connected"])],
  ])("accepts %s", (_label, requires) => {
    const target = new (declare(requires))();

    expect(isWcBindable(target)).toBe(true);
    expect(getWcBindableDeclaration(target)?.commands?.[0].requires).toBe(requires);
  });

  it.each([
    ["a bare string", "connected"],
    ["a number entry", [42]],
    ["an empty string entry", [""]],
    ["a null entry", ["connected", null]],
    // eslint-disable-next-line no-sparse-arrays
    ["a sparse list", [, "connected"]],
    ["an array-like object", { 0: "connected", length: 1 }],
    ["null", null],
    ["a boolean", true],
  ])("invalidates the declaration for %s", (_label, requires) => {
    const target = new (declare(requires))();

    expect(isWcBindable(target)).toBe(false);
    expect(getWcBindableDeclaration(target)).toBeUndefined();
  });

  it("does not throw on a hostile list", () => {
    const hostile = new Proxy(["connected"], {
      get(target, key, receiver) {
        if (key === "0") throw new Error("trap");
        return Reflect.get(target, key, receiver);
      },
    });
    const target = new (declare(hostile))();

    expect(() => isWcBindable(target)).not.toThrow();
    expect(isWcBindable(target)).toBe(false);
  });

  it("leaves bind() unchanged: same updates, same listeners", () => {
    const run = (requires: unknown) => {
      const target = new (declare(requires))();
      // Count the reads of the declared property the hint may name.
      let reads = 0;
      Object.defineProperty(target, "connected", {
        configurable: true,
        get() { reads++; return false; },
      });
      const added: string[] = [];
      const originalAdd = target.addEventListener.bind(target);
      target.addEventListener = ((type: string, ...rest: [EventListener]) => {
        added.push(type);
        return originalAdd(type, ...rest);
      }) as typeof target.addEventListener;
      const updates: Array<[string, unknown]> = [];
      const unbind = bind(target, (name, value) => { updates.push([name, value]); });
      target.dispatchEvent(new CustomEvent("t:connected-changed", { detail: true }));
      unbind();
      return { added, updates, reads };
    };

    // The vector's pair: `["connected"]` against a declaration without the field.
    const named = run(["connected"]);
    const absent = run(ABSENT);
    expect(named).toEqual(absent);
    expect(named.updates).toEqual([["connected", false], ["connected", true]]);
    expect(named.added).toEqual(["t:connected-changed"]);
    // Read once, for the initial sync, because it is a declared property —
    // naming it in `requires` adds no read.
    expect(named.reads).toBe(1);

    expect(run(["connected", "url"])).toEqual(absent);
    expect(run(undefined)).toEqual(absent);
  });

  it("never reads a member because the hint names it", () => {
    const reads: string[] = [];
    class Target extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        inputs: [{ name: "url" }],
        commands: [{ name: "connect", requires: ["url"] }],
      };
      get url() { reads.push("url"); return "/api"; }
    }
    const target = new Target();

    expect(isWcBindable(target)).toBe(true);
    bind(target, () => {})();

    expect(reads).toEqual([]);
  });
});
