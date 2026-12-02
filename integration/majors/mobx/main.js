import { ready, shown } from "../fixture.js";
import { autorun } from "mobx";
import { createWcBindable, wcBindable } from "@wc-bindable/mobx";

const root = document.getElementById("root");
root.innerHTML = '<my-late id="target"></my-late><span id="out"></span>';
const target = root.querySelector("#target");
const out = root.querySelector("#out");

const binder = createWcBindable();
binder.bind(target);
const unbind = wcBindable(target, (name, value) => { window.__updates.push(`${name}=${value}`); });
const stop = autorun(() => { out.textContent = shown(binder.state); });
window.__unmount = () => {
  stop();
  unbind();
  binder.unbind();
};
ready();
