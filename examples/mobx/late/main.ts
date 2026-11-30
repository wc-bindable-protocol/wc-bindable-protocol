import { autorun } from "mobx";
import { createWcBindable } from "@wc-bindable/mobx";
import { ready, shown } from "../../late-fixture.ts";

const root = document.getElementById("root")!;
root.innerHTML = '<my-late id="target"></my-late><span id="out"></span>';
const target = root.querySelector("#target")!;
const out = root.querySelector("#out")!;

const binder = createWcBindable<{ value?: string }>({ value: undefined });
binder.bind(target);
autorun(() => {
  out.textContent = shown(binder.state.value);
});
ready();
