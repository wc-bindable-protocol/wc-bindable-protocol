// Type tests for @wc-bindable/mithril.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import { createWcBindable, wcBindable, type OnUpdate, type UnbindFn, type WcBindableState } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/mithril", () => {
  it("createWcBindable carries the values type into the state", () => {
    expectTypeOf(createWcBindable<Values>).returns.toEqualTypeOf<WcBindableState<Values>>();
    expectTypeOf<WcBindableState<Values>["values"]>().toEqualTypeOf<Values>();
    expectTypeOf<WcBindableState<Values>["oncreate"]>().toEqualTypeOf<(vnode: { dom: Element }) => void>();
    expectTypeOf<WcBindableState<Values>["onremove"]>().toEqualTypeOf<() => void>();
  });

  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<HTMLElement>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
