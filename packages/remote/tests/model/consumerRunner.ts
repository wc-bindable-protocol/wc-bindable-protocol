/**
 * Applies one generated run to the reference model and to a real
 * `RemoteCoreProxy`, comparing the two after every operation and checking
 * the end-of-run invariants.
 */
import { expect, vi } from "vitest";
import { ConsumerHarness } from "./consumerHarness.js";
import { ConsumerModel } from "./consumerModel.js";
import type { Outcome } from "./consumerModel.js";
import { DECLARATION, DEFAULT_TIMEOUT_MS } from "./consumerOps.js";
import type { ConsumerOp, ConsumerRun, InboundSpec, InboundValue, ReentrantOp, Reenter, ReentryPoint, SignalSpec } from "./consumerOps.js";

const PROPERTIES = DECLARATION.properties.map((property) => property.name);

/** Let every settled promise reach its handlers. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** Keep, of a rejection, the fields the model pins for it. */
function project(actual: Outcome, expected: Outcome | undefined): Outcome {
  if (actual.state !== "rejected" || expected?.state !== "rejected") return actual;
  const projected: Record<string, unknown> = { state: "rejected", code: actual.code };
  if ("name" in expected) projected.name = actual.name;
  if ("message" in expected) projected.message = actual.message;
  return projected as Outcome;
}

/** What a re-entrant operation needs. The model and the harness both offer it. */
type Side = Pick<ConsumerModel, "set" | "abort" | "close" | "dispose" | "newSignal"> & {
  call(...parameters: Parameters<ConsumerModel["call"]>): number | void;
  inbound(transport: number, message: InboundSpec): void;
  reconnect(closeOnDispose: boolean): "attached" | "threw";
};

/**
 * The re-entrant operations armed for one side. Each side has its own, and
 * picks signals and transports from its own state: the model runs a whole
 * operation, nested ones included, before the proxy runs it.
 */
class Reentry {
  private armed: { at: ReentryPoint; skip: number; ops: ReentrantOp[] }[] = [];
  /** What nested `set()` and `reconnect()` calls answered, in order. */
  readonly answers: (string | null | undefined)[] = [];

  constructor(
    private readonly side: Side,
    private readonly counts: { signals: () => number; transports: () => number },
    private readonly onCall: (index: number | void, op: Extract<ReentrantOp, { t: "setWithAck" | "invoke" }>) => void,
  ) {}

  arm(op: Reenter): void {
    this.armed.push({ at: op.at, skip: op.skip, ops: op.ops });
  }

  disarm(): void {
    this.armed = [];
  }

  /** Returns whether anything ran. `reply` answers the message being sent, if there is one to answer. */
  reach(at: ReentryPoint, reply: ((value: InboundValue) => void) | null): boolean {
    const index = this.armed.findIndex((entry) => entry.at === at);
    if (index < 0) return false;
    const entry = this.armed[index];
    if (entry.skip-- > 0) return false;
    // Taken out first: what it does may reach the same point again.
    this.armed.splice(index, 1);
    for (const op of entry.ops) this.apply(op, reply);
    return true;
  }

  private apply(op: ReentrantOp, reply: ((value: InboundValue) => void) | null): void {
    const newest = this.counts.transports() - 1;
    switch (op.t) {
      case "set":
        this.answers.push(this.side.set(op.name, op.value));
        return;
      case "setWithAck":
        this.onCall(this.side.call("set-ack", op.name, [op.value], op.timeout, this.signalFor(op.signal)), op);
        return;
      case "invoke":
        this.onCall(this.side.call("invoke", op.name, op.args, op.timeout, this.signalFor(op.signal)), op);
        return;
      case "abort": {
        const count = this.counts.signals();
        if (count > 0) this.side.abort(count - 1 - (op.signal % count));
        return;
      }
      case "inbound":
        return this.side.inbound(newest, op.message);
      case "reply":
        return reply?.(op.value);
      case "close":
        return this.side.close(newest);
      case "reconnect":
        this.answers.push(this.side.reconnect(op.closeOnDispose));
        return;
      case "dispose":
        return this.side.dispose();
      case "reenter":
        return this.arm(op);
    }
  }

  private signalFor(spec: SignalSpec): number | null {
    if (spec.k === "none") return null;
    const count = this.counts.signals();
    if (spec.k === "reuse" && count > 0) return spec.signal % count;
    return this.side.newSignal(spec.k === "aborted");
  }
}

export async function runConsumer(run: ConsumerRun): Promise<void> {
  vi.useFakeTimers();
  try {
    const model = new ConsumerModel({
      properties: PROPERTIES,
      inputs: DECLARATION.inputs.map((input) => input.name),
      commands: DECLARATION.commands.map((command) => command.name),
      maxPreSyncQueue: run.maxPreSyncQueue,
      syncTimeoutMs: run.syncTimeoutMs,
      defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    });
    const real = new ConsumerHarness(run);
    /** Calls made with `timeoutMs: 0`: the only ones that may stay pending for ever. */
    const withoutDeadline = new Set<number>();

    const modelReentry = new Reentry(
      model,
      { signals: () => model.signals.length, transports: () => model.outbound.length },
      (index, op) => {
        if (op.timeout.k === "ms" && op.timeout.ms === 0) withoutDeadline.add(index as number);
      },
    );
    model.reenter = (at, sending) => {
      const call = sending?.call ?? null;
      modelReentry.reach(
        at,
        call === null
          ? null
          : (value) => model.inbound(sending!.transport, { t: "return", target: { k: "call", call }, value }),
      );
    };
    const realReentry = new Reentry(
      real as Side,
      { signals: () => real.signals.length, transports: () => real.transports.length },
      () => {},
    );
    real.reenter = (at, sending) => {
      const id = sending?.id ?? null;
      const ran = realReentry.reach(at, id === null ? null : (value) => real.replyTo(sending!.transport, id, value));
      if (ran) real.reentered = true;
    };

    const check = async (label: string): Promise<void> => {
      await settle();
      const disposed = model.lifecycle === "Disposed";
      const actual = real.observe(model.outbound, disposed);
      const expected = {
        outbound: model.outbound,
        released: model.released,
        cache: disposed
          ? null
          : Object.fromEntries(
              PROPERTIES.map((name) => [name, { present: model.cache.has(name), value: model.cache.get(name) }]),
            ),
        calls: model.calls.map((call) => call.outcome),
        settled: model.settled,
        deliveries: model.subscribers.map((subscriber) => subscriber.deliveries),
      };
      actual.calls = actual.calls.map((outcome, index) => project(outcome, expected.calls[index]));
      try {
        expect(real.violations).toEqual([]);
        expect(realReentry.answers, "what nested set() and reconnect() calls answered").toEqual(modelReentry.answers);
        expect(actual).toStrictEqual(expected);
        // No timer and no abort listener outlives what it was installed for:
        // at most one per deadline that can still fire, and one per unsettled
        // call that carries a signal. After dispose() both bounds are zero.
        expect(vi.getTimerCount(), "timers the proxy holds").toBeLessThanOrEqual(model.liveDeadlines());
        expect(real.liveAbortListeners(), "abort listeners the proxy holds").toBeLessThanOrEqual(
          model.callsListeningForAbort(),
        );
      } catch (error) {
        (error as Error).message = `${label}\n${(error as Error).message}`;
        throw error;
      }
    };

    const transportAt = (via: number): number => {
      const count = model.outbound.length;
      return count - 1 - (via % count);
    };

    const signalFor = (spec: SignalSpec): number | null => {
      if (spec.k === "none") return null;
      if (spec.k === "reuse" && model.signals.length > 0) return spec.signal % model.signals.length;
      const aborted = spec.k === "aborted";
      model.newSignal(aborted);
      return real.newSignal(aborted);
    };

    /**
     * Point a `return` / `throw` at a call that exists, counting back from
     * the newest. The model's state picks the input here; it does not decide
     * what the input does.
     */
    const resolveTarget = (message: InboundSpec): InboundSpec => {
      if (message.t !== "return" && message.t !== "throw") return message;
      const target = message.target;
      if (target.k !== "call" && target.k !== "pending") return message;
      const awaitingReply = model.sentCalls();
      if (target.k === "pending" && awaitingReply.length > 0) {
        const call = awaitingReply[awaitingReply.length - 1 - (target.nth % awaitingReply.length)];
        return { ...message, target: { k: "call", call } };
      }
      const count = model.calls.length;
      if (count === 0) return { ...message, target: { k: "unknownId" } };
      const back = target.k === "call" ? target.call : target.nth;
      return { ...message, target: { k: "call", call: count - 1 - (back % count) } };
    };

    const apply = async (op: ConsumerOp): Promise<void> => {
      switch (op.t) {
        case "set":
          expect(real.set(op.name, op.value), "the code set() threw").toBe(model.set(op.name, op.value));
          return;
        case "setWithAck":
        case "invoke": {
          const kind = op.t === "setWithAck" ? "set-ack" : "invoke";
          const payload = op.t === "setWithAck" ? [op.value] : op.args;
          const signal = signalFor(op.signal);
          const index = model.call(kind, op.name, payload, op.timeout, signal);
          real.call(kind, op.name, payload, op.timeout, signal);
          if (op.timeout.k === "ms" && op.timeout.ms === 0) withoutDeadline.add(index);
          return;
        }
        case "abort": {
          if (model.signals.length === 0) return;
          const signal = model.signals.length - 1 - (op.signal % model.signals.length);
          model.abort(signal);
          real.abort(signal);
          return;
        }
        case "advance":
          model.advance(op.ms);
          await vi.advanceTimersByTimeAsync(op.ms);
          return;
        case "inbound": {
          const transport = transportAt(op.via);
          const message = resolveTarget(op.message);
          model.inbound(transport, message);
          real.inbound(transport, message);
          return;
        }
        case "close": {
          const transport = transportAt(op.via);
          model.close(transport);
          real.close(transport);
          return;
        }
        case "failNextSend":
          model.armSendFailure();
          real.armSendFailure();
          return;
        case "reconnect":
          expect(real.reconnect(op.closeOnDispose), "reconnect()").toBe(model.reconnect());
          return;
        case "dispose":
          model.dispose();
          real.dispose();
          return;
        case "bind":
          // What a disposed proxy reads is implementation-defined.
          if (model.lifecycle === "Disposed") return;
          model.bind();
          real.bind();
          return;
        case "unbind": {
          if (model.subscribers.length === 0) return;
          const subscriber = op.subscriber % model.subscribers.length;
          model.unbind(subscriber);
          real.unbind(subscriber);
          return;
        }
        case "reenter":
          modelReentry.arm(op);
          realReentry.arm(op);
          return;
      }
    };

    await check("after construction");
    // One subscriber from the start, so that every run observes what is
    // delivered; the run may add and remove others.
    await apply({ t: "bind" });
    await check("after the first bind()");
    for (const [index, op] of run.ops.entries()) {
      const label = `step ${index}: ${JSON.stringify(op)}`;
      try {
        await apply(op);
      } catch (error) {
        (error as Error).message = `${label}\n${(error as Error).message}`;
        throw error;
      }
      await check(label);
    }

    // What was armed and never reached stays out of the checks below.
    modelReentry.disarm();
    realReentry.disarm();

    // Once every deadline has fired, only a call without one may be pending.
    await apply({ t: "advance", ms: 2 * DEFAULT_TIMEOUT_MS + 1 });
    await check("after every deadline");
    expect(
      model.pendingCalls().filter((index) => !withoutDeadline.has(index)),
      "calls with a deadline that are still pending after it",
    ).toEqual([]);

    // After dispose() every call has settled, exactly once, and the proxy
    // holds no timer and no abort listener.
    await apply({ t: "dispose" });
    await check("after the final dispose()");
    expect(real.calls.map((call) => call.settleCount), "times each call settled").toEqual(real.calls.map(() => 1));
    expect(vi.getTimerCount(), "timers left after dispose()").toBe(0);
    expect(real.liveAbortListeners(), "abort listeners left after dispose()").toBe(0);

    // A disposed proxy stays inert whatever happens around it.
    for (let back = 0; back < model.signals.length; back++) await apply({ t: "abort", signal: back });
    for (let via = 0; via < model.outbound.length; via++) {
      await apply({
        t: "inbound",
        via,
        message: { t: "sync", sync: { shape: "ok", props: [["a", { k: "value", v: 1 }]], omitEmptyLists: true } },
      });
      await apply({ t: "inbound", via, message: { t: "return", target: { k: "call", call: 0 }, value: { k: "absent" } } });
      await apply({ t: "close", via });
    }
    await apply({ t: "advance", ms: DEFAULT_TIMEOUT_MS });
    await check("a disposed proxy is inert");
    expect(vi.getTimerCount(), "timers left on a disposed proxy").toBe(0);
  } finally {
    vi.useRealTimers();
  }
}
