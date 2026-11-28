import { describe, expect, it } from "vitest";
import { bind, getWcBindableDeclaration, isWcBindable, type WcBindableDeclaration } from "../src/index";

// A declaration is shared by every instance of its class, so its lists are
// typed `readonly` and nothing in core writes to one. The `as const` literal
// below is the type-level half (it must be assignable to
// WcBindableDeclaration); the deep freeze is the runtime half — in a module,
// a write to a frozen object throws.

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
  inputs: [{ name: "step", attribute: "step" }],
  commands: [{ name: "reset", async: true }],
} as const);

class Counter extends EventTarget {
  static wcBindable: WcBindableDeclaration = declaration;
  count = 0;
}

describe("a declaration with readonly, frozen lists", () => {
  it("is accepted by discovery as is", () => {
    const counter = new Counter();

    expect(isWcBindable(counter)).toBe(true);
    expect(getWcBindableDeclaration(counter)).toBe(declaration);
  });

  it("binds, syncs and unbinds without writing to it", () => {
    const counter = new Counter();
    const updates: Array<[string, unknown]> = [];

    const unbind = bind(counter, (name, value) => { updates.push([name, value]); });
    counter.dispatchEvent(new CustomEvent("counter:count-changed", { detail: 1 }));
    unbind();
    counter.dispatchEvent(new CustomEvent("counter:count-changed", { detail: 2 }));

    expect(updates).toEqual([["count", 0], ["count", 1]]);
  });
});
