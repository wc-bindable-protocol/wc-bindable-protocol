/**
 * Conformance tests for the CONFORMANCE.md vectors that apply to
 * `@wc-bindable/core`. Each `describe` below is one vector: it implements
 * that vector's Setup and Action as written and asserts its Expected bullets.
 * The remaining core vector, the `requires` hint, lives in
 * `requiresHint.test.ts`.
 *
 * Three things about the harness (vitest + happy-dom) shape these tests:
 *
 *   - **Async error channels.** vitest's happy-dom environment disables
 *     happy-dom's error capturing, so a throw inside a `MutationObserver`
 *     callback does not reach `window.onerror`: it surfaces as Node's
 *     `uncaughtException`, and a throw inside a promise reaction as
 *     `unhandledRejection`. Those are the channels CONFORMANCE.md names for
 *     Node. `captureAsyncErrors()` listens on both the `process` and the
 *     `window` form of each channel; vitest leaves an error alone while a
 *     test has its own `process` listener installed.
 *
 *   - **Custom element upgrade.** happy-dom does not implement it: an
 *     instance created before `customElements.define()` keeps
 *     `constructor === HTMLElement` forever. The `syncOn: "define"` vectors
 *     therefore simulate the upgrade by swapping the instance's prototype at
 *     `define()` time, which is what CONFORMANCE.md's harness note for those
 *     vectors prescribes. The real-browser half is
 *     `integration/syncOnDefine.spec.ts`.
 *
 *   - **A runtime without `customElements`.** The module under test captures
 *     the DOM globals when it is loaded, so that row is run against a second
 *     copy of the module, imported while the globals are removed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bind, getWcBindableDeclaration, isWcBindable } from "../src/index";

type Update = [name: string, value: unknown];
type Unbind = () => void;
type AnyFn = (...args: unknown[]) => unknown;
type WithValue = HTMLElement & { value: unknown };

afterEach(() => {
  vi.restoreAllMocks();
});

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// `customElements.define` is process-global and throws on a duplicate name.
let tagSerial = 0;
const uniqueTag = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${(tagSerial++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A headless target whose class carries `declaration` verbatim. */
function targetWith(declaration: unknown, members: Record<string, unknown> = {}): EventTarget {
  class T extends EventTarget {
    static wcBindable = declaration;
  }
  return Object.assign(new T(), members);
}

/** Record every `addEventListener` / `removeEventListener` call on `target`. */
function recordListeners(target: EventTarget) {
  const log = { added: [] as string[], removed: [] as string[] };
  const realAdd = target.addEventListener.bind(target) as AnyFn;
  const realRemove = target.removeEventListener.bind(target) as AnyFn;
  target.addEventListener = ((type: string, ...rest: unknown[]) => {
    log.added.push(type);
    realAdd(type, ...rest);
  }) as typeof target.addEventListener;
  target.removeEventListener = ((type: string, ...rest: unknown[]) => {
    log.removed.push(type);
    realRemove(type, ...rest);
  }) as typeof target.removeEventListener;
  return log;
}

/**
 * Record what reaches the two asynchronous error channels. `onUncaught` runs
 * at the moment an uncaught error surfaces.
 */
function captureAsyncErrors(onUncaught?: () => void) {
  const uncaught: unknown[] = [];
  const rejections: unknown[] = [];
  const nodeUncaught = (error: unknown) => { uncaught.push(error); onUncaught?.(); };
  const nodeRejection = (reason: unknown) => { rejections.push(reason); };
  const windowError = (event: Event) => {
    uncaught.push((event as ErrorEvent).error ?? event);
    event.preventDefault();
    onUncaught?.();
  };
  const windowRejection = (event: Event) => {
    rejections.push((event as PromiseRejectionEvent).reason ?? event);
    event.preventDefault();
  };
  process.on("uncaughtException", nodeUncaught);
  process.on("unhandledRejection", nodeRejection);
  window.addEventListener("error", windowError);
  window.addEventListener("unhandledrejection", windowRejection);
  return {
    uncaught,
    rejections,
    stop() {
      process.off("uncaughtException", nodeUncaught);
      process.off("unhandledRejection", nodeRejection);
      window.removeEventListener("error", windowError);
      window.removeEventListener("unhandledrejection", windowRejection);
    },
  };
}

// ---------------------------------------------------------------------------

describe("vector 1: duplicate names invalidate the declaration", () => {
  const duplicated: Array<[string, Record<string, unknown>]> = [
    ["properties", {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "t:value-a-changed" },
        { name: "value", event: "t:value-b-changed" },
      ],
    }],
    ["inputs", {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:value-a-changed" }],
      inputs: [{ name: "url" }, { name: "url" }],
    }],
    ["commands", {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:value-a-changed" }],
      commands: [{ name: "run" }, { name: "run" }],
    }],
  ];

  it.each(duplicated)("a name declared twice within %s makes the target non-bindable", (_list, declaration) => {
    // `value` is readable, so a bind that went ahead would deliver it.
    const target = targetWith(declaration, { value: "current" });
    const listeners = recordListeners(target);
    const onUpdate = vi.fn();

    expect(getWcBindableDeclaration(target)).toBeUndefined();
    expect(isWcBindable(target)).toBe(false);

    const cleanup = bind(target, onUpdate);

    expect(typeof cleanup).toBe("function");
    expect(listeners.added).toEqual([]);
    target.dispatchEvent(new CustomEvent("t:value-a-changed", { detail: "a" }));
    target.dispatchEvent(new CustomEvent("t:value-b-changed", { detail: "b" }));
    expect(onUpdate).not.toHaveBeenCalled();

    expect(() => cleanup()).not.toThrow();
    expect(listeners.removed).toEqual([]);
  });

  it("is the duplicate that invalidates: the same lists without it are bindable", () => {
    const declaration = {
      protocol: "wc-bindable",
      version: 1,
      // One name in `properties` and again in `inputs` is not a duplicate —
      // the rule is per list.
      properties: [{ name: "value", event: "t:value-a-changed" }],
      inputs: [{ name: "value" }, { name: "url" }],
      commands: [{ name: "run" }],
    };
    const target = targetWith(declaration);

    expect(isWcBindable(target)).toBe(true);
    expect(getWcBindableDeclaration(target)).toBe(declaration);
  });
});

// ---------------------------------------------------------------------------

describe("vector 2: malformed inputs[].attribute invalidates the declaration", () => {
  it("rejects a non-string attribute even though core never interprets the field", () => {
    class T extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "v", event: "t:v" }],
        inputs: [{ name: "v", attribute: 42 }],
      };
    }

    expect(isWcBindable(new T())).toBe(false);
  });

  // "The same vector holds for malformed `commands[].async` (non-boolean),
  // missing-or-empty `name`, and any other Schema-typed field outside its
  // declared type." Each row breaks exactly one field of a valid declaration.
  type Draft = {
    protocol: unknown;
    version: unknown;
    properties: unknown;
    inputs?: unknown;
    commands?: unknown;
  };
  const wellFormed = () => ({
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "v", event: "t:v", getter: (e: Event) => (e as CustomEvent).detail }],
    inputs: [{ name: "v", attribute: "v" }],
    commands: [{ name: "run", async: true }],
  });
  const property = (d: Draft) => (d.properties as Record<string, unknown>[])[0];
  const input = (d: Draft) => (d.inputs as Record<string, unknown>[])[0];
  const command = (d: Draft) => (d.commands as Record<string, unknown>[])[0];

  const malformed: Array<[string, (d: Draft) => void]> = [
    ["inputs[].attribute: null", (d) => { input(d).attribute = null; }],
    ["inputs[].attribute: true", (d) => { input(d).attribute = true; }],
    ["inputs[].attribute: an array", (d) => { input(d).attribute = ["v"]; }],
    ["commands[].async: a string", (d) => { command(d).async = "true"; }],
    ["commands[].async: a number", (d) => { command(d).async = 1; }],
    ["commands[].async: null", (d) => { command(d).async = null; }],
    ["properties[].name: missing", (d) => { delete property(d).name; }],
    ["properties[].name: empty", (d) => { property(d).name = ""; }],
    ["properties[].name: a number", (d) => { property(d).name = 7; }],
    ["inputs[].name: missing", (d) => { delete input(d).name; }],
    ["inputs[].name: empty", (d) => { input(d).name = ""; }],
    ["inputs[].name: a number", (d) => { input(d).name = 7; }],
    ["commands[].name: missing", (d) => { delete command(d).name; }],
    ["commands[].name: empty", (d) => { command(d).name = ""; }],
    ["commands[].name: a number", (d) => { command(d).name = 7; }],
    ["properties[].event: missing", (d) => { delete property(d).event; }],
    ["properties[].event: empty", (d) => { property(d).event = ""; }],
    ["properties[].event: a number", (d) => { property(d).event = 7; }],
    ["properties[].getter: a string", (d) => { property(d).getter = "detail"; }],
    ["properties[].getter: null", (d) => { property(d).getter = null; }],
    ["a property descriptor that is not an object", (d) => { d.properties = ["v"]; }],
    ["an input descriptor that is not an object", (d) => { d.inputs = ["v"]; }],
    ["a command descriptor that is null", (d) => { d.commands = [null]; }],
    ["protocol: another identifier", (d) => { d.protocol = "wc-bindable-2"; }],
    ["protocol: missing", (d) => { delete d.protocol; }],
    ["version: a numeric string", (d) => { d.version = "1"; }],
    ["version: a non-integer", (d) => { d.version = 1.5; }],
    ["version: below 1", (d) => { d.version = 0; }],
    ["version: NaN", (d) => { d.version = Number.NaN; }],
    ["properties: missing", (d) => { delete d.properties; }],
    ["properties: an object", (d) => { d.properties = { 0: { name: "v", event: "t:v" }, length: 1 }; }],
    ["inputs: an object", (d) => { d.inputs = { 0: { name: "v" }, length: 1 }; }],
    ["inputs: null", (d) => { d.inputs = null; }],
    ["commands: a string", (d) => { d.commands = "run"; }],
    ["commands: null", (d) => { d.commands = null; }],
  ];

  it.each(malformed)("rejects %s", (_label, breakIt) => {
    const declaration: Draft = wellFormed();
    // Control: the declaration is valid until the one field is broken.
    expect(isWcBindable(targetWith(declaration))).toBe(true);

    breakIt(declaration);
    const target = targetWith(declaration);

    expect(isWcBindable(target)).toBe(false);
    expect(getWcBindableDeclaration(target)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------

describe("vector 3: empty properties — bind() succeeds with no listeners", () => {
  it("returns a callable, idempotent cleanup and installs nothing", () => {
    class CommandOnly extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        commands: [{ name: "doThing" }],
      };
      doThing() { /* ... */ }
    }
    const target = new CommandOnly();
    const listeners = recordListeners(target);
    let callCount = 0;

    // Not short-circuited to "non-bindable": the declaration is valid.
    expect(isWcBindable(target)).toBe(true);
    expect(getWcBindableDeclaration(target)).toBe(CommandOnly.wcBindable);

    let cleanup: Unbind | undefined;
    expect(() => { cleanup = bind(target, () => { callCount++; }); }).not.toThrow();
    expect(typeof cleanup).toBe("function");

    // Zero listeners, by instrumentation and by dispatching arbitrary events.
    expect(listeners.added).toEqual([]);
    for (const type of ["doThing", "change", "input", "t:anything"]) {
      target.dispatchEvent(new CustomEvent(type, { detail: 1 }));
    }
    expect(callCount).toBe(0);

    expect(() => cleanup!()).not.toThrow();
    expect(() => cleanup!()).not.toThrow();
    expect(() => cleanup!()).not.toThrow();
    expect(listeners.removed).toEqual([]);
    expect(callCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------

describe("vector 4: initial sync — explicit undefined is delivered", () => {
  it("delivers a declared property whose current value is undefined", () => {
    class T extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
      };
      // An own instance property: `"value" in target` is true although the
      // current value is `undefined`.
      value = undefined;
    }
    const target = new T();
    expect("value" in target).toBe(true);

    const calls: unknown[][] = [];
    bind(target, (...args: unknown[]) => { calls.push(args); });

    expect(calls.length).toBe(1);
    expect(calls[0][0]).toBe("value");
    expect(calls[0][1]).toBeUndefined();
    // Delivered as (name, undefined) — not as a call that omits the value.
    expect(calls[0].length).toBe(2);
  });
});

// ---------------------------------------------------------------------------

describe("vector 8: teardown — an install-time throw removes what was already installed", () => {
  it("removes the first N-1 listeners when the Nth addEventListener throws", () => {
    class T extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "a", event: "t:a" },
          { name: "b", event: "t:b" },
          { name: "c", event: "t:c" }, // installation of this listener will throw
          { name: "d", event: "t:d" },
        ],
      };
    }
    const target = new T();

    // Instrument: count installs; throw on the 3rd; track removals.
    const failure = new Error("simulated install failure");
    let installed = 0;
    const installedListeners: Array<[string, unknown]> = [];
    const removedListeners: Array<[string, unknown]> = [];
    const realAdd = target.addEventListener.bind(target) as AnyFn;
    const realRemove = target.removeEventListener.bind(target) as AnyFn;
    target.addEventListener = ((type: string, listener: unknown, ...rest: unknown[]) => {
      installed++;
      if (installed === 3) throw failure;
      installedListeners.push([type, listener]);
      realAdd(type, listener, ...rest);
    }) as typeof target.addEventListener;
    target.removeEventListener = ((type: string, listener: unknown, ...rest: unknown[]) => {
      removedListeners.push([type, listener]);
      realRemove(type, listener, ...rest);
    }) as typeof target.removeEventListener;

    const onUpdate = vi.fn();
    let cleanup: Unbind | undefined;
    let caught: unknown;
    try {
      cleanup = bind(target, onUpdate);
    } catch (error) {
      caught = error;
    }

    // bind() rethrows the install-time error, and hands back no cleanup.
    expect(caught).toBe(failure);
    expect(cleanup).toBeUndefined();

    // Everything installed before the throw is removed again — the same
    // listener for the same event, each exactly once, in some order.
    expect(installedListeners.map(([type]) => type)).toEqual(["t:a", "t:b"]);
    expect(removedListeners.length).toBe(installedListeners.length);
    for (const [type, listener] of installedListeners) {
      expect(removedListeners.filter(([t, l]) => t === type && l === listener).length).toBe(1);
    }

    // No leftovers: nothing is still listening.
    for (const type of ["t:a", "t:b", "t:c", "t:d"]) {
      target.dispatchEvent(new CustomEvent(type, { detail: 1 }));
    }
    expect(onUpdate).not.toHaveBeenCalled();
  });

  const threeProperties = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "a", event: "t:a" },
      { name: "b", event: "t:b" },
      { name: "c", event: "t:c" },
    ],
  };
  const dispatchAll = (target: EventTarget) => {
    for (const type of ["t:a", "t:b", "t:c"]) {
      target.dispatchEvent(new CustomEvent(type, { detail: "late" }));
    }
  };

  it("removes every listener when a property getter throws during the initial sync", () => {
    const failure = new Error("getter throws on read");
    class T extends EventTarget {
      static wcBindable = threeProperties;
      a = 1;
      get b(): unknown { throw failure; }
      c = 3;
    }
    const target = new T();
    const listeners = recordListeners(target);
    const onUpdate = vi.fn();

    let cleanup: Unbind | undefined;
    let caught: unknown;
    try { cleanup = bind(target, onUpdate); } catch (error) { caught = error; }

    expect(caught).toBe(failure);
    expect(cleanup).toBeUndefined();
    expect(listeners.added).toEqual(["t:a", "t:b", "t:c"]);
    expect([...listeners.removed].sort()).toEqual(["t:a", "t:b", "t:c"]);

    const deliveredBeforeThrow = onUpdate.mock.calls.length;
    dispatchAll(target);
    expect(onUpdate.mock.calls.length).toBe(deliveredBeforeThrow);
  });

  it("removes every listener when the `in` check throws during the initial sync", () => {
    const failure = new Error("has trap throws");
    class T extends EventTarget {
      static wcBindable = threeProperties;
      a = 1;
      b = 2;
      c = 3;
    }
    const inner = new T();
    const listeners = recordListeners(inner);
    const target = new Proxy(inner, {
      has(t, key) {
        if (key === "b") throw failure;
        return Reflect.has(t, key);
      },
      get(t, key) {
        const value = Reflect.get(t, key, t);
        // Methods run against the real EventTarget; the constructor is
        // handed out untouched so its `wcBindable` stays readable.
        return typeof value === "function" && key !== "constructor" ? value.bind(t) : value;
      },
    });
    const onUpdate = vi.fn();
    expect(isWcBindable(target)).toBe(true);

    let cleanup: Unbind | undefined;
    let caught: unknown;
    try { cleanup = bind(target, onUpdate); } catch (error) { caught = error; }

    expect(caught).toBe(failure);
    expect(cleanup).toBeUndefined();
    expect(listeners.added).toEqual(["t:a", "t:b", "t:c"]);
    expect([...listeners.removed].sort()).toEqual(["t:a", "t:b", "t:c"]);

    const deliveredBeforeThrow = onUpdate.mock.calls.length;
    dispatchAll(inner);
    expect(onUpdate.mock.calls.length).toBe(deliveredBeforeThrow);
  });

  it("removes every listener when onUpdate throws during the initial sync", () => {
    const failure = new Error("onUpdate throws");
    class T extends EventTarget {
      static wcBindable = threeProperties;
      a = 1;
      b = 2;
      c = 3;
    }
    const target = new T();
    const listeners = recordListeners(target);
    const onUpdate = vi.fn(() => { throw failure; });

    let cleanup: Unbind | undefined;
    let caught: unknown;
    try { cleanup = bind(target, onUpdate); } catch (error) { caught = error; }

    expect(caught).toBe(failure);
    expect(cleanup).toBeUndefined();
    expect(listeners.added).toEqual(["t:a", "t:b", "t:c"]);
    expect([...listeners.removed].sort()).toEqual(["t:a", "t:b", "t:c"]);

    expect(onUpdate).toHaveBeenCalledTimes(1);
    dispatchAll(target);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------

describe("vector 11: onUpdate validity — a non-function onUpdate throws TypeError synchronously", () => {
  class T extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:value-changed" }],
    };
  }
  // The shape on which a "fail at first dispatch" implementation never trips.
  class CommandOnly extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [],
      commands: [{ name: "doThing" }],
    };
  }

  const BAD_ON_UPDATES: Array<[string, unknown]> = [
    ["undefined", undefined],
    ["null", null],
    ["a string", "not a function"],
    ["a number", 42],
    ["an object", {}],
    ["an array", []],
  ];
  const TARGETS: Array<[string, () => EventTarget]> = [
    ["a target with a declared property", () => new T()],
    ["an empty-properties target", () => new CommandOnly()],
  ];
  const combinations = TARGETS.flatMap(([targetLabel, make]) =>
    BAD_ON_UPDATES.map(([badLabel, bad]) => [targetLabel, badLabel, make, bad] as const));

  it.each(combinations)("%s, onUpdate is %s", (_targetLabel, _badLabel, make, bad) => {
    const target = make();
    expect(isWcBindable(target)).toBe(true);
    const listeners = recordListeners(target);

    let cleanup: unknown;
    let caught: unknown;
    try {
      cleanup = bind(target, bad as never);
    } catch (error) {
      caught = error;
    }

    // Observable on the bind() call frame, as a TypeError.
    expect(caught).toBeInstanceOf(TypeError);
    // No cleanup function reaches the caller, and no listener is left behind.
    expect(cleanup).toBeUndefined();
    expect(listeners.added).toEqual([]);
  });

  it("throws before discovery, listener installation or any initial-sync read", () => {
    const touched: PropertyKey[] = [];
    class Readable extends T {
      value = "current";
    }
    const inner = new Readable();
    const listeners = recordListeners(inner);
    const target = new Proxy(inner, {
      has(t, key) {
        touched.push(key);
        return Reflect.has(t, key);
      },
      get(t, key) {
        touched.push(key);
        const value = Reflect.get(t, key, t);
        return typeof value === "function" && key !== "constructor" ? value.bind(t) : value;
      },
    });

    for (const [, bad] of BAD_ON_UPDATES) {
      expect(() => bind(target, bad as never)).toThrow(TypeError);
    }
    expect(touched).toEqual([]);
    expect(listeners.added).toEqual([]);

    // Control: the same target is touched as soon as onUpdate is a function,
    // so an empty record above means bind() had not started on it.
    const onUpdate = vi.fn();
    bind(target, onUpdate)();
    expect(touched).toContain("constructor");
    expect(touched).toContain("value");
    expect(onUpdate).toHaveBeenCalledWith("value", "current");
  });
});

// ---------------------------------------------------------------------------

describe("vector 12: hostile discovery — accessors that throw return undefined, never propagate", () => {
  const expectNonBindable = (target: unknown, add: AnyFn, remove: AnyFn) => {
    let declaration: unknown = "not called";
    expect(() => { declaration = getWcBindableDeclaration(target); }).not.toThrow();
    expect(declaration).toBeUndefined();

    let bindable: unknown = "not called";
    expect(() => { bindable = isWcBindable(target); }).not.toThrow();
    expect(bindable).toBe(false);

    const onUpdate = vi.fn();
    let cleanup: Unbind | undefined;
    expect(() => { cleanup = bind(target, onUpdate); }).not.toThrow();
    expect(typeof cleanup).toBe("function");
    // The hostile target never sees the adapter register anything.
    expect(add).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();

    expect(() => cleanup!()).not.toThrow();
    expect(remove).not.toHaveBeenCalled();
  };

  it("sub-vector A: reading constructor.wcBindable throws", () => {
    const ctorThatThrows = new Proxy(class {}, {
      get(target, prop) {
        if (prop === "wcBindable") throw new Error("hostile constructor");
        return Reflect.get(target, prop);
      },
    });
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const targetA = Object.assign(Object.create(EventTarget.prototype), {
      constructor: ctorThatThrows,
      addEventListener,
      removeEventListener,
    });
    // The setup is hostile where the vector says it is.
    expect(() => targetA.constructor.wcBindable).toThrow("hostile constructor");

    expectNonBindable(targetA, addEventListener, removeEventListener);
  });

  it("sub-vector B: reading the declaration's protocol field throws", () => {
    class HostileSchema extends EventTarget {
      static wcBindable = Object.defineProperty({
        version: 1,
        properties: [{ name: "v", event: "t:v" }],
      }, "protocol", { get() { throw new Error("hostile getter"); }, enumerable: true });
    }
    const targetB = new HostileSchema();
    const addEventListener = vi.spyOn(targetB, "addEventListener");
    const removeEventListener = vi.spyOn(targetB, "removeEventListener");
    expect(() => (HostileSchema.wcBindable as unknown as { protocol: unknown }).protocol).toThrow("hostile getter");

    expectNonBindable(targetB, addEventListener as unknown as AnyFn, removeEventListener as unknown as AnyFn);
  });

  it("sub-vector C: a null-prototype target has no constructor to look up", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const targetC = Object.assign(Object.create(null), { addEventListener, removeEventListener });
    expect(targetC.constructor).toBeUndefined();

    expectNonBindable(targetC, addEventListener, removeEventListener);
  });
});

// ---------------------------------------------------------------------------

/** A late-definable class with two readable properties; each read is recorded. */
function twoProperties(reads: string[]) {
  return class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "a", event: "t:a" },
        { name: "b", event: "t:b" },
      ],
    };
    get a(): unknown { reads.push("a"); return "A"; }
    get b(): unknown { reads.push("b"); return "B"; }
  };
}

describe("vector 13: deferred initial sync — pre-connection events deliver before the deferred sync", () => {
  function createUnconnected(): WithValue {
    class T extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
      };
      _value: unknown;
      set value(v: unknown) {
        this._value = v;
        this.dispatchEvent(new CustomEvent("t:value-changed", { detail: v }));
      }
      get value(): unknown { return this._value; }
    }
    const tag = uniqueTag("t-deferred-sync");
    customElements.define(tag, T);
    return document.createElement(tag) as WithValue;
  }

  it("delivers the setter-dispatched event first, then the read made at connection time", async () => {
    const target = createUnconnected();
    target.value = "initial"; // the setter records _value, but no listener is attached yet
    expect(target.isConnected).toBe(false);

    // `connected` tells the two deliveries apart: they carry the same value.
    const calls: Array<{ update: Update; connected: boolean }> = [];
    const unbind = bind(target, (name, value) => {
      calls.push({ update: [name, value], connected: target.isConnected });
    }, { syncOn: "connect" });

    try {
      target.value = "between-bind-and-connect";
      document.body.appendChild(target);
      await nextMacrotask();

      expect(calls.length).toBe(2);
      // calls[0]: the pre-connection event the setter dispatched.
      expect(calls[0]).toEqual({ update: ["value", "between-bind-and-connect"], connected: false });
      // calls[1]: the deferred initial sync, reading target.value at sync time.
      expect(calls[1]).toEqual({ update: ["value", "between-bind-and-connect"], connected: true });
    } finally {
      unbind();
      target.remove();
    }
  });

  it("with a bare dispatchEvent, the deferred read still comes second and reports the property", async () => {
    const target = createUnconnected();
    target.value = "initial";

    const calls: Update[] = [];
    const unbind = bind(target, (name, value) => { calls.push([name, value]); }, { syncOn: "connect" });

    try {
      // Leaves _value untouched: the payload and the property now disagree.
      target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "event-only" }));
      document.body.appendChild(target);
      await nextMacrotask();

      expect(calls).toEqual([
        ["value", "event-only"],
        ["value", "initial"],
      ]);
    } finally {
      unbind();
      target.remove();
    }
  });

  it("re-entrant teardown: an onUpdate that unbinds at the first property ends the deferred sync, and no listener is left", async () => {
    const tag = uniqueTag("t-connect-reentrant");
    const reads: string[] = [];
    customElements.define(tag, twoProperties(reads));
    const target = document.createElement(tag);
    const listeners = recordListeners(target);
    const calls: Update[] = [];
    let unbind: Unbind | undefined;
    unbind = bind(target, (name, value) => { calls.push([name, value]); unbind!(); }, { syncOn: "connect" });

    try {
      document.body.appendChild(target);
      await nextMacrotask();
      target.dispatchEvent(new CustomEvent("t:b", { detail: "after" }));

      expect(calls).toEqual([["a", "A"]]);
      expect(reads).toEqual(["a"]);
      expect(listeners.removed.slice().sort()).toEqual(["t:a", "t:b"]);
    } finally {
      target.remove();
    }
  });

  it("re-entrant teardown: an onUpdate that unbinds and then throws removes each listener once, and the throw is an uncaught error", async () => {
    const tag = uniqueTag("t-connect-reentrant-throw");
    customElements.define(tag, twoProperties([]));
    const target = document.createElement(tag);
    const listeners = recordListeners(target);
    let unbind: Unbind | undefined;
    unbind = bind(target, () => { unbind!(); throw new Error("after unbind"); }, { syncOn: "connect" });
    const errors = captureAsyncErrors();

    try {
      document.body.appendChild(target);
      await nextMacrotask();

      expect(errors.uncaught.map(messageOf)).toEqual(["after unbind"]);
      expect(errors.rejections).toEqual([]);
      expect(listeners.removed.slice().sort()).toEqual(["t:a", "t:b"]); // once each, not twice
    } finally {
      errors.stop();
      target.remove();
    }
  });
});

// ---------------------------------------------------------------------------

describe("vector 14: teardown — a cleanup callback that throws does not abort the remaining cleanups", () => {
  const threeProperties = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "a", event: "t:a" },
      { name: "b", event: "t:b" },
      { name: "c", event: "t:c" },
    ],
  };

  it("removes the other listeners, swallows the error, and stays a no-op on the second call", () => {
    class T extends EventTarget {
      static wcBindable = threeProperties;
    }
    const target = new T();

    // Track every successful removal; the first invocation throws.
    let removedCount = 0;
    const removedEventNames: string[] = [];
    const attempted: string[] = [];
    const realRemove = target.removeEventListener.bind(target) as AnyFn;
    let firstRemoveSeen = false;
    target.removeEventListener = ((type: string, ...rest: unknown[]) => {
      attempted.push(type);
      if (!firstRemoveSeen) {
        firstRemoveSeen = true;
        throw new Error("simulated cleanup failure on the first listener removed");
      }
      removedCount++;
      removedEventNames.push(type);
      realRemove(type, ...rest);
    }) as typeof target.removeEventListener;

    const onUpdate = vi.fn();
    const unbind = bind(target, onUpdate);

    let unbindThrew = false;
    try { unbind(); } catch { unbindThrew = true; }

    // The cleanup-time error does not reach the caller.
    expect(unbindThrew).toBe(false);
    // The two listeners after the failing one were torn down all the same.
    expect(removedCount).toBe(2);
    // Every event but the one whose removal failed. Compared as a set: the
    // order in which the cleanups run is not specified.
    const failing = attempted[0];
    expect(new Set(removedEventNames)).toEqual(new Set(["t:a", "t:b", "t:c"].filter((type) => type !== failing)));
    for (const type of removedEventNames) {
      target.dispatchEvent(new CustomEvent(type, { detail: 1 }));
    }
    expect(onUpdate).not.toHaveBeenCalled();

    // A second call is a safe no-op: nothing is walked again.
    expect(() => unbind()).not.toThrow();
    expect(attempted.length).toBe(3);
    expect(removedCount).toBe(2);
  });

  function createUnconnected(): HTMLElement {
    class T extends HTMLElement {
      static wcBindable = threeProperties;
      a = 1;
      b = 2;
      c = 3;
    }
    const tag = uniqueTag("t-cleanup-throw");
    customElements.define(tag, T);
    return document.createElement(tag);
  }

  it("still removes its listeners when MutationObserver.disconnect() throws", () => {
    const target = createUnconnected();
    const listeners = recordListeners(target);
    const onUpdate = vi.fn();
    const unbind = bind(target, onUpdate, { syncOn: "connect" });
    expect(listeners.added).toEqual(["t:a", "t:b", "t:c"]);

    // Disconnects for real, then throws — so no observer outlives the test.
    const realDisconnect = MutationObserver.prototype.disconnect;
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect")
      .mockImplementation(function (this: MutationObserver) {
        realDisconnect.call(this);
        throw new Error("simulated disconnect failure");
      });

    expect(() => unbind()).not.toThrow();

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect([...listeners.removed].sort()).toEqual(["t:a", "t:b", "t:c"]);
    for (const type of ["t:a", "t:b", "t:c"]) {
      target.dispatchEvent(new CustomEvent(type, { detail: 1 }));
    }
    expect(onUpdate).not.toHaveBeenCalled();

    expect(() => unbind()).not.toThrow();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("still disconnects its MutationObserver when the first listener removal throws", async () => {
    const target = createUnconnected();
    const removedEventNames: string[] = [];
    const realRemove = target.removeEventListener.bind(target) as AnyFn;
    let firstRemoveSeen = false;
    target.removeEventListener = ((type: string, ...rest: unknown[]) => {
      if (!firstRemoveSeen) {
        firstRemoveSeen = true;
        throw new Error("simulated cleanup failure on the first listener removed");
      }
      removedEventNames.push(type);
      realRemove(type, ...rest);
    }) as typeof target.removeEventListener;

    const onUpdate = vi.fn();
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const unbind = bind(target, onUpdate, { syncOn: "connect" });
    expect(disconnect).not.toHaveBeenCalled();

    try {
      expect(() => unbind()).not.toThrow();

      expect(removedEventNames.length).toBe(2);
      expect(disconnect).toHaveBeenCalledTimes(1);

      // The deferred sync was cancelled with the observer.
      document.body.appendChild(target);
      await nextMacrotask();
      expect(onUpdate).not.toHaveBeenCalled();
    } finally {
      target.remove();
    }
  });
});

// ---------------------------------------------------------------------------

describe("vector 19: producer re-entrant getter dispatch is delivered faithfully", () => {
  it("delivers the re-entrant dispatch first and the initial-sync read second", () => {
    class HostileProducer extends EventTarget {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "h:value-changed" }],
      };

      // PRODUCER VIOLATION: synchronous re-entrant dispatch from the getter.
      get value() {
        this.dispatchEvent(
          new CustomEvent("h:value-changed", { detail: "from-getter" }),
        );
        return "from-read";
      }
    }
    const target = new HostileProducer();

    const calls: Update[] = [];
    const unbind = bind(target, (name, value) => { calls.push([name, value]); });
    unbind();

    // Both deliveries, unrepaired: no deduplication, no reordering.
    expect(calls.length).toBe(2);
    expect(calls[0]).toEqual(["value", "from-getter"]);
    expect(calls[1]).toEqual(["value", "from-read"]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 33: deferred initial-sync throw — unbind() is a literal no-op afterward", () => {
  it("tears down before the error surfaces, reports it as an uncaught error, and leaves unbind() inert", async () => {
    class T extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "t:value-changed" }],
      };
      get value(): unknown { throw new Error("getter-throws-on-read"); }
    }
    const tag = uniqueTag("t-deferred-throw");
    customElements.define(tag, T);
    const target = document.createElement(tag);

    // Track listener removals on `target` so we can assert cleanup ran.
    const removedEvents: string[] = [];
    const realRemove = target.removeEventListener.bind(target) as AnyFn;
    target.removeEventListener = ((type: string, ...rest: unknown[]) => {
      removedEvents.push(type);
      realRemove(type, ...rest);
    }) as typeof target.removeEventListener;
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");

    // Track uncaught errors during the deferred-throw window, and what had
    // already been torn down at the moment one surfaced.
    const tornDownWhenSurfaced: Array<{ removed: string[]; disconnects: number }> = [];
    const errors = captureAsyncErrors(() => {
      tornDownWhenSurfaced.push({ removed: [...removedEvents], disconnects: disconnect.mock.calls.length });
    });

    try {
      // bind() returns synchronously — the throw will land in the microtask.
      const onUpdate = vi.fn();
      let unbind: Unbind = () => {};
      let bindThrew = false;
      try {
        unbind = bind(target, onUpdate, { syncOn: "connect" });
      } catch {
        bindThrew = true;
      }
      expect(bindThrew).toBe(false);
      expect(removedEvents).toEqual([]);

      // Connect the target so the deferred sync runs (and throws).
      expect(() => document.body.appendChild(target)).not.toThrow();
      await nextMacrotask();

      // The deferred throw surfaces as an uncaught error on the microtask —
      // not on a call frame the caller held, and not as a rejection.
      expect(errors.uncaught.length).toBeGreaterThanOrEqual(1);
      expect(errors.uncaught.some((e) => messageOf(e).includes("getter-throws-on-read"))).toBe(true);
      expect(errors.rejections).toEqual([]);

      // The listener and the observer were already gone when it surfaced.
      expect(tornDownWhenSurfaced.length).toBe(1);
      expect(tornDownWhenSurfaced[0].removed).toEqual(["t:value-changed"]);
      expect(tornDownWhenSurfaced[0].disconnects).toBeGreaterThanOrEqual(1);

      let unbindThrew = false;
      const removedCountBeforeUnbind = removedEvents.length;
      const disconnectsBeforeUnbind = disconnect.mock.calls.length;
      try { unbind(); } catch { unbindThrew = true; }
      const removedCountAfterUnbind = removedEvents.length;

      // Second call must also be safe.
      try { unbind(); } catch { unbindThrew = true; }
      await nextMacrotask();

      // A literal no-op: the cleanup list is not walked a second time.
      expect(removedCountAfterUnbind).toBe(removedCountBeforeUnbind);
      expect(removedEvents.length).toBe(removedCountBeforeUnbind);
      expect(disconnect.mock.calls.length).toBe(disconnectsBeforeUnbind);
      expect(unbindThrew).toBe(false);
      // And it triggers no further uncaught error.
      expect(errors.uncaught.length).toBe(1);
      expect(errors.rejections).toEqual([]);

      // The getter threw before anything was delivered, and nothing is
      // listening any more.
      target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "after" }));
      expect(onUpdate).not.toHaveBeenCalled();
    } finally {
      errors.stop();
      target.remove();
    }
  });
});

// ---------------------------------------------------------------------------
// `syncOn: "define"` — shared setup for the two deferred-discovery vectors.

/**
 * `customElements.define()` plus the upgrade happy-dom does not perform: the
 * instances created beforehand get the class's prototype, at the point where
 * a browser would have upgraded them — before `whenDefined()` resolves.
 */
function defineUpgrading(tag: string, Ctor: CustomElementConstructor, ...instances: HTMLElement[]): void {
  customElements.define(tag, Ctor);
  for (const el of instances) Object.setPrototypeOf(el, Ctor.prototype);
}

/**
 * The late-defined class of the `"define"` vectors. Its state lives outside
 * the instance, because a prototype swap does not run the constructor and so
 * would leave a class field (or a private field) uninitialized. `dispatching`
 * chooses whether the setter also dispatches the change event.
 */
function lateBindable(initial: unknown, { dispatching = true } = {}) {
  const values = new WeakMap<object, unknown>();
  const stats = { reads: 0 };
  class T extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "t:value-changed" }],
    };
    get value(): unknown {
      stats.reads++;
      return values.has(this) ? values.get(this) : initial;
    }
    set value(v: unknown) {
      values.set(this, v);
      if (dispatching) this.dispatchEvent(new CustomEvent("t:value-changed", { detail: v }));
    }
  }
  return { T, stats };
}

/** A hostile `syncOn` array: every element read throws. */
const hostileSyncOn = (...modes: string[]) => new Proxy(modes, {
  get(target, key, receiver) {
    if (typeof key === "string" && /^\d+$/.test(key)) throw new Error("hostile element read");
    return Reflect.get(target, key, receiver);
  },
});

describe("vector 38: syncOn define — a late definition completes the bind", () => {
  it("installs nothing up front, then delivers the initial sync and every later event", async () => {
    const tag = uniqueTag("t-late-define");
    const target = document.createElement(tag) as WithValue;
    expect(target.constructor).toBe(HTMLElement); // un-upgraded
    const listeners = recordListeners(target);
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const upgrade = vi.spyOn(customElements, "upgrade");

    const calls: Update[] = [];
    const listenersAtDelivery: string[][] = [];
    const unbind = bind(target, (name, value) => {
      calls.push([name, value]);
      listenersAtDelivery.push([...listeners.added]);
    }, { syncOn: "define" });

    // (a) Nothing yet: no listener, no initial sync, no observer.
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "early" }));
    expect(calls).toEqual([]);
    expect(listeners.added).toEqual([]);
    expect(observe).not.toHaveBeenCalled();

    const { T, stats } = lateBindable("arrived");
    defineUpgrading(tag, T, target);
    await nextMacrotask();

    // (b) The target was upgraded, discovery re-ran, and the bind registered
    // on "call" terms: the listener was attached before the initial read.
    expect(upgrade).toHaveBeenCalledWith(target);
    expect(listeners.added).toEqual(["t:value-changed"]);
    expect(calls).toEqual([["value", "arrived"]]);
    expect(listenersAtDelivery[0]).toEqual(["t:value-changed"]);
    // (c) Read once, at definition time.
    expect(stats.reads).toBe(1);
    expect(observe).not.toHaveBeenCalled();

    target.value = "next";

    expect(calls[0]).toEqual(["value", "arrived"]);
    expect(calls[1]).toEqual(["value", "next"]);
    expect(calls.length).toBe(2);

    // (d) unbind() removes the listener exactly as an ordinary bind would.
    unbind();
    expect(listeners.removed).toEqual(["t:value-changed"]);
    target.value = "after-unbind";
    expect(calls.length).toBe(2);
    expect(() => unbind()).not.toThrow();
    expect(listeners.removed).toEqual(["t:value-changed"]);
  });

  it("cancellation: unbind() before the definition registers nothing afterwards", async () => {
    const tag = uniqueTag("t-late-cancelled");
    const target = document.createElement(tag);
    const listeners = recordListeners(target);
    const cb = vi.fn();

    const unbind = bind(target, cb, { syncOn: "define" });
    unbind(); // cancels the pending wait
    const { T, stats } = lateBindable("never-delivered");
    defineUpgrading(tag, T, target); // arrives afterwards
    await nextMacrotask();
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "x" }));

    // No initial sync, and no listener was ever installed.
    expect(cb).not.toHaveBeenCalled();
    expect(stats.reads).toBe(0);
    expect(listeners.added).toEqual([]);

    // A second unbind() is a safe no-op.
    expect(() => unbind()).not.toThrow();
    expect(listeners.removed).toEqual([]);
  });

  it("independence: cancelling one bind on an element leaves the other to register", async () => {
    const tag = uniqueTag("t-late-shared");
    const target = document.createElement(tag) as WithValue;
    const cancelled = vi.fn();
    const surviving: Update[] = [];

    const unbindCancelled = bind(target, cancelled, { syncOn: "define" });
    const unbindSurviving = bind(target, (name, value) => { surviving.push([name, value]); }, { syncOn: "define" });
    unbindCancelled();

    defineUpgrading(tag, lateBindable("arrived").T, target);
    await nextMacrotask();
    target.value = "next";

    expect(surviving).toEqual([["value", "arrived"], ["value", "next"]]);
    expect(cancelled).not.toHaveBeenCalled();
    unbindSurviving();
  });

  it("failure isolation: one bind's throw does not stop a sibling on the same tag, and is still reported", async () => {
    const tag = uniqueTag("t-late-throwing");
    const first = document.createElement(tag) as WithValue;
    const second = document.createElement(tag) as WithValue;
    const firstListeners = recordListeners(first);
    const errors = captureAsyncErrors();

    try {
      const boom = new Error("boom");
      const throwing = vi.fn(() => { throw boom; });
      const calls: Update[] = [];
      const unbindFirst = bind(first, throwing, { syncOn: "define" });
      const unbindSecond = bind(second, (name, value) => { calls.push([name, value]); }, { syncOn: "define" });

      defineUpgrading(tag, lateBindable("arrived").T, first, second);
      await nextMacrotask();
      await nextMacrotask();

      // The second bind registered despite the first one throwing.
      expect(calls).toEqual([["value", "arrived"]]);
      second.value = "next";
      expect(calls).toEqual([["value", "arrived"], ["value", "next"]]);

      // The throw is reported — as an unhandled rejection, not as the
      // uncaught error a deferred "connect" sync produces.
      expect(errors.rejections).toEqual([boom]);
      expect(errors.uncaught).toEqual([]);

      // The failed bind cleaned up after itself, and its unbind() is inert.
      expect(firstListeners.added).toEqual(["t:value-changed"]);
      expect(firstListeners.removed).toEqual(["t:value-changed"]);
      first.value = "again";
      expect(throwing).toHaveBeenCalledTimes(1);
      expect(() => unbindFirst()).not.toThrow();
      expect(firstListeners.removed).toEqual(["t:value-changed"]);

      unbindSecond();
    } finally {
      errors.stop();
    }
  });

  it("release on cancel: N deferred binds on one undefined tag all register when the tag is defined", async () => {
    const tag = uniqueTag("t-late-pooled");
    const elements = [0, 1, 2].map(() => document.createElement(tag));
    const delivered: string[] = [];

    const unbinds = elements.map((el, index) =>
      bind(el, (name, value) => { delivered.push(`${index}:${name}=${String(value)}`); }, { syncOn: "define" }));

    // Pooled or not, every bind registers on its own.
    defineUpgrading(tag, lateBindable("arrived").T, ...elements);
    await nextMacrotask();
    expect(delivered).toEqual(["0:value=arrived", "1:value=arrived", "2:value=arrived"]);
    unbinds.forEach((unbind) => unbind());
  });

  it("release on cancel: a bind made after every earlier one was cancelled still registers", async () => {
    const tag = uniqueTag("t-late-rearm");
    const early = [document.createElement(tag), document.createElement(tag)];
    const late = document.createElement(tag) as WithValue;
    const onEarly = vi.fn();
    const calls: Update[] = [];

    // Drain the tag's pending binds completely…
    early.map((el) => bind(el, onEarly, { syncOn: "define" })).forEach((unbind) => unbind());
    // …then bind again on the same, still undefined, tag.
    const unbindLate = bind(late, (name, value) => { calls.push([name, value]); }, { syncOn: "define" });

    defineUpgrading(tag, lateBindable("arrived").T, ...early, late);
    await nextMacrotask();
    late.value = "next";

    expect(calls).toEqual([["value", "arrived"], ["value", "next"]]);
    expect(onEarly).not.toHaveBeenCalled();
    unbindLate();
  });

  // The vector's two retention proxies, as a pooling implementation meets them.
  // The vector says that an implementation which releases a cancelled bind's
  // target by other means is conformant and MAY fail them; the behavior every
  // implementation owes is in the two tests above.
  it("the one-wait-per-tag proxy (pooling implementations only): N binds and a re-arm after a drain share one whenDefined() call", async () => {
    const tag = uniqueTag("t-late-proxy");
    const whenDefined = vi.spyOn(customElements, "whenDefined");

    const first = [0, 1, 2].map(() => bind(document.createElement(tag), () => {}, { syncOn: "define" }));
    expect(whenDefined).toHaveBeenCalledTimes(1);
    expect(whenDefined).toHaveBeenCalledWith(tag);

    first.forEach((unbind) => unbind());
    const again = bind(document.createElement(tag), () => {}, { syncOn: "define" });
    // The drained wait was reused rather than replaced by a second one.
    expect(whenDefined).toHaveBeenCalledTimes(1);
    again();
  });

  it("re-entrant teardown: an onUpdate that unbinds itself during the deferred initial sync leaves no listener", async () => {
    const tag = uniqueTag("t-late-reentrant");
    const target = document.createElement(tag);
    const listeners = recordListeners(target);

    let unbind: Unbind | undefined;
    const seen: unknown[] = [];
    unbind = bind(target, (_name, value) => { seen.push(value); unbind!(); }, { syncOn: "define" });
    defineUpgrading(tag, lateBindable("arrived").T, target);
    await nextMacrotask();

    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "after" }));

    // Exactly the one initial-sync value: the listener installed during that
    // same reaction was actually removed.
    expect(seen).toEqual(["arrived"]);
    expect(listeners.added).toEqual(["t:value-changed"]);
    expect(listeners.removed).toEqual(["t:value-changed"]);

    // A second unbind() remains a safe no-op.
    expect(() => unbind!()).not.toThrow();
    expect(listeners.removed).toEqual(["t:value-changed"]);
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "again" }));
    expect(seen).toEqual(["arrived"]);
  });

  it("re-entrant teardown: with two properties, an onUpdate that unbinds at the first receives nothing more", async () => {
    const tag = uniqueTag("t-late-reentrant-two");
    const reads: string[] = [];
    const target = document.createElement(tag);
    const listeners = recordListeners(target);
    const seen: unknown[] = [];
    let unbind: Unbind | undefined;
    unbind = bind(target, (_name, value) => { seen.push(value); unbind!(); }, { syncOn: "define" });

    defineUpgrading(tag, twoProperties(reads), target);
    await nextMacrotask();

    expect(seen).toEqual(["A"]);
    expect(reads).toEqual(["a"]);
    expect(listeners.removed.slice().sort()).toEqual(["t:a", "t:b"]);
  });
});

// ---------------------------------------------------------------------------

describe("vector 39: syncOn define — the non-deferral matrix", () => {
  describe("targets that must not be deferred", () => {
    it("an already-readable declaration binds exactly as syncOn call does, without consulting whenDefined()", () => {
      const tag = uniqueTag("t-already-defined");
      customElements.define(tag, lateBindable("ready").T);
      const whenDefined = vi.spyOn(customElements, "whenDefined");

      const run = (options?: { syncOn: "call" | "define" }) => {
        const target = document.createElement(tag) as WithValue;
        const listeners = recordListeners(target);
        const calls: Update[] = [];
        const unbind = bind(target, (name, value) => { calls.push([name, value]); }, options);
        // Snapshot with no await in between: this is bind()'s own frame.
        const deliveredWhenBindReturned = [...calls];
        target.value = "next";
        unbind();
        target.value = "after-unbind";
        return { deliveredWhenBindReturned, calls, added: listeners.added, removed: listeners.removed };
      };

      const withDefine = run({ syncOn: "define" });

      expect(withDefine.deliveredWhenBindReturned).toEqual([["value", "ready"]]);
      expect(withDefine.calls).toEqual([["value", "ready"], ["value", "next"]]);
      expect(withDefine).toEqual(run({ syncOn: "call" }));
      expect(withDefine).toEqual(run());
      expect(whenDefined).not.toHaveBeenCalled();
    });

    it("a plain dashless element gets an immediate no-op cleanup and no wait", async () => {
      const whenDefined = vi.spyOn(customElements, "whenDefined");
      const target = document.createElement("div");
      const listeners = recordListeners(target);
      const onUpdate = vi.fn();

      const unbind = bind(target, onUpdate, { syncOn: "define" });

      expect(typeof unbind).toBe("function");
      expect(whenDefined).not.toHaveBeenCalled();
      await nextMacrotask();
      target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "x" }));
      expect(onUpdate).not.toHaveBeenCalled();
      expect(listeners.added).toEqual([]);
      expect(() => unbind()).not.toThrow();
      expect(() => unbind()).not.toThrow();
    });

    // A synthetic stand-in that failed validation — and that even carries a
    // hyphenated `localName`, which must not be mistaken for an element's.
    const failedSynthetic = () => targetWith({ protocol: "not-wc-bindable", version: 1, properties: [] }, {
      localName: "x-synthetic",
    });
    const nonElements: Array<[string, () => unknown]> = [
      ["null", () => null],
      ["undefined", () => undefined],
      ["a plain object", () => ({})],
      ["a bare EventTarget", () => new EventTarget()],
      ["a synthetic target that failed validation", failedSynthetic],
    ];

    it.each(nonElements)("a non-element target (%s) gets an immediate no-op cleanup and no wait", async (_label, make) => {
      const whenDefined = vi.spyOn(customElements, "whenDefined");
      const target = make();
      const listeners = target instanceof EventTarget ? recordListeners(target) : undefined;
      const onUpdate = vi.fn();

      let unbind: Unbind | undefined;
      expect(() => { unbind = bind(target, onUpdate, { syncOn: "define" }); }).not.toThrow();

      expect(typeof unbind).toBe("function");
      expect(whenDefined).not.toHaveBeenCalled();
      await nextMacrotask();
      expect(onUpdate).not.toHaveBeenCalled();
      expect(listeners?.added ?? []).toEqual([]);
      expect(() => unbind!()).not.toThrow();
    });

    it("a hyphenated tag that is defined but not wc-bindable registers nothing after the single re-run", async () => {
      const tag = uniqueTag("t-plain");
      const target = document.createElement(tag);
      const listeners = recordListeners(target);
      const whenDefined = vi.spyOn(customElements, "whenDefined");
      const onUpdate = vi.fn();

      const unbind = bind(target, onUpdate, { syncOn: "define" });

      // Defined, upgraded — and without a declaration. Reads are counted.
      let declarationReads = 0;
      class Plain extends HTMLElement {
        static get wcBindable(): unknown {
          declarationReads++;
          return undefined;
        }
        get value(): unknown { return "never-read"; }
      }
      defineUpgrading(tag, Plain, target);
      await nextMacrotask();

      // Discovery re-ran. How often it reads the declaration while it runs is
      // the implementation's to choose (§ Discovery model: discovery re-reads
      // what it needs); that it does not run a second time is what counts.
      expect(declarationReads).toBeGreaterThan(0);
      const readsOfTheReRun = declarationReads;
      expect(onUpdate).not.toHaveBeenCalled();
      expect(listeners.added).toEqual([]);
      await nextMacrotask();
      expect(declarationReads).toBe(readsOfTheReRun); // no retry

      // Its answer is final: the class becoming bindable later changes nothing.
      Object.defineProperty(Plain, "wcBindable", {
        configurable: true,
        value: { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "t:value-changed" }] },
      });
      expect(isWcBindable(target)).toBe(true);
      await nextMacrotask();
      target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "x" }));

      expect(onUpdate).not.toHaveBeenCalled();
      expect(listeners.added).toEqual([]);
      expect(whenDefined).toHaveBeenCalledTimes(1); // no second wait
      expect(() => unbind()).not.toThrow();
    });

    it("a runtime without customElements does not throw and takes the synchronous path", async () => {
      // The module captures the DOM globals when it loads, so load a second
      // copy of it with the globals of a headless runtime. They are deleted,
      // not set to `undefined`: in such a runtime the identifiers are
      // undeclared, and reading one outside a `typeof` guard throws.
      const absent = ["customElements", "HTMLElement", "document", "MutationObserver"];
      const saved = absent.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
      vi.resetModules();
      for (const name of absent) delete (globalThis as Record<string, unknown>)[name];
      try {
        for (const name of absent) expect(name in globalThis).toBe(false);
        expect(typeof customElements).toBe("undefined");
        const headless = await import("../src/index");
        // Guard: really a second evaluation, made without the globals.
        expect(headless.bind).not.toBe(bind);

        // A valid declaration binds normally.
        class HeadlessCore extends EventTarget {
          static wcBindable = {
            protocol: "wc-bindable",
            version: 1,
            properties: [{ name: "value", event: "core:value-changed" }],
          };
          value = "headless";
        }
        const core = new HeadlessCore();
        const calls: Update[] = [];
        let unbind: Unbind | undefined;
        expect(() => {
          unbind = headless.bind(core, (name, value) => { calls.push([name, value]); }, { syncOn: "define" });
        }).not.toThrow();
        expect(calls).toEqual([["value", "headless"]]); // synchronously, inside bind()
        core.dispatchEvent(new CustomEvent("core:value-changed", { detail: "updated" }));
        expect(calls).toEqual([["value", "headless"], ["value", "updated"]]);
        unbind!();
        core.dispatchEvent(new CustomEvent("core:value-changed", { detail: "after-unbind" }));
        expect(calls.length).toBe(2);

        // An invalid one returns the no-op cleanup.
        const invalid = targetWith({ protocol: "not-wc-bindable", version: 1, properties: [] });
        const listeners = recordListeners(invalid);
        const onUpdate = vi.fn();
        let noop: Unbind | undefined;
        expect(() => { noop = headless.bind(invalid, onUpdate, { syncOn: "define" }); }).not.toThrow();
        expect(typeof noop).toBe("function");
        expect(listeners.added).toEqual([]);
        expect(onUpdate).not.toHaveBeenCalled();
        expect(() => noop!()).not.toThrow();

        // The array form takes the same fallback.
        const viaArray: Update[] = [];
        expect(() => {
          headless.bind(core, (name, value) => { viaArray.push([name, value]); }, { syncOn: ["define", "connect"] })();
        }).not.toThrow();
        expect(viaArray).toEqual([["value", "headless"]]);
      } finally {
        for (const [name, descriptor] of saved) {
          if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        }
        vi.resetModules();
      }
      // Guard: the globals are back for the tests that follow.
      expect(typeof customElements.whenDefined).toBe("function");
      expect(document.createElement("div")).toBeInstanceOf(HTMLElement);
    });
  });

  describe("reserved hyphenated names", () => {
    it("font-face: no throw, no delivery, and no unhandled rejection", async () => {
      // Precondition: this is a name whenDefined() rejects.
      await expect(customElements.whenDefined("font-face")).rejects.toBeDefined();

      const errors = captureAsyncErrors();
      try {
        const target = document.createElement("font-face");
        const cb = vi.fn();
        let unbind: Unbind | undefined;

        expect(() => { unbind = bind(target, cb, { syncOn: "define" }); }).not.toThrow(); // (a)
        await nextMacrotask();
        await nextMacrotask();

        expect(cb).not.toHaveBeenCalled(); // (b)
        expect(errors.rejections).toEqual([]); // (c)
        expect(errors.uncaught).toEqual([]);
        expect(() => unbind!()).not.toThrow();
      } finally {
        errors.stop();
      }
    });

    it("absorbing that rejection does not absorb a throw from the registration path", async () => {
      const tag = uniqueTag("t-registration-throw");
      const target = document.createElement(tag);
      const errors = captureAsyncErrors();
      try {
        const boom = new Error("registration path throws");
        bind(target, () => { throw boom; }, { syncOn: "define" });
        defineUpgrading(tag, lateBindable("arrived").T, target);
        await nextMacrotask();
        await nextMacrotask();

        expect(errors.rejections).toEqual([boom]); // (d)
        expect(errors.uncaught).toEqual([]);
      } finally {
        errors.stop();
      }
    });
  });

  describe("default-mode regression", () => {
    it("call, connect and an unrecognized value keep the silent no-op for an un-upgraded element", async () => {
      const tag = uniqueTag("t-default-modes");
      const target = document.createElement(tag) as WithValue;
      const listeners = recordListeners(target);
      const whenDefined = vi.spyOn(customElements, "whenDefined");
      const onDefault = vi.fn();
      const onCall = vi.fn();
      const onConnect = vi.fn();
      const onUnknown = vi.fn();

      const unbinds = [
        bind(target, onDefault),
        bind(target, onCall, { syncOn: "call" }),
        bind(target, onConnect, { syncOn: "connect" }),
        bind(target, onUnknown, { syncOn: "later" as never }),
      ];

      try {
        // …even after the tag is later defined, and the element connected.
        defineUpgrading(tag, lateBindable("ignored").T, target);
        await nextMacrotask();
        target.value = "after-definition";
        document.body.appendChild(target);
        await nextMacrotask();

        for (const onUpdate of [onDefault, onCall, onConnect, onUnknown]) {
          expect(onUpdate).not.toHaveBeenCalled();
        }
        expect(listeners.added).toEqual([]);
        expect(whenDefined).not.toHaveBeenCalled();
        for (const unbind of unbinds) expect(() => unbind()).not.toThrow();
      } finally {
        target.remove();
      }
    });
  });

  describe("composition: the array form", () => {
    type Phase = "bound" | "defined" | "moved" | "connected";

    /**
     * The composition sub-case: an element neither defined nor attached is
     * bound, then defined, then has its value moved, then is connected.
     * Returns each delivery with the phase it arrived in.
     */
    async function lateDefinedThenConnected(syncOn: unknown, { dispatching }: { dispatching: boolean }) {
      const tag = uniqueTag("t-composed");
      const target = document.createElement(tag) as WithValue;
      const listeners = recordListeners(target);
      let phase: Phase = "bound";
      const deliveries: Array<[Phase, ...Update]> = [];

      const unbind = bind(target, (name, value) => { deliveries.push([phase, name, value]); }, { syncOn } as never);
      try {
        phase = "defined";
        defineUpgrading(tag, lateBindable("at-definition", { dispatching }).T, target);
        await nextMacrotask();
        const listenersAfterDefinition = [...listeners.added];

        phase = "moved";
        target.value = "at-connection"; // moves after definition

        phase = "connected";
        document.body.appendChild(target);
        await nextMacrotask();

        return { deliveries, listenersAfterDefinition };
      } finally {
        unbind();
        target.remove();
      }
    }

    it("[define, connect] delivers nothing at definition and reads the value at connection time", async () => {
      // A setter that dispatches nothing isolates the initial read.
      const result = await lateDefinedThenConnected(["define", "connect"], { dispatching: false });

      expect(result.deliveries).toEqual([["connected", "value", "at-connection"]]);
      // "define" gated discovery only: the listener was registered at
      // definition, while "connect" still held the initial read back.
      expect(result.listenersAfterDefinition).toEqual(["t:value-changed"]);
    });

    it("[define, connect] applies the ordinary connect ordering to an event dispatched before connection", async () => {
      const result = await lateDefinedThenConnected(["define", "connect"], { dispatching: true });

      expect(result.deliveries).toEqual([
        ["moved", "value", "at-connection"],     // the setter's event, through the listener
        ["connected", "value", "at-connection"], // the deferred initial read
      ]);
    });

    it.each([
      ["the reverse order", ["connect", "define"]],
      ["a call entry", ["call", "define", "connect"]],
      ["duplicate entries", ["define", "connect", "define", "connect"]],
      ["an unrecognized entry", ["define", "later", "connect"]],
    ])("%s changes nothing about [define, connect]", async (_label, syncOn) => {
      for (const dispatching of [false, true]) {
        const reference = await lateDefinedThenConnected(["define", "connect"], { dispatching });
        expect(await lateDefinedThenConnected(syncOn, { dispatching })).toEqual(reference);
      }
    });

    /** A defined but detached element, bound, moved, then connected. */
    async function definedThenConnected(syncOn: unknown) {
      const tag = uniqueTag("t-connect-only");
      customElements.define(tag, lateBindable("at-bind").T);
      const target = document.createElement(tag) as WithValue;
      let phase: Phase = "bound";
      const deliveries: Array<[Phase, ...Update]> = [];

      const unbind = bind(target, (name, value) => { deliveries.push([phase, name, value]); }, { syncOn } as never);
      try {
        phase = "moved";
        target.value = "at-connection";
        phase = "connected";
        document.body.appendChild(target);
        await nextMacrotask();
        return deliveries;
      } finally {
        unbind();
        target.remove();
      }
    }

    /** An un-upgraded element, bound, then defined, then written to. */
    async function lateDefined(syncOn: unknown) {
      const tag = uniqueTag("t-define-only");
      const target = document.createElement(tag) as WithValue;
      const listeners = recordListeners(target);
      const calls: Update[] = [];

      const unbind = bind(target, (name, value) => { calls.push([name, value]); }, { syncOn } as never);
      defineUpgrading(tag, lateBindable("arrived").T, target);
      await nextMacrotask();
      target.value = "next";
      unbind();
      return { calls, added: listeners.added };
    }

    it("a call entry is inert and a duplicate idempotent beside connect", async () => {
      const reference = await definedThenConnected("connect");
      expect(reference).toEqual([
        ["moved", "value", "at-connection"],
        ["connected", "value", "at-connection"],
      ]);

      expect(await definedThenConnected(["connect"])).toEqual(reference);
      expect(await definedThenConnected(["call", "connect"])).toEqual(reference);
      expect(await definedThenConnected(["connect", "call"])).toEqual(reference);
      expect(await definedThenConnected(["connect", "connect"])).toEqual(reference);
    });

    it("a call entry is inert and a duplicate idempotent beside define", async () => {
      const reference = await lateDefined("define");
      // One registration: one initial sync, one delivery per event.
      expect(reference).toEqual({
        calls: [["value", "arrived"], ["value", "next"]],
        added: ["t:value-changed"],
      });

      expect(await lateDefined(["define"])).toEqual(reference);
      expect(await lateDefined(["define", "define"])).toEqual(reference);
      expect(await lateDefined(["call", "define"])).toEqual(reference);
    });

    const behavesAsCall: Array<[string, () => unknown]> = [
      ["an empty array", () => []],
      ["an array holding only call", () => ["call"]],
      ["an array of only-unrecognized entries", () => ["later", "defer"]],
      ["a number", () => 42],
      ["null", () => null],
      ["an object", () => ({ define: true, connect: true })],
      ["a hostile array whose element reads throw", () => hostileSyncOn("define", "connect")],
    ];

    it.each(behavesAsCall)("%s behaves as call, without throwing", async (_label, make) => {
      // Not "connect": a detached but readable element is synced inside bind().
      const readableTag = uniqueTag("t-malformed-readable");
      customElements.define(readableTag, lateBindable("ready").T);
      const readable = document.createElement(readableTag) as WithValue;
      const calls: Update[] = [];
      let unbindReadable: Unbind | undefined;
      expect(() => {
        unbindReadable = bind(readable, (name, value) => { calls.push([name, value]); }, { syncOn: make() } as never);
      }).not.toThrow();
      expect(calls).toEqual([["value", "ready"]]);
      unbindReadable!();

      // Not "define": an un-upgraded element stays a silent no-op for good.
      const lateTag = uniqueTag("t-malformed-late");
      const late = document.createElement(lateTag) as WithValue;
      const listeners = recordListeners(late);
      const whenDefined = vi.spyOn(customElements, "whenDefined");
      const onUpdate = vi.fn();
      let unbindLate: Unbind | undefined;
      expect(() => { unbindLate = bind(late, onUpdate, { syncOn: make() } as never); }).not.toThrow();
      defineUpgrading(lateTag, lateBindable("ignored").T, late);
      await nextMacrotask();
      late.value = "after-definition";

      expect(onUpdate).not.toHaveBeenCalled();
      expect(listeners.added).toEqual([]);
      expect(whenDefined).not.toHaveBeenCalled();
      expect(() => unbindLate!()).not.toThrow();
    });
  });
});

// ---------------------------------------------------------------------------

describe("vector 61: a later `version`, and keys this revision does not define, are accepted", () => {
  const base = () => ({
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "t:value-changed" }],
    inputs: [{ name: "url", attribute: "url" }],
    commands: [{ name: "fetch", async: true, requires: ["url"] }],
  });
  type Declaration = ReturnType<typeof base> & Record<string, unknown>;

  const laterVersion = (n: number) => (d: Declaration): Declaration => ({ ...d, version: n });
  const unknownRootKeys = (d: Declaration): Declaration => ({
    ...d,
    description: "Fetches a URL",
    initial: { value: null },
    "myTool:docs": { en: "Fetches a URL" },
    future: null,
  });
  const unknownDescriptorKeys = (d: Declaration): Declaration => ({
    ...d,
    properties: [{ ...d.properties[0], description: 42, attribute: 42, "myTool:unit": "ms" } as never],
    inputs: [{ ...d.inputs[0], async: "not a boolean", requires: 7, initial: null } as never],
    commands: [{ ...d.commands[0], attribute: 42, signature: ["string"] } as never],
  });

  const variants: Array<[string, (d: Declaration) => Declaration]> = [
    ["version 2", laterVersion(2)],
    ["version 2 ** 31", laterVersion(2 ** 31)],
    ["unknown root keys", unknownRootKeys],
    ["unknown descriptor keys", unknownDescriptorKeys],
    ["all of them", (d) => unknownDescriptorKeys(unknownRootKeys(laterVersion(2)(d)))],
  ];

  const targetFor = (declaration: unknown) => targetWith(declaration, { value: "v0", url: "/a", fetch() {} });

  /** The vector's Action on one declaration: discovery, then a bind, an event, an unbind and one more event. */
  function run(declaration: Declaration) {
    const target = targetFor(declaration);
    const discovered = getWcBindableDeclaration(target);
    const bindable = isWcBindable(target);
    const listeners = recordListeners(target);
    const calls: Update[] = [];
    const unbind = bind(target, (name, value) => { calls.push([name, value]); });
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "v1" }));
    unbind();
    target.dispatchEvent(new CustomEvent("t:value-changed", { detail: "v2" }));
    return { target, discovered, bindable, listeners, calls };
  }

  it("vector 61: the version-1 declaration, for comparison", () => {
    const outcome = run(base());

    expect(outcome.discovered).toBe((outcome.target.constructor as unknown as { wcBindable: unknown }).wcBindable);
    expect(outcome.bindable).toBe(true);
    expect(outcome.listeners).toEqual({ added: ["t:value-changed"], removed: ["t:value-changed"] });
    expect(outcome.calls).toEqual([["value", "v0"], ["value", "v1"]]);
  });

  it.each(variants)("vector 61: %s — discovery returns the declaration itself, and bind() behaves as for version 1", (_label, variant) => {
    const declaration = variant(base());
    const outcome = run(declaration);
    const reference = run(base());

    expect(outcome.discovered).toBe(declaration);
    expect(outcome.discovered).toEqual(declaration);
    expect(outcome.bindable).toBe(true);
    expect(outcome.listeners).toEqual(reference.listeners);
    expect(outcome.calls).toEqual(reference.calls);
  });
});
