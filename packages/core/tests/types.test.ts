// Type tests for @wc-bindable/core.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import { bind, getWcBindableDeclaration, isWcBindable, MIN_COMPATIBLE_VERSION } from "../src/index.js";
import type {
  BindOptions,
  SyncOnMode,
  UnbindFn,
  WcBindableConstructor,
  WcBindableDeclaration,
  WcBindableElement,
} from "../src/index.js";

/** A declaration as an author writes it: a literal, frozen by `as const`. */
const declared = {
  protocol: "wc-bindable",
  version: 1,
  properties: [{ name: "value", event: "x:value-changed" }, { name: "count", event: "x:count", getter: (event: Event) => event.type }],
  inputs: [{ name: "url", attribute: "url" }],
  commands: [{ name: "run", async: true, requires: ["value"] }],
} as const;

describe("types of @wc-bindable/core", () => {
  it("an `as const` declaration is a WcBindableDeclaration", () => {
    expectTypeOf(declared).toExtend<WcBindableDeclaration>();
    const accepted: WcBindableDeclaration = declared;
    void accepted;
  });

  it("a class with a readonly static declaration is a WcBindableConstructor", () => {
    class Element extends EventTarget {
      static readonly wcBindable = declared;
    }
    expectTypeOf(Element).toExtend<WcBindableConstructor>();
  });

  it("a declaration without the literal protocol is rejected", () => {
    // @ts-expect-error the protocol identifier is the literal "wc-bindable"
    const wrong: WcBindableDeclaration = { protocol: "other", version: 1, properties: [] };
    void wrong;
  });

  it("bind takes any target and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(bind).parameter(0).toBeUnknown();
    expectTypeOf(bind).parameter(1).toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf(bind).parameter(2).toEqualTypeOf<BindOptions | undefined>();
    expectTypeOf(bind).returns.toEqualTypeOf<UnbindFn>();
    expectTypeOf<UnbindFn>().toEqualTypeOf<() => void>();
  });

  it("syncOn takes one mode or a list of them", () => {
    expectTypeOf<SyncOnMode>().toEqualTypeOf<"call" | "connect" | "define">();
    expectTypeOf<BindOptions["syncOn"]>().toEqualTypeOf<SyncOnMode | readonly SyncOnMode[] | undefined>();
    // A list written `as const` is accepted.
    expectTypeOf<{ syncOn: readonly ["define", "connect"] }>().toMatchTypeOf<BindOptions>();
  });

  it("the discovery helpers narrow", () => {
    expectTypeOf(getWcBindableDeclaration).returns.toEqualTypeOf<WcBindableDeclaration | undefined>();
    const target: unknown = null;
    if (isWcBindable(target)) expectTypeOf(target).toEqualTypeOf<WcBindableElement>();
    expectTypeOf<typeof MIN_COMPATIBLE_VERSION>().toEqualTypeOf<1>();
  });
});
