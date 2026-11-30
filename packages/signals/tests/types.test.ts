// Type tests for @wc-bindable/signals.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { Signal } from "signal-polyfill";
import { createWcBindable, wcBindable, type OnUpdate, type UnbindFn, type WcBindableBinder } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/signals", () => {
  it("createWcBindable carries the values type into the binder", () => {
    expectTypeOf(createWcBindable<Values>).returns.toEqualTypeOf<WcBindableBinder<Values>>();
    expectTypeOf<WcBindableBinder<Values>["signals"]>().toEqualTypeOf<{ value: Signal.State<string>; count: Signal.State<number> }>();
    expectTypeOf<WcBindableBinder<Values>["bind"]>().toEqualTypeOf<(el: Element) => void>();
    expectTypeOf<WcBindableBinder<Values>["unbind"]>().toEqualTypeOf<() => void>();
    expectTypeOf(createWcBindable<Values>).parameter(0).toEqualTypeOf<Partial<Values> | undefined>();
  });

  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<Element>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf<OnUpdate>().toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
