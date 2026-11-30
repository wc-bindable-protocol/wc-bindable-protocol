import { Component, h } from "@stencil/core";
import { WcBindableController } from "@wc-bindable/stencil";

/**
 * A fixture of the real-browser adapter suite (integration/adapters): the
 * controller is bound to `<my-late>`, a tag that is not defined when this
 * component renders. See examples/late-fixture.ts.
 */
@Component({ tag: "stencil-late-app", shadow: false })
export class StencilLateApp {
  private target?: HTMLElement;
  private bound = new WcBindableController<{ value?: string }>(
    this,
    () => this.target,
  );

  connectedCallback() {
    this.bound.connect();
  }

  disconnectedCallback() {
    this.bound.disconnect();
  }

  componentDidRender() {
    this.bound.update();
  }

  componentDidLoad() {
    document.getElementById("ready")!.textContent = "ready";
  }

  render() {
    const value = this.bound.values.value;
    return [
      <my-late id="target" ref={(el?: HTMLElement) => (this.target = el)}></my-late>,
      <span id="out">{value === undefined || value === null ? "" : String(value)}</span>,
    ];
  }
}
