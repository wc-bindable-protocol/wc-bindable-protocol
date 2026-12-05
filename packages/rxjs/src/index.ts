import { BehaviorSubject } from "rxjs";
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

export type WcBindableSubjects<V extends object> = {
  [K in keyof V]: BehaviorSubject<V[K]>;
};

export interface WcBindableBinder<
  V extends object,
  S = WcBindableSubjects<V>,
> {
  readonly subjects: S;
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
): WcBindableBinder<V, Partial<WcBindableSubjects<V>>>;
export function createWcBindable<V extends object = Record<string, unknown>>(
  initialValues: Partial<V> = {},
  options: WcBindableOptions = {},
): WcBindableBinder<V> {
  const subjects = {} as Record<string, BehaviorSubject<unknown>>;
  for (const key of Object.keys(initialValues) as (keyof V)[]) {
    subjects[key as string] = new BehaviorSubject<unknown>(
      (initialValues as Record<string, unknown>)[key as string],
    );
  }

  let unbindFn: UnbindFn | null = null;

  return {
    get subjects() {
      return subjects as WcBindableSubjects<V>;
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
        const existing = subjects[name];
        if (existing) {
          existing.next(value);
        } else {
          subjects[name] = new BehaviorSubject<unknown>(value);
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
