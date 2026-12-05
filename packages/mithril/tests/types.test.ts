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
  it("createWcBindable preserves V for complete initial values and returns Partial<V> when omitted or partial", () => {
    const withFull = () => createWcBindable<Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<WcBindableState<Values>>();

    const withOmitted = () => createWcBindable<Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<WcBindableState<Partial<Values>>>();

    const withPartial = () => createWcBindable<Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<WcBindableState<Partial<Values>>>();

    expectTypeOf<WcBindableState<Values>["values"]>().toEqualTypeOf<Values>();
    expectTypeOf<WcBindableState<Values>["oncreate"]>().toEqualTypeOf<(vnode: { dom: Element }) => void>();
    expectTypeOf<WcBindableState<Values>["onremove"]>().toEqualTypeOf<() => void>();

    if (false as boolean) {
      const state = withOmitted();
      // @ts-expect-error `value` is `string | undefined` before initial sync
      state.values.value.toUpperCase();
    }
  });

  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<HTMLElement>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
