import { onMount } from "solid-js";
import { render } from "solid-js/web";
import { createWcBindable } from "../../../packages/solid/src/index.ts";
import { ready, shown } from "../../late-fixture.ts";

declare module "solid-js" {
  namespace JSX {
    interface IntrinsicElements {
      "my-late": { id?: string; ref?: (el: HTMLElement) => void };
    }
  }
}

function App() {
  const [values, directive] = createWcBindable<{ value?: string }>();
  onMount(ready);
  return (
    <>
      <my-late id="target" ref={directive} />
      <span id="out">{shown(values().value)}</span>
    </>
  );
}

render(App, document.getElementById("root")!);
