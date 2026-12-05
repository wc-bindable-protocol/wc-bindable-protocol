// Type tests for @wc-bindable/solid.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { Accessor } from "solid-js";
import { createWcBindable, wcBindable, wcBindableRef, type WcBindableDirective, type WcBindableOptions } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/solid", () => {
  it("createWcBindable returns V for complete initial values and Partial<V> when omitted or partial", () => {
    const withFull = () => createWcBindable<Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<readonly [Accessor<Values>, (el: HTMLElement) => void]>();

    const withOmitted = () => createWcBindable<Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<readonly [Accessor<Partial<Values>>, (el: HTMLElement) => void]>();

    const withPartial = () => createWcBindable<Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<readonly [Accessor<Partial<Values>>, (el: HTMLElement) => void]>();

    const untyped = () => createWcBindable();
    expectTypeOf<ReturnType<typeof untyped>>().toEqualTypeOf<readonly [Accessor<Record<string, unknown>>, (el: HTMLElement) => void]>();

    expectTypeOf<Parameters<typeof createWcBindable<Values>>>().toEqualTypeOf<
      [initialValues?: Partial<Values>, options?: WcBindableOptions]
    >();

    if (false as boolean) {
      const [values] = withOmitted();
      // @ts-expect-error `value` is `string | undefined` before initial sync
      values().value.toUpperCase();
    }
  });

  it("the directive takes the element, an accessor of the callback, and options", () => {
    expectTypeOf(wcBindable).toEqualTypeOf<WcBindableDirective>();
    expectTypeOf<WcBindableDirective>().toEqualTypeOf<
      (el: HTMLElement, accessor: Accessor<(name: string, value: unknown) => void>, options?: WcBindableOptions) => void
    >();
  });

  it("wcBindableRef takes the callback and options, and returns a ref function", () => {
    expectTypeOf(wcBindableRef).toEqualTypeOf<
      (onUpdate: (name: string, value: unknown) => void, options?: WcBindableOptions) => (el: HTMLElement) => void
    >();
  });
});
