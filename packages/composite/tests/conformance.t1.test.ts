/**
 * Conformance tests for the Composition profile — the vectors that apply to
 * every composed shell (tier T1).
 *
 * Vectors: CONFORMANCE.md § Extension 4 — Composition vectors (C1–C54).
 * Authority: SPEC-extensions.md § Extension 4 — Composition (§§ 1–12, the
 * profile-tier and tier-claim subsections, § Remote interop).
 *
 * `@wc-bindable/composite` claims T1 always, T2 when the local facade is on,
 * and never T3 (its tier claim reports `extension1: false`). The T2 vectors
 * are in `conformance.t2.test.ts`. Every `[T1]` vector also binds a shell
 * that claims T2, so the core cases here run against both.
 *
 * A `describe` title carries the id of the vector its tests implement. A test
 * declared with `it.fails` is a divergence of the implementation from the
 * vector; its own title carries the id as well. There is none at present.
 *
 * Not tested here, because the vector does not apply to this package:
 *   - T3-only vectors (C17, C21–C25, C27, C30, C31, C36, C41, C42, C44, C50,
 *     C53b) and the T3 parts of C16, C39 and C46;
 *   - C19 and C37 — no shell of this package detaches and reinstalls its
 *     source listeners across a disconnect / reconnect (the element and Lit
 *     controller tests under C10 below are the runnable evidence);
 *   - C28 — cascading ownership (`ownsSources`) is not offered;
 *   - C38 and C47 — they constrain a consumer / tool that reads the tier
 *     claim, and this package ships none.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LitElement, html } from "lit";
import {
  bind,
  getWcBindableDeclaration,
  isWcBindable,
  type WcBindableDeclaration,
} from "@wc-bindable/core";
import {
  buildDeclarationFingerprint,
  createRemoteCoreProxy,
  RemoteShellProxy,
  type ClientMessage,
  type ClientTransport,
  type ServerMessage,
  type ServerTransport,
} from "@wc-bindable/remote";
import {
  COMPOSITE_TIERS_SYMBOL,
  createCompositeTarget,
  defineComposite,
  defineCompositeClass,
  planComposition,
  registerCompositeDefinitions,
  silentLogger,
  type CompositeShell,
  type CreateCompositeTargetConfig,
  type ExposeMap,
} from "../src/index.js";
import { CompositeController, CompositeLitElement } from "../src/lit.js";

// ───────────────────────────────────────────────────────────── helpers

/** The well-known symbol, spelled out rather than imported from the package. */
const TIERS = Symbol.for("wc-bindable.composite.tiers");
const EXTENSION1_MARKER = Symbol.for("wc-bindable.extension1");

interface TierClaim {
  protocol: unknown;
  version: unknown;
  localFacade: unknown;
  extension1: unknown;
  remoteCompatible?: unknown;
  reconnectResync?: unknown;
}

type Updates = [string, unknown][];
type AnyTarget = Record<string | symbol, unknown>;

const claimOf = (target: object): TierClaim | undefined =>
  (target as Record<symbol, unknown>)[TIERS] as TierClaim | undefined;

const names = (list: readonly { name: string }[] | undefined): string[] => (list ?? []).map((entry) => entry.name);

const eventOf = (target: unknown, name: string): string => {
  const property = getWcBindableDeclaration(target)!.properties.find((p) => p.name === name);
  if (!property) throw new Error(`test setup: ${name} is not a declared property`);
  return property.event;
};

/** bind() and collect every onUpdate call. */
function record(target: unknown): { updates: Updates; unbind: () => void } {
  const updates: Updates = [];
  const unbind = bind(target, (name, value) => updates.push([name, value]));
  return { updates, unbind };
}

/** createCompositeTarget with a quiet logger unless the test injects its own. */
function compose(config: CreateCompositeTargetConfig): CompositeShell {
  return createCompositeTarget({ logger: silentLogger, ...config });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function recordingLogger() {
  return { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** Every `[T1]` vector binds a T2-claiming shell too. */
const TIER_CASES = [
  { label: "T1-only shell (localFacade: false)", localFacade: false },
  { label: "T2-claiming shell (localFacade: true)", localFacade: true },
] as const;

interface ListenerLog {
  /** Listeners currently installed, as (type, listener) pairs. */
  live: { type: string; listener: unknown }[];
  adds: number;
  removes: number;
}

/** Record the listeners installed on / removed from a headless source. */
function trackListeners(target: EventTarget): ListenerLog {
  const log: ListenerLog = { live: [], adds: 0, removes: 0 };
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  target.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    log.adds++;
    log.live.push({ type, listener });
    add(type, listener, options);
  }) as EventTarget["addEventListener"];
  target.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
    log.removes++;
    const index = log.live.findIndex((entry) => entry.type === type && entry.listener === listener);
    if (index !== -1) log.live.splice(index, 1);
    remove(type, listener, options);
  }) as EventTarget["removeEventListener"];
  return log;
}

/**
 * An in-memory transport pair for `@wc-bindable/remote`. Each frame is JSON
 * round-tripped, as on a real transport, delivered synchronously, and
 * recorded.
 */
function createWire() {
  let serverHandler: ((message: ClientMessage) => void) | undefined;
  let clientHandler: ((message: ServerMessage) => void) | undefined;
  const toServer: ClientMessage[] = [];
  const toClient: ServerMessage[] = [];
  const json = <T>(message: T): T => JSON.parse(JSON.stringify(message)) as T;
  const client: ClientTransport = {
    send(message) {
      const frame = json(message);
      toServer.push(frame);
      serverHandler?.(frame);
    },
    onMessage(handler) {
      clientHandler = handler;
    },
  };
  const server: ServerTransport = {
    send(message) {
      const frame = json(message);
      toClient.push(frame);
      clientHandler?.(frame);
    },
    onMessage(handler) {
      serverHandler = handler;
    },
  };
  return {
    client,
    server,
    toServer,
    toClient,
    /** Hand the producer a frame by reference — for values JSON cannot carry. */
    injectToServer(message: unknown): void {
      serverHandler!(message as ClientMessage);
    },
  };
}

/** A consumer-side transport with no producer: the test plays the producer. */
function createManualClientTransport() {
  let handler: ((message: ServerMessage) => void) | undefined;
  const sent: ClientMessage[] = [];
  const transport: ClientTransport = {
    send(message) {
      sent.push(message);
    },
    onMessage(h) {
      handler = h;
    },
  };
  return { transport, sent, deliver: (message: ServerMessage) => handler!(message) };
}

const REMOTE_CAPABILITIES = { setAck: true, undefinedProperties: true, getterFailures: true };

// ───────────────────────────────────────────────────────────── sources

/**
 * A plain local source: one property on its own event, two properties that
 * share one event (discriminated by getter), an input with an `attribute`
 * hint, and two commands (one with `async` and `requires` hints).
 */
class Station extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "level", event: "station:level" },
      { name: "phase", event: "station:state", getter: (e) => (e as CustomEvent).detail.phase },
      { name: "note", event: "station:state", getter: (e) => (e as CustomEvent).detail.note },
    ],
    inputs: [{ name: "target", attribute: "target" }],
    commands: [{ name: "start", async: true, requires: ["level", "target"] }, { name: "stop" }],
  };

  level: unknown;
  phase: unknown;
  note: unknown;
  target: unknown = null;
  startCalls = 0;
  stopCalls = 0;

  constructor(level: unknown = 0, phase: unknown = "idle", note: unknown = "") {
    super();
    this.level = level;
    this.phase = phase;
    this.note = note;
  }

  setLevel(value: unknown): void {
    this.level = value;
    this.dispatchEvent(new CustomEvent("station:level", { detail: value }));
  }

  setState(phase: unknown, note: unknown): void {
    this.phase = phase;
    this.note = note;
    this.dispatchEvent(new CustomEvent("station:state", { detail: { phase, note } }));
  }

  async start(): Promise<string> {
    this.startCalls++;
    return "started";
  }

  stop(): string {
    this.stopCalls++;
    return "stopped";
  }
}

/** A properties-only source: `value` on its own event, default getter. */
class ValueSource extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "value-source:changed" }],
  };

  value: unknown;

  constructor(initial?: unknown) {
    super();
    this.value = initial;
  }

  emit(value: unknown): void {
    this.value = value;
    this.dispatchEvent(new CustomEvent("value-source:changed", { detail: value }));
  }
}

/** Two properties, `x` and `y`, driven by ONE source event. */
class PairSource extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "x", event: "pair:state", getter: (e) => (e as CustomEvent).detail.x },
      { name: "y", event: "pair:state", getter: (e) => (e as CustomEvent).detail.y },
    ],
  };

  x: unknown;
  y: unknown;

  constructor(x?: unknown, y?: unknown) {
    super();
    this.x = x;
    this.y = y;
  }

  emit(x: unknown, y: unknown): void {
    this.x = x;
    this.y = y;
    this.dispatchEvent(new CustomEvent("pair:state", { detail: { x, y } }));
  }
}

/**
 * A source whose `value` is not known until it arrives: there is no `value`
 * member, so `"value" in source` is false until the first arrival.
 */
class ArrivingSource extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "arriving:value" }],
  };

  arrive(value: unknown): void {
    (this as unknown as { value: unknown }).value = value;
    this.dispatchEvent(new CustomEvent("arriving:value", { detail: value }));
  }
}

// ───────────────────────────────────────────── source custom elements

/** A source custom element that records its own listener installs. */
class CounterElement extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1,
    properties: [{ name: "count", event: "cft1-counter:count" }],
    inputs: [{ name: "step", attribute: "step" }],
    commands: [{ name: "reset" }],
  };

  count: unknown = 0;
  step: unknown = 1;
  disposeCalls = 0;
  live: { type: string; listener: unknown }[] = [];

  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void {
    (this.live ??= []).push({ type, listener });
    super.addEventListener(type, listener, options);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void {
    const live = (this.live ??= []);
    const index = live.findIndex((entry) => entry.type === type && entry.listener === listener);
    if (index !== -1) live.splice(index, 1);
    super.removeEventListener(type, listener, options);
  }

  /** Listeners currently installed for this element's declared event. */
  get countListeners(): number {
    return this.live.filter((entry) => entry.type === "cft1-counter:count").length;
  }

  setCount(value: unknown): void {
    this.count = value;
    this.dispatchEvent(new CustomEvent("cft1-counter:count", { detail: value }));
  }

  reset(): string {
    this.setCount(0);
    return "reset";
  }

  /** A source-terminal API a shell must never call (§ 10 borrow semantics). */
  dispose(): void {
    this.disposeCalls++;
  }
}

/** A source custom element whose `value` is not known until it arrives. */
class ArrivingElement extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1,
    properties: [{ name: "value", event: "cft1-arriving:value" }],
  };

  arrive(value: unknown): void {
    (this as unknown as { value: unknown }).value = value;
    this.dispatchEvent(new CustomEvent("cft1-arriving:value", { detail: value }));
  }
}

beforeAll(() => {
  customElements.define("cft1-counter", CounterElement);
  customElements.define("cft1-arriving", ArrivingElement);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

let tagSequence = 0;
const nextTag = (stem: string): string => `cft1-${stem}-${++tagSequence}`;

type ShellElement = HTMLElement & AnyTarget & { dispose(): void };

/** Define a composite element over `cft1-counter` (id `c`) and connect one instance. */
async function mountCounterShell(options: { localFacade?: boolean; remoteCompatible?: boolean; expose?: ExposeMap } = {}) {
  const tagName = nextTag("shell");
  const Ctor = await defineComposite({
    tagName,
    sources: [{ id: "c", tag: "cft1-counter" }],
    logger: silentLogger,
    ...options,
  });
  const el = document.createElement(tagName) as ShellElement;
  document.body.appendChild(el);
  const source = el.shadowRoot!.querySelector("cft1-counter") as CounterElement;
  return { Ctor, el, tagName, source };
}

// ═════════════════════════════════════════════════════════════ vectors

describe("C1: the synthesized declaration is accepted by getWcBindableDeclaration()", () => {
  function expectSchemaValid(decl: WcBindableDeclaration): void {
    expect(decl.protocol).toBe("wc-bindable");
    expect(Number.isInteger(decl.version) && decl.version >= 1).toBe(true);
    expect(Array.isArray(decl.properties)).toBe(true);
    for (const property of decl.properties) {
      expect(typeof property.name === "string" && property.name.length > 0).toBe(true);
      expect(typeof property.event === "string" && property.event.length > 0).toBe(true);
      expect(property.getter === undefined || typeof property.getter === "function").toBe(true);
    }
    for (const input of decl.inputs ?? []) {
      expect(typeof input.name === "string" && input.name.length > 0).toBe(true);
      expect(input.attribute === undefined || typeof input.attribute === "string").toBe(true);
    }
    for (const command of decl.commands ?? []) {
      expect(typeof command.name === "string" && command.name.length > 0).toBe(true);
      expect(command.async === undefined || typeof command.async === "boolean").toBe(true);
      expect(command.requires === undefined || Array.isArray(command.requires)).toBe(true);
    }
    for (const list of [decl.properties, decl.inputs ?? [], decl.commands ?? []]) {
      expect(new Set(names(list)).size).toBe(list.length);
    }
  }

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: discovered through target.constructor.wcBindable, with a schema-valid declaration`, () => {
      const shell = compose({ sources: { st: new Station() }, localFacade: tier.localFacade });

      const decl = getWcBindableDeclaration(shell);
      expect(decl).toBeDefined();
      expect(isWcBindable(shell)).toBe(true);
      // § 1: discovery goes through target.constructor.wcBindable.
      expect(decl).toBe((shell.constructor as unknown as { wcBindable: unknown }).wcBindable);
      expectSchemaValid(decl!);
      expect(names(decl!.properties)).toEqual(["st.level", "st.phase", "st.note"]);
      expect(names(decl!.inputs)).toEqual(["st.target"]);
      expect(names(decl!.commands)).toEqual(["st.start", "st.stop"]);
    });
  }

  it("each property is declared on a distinct, shell-owned event name — never a source event name (§ 6)", () => {
    const shell = compose({ sources: { a: new Station(), b: new Station() } });
    const events = getWcBindableDeclaration(shell)!.properties.map((p) => p.event);

    expect(new Set(events).size).toBe(events.length);
    const sourceEvents = new Set(Station.wcBindable.properties.map((p) => p.event));
    for (const event of events) expect(sourceEvents.has(event)).toBe(false);
  });

  it("two shells carry isolated constructors, each with its own declaration (§ 1)", () => {
    const one = compose({ sources: { a: new ValueSource(1) } });
    const two = compose({ sources: { b: new Station() } });

    expect(one.constructor).not.toBe(two.constructor);
    expect(names(getWcBindableDeclaration(one)!.properties)).toEqual(["a.value"]);
    expect(names(getWcBindableDeclaration(two)!.properties)).toEqual(["b.level", "b.phase", "b.note"]);
  });

  it("a declarative element shell is discovered through its constructor, connected or not", async () => {
    const { Ctor, el, tagName } = await mountCounterShell();
    const detached = document.createElement(tagName);

    for (const instance of [el, detached]) {
      const decl = getWcBindableDeclaration(instance);
      expect(decl).toBe(Ctor.wcBindable);
      expectSchemaValid(decl!);
      expect(names(decl!.properties)).toEqual(["c.count"]);
      expect(names(decl!.inputs)).toEqual(["c.step"]);
      expect(names(decl!.commands)).toEqual(["c.reset"]);
    }
    el.remove();
  });

  it("the declaration carries no composition-specific field (SHOULD, § 2 — informational)", () => {
    const shell = compose({ sources: { st: new Station() } });
    expect(Object.keys(getWcBindableDeclaration(shell)!).sort()).toEqual(
      ["commands", "inputs", "properties", "protocol", "version"],
    );
  });
});

describe("C2: bind(shell, onUpdate) delivers initial values for exposed properties", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: every present property is delivered once, inside bind(), in declaration order`, () => {
      const a = new Station(7, "busy", "n1");
      const b = new Station(0, "idle", "");
      const shell = compose({ sources: { a, b }, localFacade: tier.localFacade });

      const { updates } = record(shell);

      // Read right after bind() returns: the delivery was synchronous.
      expect(updates).toEqual([
        ["a.level", 7],
        ["a.phase", "busy"],
        ["a.note", "n1"],
        ["b.level", 0],
        ["b.phase", "idle"],
        ["b.note", ""],
      ]);
    });
  }

  it("the delivered value is the source's current property value, readable as shell[N] with N in shell", () => {
    const payload = { nested: [1, 2, 3] };
    const shell = compose({ sources: { s: new ValueSource(payload) } });

    expect("s.value" in shell).toBe(true);
    expect(shell["s.value"]).toBe(payload);
    const { updates } = record(shell);
    expect(updates).toHaveLength(1);
    expect(updates[0][0]).toBe("s.value");
    expect(updates[0][1]).toBe(payload);
  });

  it("a present property whose current value is undefined is delivered as undefined", () => {
    const source = new ValueSource(undefined);
    expect("value" in source).toBe(true);
    const shell = compose({ sources: { s: source } });

    expect("s.value" in shell).toBe(true);
    const { updates } = record(shell);
    expect(updates).toEqual([["s.value", undefined]]);
    expect(updates[0].length).toBe(2);
  });

  it("a property the source does not report present is not delivered: N in shell is not unconditionally true", () => {
    class Sparse extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "here", event: "sparse:here" },
          { name: "missing", event: "sparse:missing" },
        ],
      };
      here = 1;
    }
    const source = new Sparse();
    const shell = compose({ sources: { s: source } });

    expect("s.here" in shell).toBe(true);
    expect("s.missing" in shell).toBe(false);
    // Exactly what a consumer binding the source directly is given.
    expect(record(source).updates).toEqual([["here", 1]]);
    expect(record(shell).updates).toEqual([["s.here", 1]]);
  });

  it("explicit composed names are delivered under the composed name, from the mapped source member", () => {
    const a = new ValueSource("from-a");
    const b = new Station(5, "busy", "n");
    const shell = compose({
      sources: { a, b },
      expose: {
        properties: {
          primary: { source: "a", name: "value" },
          "b/level": { source: "b", name: "level" },
        },
      },
    });

    expect(record(shell).updates).toEqual([
      ["primary", "from-a"],
      ["b/level", 5],
    ]);
  });

  it("declarative element shell: a connected shell delivers its sources' current values", async () => {
    const { el, source } = await mountCounterShell();
    source.count = 12;

    expect("c.count" in el).toBe(true);
    expect(el["c.count"]).toBe(12);
    expect(record(el).updates).toEqual([["c.count", 12]]);
    el.remove();
  });
});

describe("C3: a source event re-emits exactly one shell event for the mapped composed property", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: one source event → one shell event, on that property's shell event name only`, () => {
      const a = new Station();
      const b = new Station();
      const shell = compose({ sources: { a, b }, localFacade: tier.localFacade });
      const decl = getWcBindableDeclaration(shell)!;
      const seen: [string, string][] = [];
      for (const property of decl.properties) {
        shell.addEventListener(property.event, (event) => seen.push([property.name, event.type]));
      }
      // The shell does not re-dispatch the source's own event name.
      const leaked = vi.fn();
      shell.addEventListener("station:level", leaked);
      const { updates } = record(shell);
      updates.length = 0;

      a.setLevel(3);

      expect(seen).toEqual([["a.level", eventOf(shell, "a.level")]]);
      expect(updates).toEqual([["a.level", 3]]);
      expect(leaked).not.toHaveBeenCalled();
    });
  }

  it("each further source event produces one further shell event, also for an unchanged value", () => {
    const source = new ValueSource(0);
    const shell = compose({ sources: { s: source } });
    const { updates } = record(shell);
    updates.length = 0;

    source.emit(1);
    source.emit(1);
    source.emit(2);

    expect(updates).toEqual([
      ["s.value", 1],
      ["s.value", 1],
      ["s.value", 2],
    ]);
  });

  it("an event of a source property the shell does not expose produces no shell event", () => {
    const source = new Station();
    const shell = compose({
      sources: { st: source },
      expose: { properties: { "st.level": { source: "st", name: "level" } } },
    });
    const { updates } = record(shell);
    updates.length = 0;

    source.setState("busy", "n");
    expect(updates).toEqual([]);

    source.setLevel(9);
    expect(updates).toEqual([["st.level", 9]]);
  });

  it("declarative element shell: one source event → one shell event on the element", async () => {
    const { el, source } = await mountCounterShell();
    const onShellEvent = vi.fn();
    el.addEventListener(eventOf(el, "c.count"), onShellEvent);
    const { updates } = record(el);
    updates.length = 0;

    source.setCount(4);

    expect(onShellEvent).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([["c.count", 4]]);
    el.remove();
  });
});

describe("C4: a source custom getter is applied once, not copied and re-applied by the shell declaration", () => {
  function setup() {
    let calls = 0;
    const sourceGetter = (event: Event): unknown => {
      calls++;
      return (event as CustomEvent).detail.inner;
    };
    class Wrapped extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "v", event: "wrapped:v", getter: sourceGetter }],
      };
      v: unknown = "initial";
    }
    const source = new Wrapped();
    const shell = compose({ sources: { s: source } });
    return { source, shell, sourceGetter, calls: () => calls };
  }

  it("the getter runs exactly once per source event, however many consumers bind the shell", () => {
    const { source, shell, calls } = setup();
    const consumers = [record(shell), record(shell), record(shell)];
    // Initial sync reads the property; it does not run the event getter.
    expect(calls()).toBe(0);
    for (const consumer of consumers) expect(consumer.updates).toEqual([["s.v", "initial"]]);

    // A value shaped so that a second application of the getter is visible:
    // applied once it yields { inner: "twice" }, applied twice "twice".
    const once = { inner: "twice" };
    source.dispatchEvent(new CustomEvent("wrapped:v", { detail: { inner: once } }));

    expect(calls()).toBe(1);
    for (const consumer of consumers) {
      expect(consumer.updates).toHaveLength(2);
      expect(consumer.updates[1][0]).toBe("s.v");
      expect(consumer.updates[1][1]).toBe(once);
    }
    expect(shell["s.v"]).toBe(once);
  });

  it("the shell applies it, not the consumer: with nobody bound the getter still runs once and the value is readable", () => {
    const { source, shell, calls } = setup();

    source.dispatchEvent(new CustomEvent("wrapped:v", { detail: { inner: 42 } }));

    expect(calls()).toBe(1);
    expect(shell["s.v"]).toBe(42);
  });

  it("the synthesized descriptor does not carry the source getter", () => {
    const { shell, sourceGetter } = setup();
    const descriptor = getWcBindableDeclaration(shell)!.properties[0];
    expect(descriptor.getter).not.toBe(sourceGetter);
  });
});

describe("C5: two source properties sharing one source event — three-phase fan-out", () => {
  it("they become distinct shell property events, and BOTH are dispatched on one occurrence, in declaration order", () => {
    const source = new PairSource("x0", "y0");
    const shell = compose({ sources: { p: source } });
    expect(eventOf(shell, "p.x")).not.toBe(eventOf(shell, "p.y"));
    const fired: string[] = [];
    shell.addEventListener(eventOf(shell, "p.x"), () => fired.push("p.x"));
    shell.addEventListener(eventOf(shell, "p.y"), () => fired.push("p.y"));
    const { updates } = record(shell);
    updates.length = 0;

    source.emit("x1", "y1");

    expect(fired).toEqual(["p.x", "p.y"]);
    expect(updates).toEqual([
      ["p.x", "x1"],
      ["p.y", "y1"],
    ]);
  });

  it("(a) extract: a getter reading shell[A] sees the pre-event A — no getter observes a partly updated cache", () => {
    let shell: CompositeShell | undefined;
    const seenByGetterOfA: unknown[] = [];
    const seenByGetterOfB: unknown[] = [];
    class Observing extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          {
            name: "a",
            event: "observing:state",
            getter: (e) => {
              if (shell) seenByGetterOfA.push({ a: shell["o.a"], b: shell["o.b"] });
              return (e as CustomEvent).detail.a;
            },
          },
          {
            name: "b",
            event: "observing:state",
            getter: (e) => {
              if (shell) seenByGetterOfB.push({ a: shell["o.a"], b: shell["o.b"] });
              return (e as CustomEvent).detail.b;
            },
          },
        ],
      };
      a: unknown = "a0";
      b: unknown = "b0";
    }
    const source = new Observing();
    shell = compose({ sources: { o: source } });
    const emit = (a: unknown, b: unknown) =>
      source.dispatchEvent(new CustomEvent("observing:state", { detail: { a, b } }));

    emit("a1", "b1");
    seenByGetterOfA.length = 0;
    seenByGetterOfB.length = 0;
    emit("a2", "b2");

    // During the second occurrence both getters see the first one's values.
    expect(seenByGetterOfA).toEqual([{ a: "a1", b: "b1" }]);
    expect(seenByGetterOfB).toEqual([{ a: "a1", b: "b1" }]);
    expect(shell["o.a"]).toBe("a2");
    expect(shell["o.b"]).toBe("b2");
  });

  it("(b) commit before dispatch: a listener on A reading shell[B] sees B's committed value", () => {
    const source = new PairSource("x0", "y0");
    const shell = compose({ sources: { p: source } });
    const seen: Record<string, unknown> = {};
    shell.addEventListener(eventOf(shell, "p.x"), () => {
      seen.onX = { x: shell["p.x"], y: shell["p.y"], yPresent: "p.y" in shell };
    });
    shell.addEventListener(eventOf(shell, "p.y"), () => {
      seen.onY = { x: shell["p.x"], y: shell["p.y"] };
    });

    source.emit("x1", "y1");

    expect(seen.onX).toEqual({ x: "x1", y: "y1", yPresent: true });
    expect(seen.onY).toEqual({ x: "x1", y: "y1" });
  });

  it("(c) a property whose getter threw is neither committed nor dispatched, while its siblings are", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const boom = new Error("getter failed");
    let fail = false;
    class Fragile extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          { name: "first", event: "fragile:state", getter: (e) => (e as CustomEvent).detail.first },
          {
            name: "bad",
            event: "fragile:state",
            getter: (e) => {
              if (fail) throw boom;
              return (e as CustomEvent).detail.bad;
            },
          },
          { name: "last", event: "fragile:state", getter: (e) => (e as CustomEvent).detail.last },
        ],
      };
      first: unknown = "f0";
      bad: unknown = "b0";
      last: unknown = "l0";
    }
    const source = new Fragile();
    const shell = compose({ sources: { s: source } });
    const emit = (first: unknown, bad: unknown, last: unknown) =>
      source.dispatchEvent(new CustomEvent("fragile:state", { detail: { first, bad, last } }));
    emit("f1", "b1", "l1");
    const { updates } = record(shell);
    updates.length = 0;
    let seenOnFirst: unknown;
    shell.addEventListener(eventOf(shell, "s.first"), () => {
      seenOnFirst = { bad: shell["s.bad"], last: shell["s.last"] };
    });

    fail = true;
    emit("f2", "b2", "l2");

    // Siblings before and after the failing one are dispatched, in order.
    expect(updates).toEqual([
      ["s.first", "f2"],
      ["s.last", "l2"],
    ]);
    // The failed property keeps its last committed value; the siblings moved.
    expect(shell["s.bad"]).toBe("b1");
    expect(shell["s.first"]).toBe("f2");
    expect(shell["s.last"]).toBe("l2");
    expect(seenOnFirst).toEqual({ bad: "b1", last: "l2" });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(boom);
  });

  it("(c) a failed first extraction does not make the property present", () => {
    vi.stubGlobal("reportError", vi.fn());
    class Unknown extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          {
            name: "bad",
            event: "unknown:state",
            getter: () => {
              throw new Error("getter failed");
            },
          },
          { name: "good", event: "unknown:state", getter: (e) => (e as CustomEvent).detail },
        ],
      };
    }
    const source = new Unknown();
    const shell = compose({ sources: { s: source } });
    expect("s.bad" in shell).toBe(false);
    expect("s.good" in shell).toBe(false);

    source.dispatchEvent(new CustomEvent("unknown:state", { detail: "g1" }));

    expect("s.bad" in shell).toBe(false);
    expect("s.good" in shell).toBe(true);
    expect(shell["s.good"]).toBe("g1");
  });
});

describe("C8: duplicate composed property names are rejected at construction", () => {
  const duplicated: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "x", event: "dup:first" },
      { name: "x", event: "dup:second" },
    ],
  };

  it("two exposed properties that resolve to one composed name make planning throw", () => {
    expect(() => planComposition(new Map([["s", duplicated]]), "all-prefixed", { localFacade: false })).toThrow(
      /duplicate/i,
    );
  });

  it("createCompositeTarget refuses a source whose members would yield a duplicate composed property name", () => {
    class Duplicated extends EventTarget {
      static wcBindable = duplicated;
    }
    expect(() => compose({ sources: { s: new Duplicated() } })).toThrow();
  });

  it("the same holds within inputs and within commands (§ 4)", () => {
    const base = { protocol: "wc-bindable" as const, version: 1, properties: [] };
    const inputs: WcBindableDeclaration = { ...base, inputs: [{ name: "i" }, { name: "i" }] };
    const commands: WcBindableDeclaration = { ...base, commands: [{ name: "c" }, { name: "c" }] };

    expect(() => planComposition(new Map([["s", inputs]]), "all-prefixed", { localFacade: false })).toThrow(/duplicate/i);
    expect(() => planComposition(new Map([["s", commands]]), "all-prefixed", { localFacade: false })).toThrow(/duplicate/i);
  });

  it("uniqueness is per list: on a shell without the local facade one name may sit in properties and in inputs", () => {
    const source = new Station();
    const shell = compose({
      sources: { st: source },
      localFacade: false,
      expose: {
        properties: { shared: { source: "st", name: "level" } },
        inputs: { shared: { source: "st", name: "target" } },
      },
    });
    const decl = getWcBindableDeclaration(shell)!;
    expect(names(decl.properties)).toEqual(["shared"]);
    expect(names(decl.inputs)).toEqual(["shared"]);
  });

  // One source id given to two sources: both sources' members would be
  // `c.<name>`. Keeping one of them would leave the other created and never
  // observed, so the configuration is rejected.
  const sameIdTwice = (secondTag: string) => [
    { id: "c", tag: "cft1-counter" },
    { id: "c", tag: secondTag },
  ];

  it.each([
    ["one tag twice", "cft1-counter"],
    ["two tags", "cft1-other-counter"],
  ])("one source id given to two sources (%s) is rejected by every declarative entry point, and no tag is registered", async (_label, secondTag) => {
    if (!customElements.get("cft1-other-counter")) customElements.define("cft1-other-counter", class extends CounterElement {});
    const refusal = /source id "c" is given to more than one source/;
    const tagName = nextTag("same-id");

    await expect(defineComposite({ tagName, sources: sameIdTwice(secondTag), logger: silentLogger })).rejects.toThrow(refusal);
    expect(customElements.get(tagName)).toBeUndefined();
    await expect(defineCompositeClass({ sources: sameIdTwice(secondTag), logger: silentLogger })).rejects.toThrow(refusal);
    await expect(CompositeLitElement({ sources: sameIdTwice(secondTag), logger: silentLogger })).rejects.toThrow(refusal);

    const container = document.createElement("div");
    const markupTag = nextTag("same-id-markup");
    container.innerHTML = `
      <${markupTag} data-wc-composite-definition>
        <template shadowrootmode="open">
          <cft1-counter data-wc-source="c"></cft1-counter>
          <${secondTag} data-wc-source="c"></${secondTag}>
        </template>
      </${markupTag}>`;
    await expect(registerCompositeDefinitions(container, { logger: silentLogger })).rejects.toThrow(refusal);
    expect(customElements.get(markupTag)).toBeUndefined();

    const host = { addController: () => {}, removeController: () => {}, requestUpdate: () => {}, updateComplete: Promise.resolve(true) };
    expect(() => new CompositeController(host, { sources: sameIdTwice(secondTag), logger: silentLogger })).toThrow(refusal);
  });

  it("a member listed twice in data-wc-expose only repeats one mapping: it is one entry", async () => {
    const container = document.createElement("div");
    const repeatedTag = nextTag("repeated");
    container.innerHTML = `
      <${repeatedTag} data-wc-composite-definition>
        <template shadowrootmode="open">
          <cft1-counter data-wc-source="c" data-wc-expose="properties: count, count"></cft1-counter>
        </template>
      </${repeatedTag}>`;

    const [ctor] = await registerCompositeDefinitions(container, { logger: silentLogger });

    expect(names(ctor.wcBindable.properties)).toEqual(["c.count"]);
  });
});

describe("C9 (conditional — remote compatibility is offered through `remoteCompatible: true`): the full remote-reserved-name set is rejected", () => {
  const RESERVED = [
    "@wc-bindable/x",
    "@WC-BINDABLE/x",
    "@Wc-Bindable/remote:value",
    "@wc-bindable/",
    "__proto__",
    "constructor",
    "prototype",
  ];
  // Near misses: the wire profile does not reserve these.
  const NOT_RESERVED = [
    "@wc-bindable",
    "@wc-bindablex",
    "@wc-bindable-extra/x",
    "x@wc-bindable/y",
    "@wc_bindable/x",
    "wc-bindable/x",
    "__PROTO__",
    "Constructor",
    "prototypes",
  ];
  const KINDS = ["properties", "inputs", "commands"] as const;
  const MEMBER = { properties: "level", inputs: "target", commands: "stop" } as const;

  /** An expose map with one member of `kind` under `name` (a computed key, so `__proto__` is an own key). */
  const exposing = (kind: (typeof KINDS)[number], name: string): ExposeMap => ({
    [kind]: { [name]: { source: "st", name: MEMBER[kind] } },
  });

  /** The wire profile's own decision, taken from `@wc-bindable/remote`'s producer-side constructor. */
  function wireProfileRejects(kind: (typeof KINDS)[number], name: string): boolean {
    class Declared extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: kind === "properties" ? [{ name, event: "declared:event" }] : [],
        ...(kind === "inputs" ? { inputs: [{ name }] } : {}),
        ...(kind === "commands" ? { commands: [{ name }] } : {}),
      };
    }
    try {
      new RemoteShellProxy(new Declared(), { send() {}, onMessage() {} }).dispose();
      return false;
    } catch (error) {
      if ((error as { code?: unknown }).code === "WC_BINDABLE_RESERVED_NAME") return true;
      throw error;
    }
  }

  for (const kind of KINDS) {
    it(`a remote-compatible shell rejects every reserved name in ${kind} — the same decision the wire profile takes`, () => {
      for (const name of RESERVED) {
        expect(wireProfileRejects(kind, name), `wire profile: ${name}`).toBe(true);
        expect(
          () => compose({ sources: { st: new Station() }, expose: exposing(kind, name), remoteCompatible: true }),
          `composite: ${name}`,
        ).toThrow();
      }
    });

    it(`…and accepts the near misses the wire profile accepts in ${kind}`, () => {
      for (const name of NOT_RESERVED) {
        expect(wireProfileRejects(kind, name), `wire profile: ${name}`).toBe(false);
        const shell = compose({ sources: { st: new Station() }, expose: exposing(kind, name), remoteCompatible: true });
        expect(names(getWcBindableDeclaration(shell)![kind])).toEqual([name]);
      }
    });
  }

  it("the declarative API rejects them as well, and registers nothing", async () => {
    const define = (tagName: string, name: string) =>
      defineComposite({
        tagName,
        sources: [{ id: "c", tag: "cft1-counter" }],
        expose: { properties: { [name]: { source: "c", name: "count" } } },
        remoteCompatible: true,
        logger: silentLogger,
      });
    // Control: a near miss is registered.
    const accepted = await define(nextTag("reserved"), "@wc-bindable");
    expect(names(accepted.wcBindable.properties)).toEqual(["@wc-bindable"]);

    for (const name of RESERVED) {
      const tagName = nextTag("reserved");
      await expect(define(tagName, name), name).rejects.toThrow();
      expect(customElements.get(tagName)).toBeUndefined();
    }
  });

  it("the reference implementation rejects the set even when remote compatibility is not claimed (SHOULD, § 4 — informational)", () => {
    for (const kind of KINDS) {
      for (const name of RESERVED) {
        expect(() => compose({ sources: { st: new Station() }, expose: exposing(kind, name) }), name).toThrow();
      }
    }
  });
});

describe("C10: final teardown removes every installed source listener", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: dispose() removes each listener the shell installed; no source event reaches it afterwards`, () => {
      const a = new Station();
      const b = new ValueSource(0);
      const logA = trackListeners(a);
      const logB = trackListeners(b);
      const shell = compose({ sources: { a, b }, localFacade: tier.localFacade });
      expect(logA.live.length).toBeGreaterThan(0);
      expect(logB.live.length).toBeGreaterThan(0);
      const { updates } = record(shell);
      updates.length = 0;

      shell.dispose();

      expect(logA.live).toEqual([]);
      expect(logB.live).toEqual([]);
      a.setLevel(1);
      a.setState("busy", "n");
      b.emit(1);
      expect(updates).toEqual([]);
    });
  }

  it("dispose() can be called again (SHOULD be idempotent, § 10 — informational)", () => {
    const source = new ValueSource(0);
    const log = trackListeners(source);
    const shell = compose({ sources: { s: source } });

    shell.dispose();
    expect(() => shell.dispose()).not.toThrow();
    expect(log.live).toEqual([]);
  });

  it("declarative element shell: keeps its listeners across a disconnect (it never detaches), and removes all of them on dispose()", async () => {
    const { el, source } = await mountCounterShell();
    const installed = source.countListeners;
    expect(installed).toBeGreaterThan(0);
    const { updates } = record(el);
    updates.length = 0;

    // A non-terminal disconnect: this shell's lifecycle keeps the listeners.
    el.remove();
    expect(source.countListeners).toBe(installed);
    source.setCount(1);
    // No gap: the update made while disconnected is observed when it happens.
    expect(updates).toEqual([["c.count", 1]]);

    // Reconnect: nothing is reinstalled, nothing is re-synced.
    document.body.appendChild(el);
    expect(el.shadowRoot!.querySelector("cft1-counter")).toBe(source);
    expect(source.countListeners).toBe(installed);
    expect(updates).toEqual([["c.count", 1]]);
    // Having no gap, the shell declares no reconnect policy.
    expect(claimOf(el)).toBeDefined();
    expect("reconnectResync" in claimOf(el)!).toBe(false);

    // End of life: no listener is left behind.
    el.dispose();
    expect(source.countListeners).toBe(0);
    source.setCount(2);
    expect(updates).toEqual([["c.count", 1]]);
    el.remove();
  });

  it("Lit CompositeController: a host disconnect is the end of its shell's life — every source listener is removed — and a reconnect composes a new shell target", async () => {
    class Host extends LitElement {
      composite = new CompositeController(this, {
        sources: [{ id: "c", tag: "cft1-counter" }],
        logger: silentLogger,
      });
      render() {
        return html`<cft1-counter ${this.composite.ref("c")}></cft1-counter>`;
      }
    }
    const hostTag = nextTag("lit-host");
    customElements.define(hostTag, Host);
    const host = document.createElement(hostTag) as Host;
    const shellBuilt = async (): Promise<void> => {
      for (let i = 0; i < 10 && host.composite.shell === undefined; i++) {
        await host.updateComplete;
        await tick();
      }
    };
    document.body.appendChild(host);
    await shellBuilt();
    const firstShell = host.composite.shell!;
    expect(firstShell).toBeDefined();
    const source = host.shadowRoot!.querySelector("cft1-counter") as CounterElement;
    expect(source.countListeners).toBeGreaterThan(0);
    const { updates } = record(firstShell);
    updates.length = 0;

    host.remove();

    // Terminal for that shell: nothing of it is left on the source.
    expect(host.composite.shell).toBeUndefined();
    expect(source.countListeners).toBe(0);
    source.setCount(1);
    expect(updates).toEqual([]);

    // The reconnect does not reinstall the old shell's listeners: the
    // controller composes a new shell target, which starts from the source's
    // current state.
    document.body.appendChild(host);
    await shellBuilt();
    const secondShell = host.composite.shell!;
    expect(secondShell).toBeDefined();
    expect(secondShell).not.toBe(firstShell);
    expect(host.shadowRoot!.querySelector("cft1-counter")).toBe(source);
    expect(source.countListeners).toBeGreaterThan(0);
    expect(record(secondShell).updates).toEqual([["c.count", 1]]);
    expect(updates).toEqual([]);

    host.composite.dispose();
    expect(source.countListeners).toBe(0);
    host.remove();
  });
});

describe("C11: a remote-proxy source reports N in shell === false before first sync, true after", () => {
  const remoteDeclaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "remote:value" },
      { name: "cleared", event: "remote:cleared" },
      { name: "omitted", event: "remote:omitted" },
    ],
  };

  it("a RemoteCoreProxy source: no premature initial value from bind(); the value arrives with the sync response", () => {
    const wire = createManualClientTransport();
    const proxy = createRemoteCoreProxy(remoteDeclaration, wire.transport, { logger: recordingLogger() });
    const shell = compose({ sources: { r: proxy } });
    expect(wire.sent).toEqual([{ type: "sync" }]);

    // Before the sync response.
    expect("value" in proxy).toBe(false);
    expect("r.value" in shell).toBe(false);
    const early = record(shell);
    expect(early.updates).toEqual([]);

    wire.deliver({
      type: "sync",
      values: { value: 42 },
      capabilities: REMOTE_CAPABILITIES,
      declarationFingerprint: buildDeclarationFingerprint(remoteDeclaration),
    });

    // After it: present, readable, and delivered exactly once.
    expect("r.value" in shell).toBe(true);
    expect(shell["r.value"]).toBe(42);
    expect(early.updates).toEqual([["r.value", 42]]);
    // A consumer binding now gets it at bind time.
    expect(record(shell).updates).toEqual([["r.value", 42]]);

    wire.deliver({ type: "update", name: "value", value: 43 });
    expect(early.updates).toEqual([
      ["r.value", 42],
      ["r.value", 43],
    ]);
    proxy.dispose();
  });

  it("the shell mirrors the proxy per property: an explicit undefined becomes present, an omitted property stays absent", () => {
    const wire = createManualClientTransport();
    const proxy = createRemoteCoreProxy(remoteDeclaration, wire.transport, { logger: recordingLogger() });
    const shell = compose({ sources: { r: proxy } });
    const direct = record(proxy);
    const viaShell = record(shell);
    for (const name of ["value", "cleared", "omitted"]) expect(`r.${name}` in shell).toBe(false);

    wire.deliver({
      type: "sync",
      values: { value: 1 },
      undefinedProperties: ["cleared"],
      capabilities: REMOTE_CAPABILITIES,
      declarationFingerprint: buildDeclarationFingerprint(remoteDeclaration),
    });

    for (const name of ["value", "cleared", "omitted"]) {
      expect(`r.${name}` in shell, name).toBe(name in proxy);
    }
    expect("r.cleared" in shell).toBe(true);
    expect("r.omitted" in shell).toBe(false);
    // Whatever the proxy delivered to a consumer bound to it directly, the
    // shell delivered the same, under the composed names.
    expect(viaShell.updates).toEqual(direct.updates.map(([name, value]) => [`r.${name}`, value]));
    expect(viaShell.updates.map(([name]) => name)).toEqual(["r.value", "r.cleared"]);
    proxy.dispose();
  });

  it("any source whose value arrives later behaves the same on a headless shell (§ 5)", () => {
    const source = new ArrivingSource();
    const shell = compose({ sources: { s: source } });

    expect("s.value" in shell).toBe(false);
    const { updates } = record(shell);
    expect(updates).toEqual([]);

    source.arrive("here");

    expect("s.value" in shell).toBe(true);
    expect(updates).toEqual([["s.value", "here"]]);
  });

  it("declarative element shell: once the source element's value has arrived it is present and delivered", async () => {
    const tagName = nextTag("arriving-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: "cft1-arriving" }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    const source = el.shadowRoot!.querySelector("cft1-arriving") as ArrivingElement;
    const { updates } = record(el);
    updates.length = 0;

    source.arrive("here");

    expect("s.value" in el).toBe(true);
    expect(el["s.value"]).toBe("here");
    expect(updates).toEqual([["s.value", "here"]]);
    el.remove();
  });

  // An element cannot answer `in` through a trap, so the element shell
  // defines the property's getter when the value becomes known, not before.
  it("C11 (declarative element shell): while the source element's value is not known yet, N in shell is false and bind() delivers no premature initial value", async () => {
    const tagName = nextTag("arriving-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: "cft1-arriving" }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    try {
      const source = el.shadowRoot!.querySelector("cft1-arriving") as ArrivingElement;
      // Preconditions: the source itself does not report the member, and a
      // consumer bound to it directly gets no initial value either.
      expect("value" in source).toBe(false);
      expect(record(source).updates).toEqual([]);

      // § 5: N in shell MUST reflect that the source member is not present.
      expect("s.value" in el).toBe(false);
      expect(el["s.value"]).toBeUndefined();
      // …so core's initial sync delivers nothing for it.
      const early = record(el);
      expect(early.updates).toEqual([]);

      source.arrive("here");

      // After it: present, readable, delivered exactly once, and delivered
      // at bind time to a consumer that binds now.
      expect("s.value" in el).toBe(true);
      expect(el["s.value"]).toBe("here");
      expect(early.updates).toEqual([["s.value", "here"]]);
      expect(record(el).updates).toEqual([["s.value", "here"]]);
    } finally {
      el.remove();
    }
  });

  it("declarative element shell: a listener for the first value already finds the property present", async () => {
    const tagName = nextTag("arriving-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: "cft1-arriving" }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    const source = el.shadowRoot!.querySelector("cft1-arriving") as ArrivingElement;
    const seen: Array<{ present: boolean; read: unknown }> = [];
    el.addEventListener(eventOf(el, "s.value"), () => seen.push({ present: "s.value" in el, read: el["s.value"] }));

    source.arrive("first");
    source.arrive("second");

    expect(seen).toEqual([
      { present: true, read: "first" },
      { present: true, read: "second" },
    ]);
    el.remove();
  });

  it("declarative element shell: a property whose source member is present is there from the first connection, next to one that is not", async () => {
    const tagName = nextTag("mixed-shell");
    await defineComposite({
      tagName,
      sources: [{ id: "c", tag: "cft1-counter" }, { id: "s", tag: "cft1-arriving" }],
      logger: silentLogger,
    });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);

    expect("c.count" in el).toBe(true);
    expect("s.value" in el).toBe(false);
    expect(record(el).updates).toEqual([["c.count", 0]]);

    // A value for the present one does not materialize the absent one.
    (el.shadowRoot!.querySelector("cft1-counter") as CounterElement).setCount(3);
    expect("s.value" in el).toBe(false);
    (el.shadowRoot!.querySelector("cft1-arriving") as ArrivingElement).arrive("now");
    expect("s.value" in el).toBe(true);
    expect(record(el).updates).toEqual([["c.count", 3], ["s.value", "now"]]);
    el.remove();
  });
});

describe("C12: a source getter yielding top-level undefined (or null) delivers that exact value", () => {
  /** A source whose getter returns `extracted` whatever the event's detail is. */
  function sourceExtracting(extracted: unknown) {
    class Extracting extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "v", event: "extracting:v", getter: () => extracted }],
      };
      v: unknown = "initial";
    }
    return new Extracting();
  }

  for (const [label, extracted] of [["undefined", undefined], ["null", null]] as const) {
    it(`a getter returning ${label}: the consumer gets ${label} — not the event's detail, not a coerced value`, () => {
      const source = sourceExtracting(extracted);
      const shell = compose({ sources: { s: source } });
      const viaShell = record(shell);
      const direct = record(source);
      viaShell.updates.length = 0;
      direct.updates.length = 0;

      source.dispatchEvent(new CustomEvent("extracting:v", { detail: "detail-the-getter-ignores" }));

      expect(viaShell.updates).toHaveLength(1);
      expect(viaShell.updates[0][0]).toBe("s.v");
      expect(viaShell.updates[0][1]).toBe(extracted);
      // Observably identical to binding the source directly.
      expect(viaShell.updates[0][1]).toBe(direct.updates[0][1]);
      // The readable value agrees with what was delivered.
      expect("s.v" in shell).toBe(true);
      expect(shell["s.v"]).toBe(extracted);
    });
  }

  it("default extraction: whatever `event.detail` yields at the top level reaches the shell consumer unchanged", () => {
    const source = new ValueSource("initial");
    const shell = compose({ sources: { s: source } });
    const viaShell = record(shell);
    const direct = record(source);
    viaShell.updates.length = 0;
    direct.updates.length = 0;

    source.dispatchEvent(new CustomEvent("value-source:changed", { detail: null }));
    // A non-CustomEvent has no `detail` at all: the default getter yields undefined.
    source.dispatchEvent(new Event("value-source:changed"));

    expect(direct.updates).toEqual([
      ["value", null],
      ["value", undefined],
    ]);
    expect(viaShell.updates).toEqual([
      ["s.value", null],
      ["s.value", undefined],
    ]);
    expect(viaShell.updates[1][1]).toBeUndefined();
  });

  it("declarative element shell: undefined and null survive the element's shell event too", async () => {
    class NullishElement extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [
          { name: "u", event: "cft1-nullish:state", getter: () => undefined },
          { name: "n", event: "cft1-nullish:state", getter: () => null },
        ],
      };
      u: unknown = "initial";
      n: unknown = "initial";
    }
    customElements.define("cft1-nullish", NullishElement);
    const tagName = nextTag("nullish-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: "cft1-nullish" }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    const { updates } = record(el);
    updates.length = 0;

    el.shadowRoot!.querySelector("cft1-nullish")!.dispatchEvent(new CustomEvent("cft1-nullish:state", { detail: "x" }));

    expect(updates).toEqual([
      ["s.u", undefined],
      ["s.n", null],
    ]);
    expect(updates[0][1]).toBeUndefined();
    expect(updates[1][1]).toBeNull();
    el.remove();
  });
});

describe("C14: the synthesized declaration is immutable for the target's lifetime", () => {
  /** Every name the declaration exposes, plus the hints, as plain data. */
  const surface = (decl: WcBindableDeclaration) => ({
    protocol: decl.protocol,
    version: decl.version,
    properties: decl.properties.map((p) => [p.name, p.event]),
    inputs: (decl.inputs ?? []).map((i) => ({ ...i })),
    commands: (decl.commands ?? []).map((c) => ({ ...c, requires: c.requires ? [...c.requires] : undefined })),
  });

  function expectDeeplyFrozen(decl: WcBindableDeclaration): void {
    expect(Object.isFrozen(decl)).toBe(true);
    for (const list of [decl.properties, decl.inputs, decl.commands]) {
      if (!list) continue;
      expect(Object.isFrozen(list)).toBe(true);
      for (const entry of list) expect(Object.isFrozen(entry)).toBe(true);
    }
    for (const command of decl.commands ?? []) {
      if (command.requires) expect(Object.isFrozen(command.requires)).toBe(true);
    }
  }

  /** Try every in-place change of the exposed surface; each must fail or do nothing. */
  function attemptMutations(decl: WcBindableDeclaration): void {
    const mutable = decl as unknown as {
      version: number;
      properties: { name: string; event: string }[];
      inputs?: { name: string; attribute?: string }[];
      commands?: { name: string; requires?: string[] }[];
    };
    const attempts = [
      () => mutable.properties.push({ name: "added", event: "added" }),
      () => mutable.properties.pop(),
      () => {
        mutable.properties[0].name = "renamed";
      },
      () => {
        mutable.properties[0].event = "re-evented";
      },
      () => {
        mutable.properties = [];
      },
      () => {
        mutable.inputs = [];
      },
      () => mutable.inputs?.push({ name: "added" }),
      () => {
        if (mutable.inputs?.[0]) mutable.inputs[0].attribute = "added";
      },
      () => {
        delete mutable.commands;
      },
      () => mutable.commands?.push({ name: "added" }),
      () => mutable.commands?.[0]?.requires?.push("added"),
      () => {
        mutable.version = 2;
      },
    ];
    for (const attempt of attempts) {
      try {
        attempt();
      } catch {
        // A TypeError from a frozen object is the expected refusal.
      }
    }
  }

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: neither the declaration object nor any exposed name can be changed in place`, () => {
      const shell = compose({ sources: { st: new Station() }, localFacade: tier.localFacade });
      const decl = getWcBindableDeclaration(shell)!;
      const before = surface(decl);

      expectDeeplyFrozen(decl);
      attemptMutations(decl);

      expect(getWcBindableDeclaration(shell)).toBe(decl);
      expect(surface(decl)).toEqual(before);
    });
  }

  it("the same declaration object stays for the whole lifetime: across events, consumers and dispose()", () => {
    const source = new Station();
    const shell = compose({ sources: { st: source } });
    const decl = getWcBindableDeclaration(shell)!;
    const before = surface(decl);

    const { unbind } = record(shell);
    source.setLevel(1);
    source.setState("busy", "n");
    shell["st.target"] = 5;
    unbind();
    expect(getWcBindableDeclaration(shell)).toBe(decl);
    shell.dispose();
    expect(getWcBindableDeclaration(shell)).toBe(decl);
    expect(surface(decl)).toEqual(before);
  });

  it("a different expose map produces a new shell target with its own constructor; the existing one is untouched", () => {
    const source = new Station();
    const first = compose({ sources: { st: source } });
    const firstDecl = getWcBindableDeclaration(first)!;
    const before = surface(firstDecl);

    const second = compose({
      sources: { st: source },
      expose: { properties: { "st.level": { source: "st", name: "level" } } },
    });

    expect(second).not.toBe(first);
    expect(second.constructor).not.toBe(first.constructor);
    expect(names(getWcBindableDeclaration(second)!.properties)).toEqual(["st.level"]);
    expect(getWcBindableDeclaration(first)).toBe(firstDecl);
    expect(surface(firstDecl)).toEqual(before);
  });

  it("a source whose own declaration changes later does not change an existing shell; a new shell picks the change up", () => {
    class Growing extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "one", event: "growing:one" }],
      };
      one = 1;
      two = 2;
    }
    const source = new Growing();
    const existing = compose({ sources: { g: source } });
    const existingDecl = getWcBindableDeclaration(existing)!;

    Growing.wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "one", event: "growing:one" },
        { name: "two", event: "growing:two" },
      ],
    };

    expect(getWcBindableDeclaration(existing)).toBe(existingDecl);
    expect(names(existingDecl.properties)).toEqual(["g.one"]);
    expect("g.two" in existing).toBe(false);
    const rebuilt = compose({ sources: { g: source } });
    expect(names(getWcBindableDeclaration(rebuilt)!.properties)).toEqual(["g.one", "g.two"]);
  });

  it("declarative element class: the declaration is frozen, stable across connect / disconnect / dispose, and a re-definition with other options does not alter it", async () => {
    const { Ctor, el, tagName } = await mountCounterShell();
    const decl = Ctor.wcBindable;
    const before = surface(decl);

    expectDeeplyFrozen(decl);
    attemptMutations(decl);
    el.remove();
    document.body.appendChild(el);
    el.dispose();
    // The same tag asked for again with a narrower surface.
    const again = await defineComposite({
      tagName,
      sources: [{ id: "c", tag: "cft1-counter" }],
      expose: { properties: { only: { source: "c", name: "count" } } },
      logger: silentLogger,
    });

    expect(again).toBe(Ctor);
    expect(getWcBindableDeclaration(el)).toBe(decl);
    expect(surface(decl)).toEqual(before);
    el.remove();
  });
});

describe("C15: the declarative API exposes no shell instance until every source custom element is defined", () => {
  class ReadyElement extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1,
      properties: [{ name: "value", event: "cft1-c15:value" }],
    };
    value = "ready";
  }
  /** A fresh class per late definition (a constructor can be registered once). */
  const lateClass = () =>
    class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [{ name: "value", event: "cft1-c15-late:value" }],
        inputs: [{ name: "x" }],
      };
      value = "late";
      x: unknown = null;
    };

  beforeAll(() => {
    customElements.define("cft1-c15-ready", ReadyElement);
  });

  /** Resolve / reject state of a promise, observed without awaiting it. */
  function settlement(promise: Promise<unknown>): { settled: boolean } {
    const state = { settled: false };
    promise.then(
      () => {
        state.settled = true;
      },
      () => {
        state.settled = true;
      },
    );
    return state;
  }

  it("defineComposite stays pending — no class, tag unregistered — until the last source tag is defined", async () => {
    const tagName = nextTag("c15-shell");
    const lateTag = nextTag("c15-late");
    const pending = defineComposite({
      tagName,
      sources: [
        { id: "a", tag: "cft1-c15-ready" },
        { id: "b", tag: lateTag },
      ],
      logger: silentLogger,
    });
    const state = settlement(pending);
    await tick();
    await tick();

    expect(state.settled).toBe(false);
    expect(customElements.get(tagName)).toBeUndefined();
    // An element carrying the shell's tag is not a shell instance yet.
    const early = document.createElement(tagName);
    expect(isWcBindable(early)).toBe(false);
    expect(getWcBindableDeclaration(early)).toBeUndefined();
    expect(claimOf(early)).toBeUndefined();

    customElements.define(lateTag, lateClass());
    const Ctor = await pending;

    // The class appears with its declaration complete — never provisional.
    expect(customElements.get(tagName)).toBe(Ctor);
    expect(names(Ctor.wcBindable.properties)).toEqual(["a.value", "b.value"]);
    expect(names(Ctor.wcBindable.inputs)).toEqual(["b.x"]);
    expect(Object.isFrozen(Ctor.wcBindable)).toBe(true);
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    expect(getWcBindableDeclaration(el)).toBe(Ctor.wcBindable);
    expect(record(el).updates).toEqual([
      ["a.value", "ready"],
      ["b.value", "late"],
    ]);
    el.remove();
  });

  it("defineCompositeClass hands out no class until every source tag is defined", async () => {
    const lateTag = nextTag("c15-late");
    const pending = defineCompositeClass({ sources: [{ id: "b", tag: lateTag }], logger: silentLogger });
    const state = settlement(pending);
    await tick();
    await tick();
    expect(state.settled).toBe(false);

    customElements.define(lateTag, lateClass());
    const Base = await pending;

    expect(names(Base.wcBindable.properties)).toEqual(["b.value"]);
  });

  it("the Lit base class (CompositeLitElement) is not produced until every source tag is defined either", async () => {
    const lateTag = nextTag("c15-late");
    const pending = CompositeLitElement({ sources: [{ id: "b", tag: lateTag }], logger: silentLogger });
    const state = settlement(pending);
    await tick();
    await tick();
    expect(state.settled).toBe(false);

    customElements.define(lateTag, lateClass());
    const Base = await pending;

    expect(names(Base.wcBindable.properties)).toEqual(["b.value"]);
    expect(names(Base.wcBindable.inputs)).toEqual(["b.x"]);
  });

  it("registerCompositeDefinitions (declarative shadow DOM markup) waits the same way", async () => {
    const tagName = nextTag("c15-markup");
    const lateTag = nextTag("c15-late");
    const container = document.createElement("div");
    container.innerHTML = `
      <${tagName} data-wc-composite-definition>
        <template shadowrootmode="open">
          <cft1-c15-ready data-wc-source="a"></cft1-c15-ready>
          <${lateTag} data-wc-source="b"></${lateTag}>
        </template>
      </${tagName}>`;
    document.body.appendChild(container);
    const pending = registerCompositeDefinitions(container, { logger: silentLogger });
    const state = settlement(pending);
    await tick();
    await tick();

    expect(state.settled).toBe(false);
    expect(customElements.get(tagName)).toBeUndefined();

    customElements.define(lateTag, lateClass());
    const [Ctor] = await pending;

    expect(customElements.get(tagName)).toBe(Ctor);
    expect(names(Ctor.wcBindable.properties)).toEqual(["a.value", "b.value"]);
    container.remove();
  });

  it("a source tag that is defined but is not a wc-bindable element is a construction error; nothing is registered", async () => {
    const plainTag = nextTag("c15-plain");
    customElements.define(plainTag, class extends HTMLElement {});
    const tagName = nextTag("c15-shell");

    await expect(
      defineComposite({ tagName, sources: [{ id: "p", tag: plainTag }], logger: silentLogger }),
    ).rejects.toThrow();
    expect(customElements.get(tagName)).toBeUndefined();
  });
});

describe("C20: when the first of two properties sharing a source event has a throwing getter", () => {
  function setup(logger = recordingLogger()) {
    const boom = new Error("first getter failed");
    class FirstFails extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          {
            name: "bad",
            event: "first-fails:state",
            getter: () => {
              throw boom;
            },
          },
          { name: "good", event: "first-fails:state", getter: (e) => (e as CustomEvent).detail },
        ],
      };
      bad: unknown = "b0";
      good: unknown = "g0";
    }
    const source = new FirstFails();
    const shell = createCompositeTarget({ sources: { s: source }, logger });
    const { updates } = record(shell);
    updates.length = 0;
    const emit = (value: unknown) => source.dispatchEvent(new CustomEvent("first-fails:state", { detail: value }));
    return { boom, emit, updates, logger };
  }

  it("the second property is still dispatched, and the failure reaches host error reporting — on every occurrence", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const { boom, emit, updates } = setup();

    // The throw does not escape into the source's own dispatch either.
    expect(() => emit("g1")).not.toThrow();

    expect(updates).toEqual([["s.good", "g1"]]);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(boom);

    emit("g2");
    expect(updates).toEqual([
      ["s.good", "g1"],
      ["s.good", "g2"],
    ]);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("without `reportError` the failure goes to the injected logger at error level — it is never swallowed", () => {
    vi.stubGlobal("reportError", undefined);
    const { boom, emit, updates, logger } = setup();

    expect(() => emit("g1")).not.toThrow();

    expect(updates).toEqual([["s.good", "g1"]]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]).toContain(boom);
  });

  it("a reporting mechanism that itself throws does not abort the fan-out", () => {
    vi.stubGlobal("reportError", () => {
      throw new Error("reporter is down");
    });
    const { boom, emit, updates, logger } = setup();

    expect(() => emit("g1")).not.toThrow();

    // MUST: the secondary throw does not suppress the sibling.
    expect(updates).toEqual([["s.good", "g1"]]);
    // SHOULD: the shell falls through to its next mechanism.
    expect(logger.error.mock.calls[0]).toContain(boom);
  });
});

describe("C26: source ownership — a shell does not tear down a source it shares", () => {
  /** A source with terminal APIs a shell must never call. */
  class OwnedElsewhere extends ValueSource {
    dispose = vi.fn();
    close = vi.fn();
    destroy = vi.fn();
  }

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: disposing one of two shells removes only its own listeners; the source and the other shell go on`, () => {
      class Shared extends OwnedElsewhere {
        static wcBindable: WcBindableDeclaration = {
          ...ValueSource.wcBindable,
          inputs: [{ name: "knob" }],
        };
        knob: unknown = null;
      }
      const source = new Shared(1);
      const log = trackListeners(source);
      const first = compose({ sources: { s: source }, localFacade: tier.localFacade });
      const ofFirst = [...log.live];
      const second = compose({ sources: { s: source }, localFacade: tier.localFacade });
      const ofSecond = log.live.filter((entry) => !ofFirst.includes(entry));
      expect(ofFirst.length).toBeGreaterThan(0);
      expect(ofSecond.length).toBeGreaterThan(0);
      const viaFirst = record(first);
      const viaSecond = record(second);
      viaFirst.updates.length = 0;
      viaSecond.updates.length = 0;

      first.dispose();

      // Only the first shell's listeners are gone.
      expect(log.live).toEqual(ofSecond);
      // No source-terminal API was called.
      expect(source.dispose).not.toHaveBeenCalled();
      expect(source.close).not.toHaveBeenCalled();
      expect(source.destroy).not.toHaveBeenCalled();
      // The source still works, for the other shell and on its own.
      const direct = record(source);
      direct.updates.length = 0;
      source.emit(2);
      expect(viaFirst.updates).toEqual([]);
      expect(viaSecond.updates).toEqual([["s.value", 2]]);
      expect(direct.updates).toEqual([["value", 2]]);
    });
  }

  it("a source referenced after its shell was disposed can back a new shell", () => {
    const source = new OwnedElsewhere(1);
    compose({ sources: { s: source } }).dispose();

    const next = compose({ sources: { s: source } });
    const { updates } = record(next);
    source.emit(2);

    expect(updates).toEqual([
      ["s.value", 1],
      ["s.value", 2],
    ]);
    expect(source.dispose).not.toHaveBeenCalled();
  });

  it("declarative element shell: dispose() leaves its source element in place, undisposed and working", async () => {
    const { el, source } = await mountCounterShell();

    el.dispose();

    expect(source.disposeCalls).toBe(0);
    expect(el.shadowRoot!.querySelector("cft1-counter")).toBe(source);
    const direct = record(source);
    direct.updates.length = 0;
    source.setCount(3);
    expect(direct.updates).toEqual([["count", 3]]);
    el.remove();
  });
});

describe("C29 (producer side): the tier claim is readable from shell[Symbol.for(\"wc-bindable.composite.tiers\")] for the instance in hand", () => {
  const PROFILE_FIELDS = new Set(["protocol", "version", "localFacade", "extension1", "remoteCompatible", "reconnectResync"]);

  function expectWellFormed(claim: TierClaim | undefined, expected: { localFacade: boolean }): void {
    expect(claim).toBeDefined();
    expect(claim!.protocol).toBe("wc-bindable.composite");
    expect(claim!.version).toBe(1);
    expect(claim!.localFacade).toBe(expected.localFacade);
    // This package never implements the Extension-1 surface.
    expect(claim!.extension1).toBe(false);
    // Any further field is profile-defined, or carries an implementation namespace.
    for (const key of Reflect.ownKeys(claim!)) {
      if (typeof key === "symbol") continue;
      expect(PROFILE_FIELDS.has(key) || /[:.\-_/]/.test(key), `claim field ${key}`).toBe(true);
    }
  }

  it("the package's exported symbol is the well-known one", () => {
    expect(COMPOSITE_TIERS_SYMBOL).toBe(TIERS);
  });

  it("a T1 and a T2 shell over the same configuration present identical declarations — only the claim tells them apart, and it is true of each instance", async () => {
    const t1Source = new Station();
    const t2Source = new Station();
    const t1 = compose({ sources: { st: t1Source }, localFacade: false });
    const t2 = compose({ sources: { st: t2Source }, localFacade: true });

    // `constructor.wcBindable` alone never reveals the tier.
    expect(getWcBindableDeclaration(t1)).toEqual(getWcBindableDeclaration(t2));
    expect(names(getWcBindableDeclaration(t1)!.inputs)).toEqual(["st.target"]);

    expect(() => claimOf(t1)).not.toThrow();
    expectWellFormed(claimOf(t1), { localFacade: false });
    expectWellFormed(claimOf(t2), { localFacade: true });

    // localFacade: true — the declared input is assignable, the command callable.
    t2["st.target"] = "set";
    expect(t2Source.target).toBe("set");
    expect(await (t2["st.start"] as () => Promise<unknown>)()).toBe("started");
    expect(t2Source.startCalls).toBe(1);
    // localFacade: false — the same names are metadata only on this instance.
    t1["st.target"] = "set";
    expect(t1Source.target).toBeNull();
    expect(typeof t1["st.start"]).not.toBe("function");
    expect(t1Source.startCalls).toBe(0);
  });

  it("the default follows the instance: a properties-only shell claims T1, one with inputs / commands claims T2", () => {
    expectWellFormed(claimOf(compose({ sources: { v: new ValueSource(1) } })), { localFacade: false });
    expectWellFormed(claimOf(compose({ sources: { st: new Station() } })), { localFacade: true });
  });

  it("extension1: false is true of the instance: no Extension-1 call surface, and no Extension-1 marker contradicting it (§ 8)", () => {
    for (const tier of TIER_CASES) {
      const shell = compose({ sources: { st: new Station() }, localFacade: tier.localFacade });
      for (const method of ["set", "setWithAck", "setWithAckOptions", "invoke", "invokeWithOptions"]) {
        expect(typeof shell[method], method).not.toBe("function");
      }
      const marker = (shell as unknown as AnyTarget)[EXTENSION1_MARKER];
      expect(marker === undefined || marker === false).toBe(true);
    }
  });

  it("a claim with the conditional `remoteCompatible` field still carries the four required fields", () => {
    const claim = claimOf(compose({ sources: { st: new Station() }, remoteCompatible: true }));
    expectWellFormed(claim, { localFacade: true });
    expect(claim!.remoteCompatible).toBe(true);
  });

  it("declarative element shell: a connected instance carries the claim of its own configuration", async () => {
    const t2 = await mountCounterShell();
    const t1 = await mountCounterShell({ localFacade: false });

    expect(t1.Ctor.wcBindable).toEqual(t2.Ctor.wcBindable);
    expectWellFormed(claimOf(t2.el), { localFacade: true });
    expectWellFormed(claimOf(t1.el), { localFacade: false });
    t2.el["c.step"] = 5;
    expect(t2.source.step).toBe(5);
    t1.el["c.step"] = 5;
    expect(t1.source.step).toBe(1);
    expect(typeof t1.el["c.reset"]).not.toBe("function");
    t1.el.remove();
    t2.el.remove();
  });

  // An unconnected instance is already an observable wc-bindable target
  // with the composed declaration, so a tool can meet it in that state.
  it("C29 (declarative element shell): the claim is readable on an instance that has not been connected yet", async () => {
    const t2 = await mountCounterShell();
    const t1 = await mountCounterShell({ localFacade: false });
    t2.el.remove();
    t1.el.remove();
    const freshT2 = document.createElement(t2.tagName) as ShellElement;
    const freshT1 = document.createElement(t1.tagName) as ShellElement;
    expect(isWcBindable(freshT2)).toBe(true);
    expect(names(getWcBindableDeclaration(freshT2)!.inputs).length).toBeGreaterThan(0);

    expectWellFormed(claimOf(freshT2), { localFacade: true });
    expectWellFormed(claimOf(freshT1), { localFacade: false });
  });

  it("class authoring: an unconnected instance of a defineCompositeClass() / CompositeLitElement() subclass carries the claim", async () => {
    const options = { sources: [{ id: "c", tag: "cft1-counter" }], logger: silentLogger };
    const plainTag = nextTag("authored-shell");
    customElements.define(plainTag, class extends (await defineCompositeClass(options)) {});
    const litTag = nextTag("authored-lit-shell");
    customElements.define(litTag, class extends (await CompositeLitElement(options)) {});

    for (const tag of [plainTag, litTag]) {
      const fresh = document.createElement(tag);
      expect(fresh.isConnected).toBe(false);
      expectWellFormed(claimOf(fresh), { localFacade: true });
    }
  });

  // `localFacade: true` says the declared commands are callable, so the
  // members exist as soon as the claim does. Before the first connection
  // there are no sources yet, and a call says so.
  it("declarative element shell: a T2 instance carries its command members before it is connected; a call then fails with a clear error", async () => {
    const { el: first, tagName } = await mountCounterShell();
    first.remove();
    const fresh = document.createElement(tagName) as ShellElement;

    const early = fresh["c.reset"] as () => unknown;
    expect(typeof early).toBe("function");
    expect(() => early()).toThrow(/c\.reset called before the element was first connected/);

    // Once connected, the reference taken early delegates like the member.
    document.body.appendChild(fresh);
    const source = fresh.shadowRoot!.querySelector("cft1-counter") as CounterElement;
    source.setCount(5);
    expect(early()).toBe("reset");
    expect(source.count).toBe(0);
    expect((fresh["c.reset"] as () => unknown)()).toBe("reset");

    // …and after dispose() it fails the way the member does.
    fresh.dispose();
    expect(() => early()).toThrow(/called after dispose\(\)/);
    fresh.remove();
  });

  it("declarative element shell: a T1 instance has no command members, before or after it is connected", async () => {
    const { el: first, tagName } = await mountCounterShell({ localFacade: false });
    first.remove();
    const fresh = document.createElement(tagName) as ShellElement;

    expect(typeof fresh["c.reset"]).not.toBe("function");
    document.body.appendChild(fresh);
    expect(typeof fresh["c.reset"]).not.toBe("function");
    fresh.remove();
  });
});

describe("C32: a source event re-dispatches synchronously within the same call stack", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: the consumer's update happens inside the source's dispatchEvent call`, () => {
      const source = new Station();
      const shell = compose({ sources: { st: source }, localFacade: tier.localFacade });
      const order: string[] = [];
      bind(shell, (name, value) => order.push(`${name}=${String(value)}`));
      order.length = 0;

      order.push("before");
      source.setLevel(1);
      order.push("between");
      source.setState("busy", "n");
      order.push("after");

      expect(order).toEqual(["before", "st.level=1", "between", "st.phase=busy", "st.note=n", "after"]);
    });
  }

  it("nothing is deferred to a microtask or a later task", async () => {
    const source = new ValueSource(0);
    const shell = compose({ sources: { s: source } });
    const { updates } = record(shell);
    updates.length = 0;

    source.emit(1);
    const immediately = [...updates];
    await Promise.resolve();
    await tick();

    expect(immediately).toEqual([["s.value", 1]]);
    expect(updates).toEqual([["s.value", 1]]);
  });

  it("repeated source events are neither batched nor de-duplicated", () => {
    const source = new ValueSource(0);
    const shell = compose({ sources: { s: source } });
    const { updates } = record(shell);
    updates.length = 0;

    source.emit(1);
    source.emit(1);
    source.emit(2);
    source.emit(1);

    expect(updates).toEqual([
      ["s.value", 1],
      ["s.value", 1],
      ["s.value", 2],
      ["s.value", 1],
    ]);
  });

  it("a bind() consumer of the shell sees the update on the same turn as a consumer bound to the source directly", () => {
    const source = new ValueSource(0);
    const shell = compose({ sources: { s: source } });
    const order: string[] = [];
    bind(source, (_name, value) => order.push(`direct=${String(value)}`));
    bind(shell, (_name, value) => order.push(`shell=${String(value)}`));
    order.length = 0;

    order.push("before");
    source.emit(1);
    order.push("after");

    expect(order[0]).toBe("before");
    expect(order[3]).toBe("after");
    expect(order.slice(1, 3).sort()).toEqual(["direct=1", "shell=1"]);
  });

  it("declarative element shell: synchronous as well", async () => {
    const { el, source } = await mountCounterShell();
    const order: string[] = [];
    bind(el, (_name, value) => order.push(`count=${String(value)}`));
    order.length = 0;

    order.push("before");
    source.setCount(1);
    order.push("after");

    expect(order).toEqual(["before", "count=1", "after"]);
    el.remove();
  });
});

describe("C33: shell[N] and N in shell reflect the new value before the shell event fires", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: a listener reading shell[N] inside the shell-event handler observes the new value`, () => {
      const source = new Station(0);
      const shell = compose({ sources: { st: source }, localFacade: tier.localFacade });
      const seen: unknown[] = [];
      shell.addEventListener(eventOf(shell, "st.level"), () => seen.push(shell["st.level"]));
      bind(shell, (name, value) => {
        if (name === "st.level") seen.push([value, shell[name]]);
      });
      seen.length = 0;

      source.setLevel(1);
      source.setLevel(2);

      expect(seen).toEqual([1, [1, 1], 2, [2, 2]]);
    });
  }

  it("presence flips before the event too: the first value of a not-yet-known property", () => {
    const source = new ArrivingSource();
    const shell = compose({ sources: { s: source } });
    expect("s.value" in shell).toBe(false);
    let seen: unknown;
    shell.addEventListener(eventOf(shell, "s.value"), () => {
      seen = { present: "s.value" in shell, value: shell["s.value"] };
    });

    source.arrive("first");

    expect(seen).toEqual({ present: true, value: "first" });
  });

  it("a new value of undefined is observed as undefined, with N still in shell", () => {
    const source = new ValueSource("something");
    const shell = compose({ sources: { s: source } });
    let seen: unknown;
    shell.addEventListener(eventOf(shell, "s.value"), () => {
      seen = { present: "s.value" in shell, value: shell["s.value"] };
    });

    source.dispatchEvent(new Event("value-source:changed"));

    expect(seen).toEqual({ present: true, value: undefined });
  });

  it("declarative element shell: the element's property already reads the new value in the handler", async () => {
    const { el, source } = await mountCounterShell();
    const seen: unknown[] = [];
    el.addEventListener(eventOf(el, "c.count"), () => seen.push(el["c.count"]));

    source.setCount(5);
    source.setCount(6);

    expect(seen).toEqual([5, 6]);
    el.remove();
  });
});

describe("C34: a non-T2 shell is exposed through @wc-bindable/remote by a remote-facing target whose declaration omits inputs / commands", () => {
  /** What a remote consumer is told about the producer's surface. */
  function expose(target: EventTarget) {
    const wire = createWire();
    const producerLogger = recordingLogger();
    const consumerLogger = recordingLogger();
    const producer = new RemoteShellProxy(target, wire.server, { logger: producerLogger });
    const targetDecl = getWcBindableDeclaration(target)!;
    const consumer = createRemoteCoreProxy(
      { protocol: "wc-bindable", version: 1, properties: targetDecl.properties.map((p) => ({ name: p.name, event: p.event })) },
      wire.client,
      { logger: consumerLogger },
    );
    const sync = wire.toClient.find((message) => message.type === "sync") as Extract<ServerMessage, { type: "sync" }>;
    return { wire, producer, consumer, sync, producerLogger, consumerLogger };
  }

  function expectObservationOnlyExposure(original: CompositeShell, projection: CompositeShell, source: Station): void {
    const originalDecl = getWcBindableDeclaration(original)!;
    const originalSurface = JSON.stringify(originalDecl);
    const projectionDecl = getWcBindableDeclaration(projection)!;

    // A distinct target on a generated, isolated constructor.
    expect(projection).not.toBe(original);
    expect(projection.constructor).not.toBe(original.constructor);
    // Its declaration keeps the properties and omits inputs / commands.
    expect(names(projectionDecl.properties)).toEqual(names(originalDecl.properties));
    expect(names(projectionDecl.inputs)).toEqual([]);
    expect(names(projectionDecl.commands)).toEqual([]);
    // Being reachable, it carries its own tier claim, describing its own surface.
    expect(claimOf(projection)).toEqual({
      protocol: "wc-bindable.composite",
      version: 1,
      localFacade: false,
      extension1: false,
      remoteCompatible: true,
    });

    const { wire, producer, consumer, sync, producerLogger, consumerLogger } = expose(projection);

    // The consumer is told of no input and no command: no set / invoke affordance.
    expect(sync.declarationFingerprint).toMatchObject({ inputs: [], commands: [] });
    expect([...sync.declarationFingerprint!.properties].sort()).toEqual([...names(originalDecl.properties)].sort());
    // Properties still sync…
    expect(sync.values).toEqual({ "st.level": 3, "st.phase": "idle", "st.note": "" });
    const remote = record(consumer);
    expect(remote.updates).toEqual([
      ["st.level", 3],
      ["st.phase", "idle"],
      ["st.note", ""],
    ]);
    // …and update normally, while the original keeps serving local consumers.
    const local = record(original);
    local.updates.length = 0;
    remote.updates.length = 0;
    source.setLevel(4);
    source.setState("busy", "n");
    const expected = [
      ["st.level", 4],
      ["st.phase", "busy"],
      ["st.note", "n"],
    ];
    expect(remote.updates).toEqual(expected);
    expect(local.updates).toEqual(expected);
    expect(producerLogger.warn).not.toHaveBeenCalled();
    expect(consumerLogger.warn).not.toHaveBeenCalled();

    // The names the original declares for local tooling are not drivable on the wire.
    wire.injectToServer({ type: "set", name: "st.target", value: "remote", id: "set-1" });
    wire.injectToServer({ type: "cmd", name: "st.stop", id: "cmd-1", args: [] });
    expect(wire.toClient.slice(-2).map((message) => message.type)).toEqual(["throw", "throw"]);
    expect(source.target).toBeNull();
    expect(source.stopCalls).toBe(0);

    // The original shell is untouched: same declaration object, inputs and
    // commands intact, and no green light for direct exposure.
    expect(getWcBindableDeclaration(original)).toBe(originalDecl);
    expect(JSON.stringify(originalDecl)).toBe(originalSurface);
    expect(names(originalDecl.inputs)).toEqual(["st.target"]);
    expect(names(originalDecl.commands)).toEqual(["st.start", "st.stop"]);
    expect(claimOf(original)!.remoteCompatible).not.toBe(true);

    producer.dispose();
    consumer.dispose();
  }

  it("a properties-only shell over the same sources is such a projection", () => {
    const source = new Station(3);
    const original = compose({ sources: { st: source }, localFacade: false });

    const projection = compose({
      sources: { st: source },
      expose: {
        properties: {
          "st.level": { source: "st", name: "level" },
          "st.phase": { source: "st", name: "phase" },
          "st.note": { source: "st", name: "note" },
        },
      },
      remoteCompatible: true,
    });

    expectObservationOnlyExposure(original, projection, source);
  });

  it("a wrapper composed over the original shell itself is one too", () => {
    const source = new Station(3);
    const original = compose({ sources: { st: source }, localFacade: false });

    const projection = compose({
      sources: { original },
      expose: {
        properties: Object.fromEntries(
          names(getWcBindableDeclaration(original)!.properties).map((name) => [name, { source: "original", name }]),
        ),
      },
      remoteCompatible: true,
    });

    expectObservationOnlyExposure(original, projection, source);
  });
});

describe("C35 (producer side): `remoteCompatible: true` sits only on an object that can be handed directly to RemoteShellProxy", () => {
  it("it is absent unless claimed: a shell without it says \"do not pass me directly\"", async () => {
    for (const tier of TIER_CASES) {
      const claim = claimOf(compose({ sources: { st: new Station() }, localFacade: tier.localFacade }))!;
      expect(claim.remoteCompatible === undefined || claim.remoteCompatible === false).toBe(true);
    }
    const { el } = await mountCounterShell();
    expect(claimOf(el)!.remoteCompatible === undefined || claimOf(el)!.remoteCompatible === false).toBe(true);
    el.remove();
  });

  it("a T2 shell that claims it is directly exposable: reserved-name clean, and its declared inputs / commands are driven over the wire", async () => {
    const source = new Station(3);
    const shell = compose({ sources: { st: source }, remoteCompatible: true });
    expect(claimOf(shell)).toMatchObject({ localFacade: true, remoteCompatible: true });
    const wire = createWire();
    const logger = recordingLogger();

    // The green light: RemoteShellProxy takes the object as it is.
    const producer = new RemoteShellProxy(shell, wire.server, { logger });
    const consumer = createRemoteCoreProxy(getWcBindableDeclaration(shell)!, wire.client, { logger });

    expect((consumer as unknown as AnyTarget)["st.level"]).toBe(3);
    await consumer.setWithAck("st.target", "remote");
    expect(source.target).toBe("remote");
    expect(await consumer.invoke("st.stop")).toBe("stopped");
    expect(source.stopCalls).toBe(1);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    producer.dispose();
    consumer.dispose();
  });

  it("an observation-only shell that claims it is directly exposable: nothing un-drivable is advertised", () => {
    const shell = compose({ sources: { v: new ValueSource(1) }, remoteCompatible: true });
    expect(claimOf(shell)).toMatchObject({ localFacade: false, remoteCompatible: true });
    const wire = createWire();

    const producer = new RemoteShellProxy(shell, wire.server, { logger: recordingLogger() });
    wire.injectToServer({ type: "sync" });

    const sync = wire.toClient[0] as Extract<ServerMessage, { type: "sync" }>;
    expect(sync.declarationFingerprint).toMatchObject({ properties: ["v.value"], inputs: [], commands: [] });
    expect(sync.values).toEqual({ "v.value": 1 });
    producer.dispose();
  });

  it("declarative element shell: a T2 element that claims it carries the flag on each connected instance", async () => {
    const { el } = await mountCounterShell({ remoteCompatible: true });
    expect(claimOf(el)).toMatchObject({ localFacade: true, remoteCompatible: true });
    el.remove();
  });

  // The forbidden case: not T2, yet names in the declaration that
  // RemoteShellProxy would read verbatim and could not drive. No object with
  // that claim comes into existence: the configuration is refused.
  describe("a non-T2 shell that declares inputs / commands never carries `remoteCompatible: true`", () => {
    const refusal = /remoteCompatible: true.*cannot be combined with.*localFacade: false/;

    it("headless: the configuration is refused at construction", () => {
      // Precondition: without the flag the same configuration is the non-T2
      // shell in question, and its declaration lists inputs.
      const t1 = compose({ sources: { st: new Station() }, localFacade: false });
      expect(claimOf(t1)!.localFacade).toBe(false);
      expect(names(getWcBindableDeclaration(t1)!.inputs).length).toBeGreaterThan(0);

      expect(() => compose({ sources: { st: new Station() }, localFacade: false, remoteCompatible: true })).toThrow(refusal);
    });

    it("declarative element shell: defineComposite() rejects, and the tag is not registered", async () => {
      const tagName = nextTag("refused-shell");

      await expect(defineComposite({
        tagName,
        sources: [{ id: "c", tag: "cft1-counter" }],
        localFacade: false,
        remoteCompatible: true,
        logger: silentLogger,
      })).rejects.toThrow(refusal);
      expect(customElements.get(tagName)).toBeUndefined();
    });

    it("class authoring: defineCompositeClass() and CompositeLitElement() hand out no class", async () => {
      const options = { sources: [{ id: "c", tag: "cft1-counter" }], localFacade: false, remoteCompatible: true, logger: silentLogger };

      await expect(defineCompositeClass(options)).rejects.toThrow(refusal);
      await expect(CompositeLitElement(options)).rejects.toThrow(refusal);
    });
  });
});

describe("C39 (T1 part): a markerless RemoteCoreProxy source can be observed without any override", () => {
  it("properties sync and update through the shell; construction needs no marker and no override", () => {
    const core = new Station(3, "idle", "");
    const wire = createWire();
    const logger = recordingLogger();
    const producer = new RemoteShellProxy(core, wire.server, { logger });
    const proxy = createRemoteCoreProxy(Station.wcBindable, wire.client, { logger });
    // Markerless: a current RemoteCoreProxy advertises no Extension-1 marker.
    expect((proxy as unknown as AnyTarget)[EXTENSION1_MARKER]).toBeUndefined();

    const shell = compose({ sources: { remote: proxy } });

    expect(names(getWcBindableDeclaration(shell)!.properties)).toEqual(["remote.level", "remote.phase", "remote.note"]);
    const { updates } = record(shell);
    expect(updates).toEqual([
      ["remote.level", 3],
      ["remote.phase", "idle"],
      ["remote.note", ""],
    ]);
    updates.length = 0;

    core.setLevel(4);
    core.setState("busy", "n");

    expect(updates).toEqual([
      ["remote.level", 4],
      ["remote.phase", "busy"],
      ["remote.note", "n"],
    ]);
    expect(shell["remote.level"]).toBe(4);
    producer.dispose();
    proxy.dispose();
  });
});

describe("C40 (conditional — remote compatibility is offered through `remoteCompatible: true`): a non-JsonValue property value is dropped at the wire boundary and the drop is reported", () => {
  class Emitter extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: "emitter:value" }],
      inputs: [{ name: "text" }],
      commands: [{ name: "run" }, { name: "give" }],
    };
    value: unknown;
    writes: unknown[] = [];
    runs: unknown[][] = [];
    constructor(initial: unknown) {
      super();
      this.value = initial;
    }
    set text(value: unknown) {
      this.writes.push(value);
    }
    get text(): unknown {
      return undefined;
    }
    emit(value: unknown): void {
      this.value = value;
      this.dispatchEvent(new CustomEvent("emitter:value", { detail: value }));
    }
    run(...args: unknown[]): string {
      this.runs.push(args);
      return "ran";
    }
    /** Returns something JSON cannot carry. */
    give(): unknown {
      return new Date(0);
    }
  }

  function setup(initial: unknown) {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const compositeLogger = recordingLogger();
    const remoteLogger = recordingLogger();
    const source = new Emitter(initial);
    const shell = createCompositeTarget({ sources: { s: source }, remoteCompatible: true, logger: compositeLogger });
    expect(claimOf(shell)).toMatchObject({ localFacade: true, remoteCompatible: true });
    const wire = createWire();
    const producer = new RemoteShellProxy(shell, wire.server, { logger: remoteLogger });
    const consumer = createRemoteCoreProxy(getWcBindableDeclaration(shell)!, wire.client, { logger: recordingLogger() });
    const compositeReports = () =>
      reportError.mock.calls.length + compositeLogger.error.mock.calls.length + compositeLogger.warn.mock.calls.length;
    return { source, shell, wire, producer, consumer, remoteLogger, compositeReports };
  }

  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const NON_JSON: [string, unknown][] = [
    ["a function", () => "f"],
    ["a symbol", Symbol("s")],
    ["a cyclic object", cyclic],
  ];

  for (const [label, value] of NON_JSON) {
    it(`update path, ${label}: no frame is sent, the remote layer reports it once, the composite does not report it again, local consumers get the real value`, () => {
      const { source, shell, wire, producer, consumer, remoteLogger, compositeReports } = setup(1);
      const local = record(shell);
      const remote = record(consumer);
      expect(remote.updates).toEqual([["s.value", 1]]);
      const framesBefore = wire.toClient.length;

      source.emit(value);

      // Dropped at the wire boundary: nothing was forwarded, in any shape.
      expect(wire.toClient.length).toBe(framesBefore);
      expect(remote.updates).toEqual([["s.value", 1]]);
      expect((consumer as unknown as AnyTarget)["s.value"]).toBe(1);
      // Reported, by the layer that dropped it, exactly once.
      expect(remoteLogger.warn).toHaveBeenCalledTimes(1);
      expect(String(remoteLogger.warn.mock.calls[0][0])).toContain("s.value");
      expect(remoteLogger.error).not.toHaveBeenCalled();
      expect(compositeReports()).toBe(0);
      // Local consumers of the same shell observe the real JS value.
      expect(local.updates).toHaveLength(2);
      expect(local.updates[1][1]).toBe(value);
      expect(shell["s.value"]).toBe(value);

      // The wire view recovers with the next serializable value.
      source.emit(2);
      expect(remote.updates).toEqual([
        ["s.value", 1],
        ["s.value", 2],
      ]);
      producer.dispose();
      consumer.dispose();
    });
  }

  it("initial-sync path: the value is left out of the snapshot (never sent as null or {}), and the omission is reported once", () => {
    const fn = () => "f";
    const { shell, wire, producer, consumer, remoteLogger, compositeReports } = setup(fn);

    const sync = wire.toClient.find((message) => message.type === "sync") as Extract<ServerMessage, { type: "sync" }>;
    expect("s.value" in sync.values).toBe(false);
    expect(sync.undefinedProperties ?? []).not.toContain("s.value");
    expect(sync.getterFailures).toEqual(["s.value"]);
    expect("s.value" in consumer).toBe(false);
    expect(record(consumer).updates).toEqual([]);
    expect(remoteLogger.warn).toHaveBeenCalledTimes(1);
    expect(String(remoteLogger.warn.mock.calls[0][0])).toContain("s.value");
    expect(compositeReports()).toBe(0);
    // Locally the real value is there.
    expect(record(shell).updates[0][1]).toBe(fn);
    producer.dispose();
    consumer.dispose();
  });

  it("inbound set.value / cmd.args that are not JsonValue are refused by the producer gate with WC_BINDABLE_INVALID_JSON_VALUE; the source is not touched", () => {
    const { source, wire, producer, consumer } = setup(1);

    wire.injectToServer({ type: "set", name: "s.text", id: "set-1", value: new Date(0) });
    wire.injectToServer({ type: "cmd", name: "s.run", id: "cmd-1", args: [() => "f"] });

    const replies = wire.toClient.slice(-2) as { type: string; id: string; error: { code?: string } }[];
    expect(replies.map((reply) => [reply.type, reply.id, reply.error.code])).toEqual([
      ["throw", "set-1", "WC_BINDABLE_INVALID_JSON_VALUE"],
      ["throw", "cmd-1", "WC_BINDABLE_INVALID_JSON_VALUE"],
    ]);
    expect(source.writes).toEqual([]);
    expect(source.runs).toEqual([]);

    // The same names with JsonValue payloads go through the facade.
    wire.injectToServer({ type: "set", name: "s.text", id: "set-2", value: "ok" });
    wire.injectToServer({ type: "cmd", name: "s.run", id: "cmd-2", args: ["a", 1] });
    expect(source.writes).toEqual(["ok"]);
    expect(source.runs).toEqual([["a", 1]]);
    producer.dispose();
    consumer.dispose();
  });

  it("a command return value that is not a JsonValue reaches the remote caller as WC_BINDABLE_INVALID_RETURN_VALUE", async () => {
    const { producer, consumer } = setup(1);

    await expect(consumer.invoke("s.give")).rejects.toMatchObject({ code: "WC_BINDABLE_INVALID_RETURN_VALUE" });
    await expect(consumer.invoke("s.run", "a")).resolves.toBe("ran");
    producer.dispose();
    consumer.dispose();
  });
});

describe("C43: the tier-claim symbol resolves as an own property, every read yields the same logical claim, and the claim is read-only", () => {
  const snapshot = (target: object) => JSON.stringify(claimOf(target));

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: an own property, stable over the shell's whole lifetime`, () => {
      const source = new Station();
      const shell = compose({ sources: { st: source }, localFacade: tier.localFacade });

      // Own, not inherited.
      expect(Object.prototype.hasOwnProperty.call(shell, TIERS)).toBe(true);
      expect(Object.getOwnPropertyDescriptor(shell, TIERS)).toBeDefined();
      expect(TIERS in Object.getPrototypeOf(shell)).toBe(false);

      const first = snapshot(shell);
      expect(JSON.parse(first)).toMatchObject({ localFacade: tier.localFacade });
      const { unbind } = record(shell);
      source.setLevel(1);
      expect(snapshot(shell)).toBe(first);
      unbind();
      shell.dispose();
      expect(snapshot(shell)).toBe(first);
    });
  }

  it("one consumer cannot change what the next one reads: the handed-out object is not a shared mutable one", () => {
    const shell = compose({ sources: { st: new Station() }, localFacade: false });
    const before = snapshot(shell);
    const handedOut = claimOf(shell) as unknown as Record<string, unknown>;

    for (const mutate of [
      () => {
        handedOut.localFacade = true;
      },
      () => {
        handedOut.extension1 = true;
      },
      () => {
        handedOut.version = 99;
      },
      () => {
        handedOut.remoteCompatible = true;
      },
      () => {
        delete handedOut.protocol;
      },
    ]) {
      try {
        mutate();
      } catch {
        // A TypeError from a frozen object is the expected refusal.
      }
    }

    expect(snapshot(shell)).toBe(before);
  });

  it("the claim is per instance: two shells of this implementation disagree where their configurations do", () => {
    const t1 = compose({ sources: { st: new Station() }, localFacade: false });
    const t2 = compose({ sources: { st: new Station() }, localFacade: true });

    expect(claimOf(t1)!.localFacade).toBe(false);
    expect(claimOf(t2)!.localFacade).toBe(true);
  });

  it("the handed-out object is frozen (SHOULD — informational)", async () => {
    expect(Object.isFrozen(claimOf(compose({ sources: { st: new Station() } })))).toBe(true);
    const { el } = await mountCounterShell();
    expect(Object.isFrozen(claimOf(el))).toBe(true);
    el.remove();
  });

  it("declarative element shell: from its first connection on, an own property that stays the same across disconnect, reconnect and dispose()", async () => {
    const { el, source } = await mountCounterShell();

    expect(Object.prototype.hasOwnProperty.call(el, TIERS)).toBe(true);
    expect(TIERS in Object.getPrototypeOf(el)).toBe(false);
    const first = snapshot(el);
    source.setCount(1);
    el.remove();
    expect(snapshot(el)).toBe(first);
    document.body.appendChild(el);
    expect(snapshot(el)).toBe(first);
    el.dispose();
    expect(snapshot(el)).toBe(first);
    el.remove();
  });

  it("C43 (declarative element shell): a read before the element's first connection and a read after it yield the same logical claim", async () => {
    const { el: other, tagName } = await mountCounterShell();
    other.remove();
    const el = document.createElement(tagName) as ShellElement;
    const before = snapshot(el);
    const objectBefore = claimOf(el);
    expect(Object.prototype.hasOwnProperty.call(el, TIERS)).toBe(true);
    document.body.appendChild(el);
    const after = snapshot(el);
    el.remove();

    expect(after).toBeDefined();
    expect(before).toBe(after);
    // The same frozen object, on a property nothing can redefine.
    expect(claimOf(el)).toBe(objectBefore);
    expect(Object.isFrozen(objectBefore)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(el, TIERS)).toMatchObject({ writable: false, configurable: false, enumerable: false });
  });
});

describe("C45: a source event firing reentrantly from inside a shell-event listener is processed immediately and nested", () => {
  it("the nested cycle runs to completion before the outer cycle's remaining listeners resume, and sees the outer cycle's committed values", () => {
    const pair = new PairSource("x0", "y0");
    const other = new ValueSource("v0");
    const shell = compose({ sources: { p: pair, o: other } });
    const read = () => ({ x: shell["p.x"], y: shell["p.y"], v: shell["o.value"] });
    const log: [string, unknown?][] = [];

    shell.addEventListener(eventOf(shell, "p.x"), () => {
      log.push(["x: first listener, start"]);
      other.emit("v1"); // a source event fired from inside a shell-event listener
      log.push(["x: first listener, end"]);
    });
    shell.addEventListener(eventOf(shell, "o.value"), () => log.push(["v", read()]));
    shell.addEventListener(eventOf(shell, "p.x"), () => log.push(["x: second listener", read()]));
    shell.addEventListener(eventOf(shell, "p.y"), () => log.push(["y", read()]));

    pair.emit("x1", "y1");

    const everythingCommitted = { x: "x1", y: "y1", v: "v1" };
    expect(log).toEqual([
      ["x: first listener, start"],
      // Nested, not queued — and it already sees y1, which the outer cycle
      // committed but has not dispatched yet.
      ["v", everythingCommitted],
      ["x: first listener, end"],
      // The outer cycle resumes and observes what the nested cycle committed.
      ["x: second listener", everythingCommitted],
      ["y", everythingCommitted],
    ]);
  });

  it("re-entering the same source: the nested cycle completes first, the outer cycle still dispatches the rest, and the cache is never rolled back", () => {
    const pair = new PairSource("x0", "y0");
    const shell = compose({ sources: { p: pair } });
    const seen: [string, unknown, unknown][] = [];
    let reentered = false;

    shell.addEventListener(eventOf(shell, "p.x"), () => {
      if (reentered) return;
      reentered = true;
      pair.emit("x2", "y2");
    });
    shell.addEventListener(eventOf(shell, "p.x"), () => seen.push(["x", shell["p.x"], shell["p.y"]]));
    shell.addEventListener(eventOf(shell, "p.y"), () => seen.push(["y", shell["p.x"], shell["p.y"]]));

    pair.emit("x1", "y1");

    expect(seen).toEqual([
      // The nested cycle, whole.
      ["x", "x2", "y2"],
      ["y", "x2", "y2"],
      // The outer cycle resumes: its remaining listener, then its second
      // property. Both read the nested cycle's values — nothing reverted.
      ["x", "x2", "y2"],
      ["y", "x2", "y2"],
    ]);
    expect(shell["p.x"]).toBe("x2");
    expect(shell["p.y"]).toBe("y2");
  });
});

describe("C46 (T1 base set): a composed name that would shadow the shell's fixed API is rejected at construction", () => {
  // The discovery + bind-target surface of every shell. This shell is a
  // dispatchable event source, so `dispatchEvent` is part of it.
  const BASE_SET = ["constructor", "addEventListener", "removeEventListener", "dispatchEvent"];
  const POLLUTION = ["__proto__", "prototype"];
  const KINDS = ["properties", "inputs", "commands"] as const;
  const MEMBER = { properties: "level", inputs: "target", commands: "stop" } as const;
  const exposing = (kind: (typeof KINDS)[number], name: string): ExposeMap => ({
    [kind]: { [name]: { source: "st", name: MEMBER[kind] } },
  });

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: constructor / addEventListener / removeEventListener / dispatchEvent are rejected as a property, an input or a command name`, () => {
      for (const kind of KINDS) {
        // Control: the same configuration under a harmless name is accepted,
        // so each rejection below is about the name.
        const accepted = compose({ sources: { st: new Station() }, expose: exposing(kind, "harmless"), localFacade: tier.localFacade });
        expect(names(getWcBindableDeclaration(accepted)![kind])).toEqual(["harmless"]);

        for (const name of BASE_SET) {
          expect(
            () => compose({ sources: { st: new Station() }, expose: exposing(kind, name), localFacade: tier.localFacade }),
            `${kind}: ${name}`,
          ).toThrow();
        }
      }
    });

    it(`headless ${tier.label}: __proto__ / prototype are rejected on a remote-compatible shell (MUST)`, () => {
      for (const kind of KINDS) {
        for (const name of POLLUTION) {
          expect(
            () =>
              compose({
                sources: { st: new Station() },
                expose: exposing(kind, name),
                localFacade: tier.localFacade,
                remoteCompatible: true,
              }),
            `${kind}: ${name}`,
          ).toThrow();
        }
      }
    });
  }

  it("__proto__ / prototype are rejected on a local-only shell as well (SHOULD — informational)", () => {
    for (const kind of KINDS) {
      for (const name of POLLUTION) {
        expect(() => compose({ sources: { st: new Station() }, expose: exposing(kind, name) }), `${kind}: ${name}`).toThrow();
      }
    }
  });

  it("the rejection is exact: a name that merely resembles a fixed member is exposed, and the shell stays discoverable and bindable", () => {
    const source = new Station(1);
    const shell = compose({
      sources: { st: source },
      expose: {
        properties: {
          "constructor.level": { source: "st", name: "level" },
          addEventListeners: { source: "st", name: "phase" },
        },
      },
    });

    expect(isWcBindable(shell)).toBe(true);
    expect(record(shell).updates).toEqual([
      ["constructor.level", 1],
      ["addEventListeners", "idle"],
    ]);
  });

  it("declarative element shell: the same names are rejected, and no element is registered", async () => {
    const define = (tagName: string, name: string) =>
      defineComposite({
        tagName,
        sources: [{ id: "c", tag: "cft1-counter" }],
        expose: { properties: { [name]: { source: "c", name: "count" } } },
        remoteCompatible: true,
        logger: silentLogger,
      });
    // Control: a harmless name is registered.
    const accepted = await define(nextTag("fixed-api"), "harmless");
    expect(names(accepted.wcBindable.properties)).toEqual(["harmless"]);

    for (const name of [...BASE_SET, ...POLLUTION]) {
      const tagName = nextTag("fixed-api");
      await expect(define(tagName, name), name).rejects.toThrow();
      expect(customElements.get(tagName)).toBeUndefined();
    }
  });
});

describe("C48: alias-transparent fan-out — one source-event occurrence reached through several aliases / source ids is one three-phase cycle", () => {
  it("one source under two source ids: a listener on a.x reading shell[\"b.y\"] observes b.y's committed value", () => {
    const source = new PairSource("x0", "y0");
    const shell = compose({
      sources: { a: source, b: source },
      expose: {
        properties: {
          "a.x": { source: "a", name: "x" },
          "b.y": { source: "b", name: "y" },
        },
      },
    });
    let seen: unknown;
    shell.addEventListener(eventOf(shell, "a.x"), () => {
      seen = { y: shell["b.y"], present: "b.y" in shell };
    });
    const { updates } = record(shell);
    updates.length = 0;

    source.emit("x1", "y1");

    expect(seen).toEqual({ y: "y1", present: true });
    expect(updates).toEqual([
      ["a.x", "x1"],
      ["b.y", "y1"],
    ]);
  });

  it("the whole alias set shares one extract → commit → dispatch: every getter sees the pre-event state, every listener the committed state", () => {
    let shell: CompositeShell | undefined;
    const ALL = ["a.x", "a.y", "b.x", "b.y"];
    const readAll = () => ALL.map((name) => shell![name]);
    const duringExtract: unknown[][] = [];
    class Shared extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
          {
            name: "x",
            event: "shared:state",
            getter: (e) => {
              if (shell) duringExtract.push(readAll());
              return (e as CustomEvent).detail.x;
            },
          },
          {
            name: "y",
            event: "shared:state",
            getter: (e) => {
              if (shell) duringExtract.push(readAll());
              return (e as CustomEvent).detail.y;
            },
          },
        ],
      };
      x: unknown = "x0";
      y: unknown = "y0";
    }
    const source = new Shared();
    shell = compose({ sources: { a: source, b: source } });
    const emit = (x: unknown, y: unknown) =>
      source.dispatchEvent(new CustomEvent("shared:state", { detail: { x, y } }));
    emit("x1", "y1");
    duringExtract.length = 0;
    const duringDispatch: [string, unknown[]][] = [];
    for (const name of ALL) {
      shell.addEventListener(eventOf(shell, name), () => duringDispatch.push([name, readAll()]));
    }

    emit("x2", "y2");

    const before = ["x1", "y1", "x1", "y1"];
    const after = ["x2", "y2", "x2", "y2"];
    // Every getter evaluation, under either alias, saw the pre-event state.
    expect(duringExtract.length).toBeGreaterThan(0);
    for (const state of duringExtract) expect(state).toEqual(before);
    // One event per composed property, in declaration order, each after the shared commit.
    expect(duringDispatch).toEqual(ALL.map((name) => [name, after]));
  });

  it("two composed names aliasing one source member are both committed before either is dispatched", () => {
    const source = new ValueSource("v0");
    const shell = compose({
      sources: { s: source },
      expose: {
        properties: {
          first: { source: "s", name: "value" },
          second: { source: "s", name: "value" },
        },
      },
    });
    const seen: unknown[] = [];
    shell.addEventListener(eventOf(shell, "first"), () => seen.push(["first", shell.first, shell.second]));
    shell.addEventListener(eventOf(shell, "second"), () => seen.push(["second", shell.first, shell.second]));

    source.emit("v1");

    expect(seen).toEqual([
      ["first", "v1", "v1"],
      ["second", "v1", "v1"],
    ]);
  });

  // (b): the alias rule is about one shell and its own sources. An outer shell
  // sees the intermediate shells' events, one occurrence each (§ 6).
  it("(b) a diamond through two intermediate shells: one cycle per path at the outer shell, in the order the intermediate shells subscribed", () => {
    const source = new PairSource("x0", "y0");
    const a = compose({ sources: { s: source }, expose: { properties: { x: { source: "s", name: "x" } } } });
    const b = compose({ sources: { s: source }, expose: { properties: { y: { source: "s", name: "y" } } } });
    const outer = compose({ sources: { a, b } });
    const seen: unknown[] = [];
    outer.addEventListener(eventOf(outer, "a.x"), () => seen.push(["a.x", outer["a.x"], outer["b.y"]]));
    outer.addEventListener(eventOf(outer, "b.y"), () => seen.push(["b.y", outer["a.x"], outer["b.y"]]));
    source.emit("x1", "y1"); // from now on the outer shell holds a committed b.y
    seen.length = 0;

    source.emit("x2", "y2");

    // Two cycles, inside the source's dispatchEvent: a.x first, without b.y's
    // new value; then b.y. a.x was not held back to be merged with b.y.
    expect(seen).toEqual([
      ["a.x", "x2", "y1"],
      ["b.y", "x2", "y2"],
    ]);
    expect([outer["a.x"], outer["b.y"]]).toEqual(["x2", "y2"]);
  });

  it("(b) a chain: two properties of one source event reach the outer shell as two occurrences", () => {
    const source = new PairSource("x0", "y0");
    const inner = compose({ sources: { s: source } });
    const outer = compose({ sources: { a: inner } });
    const seen: unknown[] = [];
    outer.addEventListener(eventOf(outer, "a.s.x"), () => seen.push(["a.s.x", outer["a.s.x"], outer["a.s.y"], inner["s.y"]]));
    source.emit("x1", "y1");
    seen.length = 0;

    source.emit("x2", "y2");

    // The inner shell committed both before dispatching either; the outer
    // shell commits a.s.y in the cycle of its own occurrence.
    expect(seen).toEqual([["a.s.x", "x2", "y1", "y2"]]);
    expect(outer["a.s.y"]).toBe("y2");
  });
});

describe("C49: source subscription ownership belongs to the shell, not to downstream bind(shell, …) consumers", () => {
  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: consumers coming and going neither install nor remove a source listener`, () => {
      const source = new Station();
      const log = trackListeners(source);
      const shell = compose({ sources: { st: source }, localFacade: tier.localFacade });
      // The shell subscribed on its own, before any consumer existed.
      const installed = [...log.live];
      expect(installed.length).toBeGreaterThan(0);
      const adds = log.adds;

      const first = record(shell);
      const second = record(shell);
      expect(log.adds).toBe(adds);
      first.unbind();
      second.unbind();

      // With no consumer left the shell still holds its source listeners.
      expect(log.removes).toBe(0);
      expect(log.live).toEqual(installed);
    });
  }

  it("a shell with no consumer keeps tracking its sources, and a later consumer observes that tracked state", () => {
    // The source has no readable `value` member: its value exists only in
    // the events it fired. A subscription started by the late consumer
    // would have nothing to deliver.
    class EventOnly extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "value", event: "event-only:value" }],
      };
    }
    const eventOnly = new EventOnly();
    const shell = compose({ sources: { s: eventOnly } });
    const early = record(shell);
    early.unbind();
    expect(early.updates).toEqual([]);

    // Nobody is bound while these happen.
    eventOnly.dispatchEvent(new CustomEvent("event-only:value", { detail: "missed-by-consumers-1" }));
    eventOnly.dispatchEvent(new CustomEvent("event-only:value", { detail: "tracked-by-the-shell" }));

    expect("value" in eventOnly).toBe(false);
    expect("s.value" in shell).toBe(true);
    expect(shell["s.value"]).toBe("tracked-by-the-shell");
    const late = record(shell);
    expect(late.updates).toEqual([["s.value", "tracked-by-the-shell"]]);
    // The unbound early consumer got none of it.
    expect(early.updates).toEqual([]);
  });

  it("declarative element shell: bind / unbind on the element does not touch the source element's listeners", async () => {
    const { el, source } = await mountCounterShell();
    const installed = source.countListeners;
    expect(installed).toBeGreaterThan(0);

    const consumer = record(el);
    expect(source.countListeners).toBe(installed);
    consumer.unbind();
    expect(source.countListeners).toBe(installed);

    source.setCount(8);
    expect(record(el).updates).toEqual([["c.count", 8]]);
    el.remove();
  });
});

describe("C52: the synthesized declaration carries no `attribute` hint on a composed input the shell does not map itself", () => {
  class Dialog extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [],
      inputs: [{ name: "open", attribute: "open" }, { name: "label", attribute: "aria-label" }, { name: "plain" }],
    };
    open: unknown = false;
    label: unknown = "";
    plain: unknown = null;
  }

  for (const tier of TIER_CASES) {
    it(`headless ${tier.label}: a source input declared { name: "open", attribute: "open" } appears in the shell's inputs without \`attribute\``, () => {
      const shell = compose({ sources: { d: new Dialog() }, localFacade: tier.localFacade });
      const inputs = getWcBindableDeclaration(shell)!.inputs!;

      expect(names(inputs)).toEqual(["d.open", "d.label", "d.plain"]);
      for (const input of inputs) expect("attribute" in input, input.name).toBe(false);
    });
  }

  it("an explicitly named composed input carries none either", () => {
    const shell = compose({
      sources: { d: new Dialog() },
      expose: { inputs: { open: { source: "d", name: "open" } } },
    });
    const inputs = getWcBindableDeclaration(shell)!.inputs!;

    expect(inputs).toHaveLength(1);
    expect(inputs[0].name).toBe("open");
    expect("attribute" in inputs[0]).toBe(false);
  });

  it("declarative element shell: the element maps no attribute of its own to a composed input, and declares none", async () => {
    const { Ctor, el, source } = await mountCounterShell();
    // The source input is declared { name: "step", attribute: "step" }.
    expect(CounterElement.wcBindable.inputs[0]).toEqual({ name: "step", attribute: "step" });

    const inputs = Ctor.wcBindable.inputs!;
    expect(names(inputs)).toEqual(["c.step"]);
    expect("attribute" in inputs[0]).toBe(false);
    // The shell element really has no such mapping: writing the source's
    // attribute name on the shell reaches no input.
    el.setAttribute("step", "9");
    expect(source.step).toBe(1);
    el.remove();
  });
});

describe("C54: a source command's `requires` hint is rewritten, never copied — through the public entry points", () => {
  class Socket extends EventTarget {
    static wcBindable: WcBindableDeclaration = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "connected", event: "socket:connected" }],
      inputs: [{ name: "url" }],
      commands: [
        { name: "connect", requires: ["url"] },
        { name: "send", requires: ["connected", "url"] },
        { name: "close" },
      ],
    };
    connected = false;
    url = "";
    connect(): void {}
    send(): void {}
    close(): void {}
  }
  const requiresOf = (target: unknown) =>
    Object.fromEntries((getWcBindableDeclaration(target)!.commands ?? []).map((c) => [c.name, c.requires]));

  it("createCompositeTarget: each name becomes the composed name of the same source member; no source-member name survives as such", () => {
    const shell = compose({ sources: { a: new Socket(), b: new Socket() } });

    expect(requiresOf(shell)).toEqual({
      "a.connect": ["a.url"],
      "a.send": ["a.connected", "a.url"],
      "a.close": undefined,
      "b.connect": ["b.url"],
      "b.send": ["b.connected", "b.url"],
      "b.close": undefined,
    });
    for (const command of getWcBindableDeclaration(shell)!.commands!) {
      if (command.name.endsWith(".close")) expect("requires" in command).toBe(false);
    }
  });

  it("a source-member name appears only where it is also the composed name of that very member", () => {
    const shell = compose({
      sources: { a: new Socket(), b: new Socket() },
      expose: {
        // `connected` is a's member under its own name; `url` is b's member.
        properties: { connected: { source: "a", name: "connected" } },
        inputs: { url: { source: "b", name: "url" } },
        commands: {
          sendA: { source: "a", name: "send" },
          sendB: { source: "b", name: "send" },
          connectA: { source: "a", name: "connect" },
        },
      },
    });

    expect(requiresOf(shell)).toEqual({
      // a.send requires a.connected (exposed as `connected`) and a.url (not exposed).
      sendA: ["connected"],
      // b.send requires b.connected (not exposed) and b.url (exposed as `url`):
      // a's `connected` is never substituted for b's.
      sendB: ["url"],
      // a.connect requires a.url, which is not exposed; b's `url` is not a
      // stand-in, so the hint is left with no names and is omitted.
      connectA: undefined,
    });
  });

  it("the property is preferred over the input when the shell exposes a member both ways; a declarative element class gets the same rewrite", async () => {
    class GateElement extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [{ name: "ready", event: "cft1-gate:ready" }],
        inputs: [{ name: "ready" }, { name: "key" }],
        commands: [{ name: "open", requires: ["ready", "key"] }],
      };
      ready = false;
      key = "";
      open(): void {}
    }
    customElements.define("cft1-gate", GateElement);
    const Ctor = await defineComposite({
      tagName: nextTag("gate-shell"),
      sources: [{ id: "g", tag: "cft1-gate" }],
      localFacade: false,
      expose: {
        properties: { isReady: { source: "g", name: "ready" } },
        inputs: { forceReady: { source: "g", name: "ready" }, key: { source: "g", name: "key" } },
        commands: { open: { source: "g", name: "open" } },
      },
      logger: silentLogger,
    });

    expect(Ctor.wcBindable.commands).toEqual([{ name: "open", requires: ["isReady", "key"] }]);
  });
});

describe("C55: a source accessor that throws is not swallowed", () => {
  const throwingDeclaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "ok", event: "throwing:ok" },
      { name: "value", event: "throwing:value" },
    ],
  };

  /** `ok` reads normally; reading `value` throws. Counts the listeners it carries. */
  class ThrowingSource extends EventTarget {
    static wcBindable = throwingDeclaration;
    ok = "fine";
    listeners = 0;
    get value(): unknown {
      throw new Error("accessor boom");
    }
    override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
      this.listeners++;
      super.addEventListener(...args);
    }
    override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
      this.listeners--;
      super.removeEventListener(...args);
    }
  }

  /** What bind() delivered, and the error it threw. */
  function bindAndCatch(target: unknown): { updates: Updates; error: unknown } {
    const updates: Updates = [];
    let error: unknown;
    try {
      bind(target, (name, value) => updates.push([name, value]));
    } catch (thrown) {
      error = thrown;
    }
    return { updates, error };
  }

  it("headless: shell[N] throws the source's error, and bind(shell) does what bind(source) does", () => {
    const source = new ThrowingSource();
    const shell = compose({ sources: { s: source } });

    expect(() => shell["s.value"]).toThrow("accessor boom");

    const onSource = bindAndCatch(source);
    const onShell = bindAndCatch(shell);
    // The source's own bind: `ok` delivered, then the throw.
    expect(onSource.updates).toEqual([["ok", "fine"]]);
    expect((onSource.error as Error).message).toBe("accessor boom");
    // The shell's bind: the same, under the composed names. Nothing for s.value.
    expect(onShell.updates).toEqual([["s.ok", "fine"]]);
    expect((onShell.error as Error).message).toBe("accessor boom");
  });

  it("headless: the failed bind removed its own listeners; the shell kept its source listeners and commits the next event", () => {
    const source = new ThrowingSource();
    const shell = compose({ sources: { s: source } });
    const listenersBefore = source.listeners;
    const failed = bindAndCatch(shell);
    expect(failed.error).toBeInstanceOf(Error);
    failed.updates.length = 0;
    const seen: unknown[] = [];
    shell.addEventListener(eventOf(shell, "s.value"), () => seen.push(shell["s.value"]));

    source.dispatchEvent(new CustomEvent("throwing:value", { detail: "arrived" }));

    expect(source.listeners).toBe(listenersBefore);
    expect(seen).toEqual(["arrived"]);
    expect(shell["s.value"]).toBe("arrived");
    // Nothing reached the failed bind's callback: its listeners are gone.
    expect(failed.updates).toEqual([]);
  });

  it("element shell: bind(element) throws the source's error after delivering what precedes it", async () => {
    const sourceTag = nextTag("throwing-source");
    customElements.define(sourceTag, class extends HTMLElement {
      static wcBindable = throwingDeclaration;
      ok = "fine";
      get value(): unknown {
        throw new Error("accessor boom");
      }
    });
    const tagName = nextTag("throwing-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: sourceTag }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);

    const { updates, error } = bindAndCatch(el);

    expect(updates).toEqual([["s.ok", "fine"]]);
    expect((error as Error).message).toBe("accessor boom");
    el.remove();
  });

  it("Lit element shell: its own setup reads the sources, so the throw is a setup failure and the source listeners go before it leaves", async () => {
    const counts = { live: 0 };
    const sourceTag = nextTag("throwing-lit-source");
    customElements.define(sourceTag, class extends HTMLElement {
      static wcBindable = throwingDeclaration;
      ok = "fine";
      get value(): unknown {
        throw new Error("accessor boom");
      }
      override addEventListener(...args: Parameters<HTMLElement["addEventListener"]>): void {
        counts.live++;
        super.addEventListener(...args);
      }
      override removeEventListener(...args: Parameters<HTMLElement["removeEventListener"]>): void {
        counts.live--;
        super.removeEventListener(...args);
      }
    });
    const litTag = nextTag("throwing-lit-shell");
    customElements.define(litTag, class extends (await CompositeLitElement({ sources: [{ id: "s", tag: sourceTag }], logger: silentLogger })) {});
    const el = document.createElement(litTag) as ShellElement & { connectedCallback(): void };

    // Called directly: a browser reports an exception thrown by a custom
    // element reaction instead of handing it to appendChild's caller.
    expect(() => el.connectedCallback()).toThrow("accessor boom");

    expect(counts.live).toBe(0);
  });
});
