// Type tests for @wc-bindable/vue.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { BindOptions } from "@wc-bindable/core";
import type { Ref } from "vue";
import { useWcBindable, type UseWcBindableOptions } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/vue", () => {
  it("preserves complete initial values as V, and reflects omitted or partial initial values as Partial<V>", () => {
    const withFull = () => useWcBindable<HTMLInputElement, Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<{ ref: Ref<HTMLInputElement | null>; values: Values }>();

    const withOmitted = () => useWcBindable<HTMLInputElement, Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<{ ref: Ref<HTMLInputElement | null>; values: Partial<Values> }>();

    const withPartial = () => useWcBindable<HTMLInputElement, Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<{ ref: Ref<HTMLInputElement | null>; values: Partial<Values> }>();

    if (false as boolean) {
      const { values } = withOmitted();
      // @ts-expect-error `value` is `string | undefined` before initial sync
      values.value.toUpperCase();
    }
  });

  it("the values default to a record of unknown", () => {
    const untyped = () => useWcBindable<HTMLInputElement>();
    expectTypeOf<ReturnType<typeof untyped>>().toEqualTypeOf<{ ref: Ref<HTMLInputElement | null>; values: Record<string, unknown> }>();
  });

  it("the initial values accept Partial<V> or V, and syncOn is the one bind() takes", () => {
    expectTypeOf<Parameters<typeof useWcBindable<HTMLInputElement, Values>>>().toEqualTypeOf<
      [initialValues?: Partial<Values>, options?: UseWcBindableOptions]
    >();
    expectTypeOf<UseWcBindableOptions["syncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
    expectTypeOf<UseWcBindableOptions["onUpdate"]>().toEqualTypeOf<((name: string, value: unknown) => void) | undefined>();
  });
});
