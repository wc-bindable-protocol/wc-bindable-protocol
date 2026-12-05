import { Signal } from "signal-polyfill";
import { bind, type BindOptions } from "@wc-bindable/core";

export type UnbindFn = () => void;
export type OnUpdate = (name: string, value: unknown) => void;

export interface WcBindableOptions {
  /**
   * Forwarded to `bind()`. Note the two different defaults: `wcBindable()`
   * uses `"define"`, while `createWcBindable().bind()` uses
   * `["define", "connect"]` because it is handed a detached element. Pass
   * `"call"` to opt back into the historical synchronous behavior.
   */
  syncOn?: BindOptions["syncOn"];
}

export function wcBindable(
  el: Element,
  onUpdate: OnUpdate,
  options: WcBindableOptions = {},
): UnbindFn {
  // No `isWcBindable()` gate: bind() already returns a no-op cleanup for a
  // non-bindable target, and the gate is precisely what defeated
  // `syncOn: "define"` — it fails for a not-yet-upgraded custom element,
  // and nothing re-runs this call on upgrade.
  return bind(el, onUpdate, { syncOn: options.syncOn ?? "define" });
}

export type WcBindableSignals<V extends object> = {
  [K in keyof V]: Signal.State<V[K]>;
};

export interface WcBindableBinder<
  V extends object,
  S = WcBindableSignals<V>,
> {
  readonly signals: S;
  bind(el: Element): void;
  unbind(): void;
}

export function createWcBindable<V extends object = Record<string, unknown>>(
  initialValues: V,
  options?: WcBindableOptions,
): WcBindableBinder<V>;
export function createWcBindable<V extends object = Record<string, unknown>>(
  initialValues?: Partial<V>,
  options?: WcBindableOptions,
): WcBindableBinder<V, Partial<WcBindableSignals<V>>>;
export function createWcBindable<V extends object = Record<string, unknown>>(
  initialValues: Partial<V> = {},
  options: WcBindableOptions = {},
): WcBindableBinder<V> {
  const signals = {} as Record<string, Signal.State<unknown>>;
  for (const key of Object.keys(initialValues) as (keyof V)[]) {
    signals[key as string] = new Signal.State(
      (initialValues as Record<string, unknown>)[key as string],
    );
  }

  let unbindFn: UnbindFn | null = null;

  return {
    get signals() {
      return signals as WcBindableSignals<V>;
    },
    bind(el) {
      if (unbindFn) {
        unbindFn();
        unbindFn = null;
      }
      // syncOn: ["define", "connect"] because this binder is handed a
      // detached element built from a definition that may not have loaded
      // yet, and both deferrals are needed:
      //   - "define" so a not-yet-upgraded element is not skipped
      //     permanently. Without it, the discovery gate fails and nothing
      //     re-runs when the definition arrives.
      //   - "connect" so the initial-value read still happens after the
      //     element is attached, and users do not have to sequence bind()
      //     after appendChild() manually.
      // The `isWcBindable()` gate is gone for the same reason: it ran
      // before "define" could ever help.
      unbindFn = bind(el, (name, value) => {
        const existing = signals[name];
        if (existing) {
          existing.set(value);
        } else {
          signals[name] = new Signal.State(value);
        }
      }, { syncOn: options.syncOn ?? ["define", "connect"] });
    },
    unbind() {
      if (unbindFn) {
        unbindFn();
        unbindFn = null;
      }
    },
  };
}
