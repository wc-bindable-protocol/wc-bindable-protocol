// Type tests for @wc-bindable/alpine.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type Alpine from "alpinejs";
import type { BindOptions } from "@wc-bindable/core";
import wcBindablePlugin, { type WcBindablePluginOptions } from "../src/index.js";

describe("types of @wc-bindable/alpine", () => {
  it("the default export is an Alpine plugin with an options argument", () => {
    expectTypeOf(wcBindablePlugin).toEqualTypeOf<(alpine: typeof Alpine, options?: WcBindablePluginOptions) => void>();
    expectTypeOf<WcBindablePluginOptions["syncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
    // It can be handed to Alpine.plugin() as it is.
    expectTypeOf(wcBindablePlugin).toExtend<Parameters<typeof Alpine.plugin>[0]>();
  });
});
