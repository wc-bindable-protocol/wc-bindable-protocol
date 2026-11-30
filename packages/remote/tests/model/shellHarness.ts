/**
 * Drives a real `RemoteShellProxy` over the scripted Core that shellOps.ts
 * describes, and reports what its peer and its Core can observe, in the
 * shape the reference model reports it.
 */
import { unprintable } from "./fcConfig.js";
import { RemoteShellProxy } from "../../src/index.js";
import type { ClientMessage, ServerMessage, ServerTransport } from "../../src/index.js";
import { badValue } from "./consumerHarness.js";
import type { Json } from "./consumerOps.js";
import type { CoreEntry, Wire } from "./shellModel.js";
import type {
  BcDetail,
  ClientSpec,
  JobOutcome,
  PropertyName,
  PropertyState,
  ReadEffect,
  RunScript,
  SetterScript,
  ThrowSpec,
  Yield,
} from "./shellOps.js";

const SILENT = { warn: () => {}, error: () => {} };

function yielded(value: Yield): unknown {
  if (value.k === "json") return value.v;
  if (value.k === "undefined") return undefined;
  return badValue(value.which);
}

function thrown(spec: ThrowSpec): unknown {
  if (spec.k === "value") return spec.v;
  const error = new Error(spec.message) as Error & { code?: string };
  error.name = spec.name;
  if (spec.code !== null) error.code = spec.code;
  return error;
}

function buildClientMessage(message: ClientSpec): unknown {
  switch (message.t) {
    case "sync":
      return { type: "sync" };
    case "raw":
      switch (message.which) {
        case "null":
          return null;
        case "string":
          return "sync";
        case "noType":
          return { name: "x", value: 1 };
        case "unknownType":
          return { type: "subscribe", id: "s-1" };
      }
    // eslint-disable-next-line no-fallthrough
    case "set":
    case "cmd": {
      const envelope: Record<string, unknown> = { type: message.t, name: message.name };
      if (message.id.k === "id") envelope.id = message.id.id;
      if (message.id.k === "empty") envelope.id = "";
      if (message.id.k === "nonString") envelope.id = unprintable();
      if (message.fault === "undeclared") envelope.name = "nope";
      if (message.fault === "nameNotString") envelope.name = unprintable();
      if (message.fault === "nameMissing") delete envelope.name;
      if (message.t === "set") {
        envelope.value = message.value;
        if (message.fault === "valueMissing") delete envelope.value;
        if (message.fault === "valueOwnUndefined") envelope.value = undefined;
        if (message.fault === "valueBad") envelope.value = new Map([["k", 1]]);
      } else {
        envelope.args = message.args;
        if (message.fault === "argsNotArray") envelope.args = "none";
        if (message.fault === "argsMissing") delete envelope.args;
        if (message.fault === "argBad") envelope.args = [...message.args, () => 1];
      }
      return envelope;
    }
  }
}

class FakeServerTransport implements ServerTransport {
  /** Messages as the peer receives them: after serialization. */
  readonly sent: unknown[] = [];
  disposeCount = 0;
  failNextSend = false;
  private handler: ((message: ClientMessage) => void) | null = null;
  private closeHandler: (() => void) | null = null;
  private closed = false;

  constructor(private readonly closeOnDispose: boolean) {}

  send(message: ServerMessage): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("FakeServerTransport: send failed");
    }
    // § Transport adapter contract, invariant 2: serialize at the boundary.
    this.sent.push(JSON.parse(JSON.stringify(message)));
  }

  onMessage(handler: (message: ClientMessage) => void): void {
    this.handler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  dispose(): void {
    this.disposeCount++;
    if (this.closeOnDispose) this.close();
  }

  deliver(message: unknown): void {
    this.handler?.(message as ClientMessage);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeHandler?.();
  }
}

/** The Core of shellOps.ts. */
class ScriptedCore extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "a", event: "a-changed" },
      { name: "b", event: "bc-changed", getter: (event: Event) => (event as CustomEvent).detail.b },
      { name: "c", event: "bc-changed", getter: (event: Event) => (event as CustomEvent).detail.c },
    ],
    inputs: [{ name: "x" }, { name: "y" }],
    commands: [{ name: "run" }, { name: "job", async: true }, { name: "missing" }],
  };

  readonly log: CoreEntry[] = [];
  readonly jobs: { resolve: (value: unknown) => void; reject: (reason: unknown) => void }[] = [];
  /** Change-event listeners currently registered. */
  liveListeners = 0;
  setterY: SetterScript = { k: "ok" };
  runScript: RunScript = { k: "returns", value: { k: "undefined" } };
  shell: RemoteShellProxy | null = null;

  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.liveListeners++;
    super.addEventListener(...args);
  }

  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.liveListeners--;
    super.removeEventListener(...args);
  }

  set x(value: unknown) {
    this.log.push(["set", "x", value as Json]);
    Object.defineProperty(this, "a", { value, writable: true, configurable: true, enumerable: true });
    this.dispatchEvent(new CustomEvent("a-changed", { detail: value }));
  }

  get x(): unknown {
    return undefined;
  }

  set y(value: unknown) {
    this.log.push(["set", "y", value as Json]);
    if (this.setterY.k === "throws") throw thrown(this.setterY.thrown);
  }

  get y(): unknown {
    return undefined;
  }

  run(...args: unknown[]): unknown {
    this.log.push(["call", "run", args as Json[]]);
    const script = this.runScript;
    switch (script.k) {
      case "returns":
        return yielded(script.value);
      case "resolves":
        return Promise.resolve(yielded(script.value));
      case "throws":
        throw thrown(script.thrown);
      case "disposes":
        this.shell?.dispose();
        return undefined;
    }
  }

  job(...args: unknown[]): Promise<unknown> {
    this.log.push(["call", "job", args as Json[]]);
    return new Promise((resolve, reject) => {
      this.jobs.push({ resolve, reject });
    });
  }
}

export interface ShellObservation {
  outbound: unknown[];
  coreLog: CoreEntry[];
  released: number;
}

export class ShellHarness {
  readonly core = new ScriptedCore();
  readonly transport: FakeServerTransport;
  readonly shell: RemoteShellProxy;
  /** Things no observation carries: an exception out of the shell. */
  readonly violations: string[] = [];

  constructor(options: { closeOnDispose: boolean; initial: Record<PropertyName, PropertyState> }) {
    this.transport = new FakeServerTransport(options.closeOnDispose);
    for (const name of ["a", "b", "c"] as const) this.setState(name, options.initial[name]);
    this.shell = new RemoteShellProxy(this.core, this.transport, { logger: SILENT });
    this.core.shell = this.shell;
  }

  /** Run something the shell must never throw out of. */
  private guarded(what: string, action: () => void): void {
    try {
      action();
    } catch (error) {
      this.violations.push(`${what} threw: ${String(error)}`);
    }
  }

  inbound(message: ClientSpec): void {
    this.guarded("the shell's message handler", () => this.transport.deliver(buildClientMessage(message)));
  }

  emitA(value: Yield): void {
    this.guarded("a change event", () => {
      this.core.dispatchEvent(new CustomEvent("a-changed", { detail: yielded(value) }));
    });
  }

  emitBC(detail: BcDetail): void {
    this.guarded("a change event", () => {
      this.core.dispatchEvent(
        new CustomEvent("bc-changed", { detail: detail === null ? null : { b: yielded(detail.b), c: yielded(detail.c) } }),
      );
    });
  }

  private effect(effect: ReadEffect): void {
    switch (effect.e) {
      case "emitA":
        return this.emitA(effect.value);
      case "emitBC":
        return this.emitBC(effect.detail);
      case "inbound":
        return this.inbound(effect.message);
      case "dispose":
        return this.dispose();
      case "close":
        return this.close();
    }
  }

  setState(property: PropertyName, state: PropertyState): void {
    const core = this.core as unknown as Record<string, unknown>;
    switch (state.k) {
      case "absent":
        delete core[property];
        return;
      case "yields":
        Object.defineProperty(core, property, {
          value: yielded(state.value),
          writable: true,
          configurable: true,
          enumerable: true,
        });
        return;
      case "throws":
        Object.defineProperty(core, property, {
          get() {
            throw new Error("ScriptedCore: this getter fails");
          },
          configurable: true,
          enumerable: true,
        });
        return;
      case "effects":
        Object.defineProperty(core, property, {
          get: () => {
            for (const effect of state.effects) this.effect(effect);
            return yielded(state.then);
          },
          configurable: true,
          enumerable: true,
        });
        return;
    }
  }

  scriptY(script: SetterScript): void {
    this.core.setterY = script;
  }

  scriptRun(script: RunScript): void {
    this.core.runScript = script;
  }

  settleJob(index: number, outcome: JobOutcome): void {
    const job = this.core.jobs[index];
    if (outcome.k === "resolve") job.resolve(yielded(outcome.value));
    else job.reject(thrown(outcome.thrown));
  }

  armSendFailure(): void {
    this.transport.failNextSend = true;
  }

  close(): void {
    this.guarded("the shell's close handler", () => this.transport.close());
  }

  dispose(): void {
    this.guarded("dispose()", () => this.shell.dispose());
  }

  /** `expected` is the model's log: it says which fields of a `throw` are pinned. */
  observe(expected: Wire[]): ShellObservation {
    const outbound = this.transport.sent.map((raw, index) => {
      const message = raw as Record<string, unknown>;
      if (message.type === "sync") {
        return {
          type: "sync",
          values: message.values,
          undefinedProperties: [...((message.undefinedProperties as string[] | undefined) ?? [])].sort(),
          getterFailures: [...((message.getterFailures as string[] | undefined) ?? [])].sort(),
          capabilities: message.capabilities,
          declarationFingerprint: message.declarationFingerprint,
        };
      }
      const model = expected[index];
      if (message.type === "throw" && model?.type === "throw") {
        const error = (message.error ?? {}) as Record<string, unknown>;
        const pinned: Record<string, unknown> = {};
        for (const key of Object.keys(model.error)) pinned[key] = error[key];
        return { type: "throw", id: message.id, error: pinned };
      }
      return message;
    });
    return { outbound, coreLog: [...this.core.log], released: this.transport.disposeCount };
  }
}
