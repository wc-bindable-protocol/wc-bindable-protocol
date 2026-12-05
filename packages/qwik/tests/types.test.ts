// Type tests for @wc-bindable/qwik.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { BindOptions } from "@wc-bindable/core";
import type { Signal } from "@builder.io/qwik";
import { useWcBindable, type UseWcBindableOptions } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/qwik", () => {
  it("preserves complete initial values as V, and reflects omitted or partial initial values as Partial<V>", () => {
    const withFull = () => useWcBindable<HTMLInputElement, Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<{ ref: Signal<HTMLInputElement | undefined>; values: Values }>();

    const withOmitted = () => useWcBindable<HTMLInputElement, Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<{ ref: Signal<HTMLInputElement | undefined>; values: Partial<Values> }>();

    const withPartial = () => useWcBindable<HTMLInputElement, Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<{ ref: Signal<HTMLInputElement | undefined>; values: Partial<Values> }>();

    if (false as boolean) {
      const { values } = withOmitted();
      // @ts-expect-error `value` is `string | undefined` before initial sync
      values.value.toUpperCase();
    }
  });

  it("the values default to a record of unknown", () => {
    const untyped = () => useWcBindable<HTMLInputElement>();
    expectTypeOf<ReturnType<typeof untyped>>().toEqualTypeOf<{ ref: Signal<HTMLInputElement | undefined>; values: Record<string, unknown> }>();
  });

  it("the initial values accept Partial<V> or V, and syncOn is the one bind() takes", () => {
    expectTypeOf<Parameters<typeof useWcBindable<HTMLInputElement, Values>>>().toEqualTypeOf<
      [initialValues?: Partial<Values>, options?: UseWcBindableOptions]
    >();
    expectTypeOf<UseWcBindableOptions["syncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
  });
});

// The Qwik 2.x entry point has the same shape, on the signal type of Qwik 2.
import type { Signal as SignalV2 } from "@qwik.dev/core";
import { useWcBindable as useWcBindableV2 } from "../src/v2.js";

describe("types of @wc-bindable/qwik/v2", () => {
  it("preserves complete initial values as V, and reflects omitted or partial initial values as Partial<V>", () => {
    const withFull = () => useWcBindableV2<HTMLInputElement, Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<{
      ref: SignalV2<HTMLInputElement | undefined>;
      values: Values;
    }>();

    const withOmitted = () => useWcBindableV2<HTMLInputElement, Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<{
      ref: SignalV2<HTMLInputElement | undefined>;
      values: Partial<Values>;
    }>();
  });
});
