import { describe, it, expect, vi } from "vitest";
import { render, act } from "@testing-library/preact";
import { h, Fragment } from "preact";
import { useEffect } from "preact/hooks";
import { useWcBindable } from "../src/index.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

// `values` is state: it keeps the latest value per property, so a burst of
// events — or the same value twice — reaches a render as one change. The
// `onUpdate` option is the path that sees every update, and the third tuple
// entry is the element, for commands, inputs and listeners.

const TAG = "test-preact-feed";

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

describe("useWcBindable onUpdate", () => {
  it("sees every event of a burst that values collapses into one change", async () => {
    const updates: Update[] = [];
    const seenByEffect: unknown[] = [];

    function App() {
      const [ref, values] = useWcBindable<Feed>({}, { onUpdate: (name, value) => { updates.push([name, value]); } });
      const message = (values as { message?: unknown }).message;
      useEffect(() => { seenByEffect.push(message); }, [message]);
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container } = render(h(App, null));
    const el = container.querySelector(TAG)!;
    updates.length = 0;
    seenByEffect.length = 0;

    await act(() => {
      for (const detail of ["m1", "m2", "m3", "m4", "m5"]) emit(el, detail);
    });

    expect(updates).toEqual([
      ["message", "m1"], ["message", "m2"], ["message", "m3"], ["message", "m4"], ["message", "m5"],
    ]);
    // The state path is what loses them: one render, the last value only.
    expect(seenByEffect).toEqual(["m5"]);
  });

  it("sees the same value twice", async () => {
    const updates: Update[] = [];
    const seenByEffect: unknown[] = [];

    function App() {
      const [ref, values] = useWcBindable<Feed>({}, { onUpdate: (name, value) => { updates.push([name, value]); } });
      const message = (values as { message?: unknown }).message;
      useEffect(() => { seenByEffect.push(message); }, [message]);
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container } = render(h(App, null));
    const el = container.querySelector(TAG)!;
    updates.length = 0;
    seenByEffect.length = 0;

    await act(() => { emit(el, "ping"); });
    await act(() => { emit(el, "ping"); });

    expect(updates).toEqual([["message", "ping"], ["message", "ping"]]);
    expect(seenByEffect).toEqual(["ping"]);
  });

  it("receives the initial sync", () => {
    const updates: Update[] = [];

    function App() {
      const [ref] = useWcBindable<Feed>({}, { onUpdate: (name, value) => { updates.push([name, value]); } });
      return h(TAG, { ref } as Record<string, unknown>);
    }

    render(h(App, null));

    expect(updates).toEqual([["message", "initial"], ["connected", false]]);
  });

  it("is called synchronously, inside the event dispatch", () => {
    const updates: Update[] = [];

    function App() {
      const [ref] = useWcBindable<Feed>({}, { onUpdate: (name, value) => { updates.push([name, value]); } });
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container } = render(h(App, null));
    const el = container.querySelector(TAG)!;
    updates.length = 0;

    // Captured right after dispatchEvent returns, before Preact renders.
    let afterDispatch: Update[] = [];
    act(() => {
      emit(el, "now");
      afterDispatch = [...updates];
    });

    expect(afterDispatch).toEqual([["message", "now"]]);
  });

  it("uses the latest callback without rebinding", async () => {
    const first = vi.fn();
    const second = vi.fn();

    function App({ onUpdate }: { onUpdate: (name: string, value: unknown) => void }) {
      const [ref] = useWcBindable<Feed>({}, { onUpdate });
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container, rerender } = render(h(App, { onUpdate: first }));
    const el = container.querySelector(TAG)!;
    const addListener = vi.spyOn(el, "addEventListener");
    const removeListener = vi.spyOn(el, "removeEventListener");
    first.mockClear();

    rerender(h(App, { onUpdate: second }));
    await act(() => { emit(el, "after-rerender"); });

    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls).toEqual([["message", "after-rerender"]]);
    expect(addListener).not.toHaveBeenCalled();
    expect(removeListener).not.toHaveBeenCalled();
  });

  it("can be added and removed between renders", async () => {
    const callback = vi.fn();

    function App({ onUpdate }: { onUpdate?: (name: string, value: unknown) => void }) {
      const [ref, values] = useWcBindable<Feed>({}, { onUpdate });
      return h(TAG, { ref, "data-message": String((values as { message?: unknown }).message) } as Record<string, unknown>);
    }

    const { container, rerender } = render(h(App, { onUpdate: undefined }));
    const el = container.querySelector(TAG)!;

    await act(() => { emit(el, "nobody listening"); });
    rerender(h(App, { onUpdate: callback }));
    await act(() => { emit(el, "heard"); });
    rerender(h(App, { onUpdate: undefined }));
    await act(() => { emit(el, "nobody again"); });

    expect(callback.mock.calls).toEqual([["message", "heard"]]);
    // `values` kept working throughout.
    expect(el.getAttribute("data-message")).toBe("nobody again");
  });

  it("stops after unmount", async () => {
    const callback = vi.fn();

    function App() {
      const [ref] = useWcBindable<Feed>({}, { onUpdate: callback });
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container, unmount } = render(h(App, null));
    const el = container.querySelector(TAG)!;
    // Preact 11 runs the cleanup of an effect after the unmount, not in it: `act` waits for it.
    await act(() => { unmount(); });
    callback.mockClear();

    emit(el, "late");

    expect(callback).not.toHaveBeenCalled();
  });
});

describe("useWcBindable element", () => {
  it("returns the bound element as the third entry, null before it is attached", () => {
    const seen: Array<Feed | null> = [];

    function App() {
      const [ref, , el] = useWcBindable<Feed>();
      seen.push(el);
      return h(TAG, { ref } as Record<string, unknown>);
    }

    const { container } = render(h(App, null));

    expect(seen[0]).toBeNull();
    expect(seen.at(-1)).toBe(container.querySelector(TAG));
  });

  it("lets the component call a command on it", async () => {
    function App() {
      const [ref, , el] = useWcBindable<Feed>();
      return h(Fragment, null,
        h(TAG, { ref } as Record<string, unknown>),
        h("button", { onClick: () => el?.close() }, "close"),
      );
    }

    const { container } = render(h(App, null));
    const el = container.querySelector(TAG) as Feed;

    await act(() => { container.querySelector("button")!.click(); });

    expect(el.closed).toBe(1);
  });

  it("becomes null again when the element is removed", () => {
    const seen: Array<Feed | null> = [];

    function App({ show }: { show: boolean }) {
      const [ref, , el] = useWcBindable<Feed>();
      seen.push(el);
      return show ? h(TAG, { ref } as Record<string, unknown>) : null;
    }

    const { rerender } = render(h(App, { show: true }));
    rerender(h(App, { show: false }));

    expect(seen.at(-1)).toBeNull();
  });

  it("keeps the two-entry destructuring working", () => {
    function App() {
      const [ref, values] = useWcBindable<Feed>({ message: "x" } as Record<string, unknown>);
      return h(TAG, { ref, "data-keys": Object.keys(values).join(",") } as Record<string, unknown>);
    }

    const { container } = render(h(App, null));

    expect(container.querySelector(TAG)).not.toBeNull();
  });
});
