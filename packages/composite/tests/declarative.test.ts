import { describe, it, expect, beforeAll, vi } from "vitest";
import { bind, getWcBindableDeclaration } from "@wc-bindable/core";
import {
  defineComposite,
  registerCompositeDefinitions,
  COMPOSITE_TIERS_SYMBOL,
  silentLogger,
} from "../src/index.js";

// ---- source custom elements (defined once for this test file) ----

class S3UploaderElement extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1,
    properties: [{ name: "progress", event: "uploader:progress" }],
    inputs: [{ name: "file" }],
    commands: [{ name: "upload", async: true }],
  };
  progress = 0;
  file: unknown = null;
  uploads: unknown[][] = [];
  setProgress(v: number): void {
    this.progress = v;
    this.dispatchEvent(new CustomEvent("uploader:progress", { detail: v }));
  }
  async upload(...args: unknown[]): Promise<string> {
    this.uploads.push(args);
    return "ok";
  }
}

class AiAgentElement extends HTMLElement {
  static wcBindable = {
    protocol: "wc-bindable" as const,
    version: 1,
    properties: [{ name: "answer", event: "agent:answer" }],
    inputs: [{ name: "prompt" }],
    commands: [{ name: "run" }],
  };
  answer = "";
  prompt = "";
  setAnswer(v: string): void {
    this.answer = v;
    this.dispatchEvent(new CustomEvent("agent:answer", { detail: v }));
  }
  run(): string {
    return `run:${this.prompt}`;
  }
}

beforeAll(() => {
  customElements.define("s3-uploader", S3UploaderElement);
  customElements.define("ai-agent", AiAgentElement);
});

describe("defineComposite — programmatic", () => {
  it("awaits source definitions, then registers a composed element (C15)", async () => {
    const Ctor = await defineComposite({
      tagName: "composite-workbench-a",
      sources: [
        { id: "s3", tag: "s3-uploader" },
        { id: "ai", tag: "ai-agent" },
      ],
      logger: silentLogger,
    });
    // Static declaration is fully determined before any instance is observable.
    expect(Ctor.wcBindable.properties.map((p) => p.name)).toEqual(["s3.progress", "ai.answer"]);
    expect(customElements.get("composite-workbench-a")).toBe(Ctor);
  });

  it("produces instances that are observable wc-bindable shells", async () => {
    await defineComposite({
      tagName: "composite-workbench-b",
      sources: [
        { id: "s3", tag: "s3-uploader" },
        { id: "ai", tag: "ai-agent" },
      ],
      logger: silentLogger,
    });
    const el = document.createElement("composite-workbench-b");
    document.body.appendChild(el);

    const decl = getWcBindableDeclaration(el)!;
    expect(decl.properties.map((p) => p.name)).toEqual(["s3.progress", "ai.answer"]);

    const updates: [string, unknown][] = [];
    bind(el, (name, value) => updates.push([name, value]));

    // Reach into the instance's shadow source and drive an update.
    const s3 = el.shadowRoot!.querySelector("s3-uploader") as S3UploaderElement;
    s3.setProgress(33);
    expect(updates).toContainEqual(["s3.progress", 33]);

    el.remove();
  });

  it("materializes the T2 facade on the element instance", async () => {
    await defineComposite({
      tagName: "composite-workbench-c",
      sources: [
        { id: "s3", tag: "s3-uploader" },
        { id: "ai", tag: "ai-agent" },
      ],
      logger: silentLogger,
    });
    const el = document.createElement("composite-workbench-c") as HTMLElement & Record<string, unknown>;
    document.body.appendChild(el);

    // Input assignment delegates to the shadow source.
    el["ai.prompt"] = "hello";
    const ai = el.shadowRoot!.querySelector("ai-agent") as AiAgentElement;
    expect(ai.prompt).toBe("hello");

    // Command invocation delegates and returns the source result.
    const result = (el["ai.run"] as () => string)();
    expect(result).toBe("run:hello");

    // Tier claim is present and reflects the facade.
    expect((el as unknown as Record<symbol, { localFacade: boolean }>)[COMPOSITE_TIERS_SYMBOL].localFacade).toBe(true);

    el.remove();
  });
});

describe("registerCompositeDefinitions — declarative shadow DOM", () => {
  it("registers from a <template shadowroot> definition and exposes the explicit surface", async () => {
    // Build a definition element with a declarative-shadow-DOM-style template
    // wrapping the composed source elements (the unparsed-<template> fallback,
    // which works in environments without native DSD parsing). Scanning is
    // scoped to a dedicated container so the test is isolated from siblings.
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-d data-wc-composite-definition>
        <template shadowroot="open">
          <s3-uploader data-wc-source="s3"
            data-wc-expose="properties: progress; inputs: file; commands: upload"></s3-uploader>
          <ai-agent data-wc-source="ai"
            data-wc-expose="properties: answer; inputs: prompt; commands: run"></ai-agent>
        </template>
      </composite-dsd-d>`;
    document.body.appendChild(container);

    const [Ctor] = await registerCompositeDefinitions(container, { logger: silentLogger });
    expect(Ctor.wcBindable.properties.map((p) => p.name)).toEqual(["s3.progress", "ai.answer"]);
    expect(Ctor.wcBindable.inputs?.map((i) => i.name)).toEqual(["s3.file", "ai.prompt"]);
    expect(Ctor.wcBindable.commands?.map((c) => c.name)).toEqual(["s3.upload", "ai.run"]);

    // A plain instance of the registered tag composes its sources.
    const el = document.createElement("composite-dsd-d");
    document.body.appendChild(el);
    const updates: [string, unknown][] = [];
    bind(el, (name, value) => updates.push([name, value]));
    const ai = el.shadowRoot!.querySelector("ai-agent") as AiAgentElement;
    ai.setAnswer("42");
    expect(updates).toContainEqual(["ai.answer", "42"]);

    el.remove();
    container.remove();
  });

  it("supports shadowrootmode and auto-expose (no data-wc-expose)", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-e data-wc-composite-definition>
        <template shadowrootmode="open">
          <s3-uploader data-wc-source="s3"></s3-uploader>
        </template>
      </composite-dsd-e>`;
    document.body.appendChild(container);

    const [Ctor] = await registerCompositeDefinitions(container, { logger: silentLogger });
    // Auto-exposed: every source member under its default name.
    expect(Ctor.wcBindable.properties.map((p) => p.name)).toEqual(["s3.progress"]);
    expect(Ctor.wcBindable.inputs?.map((i) => i.name)).toEqual(["s3.file"]);
    expect(Ctor.wcBindable.commands?.map((c) => c.name)).toEqual(["s3.upload"]);
    container.remove();
  });

  it("includes the root element itself when it is a definition (Open Q2)", async () => {
    const def = document.createElement("composite-dsd-root");
    def.setAttribute("data-wc-composite-definition", "");
    def.innerHTML = `
      <template shadowrootmode="open">
        <s3-uploader data-wc-source="s3"></s3-uploader>
      </template>`;
    document.body.appendChild(def);

    // Pass the definition element itself as the scan root.
    const ctors = await registerCompositeDefinitions(def, { logger: silentLogger });
    expect(ctors).toHaveLength(1);
    expect(ctors[0].wcBindable.properties.map((p) => p.name)).toEqual(["s3.progress"]);
    def.remove();
  });
});

describe("defineComposite — concurrency, idempotency & validation", () => {
  it("dedupes concurrent same-tick calls for one tag without a define() race (Finding 1)", async () => {
    const opts = {
      tagName: "composite-concurrent",
      sources: [{ id: "s3", tag: "s3-uploader" }],
      logger: silentLogger,
    };
    // Both calls run in the same tick, before either has reached define().
    const [a, b] = await Promise.all([defineComposite(opts), defineComposite(opts)]);
    expect(a).toBe(b); // shared single registration
    expect(customElements.get("composite-concurrent")).toBe(a);
  });

  it("returns the same constructor on a later re-call (idempotent, Open Q1)", async () => {
    const opts = {
      tagName: "composite-idempotent",
      sources: [{ id: "s3", tag: "s3-uploader" }],
      logger: silentLogger,
    };
    const first = await defineComposite(opts);
    const second = await defineComposite(opts);
    expect(second).toBe(first);
  });

  it("throws when the tag is occupied by a non-composite element", async () => {
    class Foreign extends HTMLElement {}
    customElements.define("composite-foreign-collision", Foreign);
    await expect(
      defineComposite({
        tagName: "composite-foreign-collision",
        sources: [{ id: "s3", tag: "s3-uploader" }],
        logger: silentLogger,
      }),
    ).rejects.toThrow(/already defined by another/);
  });

  it("rejects an empty data-wc-source rather than silently dropping it (Finding 2)", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-emptyid data-wc-composite-definition>
        <template shadowrootmode="open">
          <s3-uploader data-wc-source=""></s3-uploader>
        </template>
      </composite-dsd-emptyid>`;
    document.body.appendChild(container);
    await expect(registerCompositeDefinitions(container, { logger: silentLogger })).rejects.toThrow(
      /empty data-wc-source/,
    );
    container.remove();
  });

  it("accepts singular data-wc-expose kind keywords (property/input/command)", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-singular data-wc-composite-definition>
        <template shadowrootmode="open">
          <s3-uploader data-wc-source="s3"
            data-wc-expose="property: progress; input: file; command: upload"></s3-uploader>
        </template>
      </composite-dsd-singular>`;
    document.body.appendChild(container);

    const [Ctor] = await registerCompositeDefinitions(container, { logger: silentLogger });
    expect(Ctor.wcBindable.properties.map((p) => p.name)).toEqual(["s3.progress"]);
    expect(Ctor.wcBindable.inputs?.map((i) => i.name)).toEqual(["s3.file"]);
    expect(Ctor.wcBindable.commands?.map((c) => c.name)).toEqual(["s3.upload"]);
    container.remove();
  });

  it("rejects a data-wc-expose segment with no colon (malformed)", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-nocolon data-wc-composite-definition>
        <template shadowrootmode="open">
          <s3-uploader data-wc-source="s3" data-wc-expose="progress"></s3-uploader>
        </template>
      </composite-dsd-nocolon>`;
    document.body.appendChild(container);
    await expect(registerCompositeDefinitions(container, { logger: silentLogger })).rejects.toThrow(
      /malformed data-wc-expose/,
    );
    container.remove();
  });

  it("rejects a data-wc-expose with an unknown kind keyword", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-badkind data-wc-composite-definition>
        <template shadowrootmode="open">
          <s3-uploader data-wc-source="s3" data-wc-expose="bogus: progress"></s3-uploader>
        </template>
      </composite-dsd-badkind>`;
    document.body.appendChild(container);
    await expect(registerCompositeDefinitions(container, { logger: silentLogger })).rejects.toThrow(
      /unknown data-wc-expose kind/,
    );
    container.remove();
  });

  it("skips a definition element with no shadow content (getDefinitionContent null)", async () => {
    // A definition element with neither a shadowRoot nor a <template shadowroot>
    // child yields null content -> parseDefinition returns null -> skipped.
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-nocontent data-wc-composite-definition>
        <div>not a shadow template</div>
      </composite-dsd-nocontent>`;
    document.body.appendChild(container);

    const ctors = await registerCompositeDefinitions(container, { logger: silentLogger });
    expect(ctors).toHaveLength(0);
    expect(customElements.get("composite-dsd-nocontent")).toBeUndefined();
    container.remove();
  });

  it("skips a definition whose shadow content has no [data-wc-source] elements", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-dsd-nosource data-wc-composite-definition>
        <template shadowrootmode="open">
          <div>no sources here</div>
        </template>
      </composite-dsd-nosource>`;
    document.body.appendChild(container);

    const ctors = await registerCompositeDefinitions(container, { logger: silentLogger });
    expect(ctors).toHaveLength(0);
    expect(customElements.get("composite-dsd-nosource")).toBeUndefined();
    container.remove();
  });

  it("can retry setup on reconnect after a failed install() (Finding 3)", async () => {
    // A source whose addEventListener throws on the first install attempt, then
    // succeeds — exercising the connectedCallback rollback + retry path.
    let failNextInstall = true;
    class FlakySource extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [{ name: "v", event: "flaky:v" }],
      };
      v = 7;
      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ): void {
        if (type === "flaky:v" && failNextInstall) {
          failNextInstall = false;
          throw new Error("install boom");
        }
        super.addEventListener(type, listener as EventListener, options);
      }
    }
    customElements.define("flaky-source", FlakySource);

    const Ctor = await defineComposite({
      tagName: "composite-flaky",
      sources: [{ id: "f", tag: "flaky-source" }],
      logger: silentLogger,
    });
    const el = document.createElement("composite-flaky");

    // First connect: install() throws and connectedCallback rolls the shadow
    // back. Whether the host propagates a connectedCallback throw is
    // environment-dependent, so tolerate either and assert the rolled-back state.
    try {
      document.body.appendChild(el);
    } catch (err) {
      expect((err as Error).message).toMatch(/install boom/);
    }
    expect(el.shadowRoot?.childElementCount ?? 0).toBe(0); // rolled back, no strays

    // Reconnect: setup retries cleanly and now succeeds (no duplicate sources).
    el.remove();
    document.body.appendChild(el);
    expect(el.shadowRoot!.querySelectorAll("flaky-source")).toHaveLength(1);
    const updates: [string, unknown][] = [];
    bind(el, (name, value) => updates.push([name, value]));
    expect(updates).toContainEqual(["f.v", 7]);
    el.remove();
  });

  it("a getter left by a failed setup does not make a property look present after the retry", async () => {
    // The first source instance reports `v` and fails to install; the one the
    // retry creates does not report `v` yet. The getter the first attempt
    // defined must not survive, or `"f.v" in el` would be true for a value
    // nobody knows (SPEC-extensions.md § 5).
    let instances = 0;
    class LateValueSource extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [{ name: "v", event: "late-value:v" }],
      };
      readonly #first = ++instances === 1;
      constructor() {
        super();
        if (this.#first) (this as unknown as { v: unknown }).v = "from the failed attempt";
      }
      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ): void {
        if (type === "late-value:v" && this.#first) throw new Error("install boom");
        super.addEventListener(type, listener as EventListener, options);
      }
      arrive(value: unknown): void {
        (this as unknown as { v: unknown }).v = value;
        this.dispatchEvent(new CustomEvent("late-value:v", { detail: value }));
      }
    }
    customElements.define("late-value-source", LateValueSource);
    await defineComposite({
      tagName: "composite-late-value",
      sources: [{ id: "f", tag: "late-value-source" }],
      logger: silentLogger,
    });
    const el = document.createElement("composite-late-value") as HTMLElement & Record<string, unknown>;

    try {
      document.body.appendChild(el);
    } catch (err) {
      expect((err as Error).message).toMatch(/install boom/);
    }
    el.remove();
    document.body.appendChild(el);

    expect(instances).toBe(2);
    expect("f.v" in el).toBe(false);
    const updates: [string, unknown][] = [];
    bind(el, (name, value) => updates.push([name, value]));
    expect(updates).toEqual([]);

    (el.shadowRoot!.querySelector("late-value-source") as LateValueSource).arrive("known now");
    expect("f.v" in el).toBe(true);
    expect(el["f.v"]).toBe("known now");
    expect(updates).toEqual([["f.v", "known now"]]);
    el.remove();
  });

  it("rejects a direct self-reference synchronously instead of deadlocking (cycle guard)", async () => {
    // A source tag equal to the composite's own tag would make
    // registerCompositeElement await whenDefined() for a tag only define()d at
    // the end of that same call — a silent forever-hang without the guard. Race
    // against a timeout so a regression that reintroduces the hang fails fast
    // rather than stalling the suite.
    const call = defineComposite({
      tagName: "composite-self-x",
      sources: [{ id: "s", tag: "composite-self-x" }],
      logger: silentLogger,
    });
    const guard = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("defineComposite hung on self-reference")), 1000),
    );
    await expect(Promise.race([call, guard])).rejects.toThrow(
      /cannot list its own tag|cyclic|construction order/,
    );
    // The self-referencing tag must NOT have been registered.
    expect(customElements.get("composite-self-x")).toBeUndefined();
  });

  it("propagates the self-reference guard through the declarative path", async () => {
    // The definition element's own tag (<composite-self-decl>) appears as a
    // data-wc-source inside its own shadow content, so the derived tagName equals
    // a source tag — registerCompositeDefinitions -> defineComposite must reject.
    const container = document.createElement("div");
    container.innerHTML = `
      <composite-self-decl data-wc-composite-definition>
        <template shadowrootmode="open">
          <composite-self-decl data-wc-source="self"></composite-self-decl>
        </template>
      </composite-self-decl>`;
    document.body.appendChild(container);

    const call = registerCompositeDefinitions(container, { logger: silentLogger });
    const guard = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("registerCompositeDefinitions hung on self-reference")), 1000),
    );
    await expect(Promise.race([call, guard])).rejects.toThrow(
      /cannot list its own tag|cyclic|construction order/,
    );
    expect(customElements.get("composite-self-decl")).toBeUndefined();
    container.remove();
  });

  // The declarative path read a source's declaration with two checks of its
  // own (`protocol`, an array of `properties`), and planned a shell from
  // anything past them; the shell element then carried a declaration that
  // core's discovery refuses. createCompositeTarget validates its sources
  // with discovery, and the declarative path now does the same.
  it.each([
    ["a command whose `async` is not a boolean", { properties: [], commands: [{ name: "go", async: "yes" }] }],
    ["version 0", { version: 0, properties: [] }],
    ["a property without `event`", { properties: [{ name: "v" }] }],
    ["a `requires` hint that is a string", { properties: [], commands: [{ name: "go", requires: "v" }] }],
  ])("a source whose declaration core's discovery refuses is rejected: %s", async (_label, parts) => {
    const sourceTag = `invalid-source-${Math.random().toString(36).slice(2)}`;
    customElements.define(sourceTag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, ...parts };
    });
    const tagName = `composite-over-${sourceTag}`;

    await expect(defineComposite({ tagName, sources: [{ id: "s", tag: sourceTag }], logger: silentLogger })).rejects.toThrow(
      `source tag <${sourceTag}> does not expose a valid static wcBindable declaration`,
    );
    expect(customElements.get(tagName)).toBeUndefined();
  });
});

describe("inputs assigned before the element connects (#33)", () => {
  // A source that records every input it receives, in order, and echoes `file`
  // back as an output so the shell's re-dispatch can be observed.
  const log: [string, unknown][] = [];
  class RecordingSource extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable" as const,
      version: 1,
      properties: [{ name: "echo", event: "rec:echo" }],
      inputs: [{ name: "file" }, { name: "name" }],
    };
    echo: unknown = "initial";
    #file: unknown = "default";
    get file(): unknown { return this.#file; }
    set file(v: unknown) {
      log.push(["file", v]);
      this.#file = v;
      this.echo = v;
      this.dispatchEvent(new CustomEvent("rec:echo", { detail: v }));
    }
    get name(): unknown { return undefined; }
    set name(v: unknown) {
      log.push(["name", v]);
      if (v === "boom") throw new Error("setter boom");
    }
  }

  let tagCount = 0;
  async function defineRecordingComposite(options: { localFacade?: boolean } = {}): Promise<string> {
    const tagName = `composite-early-${++tagCount}`;
    await defineComposite({ tagName, sources: [{ id: "r", tag: "rec-source" }], logger: silentLogger, ...options });
    return tagName;
  }

  beforeAll(() => {
    customElements.define("rec-source", RecordingSource);
  });

  it("forwards an input written after upgrade but before connect, and re-dispatches the source's output", async () => {
    log.length = 0;
    const el = document.createElement(await defineRecordingComposite()) as HTMLElement & Record<string, unknown>;
    expect("r.file" in el).toBe(false); // the facade is not installed before connect
    el["r.file"] = "early.pdf";
    const updates: [string, unknown][] = [];
    bind(el, (name, value) => updates.push([name, value]));

    document.body.appendChild(el);

    const source = el.shadowRoot!.querySelector("rec-source") as RecordingSource;
    expect(source.file).toBe("early.pdf");
    expect(log).toEqual([["file", "early.pdf"]]);
    expect(updates).toContainEqual(["r.echo", "early.pdf"]);
    // The early own data property was replaced by the facade accessor.
    expect(typeof Object.getOwnPropertyDescriptor(el, "r.file")?.set).toBe("function");
    // Writes after connect keep working through the facade.
    el["r.file"] = "later.pdf";
    expect(source.file).toBe("later.pdf");
    el.remove();
  });

  it("forwards several early writes in the order they were made, with the last value per input", async () => {
    log.length = 0;
    const el = document.createElement(await defineRecordingComposite()) as HTMLElement & Record<string, unknown>;
    el["r.name"] = "n1";
    el["r.file"] = "a.pdf";
    el["r.name"] = "n2"; // re-assignment: keeps its position, last value wins
    document.body.appendChild(el);
    expect(log).toEqual([["name", "n2"], ["file", "a.pdf"]]);
    el.remove();
  });

  it("forwards an early undefined unchanged (a T2 shell is a relaying applier)", async () => {
    log.length = 0;
    const el = document.createElement(await defineRecordingComposite()) as HTMLElement & Record<string, unknown>;
    el["r.file"] = undefined;
    document.body.appendChild(el);
    expect(log).toEqual([["file", undefined]]);
    el.remove();
  });

  it("reports a throwing source setter and still applies the other early writes", async () => {
    log.length = 0;
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    try {
      const el = document.createElement(await defineRecordingComposite()) as HTMLElement & Record<string, unknown>;
      el["r.name"] = "boom";
      el["r.file"] = "ok.pdf";
      document.body.appendChild(el);
      expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: "setter boom" }));
      const source = el.shadowRoot!.querySelector("rec-source") as RecordingSource;
      expect(source.file).toBe("ok.pdf");
      // The element is fully set up despite the failed early write.
      const updates: [string, unknown][] = [];
      bind(el, (name, value) => updates.push([name, value]));
      expect(updates).toContainEqual(["r.echo", "ok.pdf"]);
      el.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves an own property alone on a T1 element, which has no input facade", async () => {
    log.length = 0;
    const el = document.createElement(await defineRecordingComposite({ localFacade: false })) as HTMLElement & Record<string, unknown>;
    el["r.file"] = "x.pdf";
    document.body.appendChild(el);
    expect(log).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(el, "r.file")?.value).toBe("x.pdf");
    el.remove();
  });

  it("keeps early writes across a failed setup and forwards them on the retry", async () => {
    let failNextInstall = true;
    const received: unknown[] = [];
    class FlakyInputSource extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable" as const,
        version: 1,
        properties: [{ name: "o", event: "flaky-input:o" }],
        inputs: [{ name: "v" }],
      };
      o = 0;
      set v(x: unknown) { received.push(x); }
      get v(): unknown { return undefined; }
      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ): void {
        if (type === "flaky-input:o" && failNextInstall) {
          failNextInstall = false;
          throw new Error("install boom");
        }
        super.addEventListener(type, listener as EventListener, options);
      }
    }
    customElements.define("flaky-input-source", FlakyInputSource);
    await defineComposite({
      tagName: "composite-flaky-input",
      sources: [{ id: "f", tag: "flaky-input-source" }],
      logger: silentLogger,
    });
    const el = document.createElement("composite-flaky-input") as HTMLElement & Record<string, unknown>;
    el["f.v"] = "early";

    try {
      document.body.appendChild(el); // install() throws; setup rolls back
    } catch (err) {
      expect((err as Error).message).toMatch(/install boom/);
    }
    expect(received).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(el, "f.v")).toMatchObject({ value: "early", writable: true });

    el.remove();
    document.body.appendChild(el); // retry succeeds and forwards the kept write
    expect(received).toEqual(["early"]);
    el.remove();
  });
});
