// Type tests for @wc-bindable/angular.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { EventEmitter, OnDestroy, OnInit } from "@angular/core";
import type { BindOptions } from "@wc-bindable/core";
import { WcBindableDirective } from "../src/index.js";

describe("types of @wc-bindable/angular", () => {
  it("the directive has one output, one input, and Angular's lifecycle hooks", () => {
    expectTypeOf<WcBindableDirective["wcBindableChange"]>().toEqualTypeOf<EventEmitter<{ name: string; value: unknown }>>();
    expectTypeOf<WcBindableDirective["wcBindableSyncOn"]>().toEqualTypeOf<BindOptions["syncOn"]>();
    expectTypeOf<WcBindableDirective>().toExtend<OnInit & OnDestroy>();
  });
});
