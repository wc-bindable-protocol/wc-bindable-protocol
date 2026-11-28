import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import * as Vue from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import ts from "typescript";
import type { WcBindableDeclaration } from "@wc-bindable/core";
import { useWcBindable } from "../src/index.js";

// The README's first example is a `<script setup>` SFC. This test compiles
// that exact text and mounts it, because the way a template attaches a ref
// in `<script setup>` is easy to get wrong: `:ref="x"` evaluates to the
// ref's value (`null`) and attaches nothing, silently. The other tests in
// this package use render functions and cannot see that.

// vitest runs from the repository root, or from this package for
// `npm test --workspace`; under happy-dom `import.meta.url` is not a file URL.
const readmePath = [resolve("packages/vue/README.md"), resolve("README.md")]
  .find((path) => {
    try { return readFileSync(path, "utf8").startsWith("# @wc-bindable/vue"); } catch { return false; }
  });
if (!readmePath) throw new Error("could not locate packages/vue/README.md");
const readme = readFileSync(readmePath, "utf8");

function firstVueExample(): string {
  const match = /```vue\r?\n([\s\S]*?)```/.exec(readme);
  if (!match) throw new Error("README.md has no ```vue example");
  return match[1];
}

/**
 * Compile an SFC the way a build tool does, then evaluate it with `vue` and
 * the adapter supplied by hand (the compiled module's imports cannot be
 * resolved from a string).
 */
function compileSfc(source: string): Vue.Component {
  const { descriptor, errors } = parse(source);
  if (errors.length > 0) throw errors[0];
  const compiled = compileScript(descriptor, {
    id: "readme",
    inlineTemplate: true,
    templateOptions: { compilerOptions: { isCustomElement: (tag) => tag.includes("-") } },
  });
  const js = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const importFrom = (specifier: string, variable: string) =>
    new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${specifier}["'];?`, "g");
  const body = js
    .replace(importFrom("vue", "__vue"), (_m, names: string) => `const {${names.replace(/\bas\b/g, ":")}} = __vue;`)
    .replace(importFrom("@wc-bindable/vue", "__adapter"), (_m, names: string) => `const {${names}} = __adapter;`)
    .replace(/export default/, "return");
  if (/^\s*import\s/m.test(body)) throw new Error(`unhandled import in compiled SFC:\n${body}`);
  return new Function("__vue", "__adapter", body)(Vue, { useWcBindable }) as Vue.Component;
}

if (!customElements.get("my-input")) {
  const declaration: WcBindableDeclaration = {
    protocol: "wc-bindable",
    version: 1,
    properties: [{ name: "value", event: "my-input:value-changed" }],
  };
  class MyInput extends HTMLElement {
    static wcBindable = declaration;
    value = "from the element";
  }
  customElements.define("my-input", MyInput);
}

describe("README usage example", () => {
  it("attaches the ref with the static form", () => {
    const example = firstVueExample();

    expect(example).toMatch(/<my-input\s+ref="\w+"/);
    expect(example).not.toMatch(/:ref=/);
  });

  it("binds the element when compiled as <script setup>", async () => {
    const wrapper = mount(compileSfc(firstVueExample()), { attachTo: document.body });
    try {
      // The initial sync ran in onMounted: the element's value reached `values`.
      await Vue.nextTick();
      expect(wrapper.text()).toContain("Current value: from the element");

      const el = wrapper.element.parentElement!.querySelector("my-input")!;
      el.dispatchEvent(new CustomEvent("my-input:value-changed", { detail: "typed" }));
      await Vue.nextTick();
      expect(wrapper.text()).toContain("Current value: typed");
    } finally {
      wrapper.unmount();
    }
  });
});
