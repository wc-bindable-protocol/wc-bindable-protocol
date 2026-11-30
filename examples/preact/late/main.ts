import { Fragment, h, render } from "preact";
import { useEffect } from "preact/hooks";
import { useWcBindable } from "../../../packages/preact/src/index.ts";
import { ready, shown } from "../../late-fixture.ts";

function App() {
  const [ref, values, el] = useWcBindable<HTMLElement, { value?: string }>();
  useEffect(() => {
    if (el) ready();
  }, [el]);
  return h(
    Fragment,
    null,
    h("my-late", { id: "target", ref } as Record<string, unknown>),
    h("span", { id: "out" }, shown(values.value)),
  );
}

render(h(App, null), document.getElementById("root")!);
