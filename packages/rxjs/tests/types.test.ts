// Type tests for @wc-bindable/rxjs.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { BehaviorSubject } from "rxjs";
import { createWcBindable, wcBindable, type OnUpdate, type UnbindFn, type WcBindableBinder, type WcBindableSubjects } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/rxjs", () => {
  it("createWcBindable carries complete subjects for complete initial values, and partial subjects otherwise", () => {
    const withFull = () => createWcBindable<Values>({ value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<WcBindableBinder<Values>>();

    const withOmitted = () => createWcBindable<Values>();
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<WcBindableBinder<Values, Partial<WcBindableSubjects<Values>>>>();

    const withPartial = () => createWcBindable<Values>({ count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<WcBindableBinder<Values, Partial<WcBindableSubjects<Values>>>>();

    expectTypeOf<WcBindableBinder<Values>["subjects"]>().toEqualTypeOf<{ value: BehaviorSubject<string>; count: BehaviorSubject<number> }>();
    expectTypeOf<WcBindableBinder<Values>["bind"]>().toEqualTypeOf<(el: Element) => void>();
    expectTypeOf<WcBindableBinder<Values>["unbind"]>().toEqualTypeOf<() => void>();
    expectTypeOf<Parameters<typeof createWcBindable<Values>>[0]>().toEqualTypeOf<Partial<Values> | undefined>();

    if (false as boolean) {
      const binder = withOmitted();
      // @ts-expect-error subject is `undefined` until created by initialValues or an update
      binder.subjects.value.getValue();
    }
  });

  it("wcBindable takes an element and a (name, value) callback, and returns the unbind function", () => {
    expectTypeOf(wcBindable).parameter(0).toEqualTypeOf<Element>();
    expectTypeOf(wcBindable).parameter(1).toEqualTypeOf<OnUpdate>();
    expectTypeOf<OnUpdate>().toEqualTypeOf<(name: string, value: unknown) => void>();
    expectTypeOf(wcBindable).returns.toEqualTypeOf<UnbindFn>();
  });
});
