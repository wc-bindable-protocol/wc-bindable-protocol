/**
 * bind() against hostile input and re-entrant teardown: the cases an
 * implementation written from SPEC.md alone handled and the reference
 * implementation did not (1.0 gate C3, #60). Each is a rule of SPEC.md. The
 * re-entrant teardown cases are under vectors 13 and 38 in conformance.test.ts.
 *
 *   - a malformed `syncOn` value MUST NOT throw (§ Composing `syncOn` modes);
 *   - an install-time throw tears down every listener before it propagates
 *     (§ Teardown Contract);
 *   - the descriptors a binding uses are the ones read at registration
 *     (§ Discovery Contract);
 *   - a non-conformant registry does not make bind() throw (§ Deferring
 *     Discovery Until Definition).
 *
 * The harness notes of conformance.test.ts apply: happy-dom reports a throw
 * in a MutationObserver callback as Node's `uncaughtException`, and it does
 * not upgrade custom elements, so a definition is simulated by swapping the
 * prototype of the instances created before it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bind } from "../src/index";

type Update = [name: string, value: unknown];
type AnyFn = (...args: unknown[]) => unknown;

afterEach(() => {
  vi.restoreAllMocks();
});

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let tagSerial = 0;
const uniqueTag = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(tagSerial++).toString(36)}`;

/** `customElements.define()`, plus the upgrade happy-dom does not perform. */
function defineUpgrading(tag: string, Ctor: CustomElementConstructor, ...instances: HTMLElement[]): void {
  customElements.define(tag, Ctor);
  for (const el of instances) Object.setPrototypeOf(el, Ctor.prototype);
}

/** A headless target with one property `v`, already holding `"current"`. */
function headless() {
  class T extends EventTarget {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "v", event: "t:v" }] };
    v = "current";
  }
  return new T();
}

/** Count the listeners added to and removed from `target`. */
function countListeners(target: EventTarget) {
  const counts = { added: 0, removed: 0 };
  const realAdd = target.addEventListener.bind(target) as AnyFn;
  const realRemove = target.removeEventListener.bind(target) as AnyFn;
  target.addEventListener = ((...args: unknown[]) => { counts.added++; realAdd(...args); }) as typeof target.addEventListener;
  target.removeEventListener = ((...args: unknown[]) => { counts.removed++; realRemove(...args); }) as typeof target.removeEventListener;
  return counts;
}

/** An element class whose three properties are read in declaration order. */
function threeProperties(reads: string[]) {
  const read = (name: string, value: string) => {
    reads.push(name);
    return value;
  };
  return class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "a", event: "t:a" },
        { name: "b", event: "t:b" },
        { name: "c", event: "t:c" },
      ],
    };
    get a(): unknown { return read("a", "A"); }
    get b(): unknown { return read("b", "B"); }
    get c(): unknown { return read("c", "C"); }
  };
}

describe("bind(): a malformed syncOn never throws, and is read once", () => {
  it("an options object whose syncOn accessor throws is read as the \"call\" default", () => {
    const target = headless();
    const counts = countListeners(target);
    const updates: Update[] = [];
    const options = { get syncOn(): never { throw new Error("hostile options"); } };

    const unbind = bind(target, (name, value) => updates.push([name, value]), options);

    expect(updates).toEqual([["v", "current"]]);
    expect(counts.added).toBe(1);
    unbind();
    expect(counts.removed).toBe(1);
  });

  it("a revoked Proxy as syncOn is read as the \"call\" default", () => {
    const target = headless();
    const { proxy, revoke } = Proxy.revocable(["connect"], {});
    revoke();
    const updates: Update[] = [];

    expect(() => bind(target, (name, value) => updates.push([name, value]), { syncOn: proxy as never })).not.toThrow();

    expect(updates).toEqual([["v", "current"]]);
  });

  it("syncOn is read when bind() is called: changing the options object afterwards changes nothing", async () => {
    const tag = uniqueTag("t-read-once");
    const el = document.createElement(tag);
    const options: { syncOn: ("define" | "connect")[] } = { syncOn: ["define"] };
    const updates: Update[] = [];
    bind(el, (name, value) => updates.push([name, value]), options);

    options.syncOn = ["define", "connect"]; // after the call
    defineUpgrading(tag, threeProperties([]), el);
    await nextMacrotask();

    // Deferred discovery only, as requested at the call: the initial sync ran
    // when the definition arrived, although the element is not connected.
    expect(updates).toEqual([["a", "A"], ["b", "B"], ["c", "C"]]);
  });
});

describe("bind(): a throw from the target while deciding whether to defer tears the listeners down", () => {
  it("a Proxy target whose isConnected trap throws under syncOn \"connect\": bind() throws, and no listener remains", () => {
    const tag = uniqueTag("t-hostile-connected");
    customElements.define(tag, threeProperties([]));
    const element = document.createElement(tag);
    const counts = countListeners(element);
    const target = new Proxy(element, {
      get(t, key) {
        if (key === "isConnected") throw new Error("hostile isConnected");
        const value = Reflect.get(t, key, t);
        // The listener methods run on the element itself; everything else,
        // the constructor included, is handed out as it is.
        return key === "addEventListener" || key === "removeEventListener" ? (value as AnyFn).bind(t) : value;
      },
    });

    expect(() => bind(target, () => {}, { syncOn: "connect" })).toThrow("hostile isConnected");

    expect(counts.added).toBe(3);
    expect(counts.removed).toBe(3);
  });
});

describe("bind(): a declaration changed while the binding is live", () => {
  it("is not observed by it: the listener keeps the name it was registered with, and unbind() removes that listener", () => {
    const declaration = { protocol: "wc-bindable", version: 1, properties: [{ name: "v", event: "t:v" }] };
    class T extends EventTarget {
      static wcBindable = declaration;
      v = "current";
    }
    const target = new T();
    const removed: string[] = [];
    const realRemove = target.removeEventListener.bind(target) as AnyFn;
    target.removeEventListener = ((type: string, ...rest: unknown[]) => { removed.push(type); realRemove(type, ...rest); }) as typeof target.removeEventListener;
    const updates: Update[] = [];
    const unbind = bind(target, (name, value) => updates.push([name, value]));

    // The descriptor object itself changes, as a mutated declaration would.
    declaration.properties[0].name = "w";
    declaration.properties[0].event = "t:w";
    target.dispatchEvent(new CustomEvent("t:v", { detail: "next" }));
    unbind();
    target.dispatchEvent(new CustomEvent("t:v", { detail: "after" }));

    expect(updates).toEqual([["v", "current"], ["v", "next"]]);
    expect(removed).toEqual(["t:v"]);
  });
});

describe("bind(): a registry whose whenDefined() returns no promise", () => {
  it("bind() does not throw, and leaves no wait behind for a later bind to join", async () => {
    const tag = uniqueTag("t-no-promise");
    const first = document.createElement(tag);
    const later = document.createElement(tag);
    const spy = vi.spyOn(customElements, "whenDefined").mockReturnValue({} as never);

    let unbindFirst: (() => void) | undefined;
    expect(() => { unbindFirst = bind(first, () => {}, { syncOn: "define" }); }).not.toThrow();
    expect(typeof unbindFirst).toBe("function");
    spy.mockRestore();

    const updates: Update[] = [];
    bind(later, (name, value) => updates.push([name, value]), { syncOn: "define" });
    defineUpgrading(tag, threeProperties([]), first, later);
    await nextMacrotask();

    expect(updates).toEqual([["a", "A"], ["b", "B"], ["c", "C"]]);
  });
});
