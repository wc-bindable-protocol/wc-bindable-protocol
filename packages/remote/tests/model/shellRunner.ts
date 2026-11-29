/**
 * Applies one generated run to the reference model and to a real
 * `RemoteShellProxy`, comparing the two after every operation and checking
 * the end-of-run invariants.
 */
import { expect } from "vitest";
import { ShellHarness } from "./shellHarness.js";
import { ShellModel } from "./shellModel.js";
import type { ClientSpec, IdSpec, PropertyName, PropertyState, ShellOp, ShellRun } from "./shellOps.js";

/** Let every settled promise reach its handlers. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** `JSON.stringify` drops a key that holds `undefined`; a log entry must not hide one. */
function printable(op: unknown): string {
  return JSON.stringify(op, (_key, value) => (value === undefined ? "<undefined>" : value));
}

export async function runShell(run: ShellRun): Promise<void> {
  let nextId = 0;
  let model!: ShellModel;

  /** Give a message a concrete id. The model's state picks it; it does not decide what the id does. */
  const resolveId = (id: IdSpec): IdSpec => {
    if (id.k === "fresh") return { k: "id", id: `id-${nextId++}` };
    if (id.k === "unanswered") {
      const unanswered = model?.unansweredIds() ?? [];
      if (unanswered.length === 0) return { k: "id", id: `id-${nextId++}` };
      return { k: "id", id: unanswered[unanswered.length - 1 - (id.nth % unanswered.length)] };
    }
    return id;
  };
  const resolveMessage = (message: ClientSpec): ClientSpec =>
    message.t === "set" || message.t === "cmd" ? { ...message, id: resolveId(message.id) } : message;
  /** A message a getter delivers gets its id when the getter is installed. */
  const resolveState = (state: PropertyState): PropertyState =>
    state.k !== "effects"
      ? state
      : {
          ...state,
          effects: state.effects.map((effect) =>
            effect.e === "inbound" ? { ...effect, message: resolveMessage(effect.message) } : effect,
          ),
        };

  const initial = Object.fromEntries(
    (["a", "b", "c"] as const).map((name) => [name, resolveState(run.initial[name])]),
  ) as Record<PropertyName, PropertyState>;
  model = new ShellModel(initial);
  const real = new ShellHarness({ closeOnDispose: run.closeOnDispose, initial });

  const check = async (label: string): Promise<void> => {
    model.flush();
    await settle();
    const actual = real.observe(model.outbound);
    const expected = { outbound: model.outbound, coreLog: model.coreLog, released: model.released };
    try {
      expect(real.violations).toEqual([]);
      expect(actual).toStrictEqual(expected);
    } catch (error) {
      (error as Error).message = `${label}\n${(error as Error).message}`;
      throw error;
    }
  };

  const apply = (op: ShellOp): void => {
    switch (op.t) {
      case "inbound": {
        const message = resolveMessage(op.message);
        model.inbound(message);
        real.inbound(message);
        return;
      }
      case "emitA":
        model.emitA(op.value);
        real.emitA(op.value);
        return;
      case "emitBC":
        model.emitBC(op.detail);
        real.emitBC(op.detail);
        return;
      case "state": {
        const state = resolveState(op.state);
        model.setState(op.property, state);
        real.setState(op.property, state);
        return;
      }
      case "scriptY":
        model.scriptY(op.script);
        real.scriptY(op.script);
        return;
      case "scriptRun":
        model.scriptRun(op.script);
        real.scriptRun(op.script);
        return;
      case "settleJob": {
        const running = model.runningJobs();
        if (running.length === 0) return;
        const job = running[running.length - 1 - (op.nth % running.length)];
        model.settleJob(job, op.outcome);
        real.settleJob(job, op.outcome);
        return;
      }
      case "failNextSend":
        model.armSendFailure();
        real.armSendFailure();
        return;
      case "close":
        model.dispose();
        real.close();
        return;
      case "dispose":
        model.dispose();
        real.dispose();
        return;
    }
  };

  await check("after construction");
  // The shell subscribes to each declared property's event when it is constructed.
  expect(real.core.liveListeners, "listeners on the Core while the shell is alive").toBe(3);

  for (const [index, op] of run.ops.entries()) {
    apply(op);
    await check(`step ${index}: ${printable(op)}`);
  }

  // After dispose() the shell has released the transport exactly once and
  // holds no listener on the Core.
  apply({ t: "dispose" });
  await check("after the final dispose()");
  expect(model.released, "times the transport was released").toBe(1);
  expect(real.core.liveListeners, "listeners left on the Core after dispose()").toBe(0);

  // A disposed shell stays inert: it touches neither the Core nor the wire,
  // and a command that was still running gets no reply when it settles.
  apply({ t: "inbound", message: { t: "sync" } });
  apply({ t: "inbound", message: { t: "set", id: { k: "fresh" }, name: "x", value: 1, fault: "none" } });
  apply({ t: "inbound", message: { t: "cmd", id: { k: "fresh" }, name: "run", args: [], fault: "none" } });
  apply({ t: "emitA", value: { k: "json", v: 1 } });
  apply({ t: "emitBC", detail: { b: { k: "undefined" }, c: { k: "json", v: 2 } } });
  for (let remaining = model.runningJobs().length; remaining > 0; remaining--) {
    apply({ t: "settleJob", nth: 0, outcome: { k: "resolve", value: { k: "json", v: "late" } } });
  }
  apply({ t: "close" });
  apply({ t: "dispose" });
  await check("a disposed shell is inert");
}
