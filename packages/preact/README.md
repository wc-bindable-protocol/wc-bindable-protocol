# @wc-bindable/preact

Preact adapter for the **wc-bindable** protocol.

## Install

```bash
npm install @wc-bindable/preact preact
```

## Usage

```tsx
import { useWcBindable } from "@wc-bindable/preact";

export function App() {
  const [ref, values] = useWcBindable<HTMLElement>({ value: "" });

  return (
    <>
      <my-input ref={ref} />
      <p>Current value: {values.value as string}</p>
    </>
  );
}
```

## API

### `useWcBindable<T, V>(initialValues?, options?)`

| Parameter | Type | Description |
|---|---|---|
| `T` | generic | The element type (e.g. `HTMLElement`) |
| `V` | generic | Optional shape of the bindable values object |
| `initialValues` | `V \| Partial<V>` | Optional initial values for bindable properties |
| `options` | `{ syncOn?, onUpdate? }` | `syncOn` is forwarded to `bind()` and defaults to `"define"` — see [Late-defined elements](#late-defined-elements). `onUpdate(name, value)` is called for every update — see [Every update: `onUpdate`](#every-update-onupdate) |

**Returns:** `[ref, values, el]`

| Return | Type | Description |
|---|---|---|
| `ref` | `(node: T \| null) => void` | Callback ref to attach to the target element |
| `values` | `V` (when complete `initialValues` are passed) or `Partial<V>` | Reactive object containing the latest property values |
| `el` | `T \| null` | The bound element, `null` until the ref has been attached — see [Inputs and commands](#inputs-and-commands) |

- Automatically calls `bind()` on mount and cleans up on unmount.
- If the element does not implement `wc-bindable` — and is not a custom element still waiting for its definition — the hook is a no-op. See [Late-defined elements](#late-defined-elements).

## Every update: `onUpdate`

`values` is state. It holds the latest value of each property, and Preact renders it like any other state: updates made in the same tick are batched into one render, and an update to an equal value causes none. For a property that *is* state — `loading`, `connected`, `value` — that is what you want.

Some outputs are occurrences instead: a message that arrived, a notification, a request that finished. Five messages in one tick are five things that happened, and the same message twice is two. Read through `values`, they reach an effect as one change — the last value — or as none.

`onUpdate` is called for every update, synchronously, as it happens:

```tsx
const [ref, values] = useWcBindable<MySocket>(
  { connected: false },
  {
    onUpdate: (name, value) => {
      if (name === "message") appendMessage(value);
    },
  },
);
```

- It may be a new function on every render; the binding is not torn down and rebuilt.
- It runs inside the element's event dispatch, outside rendering. Calling a state setter from it is fine.
- The first calls are the initial sync: the current value of each property the element exposes, not a new occurrence.
- An exception it throws propagates the way one thrown from an event listener does.

## Inputs and commands

The hook binds outputs. It does not bind inputs or commands — the protocol keeps that side explicit — so you drive them through the element, the third entry of the returned tuple:

```tsx
import { useEffect } from "preact/hooks";
import { useWcBindable } from "@wc-bindable/preact";

function Users() {
  const [ref, values, el] = useWcBindable<MyFetch>({ loading: false });

  // An input is a property of the element.
  useEffect(() => {
    if (el) el.headers = { accept: "application/json" };
  }, [el]);

  return (
    <>
      <my-fetch ref={ref} url="/api/users" />
      {/* A command is a method of the element. */}
      <button onClick={() => el?.fetch()}>Reload</button>
    </>
  );
}
```

- **Inputs.** A string input can be written in JSX, as `url` is above. Assign anything else — an object, an array, a function — to the property on `el`. Preact sets a JSX prop as a property only when the element already has that property; an element whose definition has not loaded yet does not, so the value is written as an attribute, which cannot carry an object.
- **Commands.** Call the method. Do not drive a command from state through an input: an input such as `trigger`, which runs the command when set to `true` and then resets itself, fires once — the second `true` is not a change, so it is never written.

## Late-defined elements

`bind()` is called with `syncOn: "define"` by default, so an element whose custom element
definition arrives *after* this adapter runs — import-map autoloading, a CDN
`<script type="module">`, a code-split route — still binds once the definition lands. Nothing
has to re-run, and no re-render is needed.

Before this default, a not-yet-upgraded element was skipped permanently and silently: discovery
failed, the adapter returned early, and because the element keeps its identity across upgrade
nothing ever noticed. Opt back into that behavior with `syncOn: "call"`.

```ts
const [ref, values] = useWcBindable<HTMLElement>({ value: "" }, { syncOn: "call" });
```

See [SPEC.md § Deferring Discovery Until Definition](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md#deferring-discovery-until-definition).

**Tested in a real browser.** This path depends on custom element upgrade, which the environment of the unit tests does not implement. It is exercised in Chromium by the repository's adapter suite ([integration/adapters](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/adapters/lateDefinition.spec.ts)): the adapter mounts on a tag that is not defined yet, the element is defined afterwards, and the bound value has to follow.

## Specification

The protocol contract this adapter implements lives in [SPEC.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md); the optional input/command invocation surface and the remote wire format live in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). Runnable conformance vectors are in [CONFORMANCE.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md).

## License

MIT
