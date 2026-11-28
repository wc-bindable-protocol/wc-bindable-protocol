import { describe, it, expect, vi } from "vitest";
import { render, act } from "@testing-library/react";
import React, { useEffect } from "react";
import { useWcBindable } from "../src/index.js";
import type { WcBindableDeclaration } from "@wc-bindable/core";

// `values` is state: it keeps the latest value per property, so a burst of
// events — or the same value twice — reaches a render as one change. The
// `onUpdate` option is the path that sees every update, and the third tuple
// entry is the element, for commands, inputs and listeners.

const TAG = "test-react-feed";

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
      return React.createElement(TAG, { ref });
    }

    const { container } = render(React.createElement(App));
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
      return React.createElement(TAG, { ref });
    }

    const { container } = render(React.createElement(App));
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
      return React.createElement(TAG, { ref });
    }

    render(React.createElement(App));

    expect(updates).toEqual([["message", "initial"], ["connected", false]]);
  });

  it("is called synchronously, inside the event dispatch", () => {
    const updates: Update[] = [];

    function App() {
      const [ref] = useWcBindable<Feed>({}, { onUpdate: (name, value) => { updates.push([name, value]); } });
      return React.createElement(TAG, { ref });
    }

    const { container } = render(React.createElement(App));
    const el = container.querySelector(TAG)!;
    updates.length = 0;

    // Captured right after dispatchEvent returns, before React renders.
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
      return React.createElement(TAG, { ref });
    }

    const { container, rerender } = render(React.createElement(App, { onUpdate: first }));
    const el = container.querySelector(TAG)!;
    const addListener = vi.spyOn(el, "addEventListener");
    const removeListener = vi.spyOn(el, "removeEventListener");
    first.mockClear();

    rerender(React.createElement(App, { onUpdate: second }));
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
      return React.createElement(TAG, { ref, "data-message": String((values as { message?: unknown }).message) });
    }

    const { container, rerender } = render(React.createElement(App, {}));
    const el = container.querySelector(TAG)!;

    await act(() => { emit(el, "nobody listening"); });
    rerender(React.createElement(App, { onUpdate: callback }));
    await act(() => { emit(el, "heard"); });
    rerender(React.createElement(App, {}));
    await act(() => { emit(el, "nobody again"); });

    expect(callback.mock.calls).toEqual([["message", "heard"]]);
    // `values` kept working throughout.
    expect(el.getAttribute("data-message")).toBe("nobody again");
  });

  it("stops after unmount", () => {
    const callback = vi.fn();

    function App() {
      const [ref] = useWcBindable<Feed>({}, { onUpdate: callback });
      return React.createElement(TAG, { ref });
    }

    const { container, unmount } = render(React.createElement(App));
    const el = container.querySelector(TAG)!;
    unmount();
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
      return React.createElement(TAG, { ref });
    }

    const { container } = render(React.createElement(App));

    expect(seen[0]).toBeNull();
    expect(seen.at(-1)).toBe(container.querySelector(TAG));
  });

  it("lets the component call a command on it", async () => {
    function App() {
      const [ref, , el] = useWcBindable<Feed>();
      return React.createElement(React.Fragment, null,
        React.createElement(TAG, { ref }),
        React.createElement("button", { onClick: () => el?.close() }, "close"),
      );
    }

    const { container } = render(React.createElement(App));
    const el = container.querySelector(TAG) as Feed;

    await act(() => { container.querySelector("button")!.click(); });

    expect(el.closed).toBe(1);
  });

  it("becomes null again when the element is removed", () => {
    const seen: Array<Feed | null> = [];

    function App({ show }: { show: boolean }) {
      const [ref, , el] = useWcBindable<Feed>();
      seen.push(el);
      return show ? React.createElement(TAG, { ref }) : null;
    }

    const { rerender } = render(React.createElement(App, { show: true }));
    rerender(React.createElement(App, { show: false }));

    expect(seen.at(-1)).toBeNull();
  });

  it("keeps the two-entry destructuring working", () => {
    function App() {
      const [ref, values] = useWcBindable<Feed>({ message: "x" } as Record<string, unknown>);
      return React.createElement(TAG, { ref, "data-keys": Object.keys(values).join(",") });
    }

    const { container } = render(React.createElement(App));

    expect(container.querySelector(TAG)).not.toBeNull();
  });
});
