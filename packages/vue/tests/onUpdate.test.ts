import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, watch } from "vue";
import { useWcBindable, type UseWcBindableOptions } from "../src/index.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

// `values` is state: a reactive object that keeps the latest value per
// property, so a burst of events — or the same value twice — reaches a
// watcher as one change. The `onUpdate` option sees every update.

const TAG = "vue-test-feed";

class Feed extends HTMLElement {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "message", event: "feed:message" },
      { name: "connected", event: "feed:connected-changed" },
    ],
    commands: [{ name: "close" }],
  };
  message: unknown = "initial";
  connected = false;
  closed = 0;
  close() { this.closed++; }
}
if (!customElements.get(TAG)) customElements.define(TAG, Feed);

type Update = [name: string, value: unknown];

function emit(el: Element, detail: unknown) {
  el.dispatchEvent(new CustomEvent("feed:message", { detail }));
}

function mountFeed(options: UseWcBindableOptions, seenByWatch: unknown[] = []) {
  const Comp = defineComponent({
    setup() {
      const { ref, values } = useWcBindable<Feed, { message?: unknown }>({}, options);
      watch(() => values.message, (message) => { seenByWatch.push(message); });
      return { elRef: ref, values };
    },
    render() {
      return h(TAG, { ref: "elRef" });
    },
  });
  const wrapper = mount(Comp, { attachTo: document.body });
  return { wrapper, el: wrapper.element as Feed };
}

describe("useWcBindable onUpdate (Vue)", () => {
  it("sees every event of a burst that values collapses into one change", async () => {
    const updates: Update[] = [];
    const seenByWatch: unknown[] = [];
    const { wrapper, el } = mountFeed({ onUpdate: (name, value) => { updates.push([name, value]); } }, seenByWatch);
    await nextTick();
    updates.length = 0;
    seenByWatch.length = 0;

    for (const detail of ["m1", "m2", "m3", "m4", "m5"]) emit(el, detail);
    await nextTick();

    expect(updates).toEqual([
      ["message", "m1"], ["message", "m2"], ["message", "m3"], ["message", "m4"], ["message", "m5"],
    ]);
    // The state path is what loses them: the watcher ran once, with the last value.
    expect(seenByWatch).toEqual(["m5"]);
    wrapper.unmount();
  });

  it("sees the same value twice", async () => {
    const updates: Update[] = [];
    const seenByWatch: unknown[] = [];
    const { wrapper, el } = mountFeed({ onUpdate: (name, value) => { updates.push([name, value]); } }, seenByWatch);
    await nextTick();
    updates.length = 0;
    seenByWatch.length = 0;

    emit(el, "ping");
    await nextTick();
    emit(el, "ping");
    await nextTick();

    expect(updates).toEqual([["message", "ping"], ["message", "ping"]]);
    expect(seenByWatch).toEqual(["ping"]);
    wrapper.unmount();
  });

  it("receives the initial sync, and runs synchronously inside the event dispatch", () => {
    const updates: Update[] = [];
    const { wrapper, el } = mountFeed({ onUpdate: (name, value) => { updates.push([name, value]); } });

    expect(updates).toEqual([["message", "initial"], ["connected", false]]);

    emit(el, "now");
    expect(updates.at(-1)).toEqual(["message", "now"]);
    wrapper.unmount();
  });

  it("reads the callback from the options object at call time", () => {
    const first = vi.fn();
    const second = vi.fn();
    const options: UseWcBindableOptions = { onUpdate: first };
    const { wrapper, el } = mountFeed(options);
    first.mockClear();

    options.onUpdate = second;
    emit(el, "after-swap");
    options.onUpdate = undefined;
    emit(el, "nobody listening");

    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls).toEqual([["message", "after-swap"]]);
    // `values` kept working throughout.
    expect((wrapper.vm.values as { message?: unknown }).message).toBe("nobody listening");
    wrapper.unmount();
  });

  it("stops after unmount", () => {
    const callback = vi.fn();
    const { wrapper, el } = mountFeed({ onUpdate: callback });
    wrapper.unmount();
    callback.mockClear();

    emit(el, "late");

    expect(callback).not.toHaveBeenCalled();
  });

  it("exposes the bound element as ref.value, for commands and inputs", () => {
    const { wrapper, el } = mountFeed({});

    const bound = (wrapper.vm as unknown as { elRef: Feed }).elRef;
    expect(bound).toBe(el);
    bound.close();
    expect(el.closed).toBe(1);
    wrapper.unmount();
  });
});
