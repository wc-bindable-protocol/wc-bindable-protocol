import { createWcBindable } from "@wc-bindable/rxjs";
import { ready, shown } from "../../late-fixture.ts";

const root = document.getElementById("root")!;
root.innerHTML = '<my-late id="target"></my-late><span id="out"></span>';
const target = root.querySelector("#target")!;
const out = root.querySelector("#out")!;

const binder = createWcBindable<{ value: string | undefined }>({ value: undefined });
binder.bind(target);
binder.subjects.value.subscribe((value) => {
  out.textContent = shown(value);
});
ready();
