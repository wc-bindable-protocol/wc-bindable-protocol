// Type tests for @wc-bindable/preact.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { BindOptions } from "@wc-bindable/core";
import { useWcBindable, type UseWcBindableOptions } from "../src/index.js";

interface Values {
  value: string;
  count: number;
}

describe("types of @wc-bindable/preact", () => {
  it("the element type and the values type reach what useWcBindable returns", () => {
    expectTypeOf<ReturnType<typeof useWcBindable<HTMLInputElement, Values>>>().toEqualTypeOf<readonly [(node: HTMLInputElement | null) => void, Values, HTMLInputElement | null]>();
  });

  it("the values default to a record of unknown", () => {
    expectTypeOf<ReturnType<typeof useWcBindable<HTMLInputElement>>>().toEqualTypeOf<readonly [(node: HTMLInputElement | null) => void, Record<string, unknown>, HTMLInputElement | null]>();
  });

  it("the initial values are partial, and syncOn is the one bind() takes", () => {
    expectTypeOf(useWcBindable<HTMLInputElement, Values>).parameter(0).toEqualTypeOf<Partial<Values> | undefined>();
    expectTypeOf(useWcBindable<HTMLInputElement, Values>).parameter(1).toEqualTypeOf<UseWcBindableOptions | undefined>();
    expectTypeOf<UseWcBindableOptions["syncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
    expectTypeOf<UseWcBindableOptions["onUpdate"]>().toEqualTypeOf<((name: string, value: unknown) => void) | undefined>();
  });
});
