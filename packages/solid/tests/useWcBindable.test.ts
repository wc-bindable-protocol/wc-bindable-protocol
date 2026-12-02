import { describe, it, expect, vi } from "vitest";
import * as solid from "solid-js";
import { createRoot } from "solid-js";
import { wcBindable, wcBindableRef, createWcBindable } from "../src/index.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

// These tests run with the Solid of the lockfile, with the lowest one the
// package supports, and with Solid 2 (scripts/test-peer-minimum.mjs). The two
// majors differ in what they allow inside a `ref` and in when a write shows.

const runRefCallback = (solid as unknown as { runRefCallback?: (fn: () => void) => void }).runRefCallback;
const isSolid2 = runRefCallback !== undefined;

/** Calls `fn` the way Solid calls a `ref`: Solid 2 does it under a guard that refuses `onCleanup`. */
const inRef = (fn: () => void) => (runRefCallback ? runRefCallback(fn) : fn());

/** Solid 2 shows a write once it has flushed its batch, in a microtask; Solid 1 shows it at once. */
const flushed = () => new Promise<void>((resolve) => setTimeout(resolve));

const TAG = "solid-test-input";

if (!customElements.get(TAG)) {
  const decl: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "solid-test-input:value-changed" },
      { name: "checked", event: "solid-test-input:checked-changed" },
    ],
  };
  class SolidTestInput extends HTMLElement {
    static wcBindable = decl;
  }
  customElements.define(TAG, SolidTestInput);
}

const emitValue = (el: Element, detail: unknown) =>
  el.dispatchEvent(new CustomEvent("solid-test-input:value-changed", { detail }));
const emitChecked = (el: Element, detail: unknown) =>
  el.dispatchEvent(new CustomEvent("solid-test-input:checked-changed", { detail }));

describe("wcBindable directive", () => {
  it("calls onUpdate when a bindable event is dispatched", () => {
    createRoot((dispose) => {
      const el = document.createElement(TAG);
      const onUpdate = vi.fn();

      wcBindable(el, () => onUpdate);

      emitValue(el, "hello");
      expect(onUpdate).toHaveBeenCalledWith("value", "hello");

      dispose();
    });
  });

  it("stops listening after dispose", () => {
    const el = document.createElement(TAG);
    const onUpdate = vi.fn();

    createRoot((dispose) => {
      wcBindable(el, () => onUpdate);

      emitValue(el, "before");
      expect(onUpdate).toHaveBeenCalledWith("value", "before");

      dispose();
    });

    onUpdate.mockClear();
    emitValue(el, "after");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("handles non-bindable elements gracefully", () => {
    createRoot((dispose) => {
      const el = document.createElement("div");
      const onUpdate = vi.fn();

      wcBindable(el, () => onUpdate);

      expect(onUpdate).not.toHaveBeenCalled();

      dispose();
    });
  });

  it.runIf(isSolid2)("leaves nothing bound where Solid 2 refuses the cleanup", () => {
    const el = document.createElement(TAG);
    const onUpdate = vi.fn();

    const dispose = createRoot((d) => {
      expect(() => inRef(() => wcBindable(el, () => onUpdate))).toThrow(/onCleanup/);
      return d;
    });

    emitValue(el, "hello");
    expect(onUpdate).not.toHaveBeenCalled();
    dispose();
  });
});

describe("wcBindableRef", () => {
  it("calls onUpdate for the initial value and for every event", () => {
    const el = Object.assign(document.createElement(TAG), { value: "initial" });
    const onUpdate = vi.fn();

    const dispose = createRoot((d) => {
      const ref = wcBindableRef(onUpdate);
      inRef(() => ref(el));
      return d;
    });

    expect(onUpdate.mock.calls).toEqual([["value", "initial"]]);
    emitValue(el, "a");
    emitValue(el, "a");
    expect(onUpdate.mock.calls.slice(1)).toEqual([["value", "a"], ["value", "a"]]);
    dispose();
  });

  it("ends the binding with the owner it was made under", () => {
    const el = document.createElement(TAG);
    const onUpdate = vi.fn();

    const dispose = createRoot((d) => {
      const ref = wcBindableRef(onUpdate);
      inRef(() => ref(el));
      return d;
    });
    dispose();

    emitValue(el, "after");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("unbinds the first element when it is given another", () => {
    const first = document.createElement(TAG);
    const second = document.createElement(TAG);
    const onUpdate = vi.fn();

    const dispose = createRoot((d) => {
      const ref = wcBindableRef(onUpdate);
      inRef(() => ref(first));
      inRef(() => ref(second));
      return d;
    });

    emitValue(first, "first");
    emitValue(second, "second");
    expect(onUpdate.mock.calls).toEqual([["value", "second"]]);
    dispose();
  });

  it("is a no-op for non-bindable elements", () => {
    const onUpdate = vi.fn();
    const dispose = createRoot((d) => {
      const ref = wcBindableRef(onUpdate);
      inRef(() => ref(document.createElement("div")));
      return d;
    });
    expect(onUpdate).not.toHaveBeenCalled();
    dispose();
  });
});

describe("createWcBindable", () => {
  /** Creates one under a root of its own, as a component does. */
  function create(initialValues?: Record<string, unknown>) {
    return createRoot((dispose) => {
      const [values, directive] = createWcBindable(initialValues);
      return { values, directive, dispose };
    });
  }

  it("returns a signal and directive that track property values", async () => {
    const el = document.createElement(TAG);
    const { values, directive, dispose } = create();

    inRef(() => directive(el));

    emitValue(el, "hello");
    await flushed();
    expect(values().value).toBe("hello");

    emitChecked(el, true);
    await flushed();
    expect(values()).toEqual({ value: "hello", checked: true });

    dispose();
  });

  it("keeps every property of a burst", async () => {
    const el = document.createElement(TAG);
    const { values, directive, dispose } = create();

    inRef(() => directive(el));
    emitValue(el, "a");
    emitChecked(el, true);
    emitValue(el, "b");
    await flushed();

    expect(values()).toEqual({ value: "b", checked: true });
    dispose();
  });

  it("stops listening after dispose", async () => {
    const el = document.createElement(TAG);
    const { values, directive, dispose } = create();
    inRef(() => directive(el));

    emitValue(el, "before");
    await flushed();
    expect(values().value).toBe("before");

    dispose();
    emitValue(el, "after");
    await flushed();
    expect(values().value).toBe("before");
  });

  it("stops listening after dispose when the ref runs while the component does", async () => {
    const el = document.createElement(TAG);
    const { values, dispose } = createRoot((d) => {
      const [v, directive] = createWcBindable();
      inRef(() => directive(el));
      return { values: v, dispose: d };
    });

    emitValue(el, "before");
    await flushed();
    expect(values().value).toBe("before");

    dispose();
    emitValue(el, "after");
    await flushed();
    expect(values().value).toBe("before");
  });

  it("takes an event that is dispatched while a component runs", async () => {
    const el = document.createElement(TAG);
    const { values, dispose } = createRoot((d) => {
      const [v, directive] = createWcBindable();
      inRef(() => directive(el));
      // Solid 2 refuses a write made here, unless the signal allows it.
      emitValue(el, "from the component");
      return { values: v, dispose: d };
    });

    await flushed();
    expect(values().value).toBe("from the component");
    dispose();
  });

  it.skipIf(isSolid2)("ends the binding with the branch that renders the element (Solid 1)", () => {
    const el = document.createElement(TAG);
    const { values, directive, dispose } = create();
    const disposeBranch = createRoot((d) => {
      directive(el);
      return d;
    });

    emitValue(el, "before");
    disposeBranch();
    emitValue(el, "after");

    expect(values().value).toBe("before");
    dispose();
  });

  it.runIf(isSolid2)("ends the binding with the component, not with the branch (Solid 2)", async () => {
    const el = document.createElement(TAG);
    const { values, directive, dispose } = create();
    const disposeBranch = createRoot((d) => {
      inRef(() => directive(el));
      return d;
    });

    disposeBranch();
    emitValue(el, "still bound");
    await flushed();
    expect(values().value).toBe("still bound");

    dispose();
    emitValue(el, "after");
    await flushed();
    expect(values().value).toBe("still bound");
  });

  it("binds one element at a time when the directive is called without an owner", async () => {
    const first = document.createElement(TAG);
    const second = document.createElement(TAG);
    const { values, directive, dispose } = create();

    directive(first);
    directive(second);
    emitValue(first, "first");
    emitChecked(second, true);
    await flushed();
    expect(values()).toEqual({ checked: true });

    dispose();
    emitChecked(second, false);
    await flushed();
    expect(values()).toEqual({ checked: true });
  });

  it("can be created without an owner", async () => {
    const el = document.createElement(TAG);
    const [values, directive] = createWcBindable({ value: "initial" });

    directive(el);
    emitValue(el, "hello");
    await flushed();

    expect(values().value).toBe("hello");
  });
});

describe("late definition", () => {
  /**
   * Define `tag` late and stand in for the custom element upgrade a real
   * browser performs inside `define()`. happy-dom does not implement
   * upgrade at all. See packages/core/tests/index.test.ts § syncOn: define.
   */
  function defineLate(tag: string, current: unknown, ...instances: Element[]) {
    const Cls = class extends HTMLElement {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: `${tag}:value-changed` }],
      };
      get value() { return current; }
    };
    customElements.define(tag, Cls);
    for (const el of instances) Object.setPrototypeOf(el, Cls.prototype);
  }

  it("binds an element defined after the directive ran", async () => {
    const tag = "solid-late-directive";
    const el = document.createElement(tag);
    const onUpdate = vi.fn();
    let dispose!: () => void;

    createRoot((d) => {
      dispose = d;
      wcBindable(el, () => onUpdate);
    });

    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "early" }));
    expect(onUpdate).not.toHaveBeenCalled();

    defineLate(tag, "at-definition", el);
    await customElements.whenDefined(tag);
    await Promise.resolve();

    expect(onUpdate).toHaveBeenCalledWith("value", "at-definition");
    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "after" }));
    expect(onUpdate).toHaveBeenCalledWith("value", "after");

    dispose();
    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "gone" }));
    expect(onUpdate).not.toHaveBeenCalledWith("value", "gone");
  });

  it("wcBindableRef() binds an element defined after the ref ran", async () => {
    const tag = "solid-late-ref";
    const el = document.createElement(tag);
    const onUpdate = vi.fn();

    const dispose = createRoot((d) => {
      const ref = wcBindableRef(onUpdate);
      inRef(() => ref(el));
      return d;
    });

    defineLate(tag, "at-definition", el);
    await customElements.whenDefined(tag);
    await Promise.resolve();

    expect(onUpdate.mock.calls).toEqual([["value", "at-definition"]]);
    dispose();
  });

  it("honours syncOn: \"call\" as an opt-out", async () => {
    const tag = "solid-late-optout";
    const el = document.createElement(tag);
    const onUpdate = vi.fn();
    const onRefUpdate = vi.fn();

    const dispose = createRoot((d) => {
      wcBindable(el, () => onUpdate, { syncOn: "call" });
      const ref = wcBindableRef(onRefUpdate, { syncOn: "call" });
      inRef(() => ref(el));
      return d;
    });

    defineLate(tag, "ignored", el);
    await customElements.whenDefined(tag);
    await Promise.resolve();

    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "after" }));
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onRefUpdate).not.toHaveBeenCalled();
    dispose();
  });

  it("createWcBindable() forwards the deferral to its directive", async () => {
    const tag = "solid-late-create";
    const el = document.createElement(tag);

    const { values, dispose } = createRoot((d) => {
      const [v, directive] = createWcBindable<{ value: string }>({ value: "" });
      inRef(() => directive(el));
      return { values: v, dispose: d };
    });

    defineLate(tag, "at-definition", el);
    await customElements.whenDefined(tag);
    await flushed();

    expect(values().value).toBe("at-definition");
    dispose();
  });
});
