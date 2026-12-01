import { LitElement, html } from "lit";
import { createRef, ref } from "lit/directives/ref.js";
import { WcBindableController } from "../../../packages/lit/src/index.ts";
import { ready, shown } from "../../late-fixture.ts";

class LitLateApp extends LitElement {
  protected createRenderRoot() {
    return this;
  }

  private target = createRef<HTMLElement>();
  private bound = new WcBindableController<{ value?: string }>(this, () => this.target.value);

  render() {
    return html`<my-late id="target" ${ref(this.target)}></my-late><span id="out">${shown(this.bound.values.value)}</span>`;
  }
}

customElements.define("lit-late-app", LitLateApp);
const app = document.createElement("lit-late-app") as LitLateApp;
document.getElementById("root")!.appendChild(app);
void app.updateComplete.then(ready);
