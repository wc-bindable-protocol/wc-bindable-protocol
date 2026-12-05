# @wc-bindable/solid

Solid adapter for the **wc-bindable** protocol, for Solid 1 and Solid 2.

## Install

```bash
npm install @wc-bindable/solid solid-js
```

## Usage

### `createWcBindable` — signal + ref (recommended)

```tsx
import { createWcBindable } from "@wc-bindable/solid";

function App() {
  const [values, directive] = createWcBindable();

  return (
    <>
      <my-input ref={directive} />
      <p>Current value: {values().value as string}</p>
    </>
  );
}
```

### `wcBindableRef` — ref with callback

```tsx
import { createSignal } from "solid-js";
import { wcBindableRef } from "@wc-bindable/solid";

function App() {
  const [value, setValue] = createSignal("");

  return (
    <my-input ref={wcBindableRef((name, v) => {
      if (name === "value") setValue(v as string);
    })} />
  );
}
```

### `use:wcBindable` — directive with callback (Solid 1)

```tsx
import { createSignal } from "solid-js";
import { wcBindable } from "@wc-bindable/solid";

function App() {
  const [value, setValue] = createSignal("");

  return (
    <my-input use:wcBindable={(name, v) => {
      if (name === "value") setValue(v as string);
    }} />
  );
}
```

Solid 2 has no `use:` directives. `wcBindableRef` does the same, in both versions.

## API

### `createWcBindable<V>(initialValues?, options?)`

**Returns:** `[values, directive]`

| Return | Type | Description |
|---|---|---|
| `values` | `Accessor<V>` (when complete `initialValues` are passed) or `Accessor<Partial<V>>` | Signal with the latest property values |
| `directive` | `(el: HTMLElement) => void` | Pass to `ref` to bind the element |

### `wcBindableRef(onUpdate, options?)`

**Returns:** `(el: HTMLElement) => void`, to pass to `ref`. Call it in JSX, or in the component body: the binding ends with the owner it was called under.

| Parameter | Type | Description |
|---|---|---|
| `onUpdate` | `(name, value) => void` | Callback invoked on property changes |

### `wcBindable(el, accessor, options?)`

Solid directive for use with `use:wcBindable`, in Solid 1.

| Parameter | Type | Description |
|---|---|---|
| `el` | `HTMLElement` | The target element (provided by Solid) |
| `accessor` | `Accessor<(name, value) => void>` | Callback invoked on property changes |

## Solid 1 and Solid 2

| | Solid 1 | Solid 2 |
|---|---|---|
| The binding of `createWcBindable`'s `directive` ends | with the branch that renders the element | with the component that called `createWcBindable`, or when `directive` is given another element |
| The binding of `wcBindableRef` ends | with the branch that renders the element | with the branch that renders the element |
| `use:wcBindable` | a directive | not available: use `wcBindableRef` |
| A new value shows in `values()` | at once | when Solid flushes its batch, as with any write |

The difference in the first row is Solid's: in Solid 2 a `ref` callback may not register a cleanup. Where an element comes and goes inside a component and its binding should go with it, use `wcBindableRef`.

## Late-defined elements

`bind()` is called with `syncOn: "define"` by default, so an element whose custom element
definition arrives *after* this adapter runs — import-map autoloading, a CDN
`<script type="module">`, a code-split route — still binds once the definition lands. Nothing
has to re-run, and no re-render is needed.

Before this default, a not-yet-upgraded element was skipped permanently and silently: discovery
failed, the adapter returned early, and because the element keeps its identity across upgrade
nothing ever noticed. Opt back into that behavior with `syncOn: "call"`.

```ts
wcBindable(el, () => onUpdate, { syncOn: "call" });
const [values, directive] = createWcBindable({ value: "" }, { syncOn: "call" });
```

See [SPEC.md § Deferring Discovery Until Definition](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md#deferring-discovery-until-definition).

**Tested in a real browser.** This path depends on custom element upgrade, which the environment of the unit tests does not implement. It is exercised in Chromium by the repository's adapter suite ([integration/adapters](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/adapters/lateDefinition.spec.ts)): the adapter mounts on a tag that is not defined yet, the element is defined afterwards, and the bound value has to follow. With Solid 2 it is exercised by [integration/majors](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/majors/majors.spec.ts).

## Specification

The protocol contract this adapter implements lives in [SPEC.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md); the optional input/command invocation surface and the remote wire format live in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). Runnable conformance vectors are in [CONFORMANCE.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md).

## License

MIT
