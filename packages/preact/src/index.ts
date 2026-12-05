import { useState, useEffect, useCallback, useRef } from "preact/hooks";
import { bind, type BindOptions } from "@wc-bindable/core";

export interface UseWcBindableOptions {
  /**
   * Forwarded to `bind()`. Defaults to `"define"` so an element whose
   * definition arrives after this component mounts still binds — see
   * SPEC.md § Deferring Discovery Until Definition. Pass `"call"` to opt
   * back into the historical behavior, where a not-yet-upgraded element is
   * skipped permanently.
   */
  syncOn?: BindOptions["syncOn"];
  /**
   * Called for every update `bind()` delivers — each value of the initial
   * sync, then each event — with the property name and the value, at the
   * moment `values` is updated.
   *
   * `values` holds state: it keeps the latest value per property, so
   * several events in a row, or the same value twice, can reach a render or
   * a watcher as one change. This callback sees every one of them. Use it
   * for an output whose events are occurrences rather than state — a
   * message, a notification, a completed request.
   *
   * It runs synchronously inside the element's event dispatch, outside
   * rendering, and an exception it throws propagates the way one thrown
   * from an event listener does.
   */
  onUpdate?: (name: string, value: unknown) => void;
}

export function useWcBindable<
  T extends HTMLElement,
  V extends object = Record<string, unknown>,
>(
  initialValues: V,
  options?: UseWcBindableOptions,
): readonly [(node: T | null) => void, V, T | null];
export function useWcBindable<
  T extends HTMLElement,
  V extends object = Record<string, unknown>,
>(
  initialValues?: Partial<V>,
  options?: UseWcBindableOptions,
): readonly [(node: T | null) => void, Partial<V>, T | null];
export function useWcBindable<
  T extends HTMLElement,
  V extends object = Record<string, unknown>,
>(initialValues: Partial<V> = {}, options: UseWcBindableOptions = {}) {
  const [el, setEl] = useState<T | null>(null);
  const [values, setValues] = useState<V>(initialValues as V);
  const syncOn = options.syncOn ?? "define";

  const ref = useCallback((node: T | null) => setEl(node), []);

  // The caller's `onUpdate` is read through a ref so that passing a new
  // function on every render does not tear the binding down and rebuild it.
  // This effect is declared before the one that binds, so within a commit
  // the ref is current before any initial sync runs.
  const onUpdateRef = useRef(options.onUpdate);
  useEffect(() => {
    onUpdateRef.current = options.onUpdate;
  });

  const onUpdate = useCallback((name: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    onUpdateRef.current?.(name, value);
  }, []);

  useEffect(() => {
    if (!el) return;

    // No `isWcBindable()` gate: bind() already returns a no-op cleanup for
    // a non-bindable target, and the gate is precisely what defeated
    // `syncOn: "define"` — it fails for a not-yet-upgraded custom element,
    // and because `el` keeps its identity across upgrade this effect never
    // re-runs to notice.
    return bind(el, onUpdate, { syncOn });
  }, [el, onUpdate, syncOn]);

  // `el` is the bound element — `null` until the ref has been attached —
  // for the things the hook does not do: calling a command, assigning an
  // input, adding a listener.
  return [ref, values, el] as const;
}
