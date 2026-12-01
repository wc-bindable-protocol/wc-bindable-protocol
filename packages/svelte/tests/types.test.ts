// Type tests for @wc-bindable/svelte.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { Action } from "svelte/action";
import type { BindOptions } from "@wc-bindable/core";
import { wcBindable, type WcBindableParams } from "../src/index.js";

describe("types of @wc-bindable/svelte", () => {
  it("wcBindable is an action on an HTMLElement with the documented parameters", () => {
    expectTypeOf(wcBindable).toEqualTypeOf<Action<HTMLElement, WcBindableParams>>();
    expectTypeOf<WcBindableParams>().toEqualTypeOf<{
      onUpdate: (name: string, value: unknown) => void;
      syncOn?: BindOptions["syncOn"];
    }>();
  });
});
