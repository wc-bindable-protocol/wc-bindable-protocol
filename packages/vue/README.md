# @wc-bindable/vue

Vue adapter for the **wc-bindable** protocol.

## Install

```bash
npm install @wc-bindable/vue vue
```

## Usage

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";

const { ref: input, values } = useWcBindable<HTMLElement>({ value: "" });
</script>

<template>
  <my-input ref="input" />
  <p>Current value: {{ values.value }}</p>
</template>
```

Attach the ref with the **static** `ref="input"` attribute, naming the variable the composable's `ref` was assigned to. Do not write `:ref="input"`: in `<script setup>` a top-level ref is unwrapped inside a template expression, so the binding evaluates to the ref's current value — `null` — and Vue attaches nothing. The element is then never bound, `values` keeps its initial values, and nothing warns.

## API

### `useWcBindable<T, V>(initialValues?, options?)`

| Parameter | Type | Description |
|---|---|---|
| `T` | generic | The element type (e.g. `HTMLElement`) |
| `V` | generic | Optional shape of the bindable values object |
| `initialValues` | `V \| Partial<V>` | Optional initial values for bindable properties |
| `options` | `{ syncOn?, onUpdate? }` | `syncOn` is forwarded to `bind()` and defaults to `"define"` — see [Late-defined elements](#late-defined-elements). `onUpdate(name, value)` is called for every update — see [Every update: `onUpdate`](#every-update-onupdate) |

**Returns:** `{ ref, values }`

| Return | Type | Description |
|---|---|---|
| `ref` | `Ref<T \| null>` | Template ref to attach to the target element with a static `ref="name"` attribute. After mount, `ref.value` is the element — see [Inputs and commands](#inputs-and-commands) |
| `values` | `V` (when complete `initialValues` are passed) or `Partial<V>` | Reactive object containing the latest property values |

- Binds when `ref` attaches to an element, rebinds if the element is replaced (for example via `v-if` or `:key`), and cleans up when the element is removed or the component unmounts.
- If the element does not implement `wc-bindable` — and is not a custom element still waiting for its definition — the composable is a no-op. See [Late-defined elements](#late-defined-elements).

## Every update: `onUpdate`

`values` is state. It is a reactive object that holds the latest value of each property, and Vue treats it like any other reactive state: a watcher runs once per flush with the latest value, and assigning an equal value triggers nothing. For a property that *is* state — `loading`, `connected`, `value` — that is what you want.

Some outputs are occurrences instead: a message that arrived, a notification, a request that finished. Five messages in one tick are five things that happened, and the same message twice is two. Read through `values`, they reach a watcher as one change — the last value — or as none.

`onUpdate` is called for every update, synchronously, as it happens:

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";

const { ref: socket, values } = useWcBindable<MySocket>(
  { connected: false },
  {
    onUpdate: (name, value) => {
      if (name === "message") appendMessage(value);
    },
  },
);
</script>

<template>
  <my-socket ref="socket" />
</template>
```

- It runs inside the element's event dispatch, outside Vue's scheduler. Writing to reactive state from it is fine.
- The first calls are the initial sync: the current value of each property the element exposes, not a new occurrence.
- An exception it throws propagates the way one thrown from an event listener does.

## Inputs and commands

The composable binds outputs. It does not bind inputs or commands — the protocol keeps that side explicit — so you drive them through the element, which is `ref.value` once the component has mounted:

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";

const { ref: users, values } = useWcBindable<MyFetch>({ loading: false });
const headers = { accept: "application/json" };

// A command is a method of the element.
function reload() {
  users.value?.fetch();
}
</script>

<template>
  <!-- An input is a property of the element. -->
  <my-fetch ref="users" url="/api/users" :headers.prop="headers" />
  <button @click="reload">Reload</button>
</template>
```

- **Inputs.** A string input can be written as an attribute, as `url` is above. Bind anything else — an object, an array, a function — with the `.prop` modifier, or assign it to `ref.value` in `onMounted`. Without `.prop`, Vue sets a binding as a property only when the element already has that property; an element whose definition has not loaded yet does not, so the value is written as an attribute, which cannot carry an object.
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
const { ref, values } = useWcBindable<HTMLElement>({ value: "" }, { syncOn: "call" });
```

See [SPEC.md § Deferring Discovery Until Definition](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md#deferring-discovery-until-definition).

**Tested in a real browser.** This path depends on custom element upgrade, which the environment of the unit tests does not implement. It is exercised in Chromium by the repository's adapter suite ([integration/adapters](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/integration/adapters/lateDefinition.spec.ts)): the adapter mounts on a tag that is not defined yet, the element is defined afterwards, and the bound value has to follow.

## Specification

The protocol contract this adapter implements lives in [SPEC.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md); the optional input/command invocation surface and the remote wire format live in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). Runnable conformance vectors are in [CONFORMANCE.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md).

## License

MIT
