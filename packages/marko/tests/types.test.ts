// Type tests for @wc-bindable/marko.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { BindOptions } from "@wc-bindable/core";
import { wcBindable, type OnUpdate, type UnbindFn, type WcBindableOptions } from "../src/index.js";

describe("types of @wc-bindable/marko", () => {
  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<HTMLElement>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf<OnUpdate>().toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf(wcBindable).parameter(2).toEqualTypeOf<WcBindableOptions | undefined>();
    expectTypeOf<WcBindableOptions["syncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
