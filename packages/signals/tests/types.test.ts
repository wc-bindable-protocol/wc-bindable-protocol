// Type tests for @wc-bindable/signals.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { Signal } from "signal-polyfill";
import { createWcBindable, wcBindable, type OnUpdate, type UnbindFn, type WcBindableBinder, type WcBindableSignals } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/signals", () => {
  it("createWcBindable carries complete signals for complete initial values, and partial signals otherwise", () => {
    const withFull = () => createWcBindable<Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<WcBindableBinder<Values>>();

    const withOmitted = () => createWcBindable<Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<WcBindableBinder<Values, Partial<WcBindableSignals<Values>>>>();

    const withPartial = () => createWcBindable<Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<WcBindableBinder<Values, Partial<WcBindableSignals<Values>>>>();

    expectTypeOf<WcBindableBinder<Values>["signals"]>().toEqualTypeOf<{ value: Signal.State<string>; count: Signal.State<number> }>();
    expectTypeOf<WcBindableBinder<Values>["bind"]>().toEqualTypeOf<(el: Element) => void>();
    expectTypeOf<WcBindableBinder<Values>["unbind"]>().toEqualTypeOf<() => void>();
    expectTypeOf<Parameters<typeof createWcBindable<Values>>[0]>().toEqualTypeOf<Partial<Values> | undefined>();

    if (false as boolean) {
      const binder = withOmitted();
      // @ts-expect-error signal is `undefined` until created by initialValues or an update
      binder.signals.value.get();
    }
  });

  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<Element>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf<OnUpdate>().toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
