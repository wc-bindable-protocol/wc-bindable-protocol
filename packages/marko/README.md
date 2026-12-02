# @wc-bindable/marko

Marko adapter for the **wc-bindable** protocol.

The adapter is a single framework-agnostic helper that wires `bind()` from
`@wc-bindable/core` into Marko's own mount/destroy lifecycle. It is
version-agnostic — the same import works in **Marko 5** (class components) and
**Marko 6** (Tags API).

## Install

```bash
npm install @wc-bindable/marko marko
```

## API

### `wcBindable(el, onUpdate, options?): unbind`

| Parameter | Type | Description |
|---|---|---|
| `el` | `HTMLElement` | The Web Component DOM node |
| `onUpdate` | `(name: string, value: unknown) => void` | Called for each declared property on the initial sync and on every subsequent change event |

Returns an `unbind` function. If `el` does not implement the wc-bindable
protocol, the helper is a no-op and the returned function is safe to call.

## Marko 6 (Tags API)

Capture the element with a tag variable, then call the helper from `<lifecycle>`:

```marko
import { wcBindable } from "@wc-bindable/marko";

static const TAG = "my-input";

<let/state={ value: "" }/>
<${TAG}/inputEl/>
<lifecycle
  onMount() {
    this.unbind = wcBindable(inputEl(), (name, value) => {
      state = { ...state, [name]: value };
    });
  }
  onDestroy() { this.unbind?.(); }
/>
<output>${state.value}</output>
```

- Marko 6 looks for a Marko component behind a tag name with a hyphen, and does
  not compile if there is none. The dynamic tag, `<${TAG}/>`, renders the plain
  element.
- The tag variable of an element is a function that returns the element: pass
  `inputEl()`, not `inputEl`.

## Marko 5 (class components)

Use a `key=` ref + `getEl()` from `onMount`, release in `onDestroy`:

```marko
import { wcBindable } from "@wc-bindable/marko";

class {
  onCreate() { this.state = { value: "" }; }
  onMount() {
    this.unbind = wcBindable(this.getEl("input"), (name, value) => {
      this.state[name] = value;
    });
  }
  onDestroy() { if (this.unbind) this.unbind(); }
}

<my-input key="input" />
<output>${state.value}</output>
```

If your Web Component's tag name contains a hyphen, Marko 5 may try to resolve
it as a custom Marko component. Use the dynamic-tag syntax to render it as a
plain HTML element:

```marko
$ const TAG = "my-input";
<${TAG} key="input"/>
```

## Late-defined elements

`bind()` is called with `syncOn: "define"` by default, so an element whose custom element
definition arrives *after* this adapter runs — import-map autoloading, a CDN
`<script type="module">`, a code-split route — still binds once the definition lands. Nothing
has to re-run, and no re-render is needed.

Before this default, a not-yet-upgraded element was skipped permanently and silently: discovery
failed, the adapter returned early, and because the element keeps its identity across upgrade
nothing ever noticed. Opt back into that behavior with `syncOn: "call"`.

```ts
wcBindable(el, onUpdate, { syncOn: "call" });
```

See [SPEC.md § Deferring Discovery Until Definition](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md#deferring-discovery-until-definition).

**Tested in a real browser.** This path depends on custom element upgrade, which the environment of the unit tests does not implement. It is exercised in Chromium by the repository's adapter suite ([integration/adapters](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/adapters/lateDefinition.spec.ts)): the adapter mounts on a tag that is not defined yet, the element is defined afterwards, and the bound value has to follow. With Marko 6 it is exercised by [integration/majors](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/majors/majors.spec.ts), whose page is the example above.

## Specification

The protocol contract this adapter implements lives in [SPEC.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md); the optional input/command invocation surface and the remote wire format live in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). Runnable conformance vectors are in [CONFORMANCE.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md).

## License

MIT
