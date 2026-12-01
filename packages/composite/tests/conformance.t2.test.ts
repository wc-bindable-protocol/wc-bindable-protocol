/**
 * Conformance tests for the Composition profile — the vectors that apply to
 * a shell claiming the local facade (tier T2: `shell[N] = v`, `shell[N](...)`).
 *
 * Vectors: CONFORMANCE.md § Extension 4 — Composition vectors (C1–C54).
 * Authority: SPEC-extensions.md § Extension 4 — Composition (§ 4, § 8, § 9,
 * § 12, § Profile tiers, § Remote interop) and § Applier profile (A2, A3): a
 * T2 shell is a relaying applier.
 *
 * `@wc-bindable/composite` claims T2 when the local facade is on —
 * `localFacade: true`, or by default whenever an input or a command is
 * exposed. The T1 vectors are in `conformance.t1.test.ts`, which also lists
 * the vectors that do not apply to this package.
 *
 * A `describe` title carries the id of the vector its tests implement; for a
 * vector that spans tiers it says which part. The T3 parts of C16 and C46 are
 * not tested: this package never claims T3.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getWcBindableDeclaration, type WcBindableDeclaration } from "@wc-bindable/core";
import {
  createRemoteCoreProxy,
  RemoteShellProxy,
  type ClientMessage,
  type ClientTransport,
  type ServerMessage,
  type ServerTransport,
} from "@wc-bindable/remote";
import {
  createCompositeTarget,
  defineComposite,
  silentLogger,
  type CompositeShell,
  type CreateCompositeTargetConfig,
  type ExposeMap,
} from "../src/index.js";

// ───────────────────────────────────────────────────────────── helpers

const TIERS = Symbol.for("wc-bindable.composite.tiers");

type AnyTarget = Record<string | symbol, unknown>;
type Callable = (...args: unknown[]) => unknown;

const localFacadeOf = (target: object): unknown =>
  ((target as Record<symbol, unknown>)[TIERS] as { localFacade?: unknown } | undefined)?.localFacade;

const names = (list: readonly { name: string }[] | undefined): string[] => (list ?? []).map((entry) => entry.name);

/** createCompositeTarget with a quiet logger. */
function compose(config: CreateCompositeTargetConfig): CompositeShell {
  return createCompositeTarget({ logger: silentLogger, ...config });
}

/** The composed command member, as a function. */
const command = (shell: object, name: string): Callable => (shell as AnyTarget)[name] as Callable;

const assign = (shell: object, name: string, value: unknown): void => {
  (shell as AnyTarget)[name] = value;
};

/** Run `fn` and return what it threw synchronously, or `nothingThrown`. */
const nothingThrown = Symbol("nothing thrown");
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return nothingThrown;
}

function recordingLogger() {
  return { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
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
  return { client, server, toServer, toClient };
}

// ───────────────────────────────────────────────────────────── sources

interface Call {
  name: string;
  self: unknown;
  args: unknown[];
}

/**
 * A plain local source that records every input assignment and every command
 * call, and can be told what its setter / commands should throw.
 */
class Panel extends EventTarget {
  static wcBindable: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "state", event: "panel:state" }],
    inputs: [{ name: "text" }, { name: "limit" }],
    commands: [
      { name: "run" },
      { name: "load", async: true },
      { name: "explode" },
      { name: "refuse", async: true },
      { name: "promiseWithoutHint" },
    ],
  };

  state: unknown = "idle";
  /** Every setter call, in order: [input name, value]. */
  writes: [string, unknown][] = [];
  calls: Call[] = [];
  /** When set, the `text` setter throws it. */
  setterFailure: unknown = nothingThrown;
  /** What `explode` throws and `refuse` rejects with. */
  failure: unknown = new Error("panel failure");
  /** The promise `load` returns. */
  loading: Promise<unknown> = Promise.resolve("loaded");
  #text: unknown = "initial text";
  #limit: unknown = 0;

  get text(): unknown {
    return this.#text;
  }
  set text(value: unknown) {
    if (this.setterFailure !== nothingThrown) throw this.setterFailure;
    this.writes.push(["text", value]);
    this.#text = value;
  }

  get limit(): unknown {
    return this.#limit;
  }
  set limit(value: unknown) {
    this.writes.push(["limit", value]);
    this.#limit = value;
  }

  // Declared with two parameters: the arity must not shape what arrives.
  run(_first?: unknown, _second?: unknown): string {
    const args = Array.from(arguments);
    this.calls.push({ name: "run", self: this, args });
    return `ran:${args.length}`;
  }

  load(...args: unknown[]): Promise<unknown> {
    this.calls.push({ name: "load", self: this, args });
    return this.loading;
  }

  explode(...args: unknown[]): never {
    this.calls.push({ name: "explode", self: this, args });
    throw this.failure;
  }

  refuse(...args: unknown[]): Promise<never> {
    this.calls.push({ name: "refuse", self: this, args });
    return Promise.reject(this.failure);
  }

  promiseWithoutHint(): Promise<string> {
    return Promise.resolve("no hint");
  }
}

/** The same shape as a source custom element (for the declarative shells). */
class PanelElement extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1,
    properties: [{ name: "state", event: "cft2-panel:state" }],
    inputs: [{ name: "text" }],
    commands: [{ name: "run" }, { name: "load", async: true }, { name: "explode" }, { name: "refuse", async: true }],
  };

  state: unknown = "idle";
  writes: unknown[] = [];
  calls: Call[] = [];
  setterFailure: unknown = nothingThrown;
  failure: unknown = new Error("panel element failure");
  loading: Promise<unknown> = Promise.resolve("loaded");

  get text(): unknown {
    return undefined;
  }
  set text(value: unknown) {
    if (this.setterFailure !== nothingThrown) throw this.setterFailure;
    this.writes.push(value);
  }

  run(_first?: unknown, _second?: unknown): string {
    const args = Array.from(arguments);
    this.calls.push({ name: "run", self: this, args });
    return `ran:${args.length}`;
  }

  load(...args: unknown[]): Promise<unknown> {
    this.calls.push({ name: "load", self: this, args });
    return this.loading;
  }

  explode(...args: unknown[]): never {
    this.calls.push({ name: "explode", self: this, args });
    throw this.failure;
  }

  refuse(...args: unknown[]): Promise<never> {
    this.calls.push({ name: "refuse", self: this, args });
    return Promise.reject(this.failure);
  }
}

beforeAll(() => {
  customElements.define("cft2-panel", PanelElement);
});

let tagSequence = 0;
const nextTag = (stem: string): string => `cft2-${stem}-${++tagSequence}`;

type ShellElement = HTMLElement & AnyTarget & { dispose(): void };

/** Define a composite element over `cft2-panel` (id `p`) and connect one instance. */
async function mountPanelShell(options: { localFacade?: boolean; remoteCompatible?: boolean; expose?: ExposeMap } = {}) {
  const tagName = nextTag("shell");
  const Ctor = await defineComposite({
    tagName,
    sources: [{ id: "p", tag: "cft2-panel" }],
    logger: silentLogger,
    ...options,
  });
  const el = document.createElement(tagName) as ShellElement;
  document.body.appendChild(el);
  const source = el.shadowRoot!.querySelector("cft2-panel") as PanelElement;
  return { Ctor, el, tagName, source };
}

// ═════════════════════════════════════════════════════════════ vectors

describe("C6: input assignment on the shell delegates to the correct source property", () => {
  it("headless shell: shell[N] = v assigns the mapped input of the mapped source — once, with the same value, before the assignment completes", () => {
    const a = new Panel();
    const b = new Panel();
    const shell = compose({ sources: { a, b } });
    expect(localFacadeOf(shell)).toBe(true);
    const value = { payload: [1, 2] };

    assign(shell, "a.text", value);

    expect(a.writes).toHaveLength(1);
    expect(a.writes[0][0]).toBe("text");
    expect(a.writes[0][1]).toBe(value);
    expect(a.text).toBe(value);
    expect(b.writes).toEqual([]);

    assign(shell, "b.limit", 3);

    expect(b.writes).toEqual([["limit", 3]]);
    expect(a.writes).toHaveLength(1);
  });

  it("the composed name resolves through its mapping, not by parsing the name", () => {
    const a = new Panel();
    const b = new Panel();
    // Names chosen so that splitting on "." would pick the wrong source and member.
    const shell = compose({
      sources: { a, b },
      expose: {
        inputs: {
          "b.limit": { source: "a", name: "text" },
          "a.text": { source: "b", name: "limit" },
          plain: { source: "b", name: "text" },
        },
      },
    });
    expect(localFacadeOf(shell)).toBe(true);

    assign(shell, "b.limit", "to a.text");
    assign(shell, "a.text", "to b.limit");
    assign(shell, "plain", "to b.text");

    expect(a.writes).toEqual([["text", "to a.text"]]);
    expect(b.writes).toEqual([
      ["limit", "to b.limit"],
      ["text", "to b.text"],
    ]);
  });

  it("an explicit `localFacade: true` behaves the same as the default", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source }, localFacade: true });

    assign(shell, "s.text", "explicit");

    expect(source.writes).toEqual([["text", "explicit"]]);
  });

  it("declarative element shell: assigning the element's composed input member reaches the source element", async () => {
    const { el, source } = await mountPanelShell();
    expect(localFacadeOf(el)).toBe(true);
    const value = { payload: true };

    el["p.text"] = value;

    expect(source.writes).toHaveLength(1);
    expect(source.writes[0]).toBe(value);
    el.remove();
  });
});

describe("C7: command invocation on the shell delegates to the correct source method and preserves async return behavior", () => {
  it("headless shell: the call reaches the mapped source's method — same-named commands of two sources do not cross", () => {
    const a = new Panel();
    const b = new Panel();
    const shell = compose({ sources: { a, b } });

    expect(command(shell, "a.run")("x")).toBe("ran:1");
    expect(a.calls.map((call) => call.name)).toEqual(["run"]);
    expect(b.calls).toEqual([]);

    command(shell, "b.load")();
    expect(b.calls.map((call) => call.name)).toEqual(["load"]);
    expect(a.calls).toHaveLength(1);
  });

  it("an aliased command follows its mapping, not its name", () => {
    const a = new Panel();
    const b = new Panel();
    const shell = compose({
      sources: { a, b },
      expose: { commands: { "b.load": { source: "a", name: "run" }, go: { source: "b", name: "run" } } },
    });

    command(shell, "b.load")(1, 2);
    command(shell, "go")();

    expect(a.calls.map((call) => [call.name, call.args])).toEqual([["run", [1, 2]]]);
    expect(b.calls.map((call) => [call.name, call.args])).toEqual([["run", []]]);
  });

  it("an asynchronous source command: the call returns a promise that settles with the source's result — and not before the source's own promise settles", async () => {
    const source = new Panel();
    let finish!: (value: unknown) => void;
    source.loading = new Promise((resolve) => {
      finish = resolve;
    });
    const shell = compose({ sources: { s: source } });

    const returned = command(shell, "s.load")();
    expect(typeof (returned as Promise<unknown>).then).toBe("function");
    let settled: unknown = "pending";
    void (returned as Promise<unknown>).then((value) => {
      settled = value;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe("pending");

    const result = { rows: 3 };
    finish(result);

    expect(await returned).toBe(result);
    expect(settled).toBe(result);
  });

  it("a synchronous source command returns its value synchronously — the shell does not turn it into a promise", () => {
    const shell = compose({ sources: { s: new Panel() } });

    const returned = command(shell, "s.run")(1, 2);

    expect(returned).toBe("ran:2");
  });

  it("the synthesized `async` hint is the source's, never inferred from behaviour (§ 9)", () => {
    const shell = compose({ sources: { s: new Panel() } });
    const commands = getWcBindableDeclaration(shell)!.commands!;
    const hint = (name: string) => commands.find((c) => c.name === name)!;

    expect(hint("s.load").async).toBe(true);
    expect(hint("s.refuse").async).toBe(true);
    expect("async" in hint("s.run")).toBe(false);
    // Returns a promise, but its source descriptor declares no hint.
    expect("async" in hint("s.promiseWithoutHint")).toBe(false);
  });

  it("declarative element shell: the element's command member delegates, synchronously and asynchronously", async () => {
    const { el, source } = await mountPanelShell();
    const result = { rows: 1 };
    source.loading = Promise.resolve(result);

    expect(command(el, "p.run")("x")).toBe("ran:1");
    expect(await command(el, "p.load")()).toBe(result);
    expect(source.calls.map((call) => call.name)).toEqual(["run", "load"]);
    el.remove();
  });
});

describe("C13: a name colliding across properties / inputs / commands is rejected at construction when the shell claims T2", () => {
  const REF = {
    properties: { source: "s", name: "state" },
    inputs: { source: "s", name: "text" },
    commands: { source: "s", name: "run" },
  } as const;
  const PAIRS = [
    ["properties", "inputs"],
    ["properties", "commands"],
    ["inputs", "commands"],
  ] as const;

  for (const [one, other] of PAIRS) {
    const colliding: ExposeMap = { [one]: { shared: REF[one] }, [other]: { shared: REF[other] } };
    const distinct: ExposeMap = { [one]: { first: REF[one] }, [other]: { second: REF[other] } };

    it(`${one} × ${other}: rejected when the local facade is on — explicitly, and by default`, () => {
      expect(() => compose({ sources: { s: new Panel() }, expose: colliding, localFacade: true })).toThrow();
      // An input / a command is exposed, so the shell would claim T2 by default.
      expect(() => compose({ sources: { s: new Panel() }, expose: colliding })).toThrow();
      // The same members under two names are fine: only the collision is refused.
      const shell = compose({ sources: { s: new Panel() }, expose: distinct, localFacade: true });
      expect(localFacadeOf(shell)).toBe(true);
    });

    it(`${one} × ${other}: accepted on a shell that does not claim T2 — the rule is T2-only`, () => {
      const shell = compose({ sources: { s: new Panel() }, expose: colliding, localFacade: false });
      const decl = getWcBindableDeclaration(shell)!;

      expect(localFacadeOf(shell)).toBe(false);
      expect(names(decl[one])).toEqual(["shared"]);
      expect(names(decl[other])).toEqual(["shared"]);
    });
  }

  it("declarative element shell: rejected with the facade and nothing is registered; accepted without it", async () => {
    const expose: ExposeMap = {
      properties: { shared: { source: "p", name: "state" } },
      commands: { shared: { source: "p", name: "run" } },
    };
    const rejectedTag = nextTag("collision");
    await expect(
      defineComposite({ tagName: rejectedTag, sources: [{ id: "p", tag: "cft2-panel" }], expose, logger: silentLogger }),
    ).rejects.toThrow();
    expect(customElements.get(rejectedTag)).toBeUndefined();

    const Ctor = await defineComposite({
      tagName: nextTag("collision"),
      sources: [{ id: "p", tag: "cft2-panel" }],
      expose,
      localFacade: false,
      logger: silentLogger,
    });
    expect(names(Ctor.wcBindable.properties)).toEqual(["shared"]);
    expect(names(Ctor.wcBindable.commands)).toEqual(["shared"]);
  });
});

describe("C16 (T2 part): source failures propagate through the local facade, unaltered", () => {
  const FAILURES: [string, unknown][] = [
    ["an Error", new RangeError("out of range")],
    ["a non-Error value", { code: "APP", detail: [1] }],
    ["a string", "plain string failure"],
  ];

  for (const [label, failure] of FAILURES) {
    it(`a throwing source input setter propagates synchronously to the assigning caller — ${label}, the very value thrown`, () => {
      const source = new Panel();
      source.setterFailure = failure;
      const shell = compose({ sources: { s: source } });

      const thrown = thrownBy(() => assign(shell, "s.text", "value"));

      // Thrown at the assignment — not swallowed, not deferred — and unaltered.
      expect(thrown).toBe(failure);
      expect(source.writes).toEqual([]);
    });

    it(`a source command that throws synchronously throws synchronously from the shell call — ${label}, the very value thrown`, () => {
      const source = new Panel();
      source.failure = failure;
      const shell = compose({ sources: { s: source } });

      const thrown = thrownBy(() => command(shell, "s.explode")("arg"));

      expect(thrown).toBe(failure);
      expect(source.calls.map((call) => call.name)).toEqual(["explode"]);
    });

    it(`a source command that returns a rejected promise yields a rejection, not a synchronous throw — ${label}, the very reason`, async () => {
      const source = new Panel();
      source.failure = failure;
      const shell = compose({ sources: { s: source } });

      let returned: unknown;
      const thrown = thrownBy(() => {
        returned = command(shell, "s.refuse")("arg");
      });

      expect(thrown).toBe(nothingThrown);
      const reason = await (returned as Promise<unknown>).then(
        () => nothingThrown,
        (error: unknown) => error,
      );
      expect(reason).toBe(failure);
    });
  }

  it("after a setter threw, the facade keeps delegating: the failure was the source's, not a broken shell", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });
    source.setterFailure = new Error("once");
    expect(thrownBy(() => assign(shell, "s.text", "first"))).toBe(source.setterFailure);

    source.setterFailure = nothingThrown;
    assign(shell, "s.text", "second");

    expect(source.writes).toEqual([["text", "second"]]);
  });

  it("declarative element shell: the element's facade members propagate the same three shapes", async () => {
    const { el, source } = await mountPanelShell();
    const failure = { code: "ELEMENT" };

    source.setterFailure = failure;
    expect(thrownBy(() => assign(el, "p.text", "value"))).toBe(failure);

    source.failure = failure;
    expect(thrownBy(() => command(el, "p.explode")())).toBe(failure);

    let returned: unknown;
    expect(
      thrownBy(() => {
        returned = command(el, "p.refuse")();
      }),
    ).toBe(nothingThrown);
    await expect(returned).rejects.toBe(failure);
    el.remove();
  });
});

describe("C18: a composed shell exposed through @wc-bindable/remote for writable inputs / invokable commands requires the local facade", () => {
  function exposeRemotely(shell: EventTarget) {
    const wire = createWire();
    const logger = recordingLogger();
    const producer = new RemoteShellProxy(shell, wire.server, { logger });
    const consumer = createRemoteCoreProxy(getWcBindableDeclaration(shell)!, wire.client, { logger });
    return { wire, logger, producer, consumer };
  }

  it("a T2 shell: RemoteShellProxy-driven set / cmd reach the mapped source", async () => {
    const a = new Panel();
    const b = new Panel();
    const shell = compose({ sources: { a, b }, remoteCompatible: true });
    expect(localFacadeOf(shell)).toBe(true);
    const { wire, logger, producer, consumer } = exposeRemotely(shell);

    // Fire-and-forget set.
    consumer.set("a.text", "remote text");
    expect(a.writes).toEqual([["text", "remote text"]]);
    expect(b.writes).toEqual([]);

    // Acknowledged set: resolved only after the assignment reached the source.
    await consumer.setWithAck("b.limit", 5);
    expect(b.writes).toEqual([["limit", 5]]);

    // cmd: the mapped source's method, with the wire arguments.
    expect(await consumer.invoke("a.run", "x", 2)).toBe("ran:2");
    expect(a.calls.map((call) => [call.name, call.self === a, call.args])).toEqual([["run", true, ["x", 2]]]);
    expect(await consumer.invoke("b.load")).toBe("loaded");
    expect(b.calls.map((call) => call.name)).toEqual(["load"]);

    // The frames that drove it: plain `set` / `cmd` — the remote layer knows
    // nothing of the composition.
    expect(wire.toServer.map((message) => message.type)).toEqual(["sync", "set", "set", "cmd", "cmd"]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    producer.dispose();
    consumer.dispose();
  });

  it("a source failure crosses the wire as the remote layer's error, having reached the source", async () => {
    const source = new Panel();
    source.failure = new RangeError("out of range");
    const shell = compose({ sources: { s: source }, remoteCompatible: true });
    const { producer, consumer } = exposeRemotely(shell);

    await expect(consumer.invoke("s.explode")).rejects.toMatchObject({ name: "RangeError", message: "out of range" });
    await expect(consumer.invoke("s.refuse")).rejects.toMatchObject({ name: "RangeError", message: "out of range" });
    expect(source.calls.map((call) => call.name)).toEqual(["explode", "refuse"]);
    producer.dispose();
    consumer.dispose();
  });

  it("a T1-metadata-only shell does not wire them: handed to RemoteShellProxy as it is, a set reaches no source input and a cmd finds no method", async () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source }, localFacade: false });
    // It declares the names, as metadata, and does not claim the facade.
    expect(names(getWcBindableDeclaration(shell)!.inputs)).toEqual(["s.text", "s.limit"]);
    expect(localFacadeOf(shell)).toBe(false);
    // Handing this shell to RemoteShellProxy directly is the exposure the
    // profile forbids; it is done here only to show that nothing is wired.
    const { producer, consumer } = exposeRemotely(shell);

    consumer.set("s.text", "remote text");
    await consumer.setWithAck("s.limit", 5).catch(() => undefined);
    const outcome = await consumer.invoke("s.run", "x").then(
      () => "resolved",
      () => "rejected",
    );

    expect(source.writes).toEqual([]);
    expect(source.text).toBe("initial text");
    expect(source.calls).toEqual([]);
    expect(outcome).toBe("rejected");
    producer.dispose();
    consumer.dispose();
  });

  it("declarative element shell: a T2 element is driven over the wire the same way", async () => {
    const { el, source } = await mountPanelShell({ remoteCompatible: true });
    const { producer, consumer } = exposeRemotely(el);

    await consumer.setWithAck("p.text", "remote text");
    expect(source.writes).toEqual(["remote text"]);
    expect(await consumer.invoke("p.run", 1, 2, 3)).toBe("ran:3");
    expect(source.calls.map((call) => [call.self === source, call.args])).toEqual([[true, [1, 2, 3]]]);
    producer.dispose();
    consumer.dispose();
    el.remove();
  });
});

describe("C46 (T2 part): a composed name that would overwrite an own member of the facade is rejected at construction", () => {
  const KINDS = ["properties", "inputs", "commands"] as const;
  const REF = {
    properties: { source: "s", name: "state" },
    inputs: { source: "s", name: "text" },
    commands: { source: "s", name: "run" },
  } as const;

  for (const kind of KINDS) {
    it(`\`dispose\` — the own member this implementation gives every shell — is rejected as a name in ${kind}`, () => {
      const exposing = (name: string): ExposeMap => ({ [kind]: { [name]: REF[kind] } });

      expect(() => compose({ sources: { s: new Panel() }, expose: exposing("dispose"), localFacade: true })).toThrow();
      // The configuration itself is valid: another name is accepted.
      const shell = compose({ sources: { s: new Panel() }, expose: exposing("disposed"), localFacade: true });
      expect(names(getWcBindableDeclaration(shell)![kind])).toEqual(["disposed"]);
    });
  }

  it("on an accepted shell the facade's own teardown member is intact beside the composed members", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });
    const updates: unknown[] = [];
    shell.addEventListener(getWcBindableDeclaration(shell)!.properties[0].event, () => updates.push(shell["s.state"]));

    expect(typeof shell.dispose).toBe("function");
    shell.dispose();
    source.state = "changed";
    source.dispatchEvent(new CustomEvent("panel:state", { detail: "changed" }));

    expect(updates).toEqual([]);
  });

  it("declarative element shell: `dispose` is rejected there too, and nothing is registered", async () => {
    const tagName = nextTag("own-member");
    await expect(
      defineComposite({
        tagName,
        sources: [{ id: "p", tag: "cft2-panel" }],
        expose: { commands: { dispose: { source: "p", name: "run" } } },
        localFacade: true,
        logger: silentLogger,
      }),
    ).rejects.toThrow();
    expect(customElements.get(tagName)).toBeUndefined();
  });
});

describe("C51: the facade relays undefined and null unchanged", () => {
  /** A source whose `x` setter records exactly what it was called with. */
  function recordingTarget() {
    const received: unknown[] = [];
    class Target extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [],
        inputs: [{ name: "x" }],
      };
      get x(): unknown {
        return "a default the setter must not be handed";
      }
      set x(value: unknown) {
        received.push(value);
      }
    }
    return { received, shell: compose({ sources: { s: new Target() } }) };
  }

  it("shell[\"s.x\"] = undefined calls the source setter once with undefined — not skipped, even as the first assignment", () => {
    const { received, shell } = recordingTarget();
    expect(localFacadeOf(shell)).toBe(true);

    assign(shell, "s.x", undefined);

    expect(received).toHaveLength(1);
    expect(received[0]).toBeUndefined();
  });

  it("shell[\"s.x\"] = null calls it once with null", () => {
    const { received, shell } = recordingTarget();

    assign(shell, "s.x", null);

    expect(received).toHaveLength(1);
    expect(received[0]).toBeNull();
  });

  it("undefined is relayed whatever came before, and never becomes null or a default — nor null undefined", () => {
    const { received, shell } = recordingTarget();

    assign(shell, "s.x", undefined);
    assign(shell, "s.x", undefined);
    assign(shell, "s.x", "value");
    assign(shell, "s.x", undefined);
    assign(shell, "s.x", null);
    assign(shell, "s.x", undefined);

    expect(received).toHaveLength(6);
    expect(received.map((value) => (value === undefined ? "undefined" : value === null ? "null" : value))).toEqual([
      "undefined",
      "undefined",
      "value",
      "undefined",
      "null",
      "undefined",
    ]);
  });

  it("declarative element shell: the element's input member relays them the same way", async () => {
    const { el, source } = await mountPanelShell();

    el["p.text"] = undefined;
    el["p.text"] = null;

    expect(source.writes).toHaveLength(2);
    expect(source.writes[0]).toBeUndefined();
    expect(source.writes[1]).toBeNull();
    el.remove();
  });
});

describe("AP2: undefined — a relaying applier passes it through", () => {
  /*
   * Only the relay row of AP2 applies. A T2 shell is a relaying applier
   * (SPEC-extensions.md § Applier profile): it keeps no bindings and
   * evaluates no source expression, so it has no "previous evaluation" to
   * decide from. The binding-applier rows are not tested here; nothing in
   * this repository is a binding applier.
   *
   * The applier is handed `undefined` by an assignment to its input member.
   * (The producer-side shell of `@wc-bindable/remote` is a relaying applier
   * too, but it cannot be handed `undefined`: a `set` without a value is
   * malformed.)
   */
  const declaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [],
    inputs: [{ name: "v" }],
  };
  class Rec extends EventTarget {
    static wcBindable = declaration;
    calls: unknown[] = [];
    set v(x: unknown) { this.calls.push(x); }
  }
  class RecElement extends HTMLElement {
    static wcBindable = declaration;
    calls: unknown[] = [];
    set v(x: unknown) { this.calls.push(x); }
  }
  beforeAll(() => {
    customElements.define("cft2-ap2-rec", RecElement);
  });

  describe.each([
    ["an EventTarget", () => new Rec()],
    ["an HTMLElement", () => new RecElement()],
  ] as Array<[string, () => Rec | RecElement]>)("headless shell, target: %s", (_label, create) => {
    it("AP2: handed undefined once, the setter receives undefined exactly once", () => {
      const target = create();
      const shell = compose({ sources: { s: target } });
      expect(localFacadeOf(shell)).toBe(true);

      assign(shell, "s.v", undefined);

      expect(target.calls).toHaveLength(1);
      expect(target.calls[0]).toBeUndefined();
    });

    it("AP2: applies every value it is handed, unchanged and in order — no substitute for undefined, and none skipped", () => {
      const target = create();
      const shell = compose({ sources: { s: target } });
      const handed = ["a", undefined, undefined, null, "", false, 0, "undefined"];

      for (const value of handed) assign(shell, "s.v", value);

      expect(target.calls).toStrictEqual(handed);
    });
  });

  it("AP2: declarative element shell — handed undefined once, the source element's setter receives undefined exactly once", async () => {
    const tagName = nextTag("ap2-shell");
    await defineComposite({ tagName, sources: [{ id: "s", tag: "cft2-ap2-rec" }], logger: silentLogger });
    const el = document.createElement(tagName) as ShellElement;
    document.body.appendChild(el);
    const target = el.shadowRoot!.querySelector("cft2-ap2-rec") as RecElement;

    el["s.v"] = undefined;

    expect(target.calls).toHaveLength(1);
    expect(target.calls[0]).toBeUndefined();
    el.remove();
  });
});

describe("C53a: command pass-through on the facade", () => {
  it("shell[\"s.run\"](a, b) calls the source method with this === source and the same arguments — count, order, the same objects", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });
    const a = { first: true };
    const b = [2];

    command(shell, "s.run")(a, b);

    expect(source.calls).toHaveLength(1);
    const call = source.calls[0];
    expect(call.self).toBe(source);
    expect(call.args).toHaveLength(2);
    expect(call.args[0]).toBe(a);
    expect(call.args[1]).toBe(b);
  });

  it("this is the source however the member is called — detached, or with another receiver", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });
    const run = command(shell, "s.run");

    run(1);
    run.call({ not: "the source" }, 2);

    expect(source.calls.map((call) => [call.self === source, call.args])).toEqual([
      [true, [1]],
      [true, [2]],
    ]);
  });

  it("no padding and no truncation: a method declaring two parameters receives 1, 3 and 5 arguments as 1, 3 and 5 — an undefined argument included", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });
    const run = command(shell, "s.run");

    run("only");
    run(1, undefined, 3);
    run(1, 2, 3, 4, undefined);
    run(undefined);

    expect(source.calls.map((call) => call.args.length)).toEqual([1, 3, 5, 1]);
    expect(source.calls[1].args).toEqual([1, undefined, 3]);
    expect(1 in source.calls[1].args).toBe(true);
    expect(source.calls[2].args).toEqual([1, 2, 3, 4, undefined]);
    expect(source.calls[3].args).toEqual([undefined]);
  });

  it("shell[\"s.run\"]() passes none", () => {
    const source = new Panel();
    const shell = compose({ sources: { s: source } });

    command(shell, "s.run")();

    expect(source.calls).toHaveLength(1);
    expect(source.calls[0].args).toHaveLength(0);
  });

  it("the completion shape is preserved: a synchronous throw stays synchronous, a rejected Promise stays a rejection (MUST)", async () => {
    const source = new Panel();
    const failure = new TypeError("bad call");
    source.failure = failure;
    const shell = compose({ sources: { s: source } });

    expect(thrownBy(() => command(shell, "s.explode")(1))).toBe(failure);

    let returned: unknown;
    expect(
      thrownBy(() => {
        returned = command(shell, "s.refuse")(1);
      }),
    ).toBe(nothingThrown);
    await expect(returned).rejects.toBe(failure);
    // Both calls were made, with their argument.
    expect(source.calls.map((call) => [call.name, call.args])).toEqual([
      ["explode", [1]],
      ["refuse", [1]],
    ]);
  });

  it("the call is made and its result returned whatever the hints say: `async` and a `requires` naming a falsy member change nothing (A3)", async () => {
    class Gated extends EventTarget {
      static wcBindable: WcBindableDeclaration = {
        protocol: "wc-bindable",
        version: 1,
        properties: [{ name: "ready", event: "gated:ready" }],
        commands: [
          { name: "go", requires: ["ready"] },
          { name: "syncDeclaredAsync", async: true },
        ],
      };
      ready = false;
      goCalls = 0;
      go(): string {
        this.goCalls++;
        return "went";
      }
      syncDeclaredAsync(): string {
        return "synchronous value";
      }
    }
    const source = new Gated();
    const shell = compose({ sources: { g: source } });
    expect(getWcBindableDeclaration(shell)!.commands![0]).toEqual({ name: "g.go", requires: ["g.ready"] });

    // `g.ready` is false: the call is made all the same.
    expect(command(shell, "g.go")()).toBe("went");
    expect(source.goCalls).toBe(1);
    // Declared async, returns synchronously: the shell does not wrap it.
    expect(command(shell, "g.syncDeclaredAsync")()).toBe("synchronous value");
  });

  it("the call returns the very value the source returned — the same Promise object (SHOULD — recorded informationally)", () => {
    const source = new Panel();
    const promise = Promise.resolve("the same object");
    source.loading = promise;
    const shell = compose({ sources: { s: source } });

    expect(command(shell, "s.load")()).toBe(promise);
  });

  it("declarative element shell: the element's command member passes this and the arguments through the same way", async () => {
    const { el, source } = await mountPanelShell();
    const a = { first: true };

    command(el, "p.run")(a, undefined, 3);
    command(el, "p.run")();

    expect(source.calls.map((call) => call.self === source)).toEqual([true, true]);
    expect(source.calls[0].args).toHaveLength(3);
    expect(source.calls[0].args[0]).toBe(a);
    expect(source.calls[0].args[1]).toBeUndefined();
    expect(source.calls[1].args).toHaveLength(0);
    el.remove();
  });
});

describe("§ 9: a source that has no method for a declared command", () => {
  // A declaration promises no member. The facade calls source[M](...); a
  // source that takes its commands another way has nothing there.
  const declaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "status", event: "remote-like:status" }],
    inputs: [{ name: "url" }],
    commands: [{ name: "stop" }],
  };

  it("a RemoteCoreProxy source: the command fails with a synchronous TypeError that names the source and the method; the input still works", () => {
    const wire = createWire();
    class Core extends EventTarget {
      static wcBindable = declaration;
      status = "idle";
      urls: unknown[] = [];
      stopCalls = 0;
      set url(value: unknown) { this.urls.push(value); }
      stop(): void { this.stopCalls++; }
    }
    const core = new Core();
    new RemoteShellProxy(core, wire.server, { logger: silentLogger });
    const proxy = createRemoteCoreProxy(declaration, wire.client, { logger: silentLogger });
    const shell = compose({ sources: { remote: proxy } });
    expect(localFacadeOf(shell)).toBe(true);

    const thrown = thrownBy(() => command(shell, "remote.stop")());

    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toContain('source "remote" has no method "stop"');
    expect(core.stopCalls).toBe(0);
    assign(shell, "remote.url", "/api");
    expect(core.urls).toEqual(["/api"]);
  });

  it("any source that lacks the method: the same TypeError, and nothing is reported as done", () => {
    class Declares extends EventTarget {
      static wcBindable = declaration;
      status = "idle";
    }
    const shell = compose({ sources: { d: new Declares() } });

    const thrown = thrownBy(() => command(shell, "d.stop")());

    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toBe(
      '@wc-bindable/composite: command "d.stop" cannot be called: source "d" has no method "stop"',
    );
  });
});
