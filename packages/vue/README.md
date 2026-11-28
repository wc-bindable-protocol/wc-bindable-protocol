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
| `initialValues` | `Partial<V>` | Optional initial values for bindable properties |
| `options` | `{ syncOn? }` | Forwarded to `bind()`. Defaults to `syncOn: "define"` — see [Late-defined elements](#late-defined-elements) |

**Returns:** `{ ref, values }`

| Return | Type | Description |
|---|---|---|
| `ref` | `Ref<T \| null>` | Template ref to attach to the target element with a static `ref="name"` attribute. After mount, `ref.value` is the element |
| `values` | `V` | Reactive object containing the latest property values |

- Binds on `onMounted` and cleans up on `onUnmounted`.
- If the element does not implement `wc-bindable` — and is not a custom element still waiting for its definition — the composable is a no-op. See [Late-defined elements](#late-defined-elements).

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

## Specification

The protocol contract this adapter implements lives in [SPEC.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC.md); the optional input/command invocation surface and the remote wire format live in [SPEC-extensions.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/SPEC-extensions.md). Runnable conformance vectors are in [CONFORMANCE.md](https://github.com/wc-bindable-protocol/wc-bindable-protocol/blob/main/CONFORMANCE.md).

## License

MIT
