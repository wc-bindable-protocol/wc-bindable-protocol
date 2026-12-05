import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import { bind, type BindOptions } from "@wc-bindable/core";

export interface WcBindableOptions {
  /**
   * Forwarded to `bind()`. Defaults to `"define"` so an element whose
   * definition arrives after the directive runs still binds — see SPEC.md
   * § Deferring Discovery Until Definition. Pass `"call"` to opt back into
   * the historical behavior, where a not-yet-upgraded element is skipped
   * permanently.
   */
  syncOn?: BindOptions["syncOn"];
}

export type WcBindableDirective = (
  el: HTMLElement,
  accessor: Accessor<(name: string, value: unknown) => void>,
  options?: WcBindableOptions,
) => void;

/**
 * A directive, for `use:wcBindable`. Solid 2 has no `use:` directives: there,
 * and in Solid 1 as well, {@link wcBindableRef} does the same as a `ref`.
 */
export const wcBindable: WcBindableDirective = (el, accessor, options = {}) => {
  // The cleanup first: where Solid refuses one (Solid 2, in a `ref` callback),
  // nothing is left bound.
  let unbind: (() => void) | undefined;
  onCleanup(() => unbind?.());

  // No `isWcBindable()` gate: bind() already returns a no-op cleanup for a
  // non-bindable target, and the gate is precisely what defeated
  // `syncOn: "define"` — it fails for a not-yet-upgraded custom element,
  // and the directive body does not run again to notice the upgrade.
  unbind = bind(el, (name, value) => {
    accessor()(name, value);
  }, { syncOn: options.syncOn ?? "define" });
};

/**
 * Makes a `ref` that binds the element it is given and calls `onUpdate` for
 * every update: `<my-input ref={wcBindableRef((name, value) => …)} />`.
 *
 * The binding ends with the owner under which `wcBindableRef` was called.
 * Written in JSX, that is the branch that renders the element.
 */
export function wcBindableRef(
  onUpdate: (name: string, value: unknown) => void,
  options: WcBindableOptions = {},
): (el: HTMLElement) => void {
  let unbind: (() => void) | undefined;
  onCleanup(() => unbind?.());

  return (el) => {
    unbind?.();
    unbind = bind(el, onUpdate, { syncOn: options.syncOn ?? "define" });
  };
}

/**
 * Whether a cleanup can be registered where a `ref` callback runs.
 *
 * Solid 1 runs the callback under the owner of the branch that renders the
 * element, and a cleanup registered there runs when that branch goes. Solid 2
 * forbids it: its development build throws, which stops the application. The
 * owner of Solid 1 lists its cleanups (`cleanups`, in the type `Owner`), the
 * owner of Solid 2 does not.
 */
function refsMayCleanUp(): boolean {
  const owner = getOwner();
  return owner !== null && "cleanups" in owner;
}

/**
 * Solid 2 refuses a write that is made while a component or a computation
 * runs, unless the signal says that this is intended. Here it is: an element
 * dispatches its events synchronously, from wherever an input is assigned or
 * a command is called. Solid 1 does not have the option and ignores it.
 */
const SIGNAL_OPTIONS: object = { ownedWrite: true };

export function createWcBindable<
  V extends object = Record<string, unknown>,
>(
  initialValues: V,
  options?: WcBindableOptions,
): readonly [Accessor<V>, (el: HTMLElement) => void];
export function createWcBindable<
  V extends object = Record<string, unknown>,
>(
  initialValues?: Partial<V>,
  options?: WcBindableOptions,
): readonly [Accessor<Partial<V>>, (el: HTMLElement) => void];
export function createWcBindable<
  V extends object = Record<string, unknown>,
>(initialValues: Partial<V> = {}, options: WcBindableOptions = {}) {
  const [values, setValues] = createSignal<V>(initialValues as V, SIGNAL_OPTIONS);
  const onUpdate = (name: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [name]: value }));
  };

  // For Solid 2, and for a directive that is called without an owner: one
  // binding at a time, which ends with the owner of this call.
  let unbind: (() => void) | undefined;
  if (getOwner() !== null) onCleanup(() => unbind?.());

  const directive = (el: HTMLElement) => {
    if (refsMayCleanUp()) {
      wcBindable(el, () => onUpdate, options);
      return;
    }
    unbind?.();
    unbind = bind(el, onUpdate, { syncOn: options.syncOn ?? "define" });
  };

  return [values, directive] as const;
}
