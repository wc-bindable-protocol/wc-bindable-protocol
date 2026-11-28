import { ref, onMounted, onUnmounted, reactive } from "vue";
import type { Ref } from "vue";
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
   * several events in a row, or the same value twice, can reach a watcher or
   * a render as one change. This callback sees every one of them. Use it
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
  initialValues: Partial<V> = {},
  options: UseWcBindableOptions = {},
): { ref: Ref<T | null>; values: V } {
  const templateRef = ref<T | null>(null) as Ref<T | null>;
  const values = reactive<V>({ ...initialValues } as V);

  let unbind: (() => void) | undefined;

  onMounted(() => {
    const el = templateRef.value;
    if (!el) return;

    // No `isWcBindable()` gate: bind() already returns a no-op cleanup for
    // a non-bindable target, and the gate is precisely what defeated
    // `syncOn: "define"` — it fails for a not-yet-upgraded custom element,
    // and onMounted does not run again to notice the upgrade.
    unbind = bind(el, (name, value) => {
      (values as Record<string, unknown>)[name] = value;
      // Read at call time, so the caller may replace `options.onUpdate`.
      options.onUpdate?.(name, value);
    }, { syncOn: options.syncOn ?? "define" });
  });

  onUnmounted(() => {
    unbind?.();
  });

  return { ref: templateRef, values: values as V };
}
