// Type tests for @wc-bindable/stencil.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { WcBindableHost } from "../src/index.js";
import { WcBindableController, type WcBindableControllerOptions, type WcBindableTarget } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/stencil", () => {
  it("the controller carries V for complete initial values and Partial<V> when omitted or partial", () => {
    expectTypeOf<WcBindableController<Values>["values"]>().toEqualTypeOf<Values>();
    expectTypeOf<WcBindableController["values"]>().toEqualTypeOf<Record<string, unknown>>();

    const withFull = (host: WcBindableHost, el: HTMLElement) =>
      new WcBindableController<Values>(host, el, { value: "", count: 0 });
    expectTypeOf<ReturnType<typeof withFull>>().toEqualTypeOf<WcBindableController<Values>>();

    const withOmitted = (host: WcBindableHost, el: HTMLElement) =>
      new WcBindableController<Values>(host, el);
    expectTypeOf<ReturnType<typeof withOmitted>>().toEqualTypeOf<WcBindableController<Partial<Values>>>();

    const withPartial = (host: WcBindableHost, el: HTMLElement) =>
      new WcBindableController<Values>(host, el, { count: 0 });
    expectTypeOf<ReturnType<typeof withPartial>>().toEqualTypeOf<WcBindableController<Partial<Values>>>();

    if (false as boolean) {
      const c = withOmitted({}, {} as HTMLElement);
      // @ts-expect-error `value` is `string | undefined` before initial sync
      c.values.value.toUpperCase();
    }
  });

  it("it is constructed with a host, a target or a function that returns one, initial values and options", () => {
    expectTypeOf<ConstructorParameters<typeof WcBindableController<Values>>>().toEqualTypeOf<
      [host: WcBindableHost, target: WcBindableTarget, initialValues?: Partial<Values>, options?: WcBindableControllerOptions]
    >();
    expectTypeOf<WcBindableTarget>().toEqualTypeOf<HTMLElement | null | undefined | (() => HTMLElement | null | undefined)>();
  });
});
