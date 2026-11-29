/**
 * Interoperation with the oldest supported peer: the published
 * `@wc-bindable/remote` 0.10.0 against the current source, in both directions.
 *
 * SPEC-extensions.md § Wire baseline says a peer on 0.10.0 or later needs no
 * special handling. This file is the check behind that sentence. The old
 * release is installed from the registry under the alias
 * `wc-bindable-remote-0.10` (root `package.json`), so what runs here is the
 * code that was shipped, not a reconstruction of it.
 *
 * Every message crosses a JSON round trip, as it would on a real wire: the
 * two sides share no object.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bind } from "@wc-bindable/core";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import * as released from "wc-bindable-remote-0.10";
import * as current from "../src/index.js";

type AnyMessage = Record<string, unknown>;
type Handler = (message: never) => void;
interface Transport {
  send(message: unknown): void;
  onMessage(handler: Handler): void;
  onClose?(handler: () => void): void;
  dispose?(): void;
}

const declaration: WcBindableDeclaration = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "count", event: "compat:count" },
    // `detail` cannot hold `undefined`, so this one reads the property.
    { name: "note", event: "compat:note", getter: (event) => (event.target as { note?: unknown }).note },
    // Extracted by a getter on the producer; the consumer never sees `detail`.
    { name: "doubled", event: "compat:count", getter: (event) => (event as CustomEvent<number>).detail * 2 },
  ],
  inputs: [{ name: "step" }],
  commands: [
    { name: "add" },
    { name: "later", async: true },
    { name: "nothing" },
    { name: "nil" },
    { name: "fail" },
    { name: "failRaw" },
    { name: "clearNote" },
  ],
};

class Counter extends EventTarget {
  static wcBindable = declaration;
  count = 0;
  note: string | undefined = "start";
  step: unknown = 1;
  get doubled(): number { return this.count * 2; }

  add(n: number): number {
    this.count += n * (this.step as number);
    this.dispatchEvent(new CustomEvent("compat:count", { detail: this.count }));
    return this.count;
  }
  async later(value: unknown): Promise<unknown> { return { echoed: value }; }
  nothing(): void {}
  nil(): null { return null; }
  fail(): never {
    throw Object.assign(new RangeError("out of range"), { code: "APP_RANGE" });
  }
  failRaw(): never {
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    throw "boom";
  }
  clearNote(): void {
    this.note = undefined;
    this.dispatchEvent(new CustomEvent("compat:note"));
  }
}

/**
 * A pair of transports joined by a JSON round trip, recording every message.
 * With `holdDown`, what the server sends waits until `release()`: the way to
 * have calls made before the sync response has arrived.
 */
function wire({ holdDown = false } = {}) {
  let toServer: Handler | null = null;
  let toClient: Handler | null = null;
  const log: Array<["up" | "down", AnyMessage]> = [];
  const disposed = { client: false, server: false };
  let held: never[] | null = holdDown ? [] : null;
  const carry = (direction: "up" | "down", message: unknown): never => {
    const copy = JSON.parse(JSON.stringify(message)) as AnyMessage;
    log.push([direction, copy]);
    return copy as never;
  };
  const client: Transport = {
    send: (message) => toServer?.(carry("up", message)),
    onMessage: (handler) => { toClient = handler; },
    dispose: () => { disposed.client = true; },
  };
  const server: Transport = {
    send: (message) => {
      const copy = carry("down", message);
      if (held) held.push(copy);
      else toClient?.(copy);
    },
    onMessage: (handler) => { toServer = handler; },
    dispose: () => { disposed.server = true; },
  };
  const release = (): void => {
    const waiting = held ?? [];
    held = null;
    for (const message of waiting) toClient?.(message);
  };
  return { client, server, log, disposed, release };
}

function recordingLogger() {
  const entries: unknown[][] = [];
  return { entries, logger: { warn: (...args: unknown[]) => { entries.push(args); }, error: (...args: unknown[]) => { entries.push(args); } } };
}

type Library = Pick<typeof current, "RemoteShellProxy" | "createRemoteCoreProxy">;

const PAIRS: Array<[string, { consumer: Library; producer: Library; consumerIsCurrent: boolean }]> = [
  ["current consumer, 0.10.0 producer", { consumer: current, producer: released as unknown as Library, consumerIsCurrent: true }],
  ["0.10.0 consumer, current producer", { consumer: released as unknown as Library, producer: current, consumerIsCurrent: false }],
];

describe.each(PAIRS)("interoperation with the published 0.10.0 — %s", (_label, { consumer, producer, consumerIsCurrent }) => {
  function connect() {
    const core = new Counter();
    const link = wire();
    const producerLog = recordingLogger();
    const consumerLog = recordingLogger();
    new producer.RemoteShellProxy(core, link.server as never, { logger: producerLog.logger });
    const proxy = consumer.createRemoteCoreProxy(declaration, link.client as never, { logger: consumerLog.logger });
    const updates: Array<[string, unknown]> = [];
    bind(proxy, (name, value) => { updates.push([name, value]); });
    const read = (name: string): unknown => (proxy as unknown as Record<string, unknown>)[name];
    return { core, link, proxy, updates, read, producerLog, consumerLog };
  }

  it("completes the handshake: the first sync is accepted, and neither side logs anything", () => {
    const { link, updates, read, proxy, producerLog, consumerLog } = connect();

    // The whole exchange so far: one request, one response.
    expect(link.log.map(([direction, message]) => `${direction} ${String(message.type)}`)).toEqual(["up sync", "down sync"]);
    expect(link.disposed).toEqual({ client: false, server: false });
    expect(consumerLog.entries).toEqual([]);
    expect(producerLog.entries).toEqual([]);

    expect(read("count")).toBe(0);
    expect(read("note")).toBe("start");
    expect(read("doubled")).toBe(0);
    for (const name of ["count", "note", "doubled"]) expect(name in proxy).toBe(true);
    expect(updates).toEqual([["count", 0], ["note", "start"], ["doubled", 0]]);
  });

  it("the sync response carries the wire baseline", () => {
    const { link } = connect();
    const [, response] = link.log[1];

    expect(response.capabilities).toEqual({ setAck: true, undefinedProperties: true, getterFailures: true });
    expect(response.declarationFingerprint).toEqual({
      protocol: "wc-bindable",
      version: 1,
      properties: ["count", "doubled", "note"],
      inputs: ["step"],
      commands: ["add", "clearNote", "fail", "failRaw", "later", "nil", "nothing"],
    });
  });

  it("forwards property changes, with the producer's getter applied", async () => {
    const { proxy, updates, read } = connect();
    updates.length = 0;

    expect(await proxy.invoke("add", 3)).toBe(3);

    expect(updates).toEqual([["count", 3], ["doubled", 6]]);
    expect(read("count")).toBe(3);
    expect(read("doubled")).toBe(6);
  });

  it("applies a fire-and-forget set and an acknowledged one, in order", async () => {
    const { core, proxy, link } = connect();

    proxy.set("step", 2);
    expect(core.step).toBe(2);

    await proxy.setWithAck("step", 5);
    expect(core.step).toBe(5);
    expect(await proxy.invoke("add", 1)).toBe(5);

    const sets = link.log.filter(([direction, message]) => direction === "up" && message.type === "set").map(([, message]) => message);
    expect(sets).toHaveLength(2);
    expect(sets[0]).toEqual({ type: "set", name: "step", value: 2 });
    expect(sets[1]).toMatchObject({ type: "set", name: "step", value: 5 });
    expect(typeof sets[1].id).toBe("string");
  });

  it("carries command results: a value, an awaited value, undefined and null stay distinct", async () => {
    const { proxy } = connect();

    expect(await proxy.invoke("add", 2)).toBe(2);
    expect(await proxy.invoke("later", ["x", 1])).toEqual({ echoed: ["x", 1] });
    expect(await proxy.invoke("nothing")).toBeUndefined();
    expect(await proxy.invoke("nil")).toBeNull();
  });

  it("carries a thrown Error as an Error with its name, message and application code", async () => {
    const { proxy, link } = connect();

    const error = await proxy.invoke("fail").catch((e: unknown) => e) as Error & { code?: unknown };

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("RangeError");
    expect(error.message).toBe("out of range");
    expect(error.code).toBe("APP_RANGE");
    // The channel is still usable.
    expect(await proxy.invoke("add", 1)).toBe(1);
    expect(link.disposed).toEqual({ client: false, server: false });
  });

  // 0.10.0 is the first release whose producer sends a thrown non-Error in the
  // canonical form. An older one sent the value as it was, which is a
  // malformed `throw` now.
  it("carries a thrown non-Error as a NonErrorThrow, in the canonical form on the wire", async () => {
    const { proxy, link } = connect();

    const error = await proxy.invoke("failRaw").catch((e: unknown) => e) as Error & { code?: unknown };

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("NonErrorThrow");
    expect(error.message).toBe("boom");
    const thrown = link.log.find(([direction, message]) => direction === "down" && message.type === "throw")![1];
    expect(thrown.error).toMatchObject({ name: "NonErrorThrow", message: "boom" });
    expect(await proxy.invoke("add", 1)).toBe(1);
  });

  it("a property that becomes undefined after the sync is sent as an update without `value`", async () => {
    const { proxy, updates, read, link } = connect();
    updates.length = 0;

    await proxy.invoke("clearNote");

    const update = link.log.find(([direction, message]) => direction === "down" && message.type === "update")![1];
    expect(update).toEqual({ type: "update", name: "note" });
    expect(read("note")).toBeUndefined();
    expect("note" in proxy).toBe(true);
    expect(updates.map(([name]) => name)).toEqual(["note"]);
    // The current consumer delivers `undefined` to bind(); 0.10.0 delivered
    // `null` (conformance vector 6 was fixed after it).
    expect(updates[0][1]).toBe(consumerIsCurrent ? undefined : null);
  });

  it("a property that is undefined at the sync is listed in `undefinedProperties`, and is present on the consumer", () => {
    const core = new Counter();
    core.note = undefined;
    const link = wire();
    new producer.RemoteShellProxy(core, link.server as never, { logger: recordingLogger().logger });
    const proxy = consumer.createRemoteCoreProxy(declaration, link.client as never, { logger: recordingLogger().logger });

    const [, response] = link.log[1];
    expect(response.undefinedProperties).toEqual(["note"]);
    expect(response.values).toEqual({ count: 0, doubled: 0 });
    expect("note" in proxy).toBe(true);
    expect((proxy as unknown as Record<string, unknown>).note).toBeUndefined();
  });

  // Why 0.10.0 is the floor on the consumer side: from that release on, a
  // consumer refuses `undefined` at the call site instead of sending a `set`
  // without a value, which a current producer treats as malformed.
  it("the consumer refuses set(name, undefined) locally and sends nothing", async () => {
    const { proxy, link } = connect();
    const sent = link.log.length;

    expect(() => proxy.set("step", undefined)).toThrow(expect.objectContaining({ code: "WC_BINDABLE_INVALID_JSON_VALUE" }));
    await expect(proxy.setWithAck("step", undefined)).rejects.toMatchObject({ code: "WC_BINDABLE_INVALID_JSON_VALUE" });

    expect(link.log.length).toBe(sent);
  });

  // The current consumer holds calls until the sync response (`"queue"`, its
  // default); 0.10.0 sent them at once by default (`"eager"`). 0.10.0's own
  // `"queue"` mode did not hold a fire-and-forget `set`, which reordered it
  // against the queued calls on the consumer itself, so only its default is
  // run here.
  const modes: Array<["queue" | "eager", number]> = consumerIsCurrent
    ? [["queue", 1], ["eager", 4]]
    : [["eager", 4]];

  it.each(modes)("calls made before the sync response are applied in caller order (preSyncBehavior: %s)", async (preSyncBehavior, sentBeforeTheResponse) => {
    const core = new Counter();
    const link = wire({ holdDown: true });
    const consumerLog = recordingLogger();
    new producer.RemoteShellProxy(core, link.server as never, { logger: recordingLogger().logger });
    const proxy = consumer.createRemoteCoreProxy(declaration, link.client as never, { logger: consumerLog.logger, preSyncBehavior });
    const sent = () => link.log.filter(([direction]) => direction === "up").map(([, message]) => String(message.type));

    // The sync response is on its way; these three are made before it lands.
    const acknowledged = proxy.setWithAck("step", 4);
    const invoked = proxy.invoke("add", 2);
    proxy.set("step", 10);
    expect(sent()).toHaveLength(sentBeforeTheResponse);
    link.release();

    await acknowledged;
    expect(await invoked).toBe(8); // 2 × step 4: the acknowledged set was applied first
    expect(core.step).toBe(10);
    expect(sent()).toEqual(["sync", "set", "cmd", "set"]);
    expect(consumerLog.entries).toEqual([]);
  });
});

describe("the published package is what it is taken for", () => {
  it("is @wc-bindable/remote 0.10.0, not the workspace source", () => {
    // The alias is installed at the repository root; the tests run from there
    // or from the package directory.
    const manifestPath = [".", "../.."]
      .map((base) => resolve(process.cwd(), base, "node_modules/wc-bindable-remote-0.10/package.json"))
      .find((candidate) => existsSync(candidate));
    expect(manifestPath).toBeDefined();
    const manifest = JSON.parse(readFileSync(manifestPath!, "utf8")) as { name: string; version: string };

    expect(manifest).toMatchObject({ name: "@wc-bindable/remote", version: "0.10.0" });
    expect(released.createRemoteCoreProxy).not.toBe(current.createRemoteCoreProxy);
    expect(released.RemoteShellProxy).not.toBe(current.RemoteShellProxy);
  });
});
