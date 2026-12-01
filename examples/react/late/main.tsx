import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { useWcBindable } from "../../../packages/react/src/index.ts";
import { ready, shown } from "../../late-fixture.ts";

function App() {
  const [ref, values, el] = useWcBindable<HTMLElement, { value?: string }>();
  // Declared after the hook, so in the commit in which the hook binds this runs after it.
  useEffect(() => {
    if (el) ready();
  }, [el]);
  return (
    <>
      {/* @ts-expect-error custom element */}
      <my-late id="target" ref={ref} />
      <span id="out">{shown(values.value)}</span>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
