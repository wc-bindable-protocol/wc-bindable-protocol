import { ready } from "../fixture.js";
import template from "./App.marko";

const instance = template.mount({}, document.getElementById("root"));
window.__unmount = () => instance.destroy();
ready();
