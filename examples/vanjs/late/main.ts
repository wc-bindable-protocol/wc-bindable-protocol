import van from "vanjs-core";
import { createWcBindable } from "@wc-bindable/vanjs";
import { ready, shown } from "../../late-fixture.ts";

const { span } = van.tags;
const binder = createWcBindable<{ value: string | undefined }>({ value: undefined });
const target = document.createElement("my-late");
target.id = "target";

van.add(
  document.getElementById("root")!,
  target,
  span({ id: "out" }, () => shown(binder.states.value.val)),
);
// After van.add() has inserted the element.
binder.bind(target);
ready();
