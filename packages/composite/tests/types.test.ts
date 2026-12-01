// Type tests for @wc-bindable/composite.
//
// The published types are part of the API: a regression in them breaks
// callers at compile time. vitest strips types, so running this file proves
// nothing; `node scripts/typecheck-tests.mjs` is what checks it, in CI and
// locally. Each `expectTypeOf` is a compile-time assertion.
import { describe, expectTypeOf, it } from "vitest";
import type { LitElement } from "lit";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import {
  COMPOSITE_TIERS_SYMBOL,
  createCompositeTarget,
  defineComposite,
  defineCompositeClass,
} from "../src/index.js";
import type { CompositeElementConstructor, CompositeInstance, CompositeShell, CompositeTierClaim } from "../src/index.js";
import { CompositeLitElement } from "../src/lit.js";
import type { CompositeLitElementClass } from "../src/lit.js";

describe("types of @wc-bindable/composite", () => {
  it("the headless shell is an EventTarget with a tier claim and a dispose()", () => {
    expectTypeOf(createCompositeTarget).returns.toExtend<EventTarget>();
    expectTypeOf(createCompositeTarget).returns.toExtend<CompositeShell>();
    expectTypeOf<CompositeShell[typeof COMPOSITE_TIERS_SYMBOL]>().toEqualTypeOf<CompositeTierClaim>();
  });

  it("the element definitions resolve to a constructor that carries the declaration", () => {
    expectTypeOf(defineComposite).returns.resolves.toEqualTypeOf<CompositeElementConstructor>();
    expectTypeOf(defineCompositeClass).returns.resolves.toEqualTypeOf<CompositeElementConstructor>();
    expectTypeOf<CompositeElementConstructor["wcBindable"]>().toEqualTypeOf<WcBindableDeclaration>();
  });

  it("a generated element is an HTMLElement with dispose(), the tier claim and the composed surface", () => {
    type Element = InstanceType<CompositeElementConstructor>;
    expectTypeOf<Element>().toExtend<HTMLElement>();
    expectTypeOf<Element>().toExtend<CompositeInstance>();
    expectTypeOf<Element["dispose"]>().toEqualTypeOf<() => void>();
    expectTypeOf<Element[typeof COMPOSITE_TIERS_SYMBOL]>().toEqualTypeOf<CompositeTierClaim>();
    // A composed member is read and written by its composed name, as `unknown`.
    expectTypeOf<Element["ai.answer"]>().toBeUnknown();
  });

  it("what the README has a subclass write compiles", async () => {
    const author = async () => {
      const Base = await defineCompositeClass({ sources: [{ id: "ai", tag: "ai-agent" }] });
      class Workbench extends Base {
        connectedCallback(): void {
          super.connectedCallback();
        }
        reset(): void {
          this["ai.prompt"] = "";
        }
        answer(): string {
          return String(this["ai.answer"]);
        }
      }
      return Workbench;
    };
    void author;
  });

  it("the Lit base is a LitElement with the same members", () => {
    expectTypeOf(CompositeLitElement).returns.resolves.toEqualTypeOf<CompositeLitElementClass>();
    type Element = InstanceType<CompositeLitElementClass>;
    expectTypeOf<Element>().toExtend<LitElement>();
    expectTypeOf<Element>().toExtend<CompositeInstance>();
    expectTypeOf<Element["s3.progress"]>().toBeUnknown();
    const author = async () => {
      const Base = await CompositeLitElement({ sources: [{ id: "s3", tag: "s3-uploader" }] });
      class Workbench extends Base {
        progress(): number {
          return (this["s3.progress"] as number) ?? 0;
        }
      }
      return Workbench;
    };
    void author;
  });
});
