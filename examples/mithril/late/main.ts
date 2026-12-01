import m from "mithril";
import { createWcBindable } from "@wc-bindable/mithril";
import { ready, shown } from "../../late-fixture.ts";

const App = () => {
  const binder = createWcBindable<{ value?: string }>();
  return {
    // A component's oncreate runs after its children's, so after the bind.
    oncreate: ready,
    view: () => [
      m("my-late", { id: "target", oncreate: binder.oncreate, onremove: binder.onremove }),
      m("span", { id: "out" }, shown(binder.values.value)),
    ],
  };
};

m.mount(document.getElementById("root")!, App);
