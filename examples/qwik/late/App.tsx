import { component$, useVisibleTask$ } from "@builder.io/qwik";
import { useWcBindable } from "../../../packages/qwik/src/index.ts";

export const App = component$(() => {
  const { ref, values } = useWcBindable<HTMLElement, { value?: string }>();
  // Declared after the adapter's own task, so it runs after the bind.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(() => {
    document.getElementById("ready")!.textContent = "ready";
  });
  return (
    <>
      <my-late id="target" ref={ref}></my-late>
      <span id="out">{values.value === undefined ? "" : String(values.value)}</span>
    </>
  );
});
