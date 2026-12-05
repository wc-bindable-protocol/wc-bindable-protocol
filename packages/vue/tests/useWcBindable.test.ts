import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref as vueRef } from "vue";
import { useWcBindable } from "../src/index.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

const TAG = "vue-test-input";

if (!customElements.get(TAG)) {
  const decl: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "vue-test-input:value-changed" },
      { name: "checked", event: "vue-test-input:checked-changed" },
    ],
  };
  class VueTestInput extends HTMLElement {
    static wcBindable = decl;
  }
  customElements.define(TAG, VueTestInput);
}

describe("useWcBindable (Vue)", () => {
  it("returns initial values before any event", () => {
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "", checked: false });
        return { elRef: ref, values };
      },
      render() {
        return h(TAG, { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp);
    expect(wrapper.vm.values.value).toBe("");
    expect(wrapper.vm.values.checked).toBe(false);
  });

  it("updates values when a bindable event is dispatched", async () => {
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" });
        return { elRef: ref, values };
      },
      render() {
        return h(TAG, { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp, { attachTo: document.body });
    const el = wrapper.element as HTMLElement;

    el.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "hello" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("hello");

    el.dispatchEvent(new CustomEvent("vue-test-input:checked-changed", { detail: true }));
    await nextTick();
    expect(wrapper.vm.values.checked).toBe(true);

    wrapper.unmount();
  });

  it("stops listening after unmount", async () => {
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" });
        return { elRef: ref, values };
      },
      render() {
        return h(TAG, { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp, { attachTo: document.body });
    const el = wrapper.element as HTMLElement;

    el.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "before" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("before");

    wrapper.unmount();

    el.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "after" }));
    await nextTick();
    // values object still exists in memory but should not have been updated
    expect(wrapper.vm.values.value).toBe("before");
  });

  it("handles non-bindable elements gracefully", () => {
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLDivElement>();
        return { elRef: ref, values };
      },
      render() {
        return h("div", { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp);
    expect(Object.keys(wrapper.vm.values)).toHaveLength(0);
  });

  it("binds an element whose definition arrives after onMounted", async () => {
    // happy-dom does not implement custom element upgrade, so the swap
    // below stands in for the one a real browser performs inside
    // `define()`. See packages/core/tests/index.test.ts § syncOn: define.
    const tag = "vue-test-late";
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" });
        return { elRef: ref, values };
      },
      render() {
        return h(tag, { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp);
    const el = wrapper.element as HTMLElement;

    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "early" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("");

    const Cls = class extends HTMLElement {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: `${tag}:value-changed` }],
      };
    };
    customElements.define(tag, Cls);
    Object.setPrototypeOf(el, Cls.prototype);
    await customElements.whenDefined(tag);
    await Promise.resolve();

    // onMounted does not run again — the deferred bind completed alone.
    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "after" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("after");
  });

  it("syncOn: \"call\" opts back into skipping a not-yet-upgraded element", async () => {
    const tag = "vue-test-late-optout";
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" }, { syncOn: "call" });
        return { elRef: ref, values };
      },
      render() {
        return h(tag, { ref: "elRef" });
      },
    });

    const wrapper = mount(Comp);
    const el = wrapper.element as HTMLElement;

    const Cls = class extends HTMLElement {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: `${tag}:value-changed` }],
      };
    };
    customElements.define(tag, Cls);
    Object.setPrototypeOf(el, Cls.prototype);
    await customElements.whenDefined(tag);
    await Promise.resolve();

    el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: "after" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("");
  });

  it("binds an element rendered conditionally after initial mount", async () => {
    const show = vueRef(false);
    const onUpdate = vi.fn();
    const connTag = "vue-test-conditional-connect";
    if (!customElements.get(connTag)) {
      class ConnInput extends HTMLElement {
        static wcBindable: WcBindableDeclaration = {
          protocol: "wc-bindable",
          version: 1,
          properties: [{ name: "value", event: `${connTag}:value-changed` }],
        };
        value = "before-connect";
        connectedCallback() {
          this.value = "on-connect";
        }
      }
      customElements.define(connTag, ConnInput);
    }

    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "init" }, { onUpdate });
        return { elRef: ref, values, show };
      },
      render() {
        return h("div", [this.show ? h(connTag, { ref: "elRef" }) : null]);
      },
    });

    const wrapper = mount(Comp, { attachTo: document.body });
    expect(wrapper.vm.values.value).toBe("init");
    expect(wrapper.vm.elRef).toBeNull();
    expect(onUpdate).not.toHaveBeenCalled();

    show.value = true;
    await nextTick();

    const el = wrapper.element.querySelector(connTag) as HTMLElement;
    expect(wrapper.vm.elRef).toBe(el);
    expect(wrapper.vm.values.value).toBe("on-connect");
    expect(onUpdate).toHaveBeenCalledWith("value", "on-connect");

    el.dispatchEvent(new CustomEvent(`${connTag}:value-changed`, { detail: "updated" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("updated");

    wrapper.unmount();
  });

  it("unbinds a hidden element and binds the new element when toggled back on", async () => {
    const show = vueRef(true);
    const onUpdate = vi.fn();
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" }, { onUpdate });
        return { elRef: ref, values, show };
      },
      render() {
        return h("div", [this.show ? h(TAG, { ref: "elRef" }) : null]);
      },
    });

    const wrapper = mount(Comp, { attachTo: document.body });
    const first = wrapper.element.querySelector(TAG) as HTMLElement;

    first.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "from-first" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("from-first");

    show.value = false;
    await nextTick();
    expect(wrapper.vm.elRef).toBeNull();
    onUpdate.mockClear();

    // Detached element must no longer update `values` or invoke `onUpdate`.
    first.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "stale-while-hidden" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("from-first");
    expect(onUpdate).not.toHaveBeenCalled();

    show.value = true;
    await nextTick();
    const second = wrapper.element.querySelector(TAG) as HTMLElement;
    expect(second).not.toBe(first);
    expect(wrapper.vm.elRef).toBe(second);
    onUpdate.mockClear();

    first.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "stale-after-remount" }));
    await nextTick();
    expect(wrapper.vm.values.value).not.toBe("stale-after-remount");
    expect(onUpdate).not.toHaveBeenCalled();

    second.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "from-second" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("from-second");
    expect(onUpdate).toHaveBeenCalledWith("value", "from-second");

    wrapper.unmount();
  });

  it("rebinds when the target element is replaced directly by key", async () => {
    const currentKey = vueRef("a");
    const onUpdate = vi.fn();
    const Comp = defineComponent({
      setup() {
        const { ref, values } = useWcBindable<HTMLElement>({ value: "" }, { onUpdate });
        return { elRef: ref, values, currentKey };
      },
      render() {
        return h("div", [h(TAG, { key: this.currentKey, ref: "elRef" })]);
      },
    });

    const wrapper = mount(Comp, { attachTo: document.body });
    const first = wrapper.element.querySelector(TAG) as HTMLElement;

    first.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "first" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("first");

    currentKey.value = "b";
    await nextTick();
    const second = wrapper.element.querySelector(TAG) as HTMLElement;
    expect(second).not.toBe(first);
    onUpdate.mockClear();

    first.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "stale" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("first");
    expect(onUpdate).not.toHaveBeenCalled();

    second.dispatchEvent(new CustomEvent("vue-test-input:value-changed", { detail: "second" }));
    await nextTick();
    expect(wrapper.vm.values.value).toBe("second");
    expect(onUpdate).toHaveBeenCalledWith("value", "second");

    wrapper.unmount();
  });
});
