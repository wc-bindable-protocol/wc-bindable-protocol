import { ready, shown } from "../fixture.js";
import { createSignal, Show } from "solid-js";
import { render } from "@solidjs/web";
import { createWcBindable, wcBindableRef } from "@wc-bindable/solid";

const [visible, setVisible] = createSignal(true);

function App() {
  const [values, directive] = createWcBindable();
  return (
    <>
      <Show when={visible()}>
        <my-late id="target" ref={directive} />
        <my-late id="called" ref={wcBindableRef((name, value) => { window.__updates.push(`${name}=${value}`); })} />
      </Show>
      <span id="out">{shown(values())}</span>
    </>
  );
}

const root = document.getElementById("root");
window.__unmount = render(() => <App />, root);
window.__setVisible = (value) => { setVisible(value); };
ready();
