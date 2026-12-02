import { ready, shown } from "../fixture.js";
import { Fragment, h, render } from "preact";
import { useEffect } from "preact/hooks";
import { useWcBindable } from "@wc-bindable/preact";

function App() {
  const [ref, values, el] = useWcBindable({}, {
    onUpdate: (name, value) => { window.__updates.push(`${name}=${value}`); },
  });
  useEffect(() => {
    if (el) ready();
  }, [el]);
  return h(Fragment, null,
    h("my-late", { id: "target", ref }),
    h("span", { id: "out" }, shown(values)),
  );
}

const root = document.getElementById("root");
render(h(App, null), root);
window.__unmount = () => render(null, root);
